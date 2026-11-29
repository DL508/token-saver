/** Edge cases for the OpenAI, Gemini and Bedrock adapters (0.9.0 coverage pass). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import {
  isWriteBilledModel,
  oaCachedPrefix,
  oaLint,
  oaLintPair,
  oaPositions,
  oaStabilize,
  OASSEParser,
  oaSummarizeJSON,
  oaUsage,
  type OAItem,
  type OARequest,
} from "../src/core/openai.ts";
import {
  explicitCacheSupported,
  geminiLintPair,
  geminiMinTokens,
  geminiPositions,
  GeminiSSEParser,
  geminiStabilize,
  geminiSummarizeJSON,
  geminiUsage,
  type GRequest,
} from "../src/core/gemini.ts";
import {
  bedrockLintPair,
  bedrockStabilize,
  bedrockSummarizeJSON,
  bedrockUsage,
  encodeEventStreamMessage,
  EventStreamParser,
  isSigV4,
  type BRequest,
} from "../src/core/bedrock.ts";

const RULES = "Rule: report concrete, measurable problems only.\n".repeat(300);

test("openai: unknown model families are not treated as write-billed", () => {
  assert.equal(isWriteBilledModel("o4-mini"), false);
  assert.equal(isWriteBilledModel("gpt-7"), true);
});

test("openai: stateful requests (previous_response_id) are never restructured and lint says why", () => {
  const r: OARequest = {
    model: "gpt-6.1-sol",
    previous_response_id: "resp_1",
    instructions: `${RULES}cwd: /home/a`,
    input: [{ role: "user", content: "next" }],
  };
  const before = JSON.stringify(r);
  assert.equal(oaStabilize(r, "responses").changed, false);
  assert.equal(JSON.stringify(r), before, "request untouched");
  const rules = oaLint(r, "responses").map((f) => f.rule);
  assert.deepEqual(rules, ["oa-stateful-request"], "only the informational note; prefix rules skipped");
  const pair = oaLintPair(r, { ...r, previous_response_id: "resp_2" }, "responses").map((f) => f.rule);
  assert.ok(!pair.includes("prefix-diverged"), "no divergence claims without the full prompt");
});

test("openai: explicit-only mode, retention on new models, and short heads are flagged", () => {
  const base: OARequest = {
    model: "gpt-6.1-sol",
    input: [
      { role: "developer", content: RULES },
      { role: "user", content: "q" },
    ],
  };
  assert.ok(oaLint({ ...base, prompt_cache_options: { mode: "explicit" } }, "responses").some((f) => f.rule === "oa-explicit-without-breakpoints"));
  assert.ok(oaLint({ ...base, prompt_cache_retention: "24h" }, "responses").some((f) => f.rule === "oa-retention-on-new-model"));
  const short: OARequest = {
    model: "gpt-6.1-sol",
    input: [
      { role: "developer", content: "Be brief." },
      { role: "user", content: "q" },
    ],
  };
  assert.ok(oaLint(short, "responses").some((f) => f.rule === "oa-below-minimum"));
  // a pre-5.6 model that already has a prompt_cache_key is not nagged
  assert.ok(!oaLint({ model: "gpt-5.5", prompt_cache_key: "k", input: base.input }, "responses").some((f) => f.rule === "oa-no-cache-key"));
});

test("openai: session pair rules — key change, tool edits, key-order-only edits, message divergence", () => {
  const tools = [{ type: "function", name: "read", description: "Read", parameters: { type: "object" } }];
  const a: OARequest = {
    model: "gpt-6.1-sol",
    prompt_cache_key: "k1",
    tools,
    input: [
      { role: "developer", content: RULES },
      { role: "user", content: "one" },
    ],
  };
  assert.ok(oaLintPair(a, { ...a, prompt_cache_key: "k2" }, "responses").some((f) => f.rule === "oa-cache-key-changed"));
  const editedTools = { ...a, tools: [{ ...tools[0]!, description: "Read a file" }] };
  assert.equal(oaLintPair(a, editedTools, "responses").find((f) => f.rule === "tools-changed")?.severity, "error");
  const reordered = { ...a, tools: [{ parameters: { type: "object" }, description: "Read", name: "read", type: "function" }] };
  assert.ok(oaLintPair(a, reordered, "responses").some((f) => f.rule === "key-order-instability"));
  const nextTurn: OARequest = { ...a, input: [(a.input as OAItem[])[0]!, { role: "user", content: "two" }] };
  assert.equal(oaLintPair(a, nextTurn, "responses").find((f) => f.rule === "prefix-diverged")?.severity, "warn", "message changes are only a warning");
  const effort = oaLintPair({ ...a, reasoning_effort: "low" }, { ...a, reasoning: { effort: "high" } }, "responses");
  assert.ok(effort.some((f) => f.rule === "effort-switch" && f.message.includes("low → high")));
});

test("openai: stabilize handles string input, string head content, and no user turn after the head", () => {
  const strInput: OARequest = { model: "gpt-6.1-sol", instructions: `${RULES}Working directory: /builds/a`, input: "review this" };
  const r = oaStabilize(strInput, "responses");
  assert.ok(r.changed && r.instructionsMoved);
  const items = strInput.input as any[];
  assert.equal(items.at(-1).role, "user");
  assert.match(JSON.stringify(items.at(-1).content), /Session context/);
  const strHead: OARequest = { model: "gpt-5.3-codex", messages: [{ role: "system", content: `${RULES}cwd: /home/x` }] };
  const r2 = oaStabilize(strHead, "chat");
  assert.ok(r2.changed);
  assert.equal(strHead.messages!.at(-1)!.role, "user", "context turn appended when no user turn follows the head");
  // volatile-only instructions disappear entirely rather than leaving an empty field
  const onlyVolatile: OARequest = { model: "gpt-5.3-codex", instructions: "Today's date is 2026-10-19", input: [{ role: "user", content: "hi" }] };
  oaStabilize(onlyVolatile, "responses");
  assert.equal(onlyVolatile.instructions, undefined);
  // chat breakpoints only when asked
  const chat: OARequest = {
    model: "gpt-6.1-sol",
    messages: [
      { role: "system", content: RULES },
      { role: "user", content: "q" },
    ],
  };
  oaStabilize(chat, "chat", { chatBreakpoints: true });
  assert.ok(JSON.stringify(chat.messages).includes("prompt_cache_breakpoint"));
  // an existing explicit breakpoint is respected, not duplicated
  const has: OARequest = {
    model: "gpt-6.1-sol",
    input: [
      { role: "developer", content: [{ type: "input_text", text: RULES, prompt_cache_breakpoint: { mode: "explicit" } }] },
      { role: "user", content: "q" },
    ],
  };
  oaStabilize(has, "responses");
  assert.equal((JSON.stringify(has.input).match(/prompt_cache_breakpoint/g) ?? []).length, 1);
});

test("openai: positions handle non-message items and structured parts; cached prefix with no head", () => {
  const r: OARequest = {
    model: "gpt-6.1-sol",
    input: [{ type: "function_call_output", call_id: "c1", output: "ok" } as any, { role: "user", content: [{ type: "input_image", image_url: "x" }] }],
  };
  const ps = oaPositions(r, "responses");
  assert.equal(ps.length, 2);
  assert.ok(ps[0]!.text.includes("function_call_output"));
  assert.ok(oaCachedPrefix({ model: "gpt-6.1-sol", input: [] }, "responses").hash.length > 0);
});

test("openai: usage and summaries tolerate missing fields; SSE parser tolerates junk", () => {
  assert.deepEqual(oaUsage(undefined), { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  assert.equal(oaUsage({ prompt_tokens: 50, completion_tokens: 7 }).output_tokens, 7);
  const chat = oaSummarizeJSON({ choices: [{ message: { tool_calls: [{ function: { name: "grep" } }] }, finish_reason: "tool_calls" }] }, "chat");
  assert.deepEqual([chat.toolCalls[0], chat.stopReason], ["grep", "tool_calls"]);
  const p = new OASSEParser("chat");
  p.push("data: not-json\n\ndata: [DONE]\n\n");
  p.push(`data: ${JSON.stringify({ model: "gpt-6.1-sol", choices: [{ delta: {}, finish_reason: "stop" }] })}`); // no trailing blank line
  const s = p.end();
  assert.deepEqual([s.stopReason, s.model, p.sawUsage], ["stop", "gpt-6.1-sol", false]);
});

test("gemini: model helpers and positions without parts", () => {
  assert.equal(explicitCacheSupported("not-a-gemini-model"), true, "unknown models are not blocked");
  assert.equal(geminiMinTokens("gemini-2.5-something-new"), 2048);
  assert.equal(geminiMinTokens("gemini-9-future"), 4096);
  const ps = geminiPositions(
    { contents: [{ role: "user", parts: [{ inlineData: { mimeType: "image/png", data: "AA" } } as any] }, { role: "model" } as any] },
    "gemini-3.8-flash",
  );
  assert.equal(ps.length, 1, "contents without parts are skipped");
  assert.ok(ps[0]!.text.includes("inlineData"));
});

test("gemini: stabilize keeps non-text parts, inserts a user turn if none exists, and no-ops on stable text", () => {
  const r: GRequest = {
    systemInstruction: { parts: [{ text: `${RULES}cwd: /home/x` }, { fileData: { fileUri: "f" } } as any] },
    contents: [{ role: "model", parts: [{ text: "earlier" }] }],
  };
  assert.ok(geminiStabilize(r).changed);
  assert.equal(r.systemInstruction!.parts.length, 2, "stable text + fileData kept");
  assert.equal(r.contents[0]!.role, "user", "context turn inserted at the front");
  const stable: GRequest = { systemInstruction: { parts: [{ text: RULES }] }, contents: [] };
  assert.equal(geminiStabilize(stable).changed, false);
  const marker: GRequest = {
    systemInstruction: { parts: [{ text: `${RULES}<!-- token-saver:stable-end -->\nrepo: x` }] },
    contents: [{ parts: [{ text: "q" }] }],
  };
  assert.ok(geminiStabilize(marker).movedLines >= 1);
  assert.match(marker.contents[0]!.parts[0]!.text!, /repo: x/, "role-less first turn treated as user");
});

test("gemini: pair rules and usage/summary edge cases", () => {
  const a: GRequest = {
    systemInstruction: { parts: [{ text: RULES }] },
    tools: [{ functionDeclarations: [{ name: "r" }] }],
    contents: [{ role: "user", parts: [{ text: "1" }] }],
  };
  assert.ok(geminiLintPair(a, { ...a, generationConfig: { thinkingConfig: { thinkingBudget: 9 } } }, "m", "m").some((f) => f.rule === "thinking-switch"));
  assert.equal(geminiLintPair(a, { ...a, tools: [{ functionDeclarations: [{ name: "r2" }] }] }, "m", "m")[0]?.rule, "tools-changed");
  assert.equal(geminiLintPair(a, { ...a, contents: [{ role: "user", parts: [{ text: "2" }] }] }, "m", "m")[0]?.severity, "warn");
  assert.deepEqual(geminiUsage(undefined).input_tokens, 0);
  assert.equal(geminiUsage({ candidatesTokenCount: 3 }).input_tokens, 0);
  assert.equal(
    geminiSummarizeJSON({ responseId: "r1", modelVersion: "gemini-x", candidates: [{ content: { parts: [{ functionCall: { name: "f" } }] } }] }).id,
    "r1",
  );
  const p = new GeminiSSEParser();
  p.push("data: {broken\n\n\n\n"); // junk and empty frames
  p.push(`data: ${JSON.stringify({ modelVersion: "gemini-3.8-flash", candidates: [{ finishReason: "MAX_TOKENS" }] })}`);
  const s = p.end();
  assert.deepEqual([s.stopReason, s.model, p.sawUsage], ["MAX_TOKENS", "gemini-3.8-flash", false]);
});

test("bedrock: SigV4 detection handles array headers; stabilize no-ops and ttl options", () => {
  assert.equal(isSigV4({ authorization: ["AWS4-HMAC-SHA256 Credential=x"] }), true);
  assert.equal(isSigV4({}), false);
  const stable: BRequest = { system: [{ text: RULES }, { cachePoint: { type: "default" } }], messages: [{ role: "user", content: [{ text: "q" }] }] };
  assert.equal(bedrockStabilize(stable, "us.anthropic.claude-sonnet-5-5").changed, false, "already optimal");
  const ttl: BRequest = { system: [{ text: RULES }, { guardContent: { text: "x" } } as any], messages: [{ role: "user", content: [{ text: "q" }] }] };
  bedrockStabilize(ttl, "us.anthropic.claude-sonnet-5-5", { ttl: "1h" });
  assert.equal(ttl.system!.find((b) => b.cachePoint)!.cachePoint!.ttl, "1h");
  assert.ok(
    ttl.system!.some((b) => (b as any).guardContent),
    "non-text system blocks kept",
  );
  assert.equal(bedrockStabilize({ messages: [] }, "us.anthropic.claude-sonnet-5-5").changed, false, "no system → no-op");
});

test("bedrock: pair rules, usage/summary defaults", () => {
  const a: BRequest = {
    toolConfig: { tools: [{ toolSpec: { name: "r", description: "x" } }] },
    system: [{ text: RULES }],
    messages: [{ role: "user", content: [{ text: "1" }] }],
  };
  assert.equal(
    bedrockLintPair(a, { ...a, toolConfig: { tools: [{ toolSpec: { description: "x", name: "r" } }] } }, "m", "m")[0]?.rule,
    "key-order-instability",
  );
  assert.equal(bedrockLintPair(a, { ...a, messages: [{ role: "user", content: [{ text: "2" }] }] }, "m", "m")[0]?.severity, "warn");
  assert.equal(bedrockUsage(undefined).output_tokens, 0);
  assert.deepEqual(bedrockSummarizeJSON({}).toolCalls, []);
});

/** Encode an event-stream message with arbitrary header types, to exercise every header decoder. */
function frame(headers: Buffer, payload: string): Buffer {
  const body = Buffer.from(payload);
  const total = 12 + headers.length + body.length + 4;
  const prelude = Buffer.alloc(8);
  prelude.writeUInt32BE(total, 0);
  prelude.writeUInt32BE(headers.length, 4);
  const pc = Buffer.alloc(4);
  pc.writeUInt32BE(crc32(prelude) >>> 0);
  const msg = Buffer.concat([prelude, pc, headers, body]);
  const mc = Buffer.alloc(4);
  mc.writeUInt32BE(crc32(msg) >>> 0);
  return Buffer.concat([msg, mc]);
}
const h = (name: string, type: number, value: Buffer) => Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([type]), value]);
const str = (s: string) => Buffer.concat([Buffer.from([0, s.length]), Buffer.from(s)]);

