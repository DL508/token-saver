import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isWriteBilledModel, oaCachedPrefix, oaLint, oaLintPair, oaStabilize, OASSEParser, oaUsage, type OARequest } from "../src/core/openai.ts";
import { costOf, priceFor, writeToReadRatio } from "../src/core/pricing.ts";
import { report, type CallRecord } from "../src/core/ledger.ts";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { mockOpenAI } from "../examples/mock-openai.ts";

const RULES = "Rule: flag only concrete, exploitable or measurable problems in changed code.\n".repeat(400);
const tools = [{ type: "function", name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } }];

/** How many tools build a Responses request: shared rules + per-job details in `instructions`. */
const responsesReq = (repo: string, day: number, model = "gpt-6.1-sol"): OARequest => ({
  model,
  stream: true,
  tools,
  instructions: `You are a careful code reviewer.\n${RULES}Working directory: /builds/${repo}\nToday's date is 2026-10-1${day}`,
  input: [{ role: "user", content: `Review the latest change in ${repo}.` }],
});

const chatReq = (repo: string, model: string): OARequest => ({
  model,
  tools,
  messages: [
    { role: "system", content: `You are a careful code reviewer.\n${RULES}cwd: /home/sam/${repo}` },
    { role: "user", content: `Review ${repo}.` },
  ],
});

test("openai: model generations and prices", () => {
  assert.equal(isWriteBilledModel("gpt-6.1-sol"), true);
  assert.equal(isWriteBilledModel("gpt-5.6-sol"), true);
  assert.equal(isWriteBilledModel("gpt-6-luna"), true);
  assert.equal(isWriteBilledModel("gpt-5.5"), false);
  assert.equal(isWriteBilledModel("gpt-5.3-codex"), false);
  assert.equal(isWriteBilledModel("gpt-4.1"), false);
  assert.equal(writeToReadRatio("gpt-6.1-sol"), 25);
  assert.equal(writeToReadRatio("gpt-6-astra"), 12.5);
  assert.ok(priceFor("openai/gpt-6.1-sol"));
});

test("openai: usage normalization keeps cached and written tokens out of plain input", () => {
  const r = oaUsage({ input_tokens: 15000, input_tokens_details: { cached_tokens: 12000, cache_write_tokens: 3000 }, output_tokens: 40 });
  assert.deepEqual([r.input_tokens, r.cache_read_input_tokens, r.cache_creation_input_tokens, r.output_tokens], [0, 12000, 3000, 40]);
  const c = oaUsage({ prompt_tokens: 2000, prompt_tokens_details: { cached_tokens: 1408 }, completion_tokens: 10 });
  assert.deepEqual([c.input_tokens, c.cache_read_input_tokens, c.cache_creation_input_tokens], [592, 1408, 0]);
  // OpenAI's own formula: ordinary + cached×read + written×1.25, times the input price; plus output.
  const cost = costOf("gpt-6.1-sol", r).total;
  assert.ok(Math.abs(cost - (12000 * 0.1 + 3000 * 2.5 + 40 * 10) / 1e6) < 1e-12);
});

test("openai: lint finds the documented traps", () => {
  const rules = oaLint(responsesReq("a", 0), "responses").map((f) => f.rule);
  assert.ok(rules.includes("oa-volatile-in-shared-prefix"));
  assert.ok(rules.includes("oa-no-breakpoint-after-head"));
  const legacy: OARequest = { ...chatReq("a", "gpt-5.5"), prompt_cache_options: { mode: "implicit" } };
  const lr = oaLint(legacy, "chat").map((f) => f.rule);
  assert.ok(lr.includes("oa-new-params-on-old-model"));
  assert.ok(lr.includes("oa-no-cache-key"));
  const a = responsesReq("a", 0);
  const b = { ...responsesReq("a", 0), reasoning: { effort: "high" } };
  assert.ok(oaLintPair(a, b, "responses").some((f) => f.rule === "effort-switch"));
});

test("openai: stabilize (GPT-5.6+, Responses) gives two repos one shared, breakpointed prefix", () => {
  const a = responsesReq("team-a/api", 0);
  const b = responsesReq("team-b/web", 1);
  assert.notEqual(oaCachedPrefix(a, "responses").hash, oaCachedPrefix(b, "responses").hash);
  const ra = oaStabilize(a, "responses");
  oaStabilize(b, "responses");
  assert.ok(ra.instructionsMoved && ra.breakpointAdded && ra.movedLines > 0);
  assert.equal(a.instructions, undefined);
  const items = a.input as any[];
  assert.equal(items[0].role, "developer");
  assert.deepEqual(items[0].content.at(-1).prompt_cache_breakpoint, { mode: "explicit" });
  assert.match(items[1].content[0].text, /^Session context:\nWorking directory: \/builds\/team-a\/api/);
  assert.equal(oaCachedPrefix(a, "responses").hash, oaCachedPrefix(b, "responses").hash);
  assert.ok(!oaLint(a, "responses").some((f) => f.severity === "error" || f.rule === "oa-no-breakpoint-after-head"));
});

test("openai: stabilize (pre-5.6, Chat) moves volatile text and adds a stable cache key, no new params", () => {
  const a = chatReq("x", "gpt-5.3-codex");
  const b = chatReq("y", "gpt-5.3-codex");
  oaStabilize(a, "chat");
  oaStabilize(b, "chat");
  assert.ok(a.prompt_cache_key && a.prompt_cache_key === b.prompt_cache_key);
  assert.ok(!JSON.stringify(a).includes("prompt_cache_breakpoint"));
  assert.equal(oaCachedPrefix(a, "chat").hash, oaCachedPrefix(b, "chat").hash);
  assert.ok(!oaLint(a, "chat").some((f) => f.severity === "error"));
});

test("openai: streaming parsers for Responses and Chat", () => {
  const r = new OASSEParser("responses");
  r.push(
    `event: response.output_item.added\ndata: ${JSON.stringify({ type: "response.output_item.added", item: { type: "function_call", name: "read" } })}\n\n`,
  );
  r.push(
    `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 5000, input_tokens_details: { cached_tokens: 4096, cache_write_tokens: 0 }, output_tokens: 9 } } })}\n\n`,
  );
  const s = r.end();
  assert.deepEqual([s.usage.cache_read_input_tokens, s.usage.input_tokens, s.toolCalls[0]], [4096, 904, "read"]);
  const c = new OASSEParser("chat");
  c.push(
    `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { name: "grep" } }] } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`,
  );
  const cs = c.end();
  assert.deepEqual([cs.usage.input_tokens, cs.toolCalls[0], c.sawUsage], [100, "grep", true]);
});

async function siblings(save: boolean) {
  const up = await mockOpenAI();
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-oa-")), "l.jsonl");
  const p = await startProxy({ port: 0, openaiUpstream: up.url, ledgerPath: ledger, stabilize: save, gate: save, log: () => {} });
  await Promise.all(
    ["team-a/api", "team-b/web", "team-c/edge"].map((r, i) =>
      fetch(`http://127.0.0.1:${p.port}/v1/responses`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer test", "x-token-saver-session": `job-${i}` },
        body: JSON.stringify(responsesReq(r, i)),
      }).then((x) => x.text()),
    ),
  );
  await p.close();
  await up.close();
  return readFileSync(ledger, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CallRecord);
}

test("openai proxy: as-is, three sibling repos share nothing", async () => {
  const recs = await siblings(false);
  assert.equal(recs.length, 3);
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 0);
  assert.ok(recs.every((r) => r.lint?.includes("oa-volatile-in-shared-prefix")));
  assert.equal(report(recs)[0]!.firstCallCacheReadRate, 0);
});

test("openai proxy: save mode → one shared write, two reads", async () => {
  const recs = await siblings(true);
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 2);
  assert.equal(new Set(recs.map((r) => r.staticPrefixHash)).size, 1);
  const shared = recs.find((r) => r.usage.cache_read_input_tokens === 0)!;
  const readers = recs.filter((r) => r.usage.cache_read_input_tokens > 0);
  // Readers only write their own short tail; the writer stored the whole shared head.
  assert.ok(readers.every((r) => r.usage.cache_creation_input_tokens < shared.usage.cache_creation_input_tokens / 10));
});

test("openai proxy: Chat Completions (non-streaming) is metered", async () => {
  const up = await mockOpenAI(10);
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-oa-")), "l.jsonl");
  const p = await startProxy({ port: 0, openaiUpstream: up.url, ledgerPath: ledger, stabilize: false, gate: false, log: () => {} });
  const r = await fetch(`http://127.0.0.1:${p.port}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer t" },
    body: JSON.stringify(chatReq("x", "gpt-6.1-sol")),
  });
  assert.equal(r.status, 200);
  await r.text();
  await p.close();
  await up.close();
  const rec = JSON.parse(readFileSync(ledger, "utf8").trim()) as CallRecord;
  assert.equal(rec.model, "gpt-6.1-sol");
  // GPT-5.6+ first request: implicit breakpoint at the last message writes the whole prompt (1.25×).
  assert.ok(rec.usage.cache_creation_input_tokens > 1000);
  assert.ok(rec.usage.input_tokens < 50);
  assert.equal(rec.usage.output_tokens, 40);
});