test("bedrock event-stream: every AWS header type decodes; exception frames and bad JSON are ignored safely", () => {
  const n16 = Buffer.alloc(2);
  n16.writeInt16BE(-5);
  const n32 = Buffer.alloc(4);
  n32.writeInt32BE(123456);
  const n64 = Buffer.alloc(8);
  n64.writeBigInt64BE(9007199254740993n);
  const allTypes = Buffer.concat([
    h(":event-type", 7, str("metadata")),
    h(":message-type", 7, str("event")),
    h("flag-true", 0, Buffer.alloc(0)),
    h("flag-false", 1, Buffer.alloc(0)),
    h("byte", 2, Buffer.from([0xff])),
    h("short", 3, n16),
    h("int", 4, n32),
    h("long", 5, n64),
    h("bytes", 6, Buffer.concat([Buffer.from([0, 3]), Buffer.from([1, 2, 3])])),
    h("ts", 8, n64),
    h("uuid", 9, Buffer.alloc(16, 0xab)),
  ]);
  const usage = JSON.stringify({ usage: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheWriteInputTokens: 4 } });
  const p = new EventStreamParser("m");
  p.push(
    frame(
      Buffer.concat([h(":message-type", 7, str("exception")), h(":exception-type", 7, str("throttlingException"))]),
      JSON.stringify({ message: "slow down" }),
    ),
  );
  p.push(frame(h(":event-type", 7, str("metadata")), "{not json"));
  p.push(frame(allTypes, usage));
  const s = p.end();
  assert.equal(p.sawUsage, true, "usage read from a frame carrying every header type");
  assert.deepEqual([s.usage.cache_read_input_tokens, s.usage.cache_creation_input_tokens, s.usage.output_tokens], [3, 4, 2]);
  // an unknown header type stops header parsing instead of misreading the frame
  const q = new EventStreamParser();
  q.push(frame(Buffer.concat([h(":event-type", 7, str("metadata")), h("weird", 42, Buffer.alloc(0))]), usage));
  assert.equal(q.sawUsage, true, ":event-type read before the unknown header still works");
  // round-trip with the encoder used by the mock
  const r = new EventStreamParser();
  r.push(encodeEventStreamMessage("messageStop", { stopReason: "end_turn" }, crc32));
  assert.equal(r.end().stopReason, "end_turn");
});
