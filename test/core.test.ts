import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, priceFor, writeToReadRatio } from "../src/core/pricing.ts";
import { positions, splitStable, stabilizeRequest, staticPrefixHash, type MessagesRequest } from "../src/core/prefix.ts";
import { lintPair, lintRequest } from "../src/core/lint.ts";
import { summarizeSSE } from "../src/core/usage.ts";
import { buildPrewarm } from "../src/core/prewarm.ts";
import { actedOn, changedLines } from "../src/core/quality.ts";
import { PrefixGate } from "../src/core/fanout.ts";
import { AGENT_PROMPT, tools, v1Request } from "./fixtures.ts";

test("pricing: per-model multipliers from the Anthropic table", () => {
  assert.equal(writeToReadRatio("claude-opus-5-5"), 25);
  assert.equal(writeToReadRatio("claude-sonnet-5-5"), 25);
  assert.equal(writeToReadRatio("claude-sonnet-4-6"), 12.5);
  assert.equal(writeToReadRatio("claude-fable-5-1"), 50);
  assert.ok(priceFor("anthropic/claude-sonnet-5-5-20261001"));
  const c = costOf("claude-opus-5-5", {
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_creation_input_tokens: 1_000_000,
    cache_read_input_tokens: 1_000_000,
  });
  assert.deepEqual([c.input, c.output, c.write5m, c.read], [4, 20, 5, 0.2]);
  const longHaiku = costOf("claude-haiku-5-5", { input_tokens: 150_000, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  assert.equal(longHaiku.input, 0.075); // 150k × $0.50/MTok long-prompt tier
  assert.equal(costOf("unknown-model", { input_tokens: 5, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }).priced, false);
});

test("prefix: v1-style requests from two repos never share a cached prefix", () => {
  const a = v1Request("team-a/api", "2026-09-15");
  const b = v1Request("team-b/web", "2026-09-16");
  const bpA = positions(a).find((p) => p.breakpoint)!;
  const bpB = positions(b).find((p) => p.breakpoint)!;
  assert.notEqual(bpA.prefixHash, bpB.prefixHash);
  const rules = lintRequest(a).map((f) => f.rule);
  assert.ok(rules.includes("volatile-before-breakpoint"));
});

test("prefix: stabilizeRequest makes the breakpoint end on shared bytes (Cloudflare's Sept 16 fix)", () => {
  const a = v1Request("team-a/api", "2026-09-15");
  const b = v1Request("team-b/web", "2026-09-16");
  const ra = stabilizeRequest(a);
  stabilizeRequest(b);
  assert.equal(ra.method, "marker");
  const bpA = positions(a).find((p) => p.breakpoint)!;
  const bpB = positions(b).find((p) => p.breakpoint)!;
  assert.equal(bpA.path, "system[0]");
  assert.equal(bpA.prefixHash, bpB.prefixHash);
  assert.ok(!lintRequest(a).some((f) => f.rule === "volatile-before-breakpoint"));
  // Volatile tail still reaches the model, after the breakpoint.
  const sys = a.system as { text: string }[];
  assert.match(sys[1]!.text, /Working directory: \/builds\/team-a\/api/);
});

test("prefix: without a marker, volatile lines move to the tail in order", () => {
  const s = splitStable("Rules A\nToday's date is 2026-10-19\nRules B\ncwd: /home/alice/repo");
  assert.equal(s.method, "volatile-lines");
  assert.equal(s.stable, "Rules A\nRules B");
  assert.equal(s.volatile, "Today's date is 2026-10-19\ncwd: /home/alice/repo");
});

test("lint: minimum length, breakpoint count, TTL order", () => {
  const tiny: MessagesRequest = {
    model: "claude-opus-4-7",
    system: [{ type: "text", text: "short", cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: "hi" }],
  };
  assert.ok(lintRequest(tiny).some((f) => f.rule === "below-minimum"));
  const many: MessagesRequest = {
    model: "claude-sonnet-5-5",
    cache_control: { type: "ephemeral" },
    system: [1, 2, 3, 4].map((i) => ({
      type: "text",
      text: AGENT_PROMPT + i,
      cache_control: { type: "ephemeral" as const, ttl: i === 4 ? ("1h" as const) : undefined },
    })),
    messages: [{ role: "user", content: "x" }],
  };
  const rules = lintRequest(many).map((f) => f.rule);
  assert.ok(rules.includes("too-many-breakpoints"));
  assert.ok(rules.includes("ttl-order"));
});

test("lint: key-order instability, tool edits and model switches across a session", () => {
  const base: MessagesRequest = { model: "claude-sonnet-5-5", tools: tools(), system: AGENT_PROMPT, messages: [{ role: "user", content: "go" }] };
  const reordered = structuredClone(base);
  reordered.tools![0] = { input_schema: base.tools![0]!.input_schema, description: "Read a file", name: "read" };
  assert.equal(lintPair(base, reordered)[0]?.rule, "key-order-instability");
  const edited = structuredClone(base);
  edited.tools![1]!.description = "Search files fast";
  assert.equal(lintPair(base, edited)[0]?.rule, "tools-changed");
  const switched = { ...structuredClone(base), model: "claude-opus-5-5" };
  assert.ok(lintPair(base, switched).some((f) => f.rule === "model-switch"));
});

test("lint: parallel tool_use runs count as one lookback slot", () => {
  const msgs: MessagesRequest["messages"] = [{ role: "user", content: [{ type: "text", text: "start", cache_control: { type: "ephemeral" } }] }];
  msgs.push({ role: "assistant", content: Array.from({ length: 30 }, (_, i) => ({ type: "tool_use", id: `t${i}`, name: "read", input: { path: `f${i}` } })) });
  msgs.push({
    role: "user",
    content: [
      ...Array.from({ length: 30 }, (_, i) => ({ type: "tool_result", tool_use_id: `t${i}`, content: "ok" })),
      { type: "text", text: "next", cache_control: { type: "ephemeral" } },
    ],
  });
  const r: MessagesRequest = { model: "claude-sonnet-5-5", system: AGENT_PROMPT, messages: msgs };
  assert.ok(!lintRequest(r).some((f) => f.rule === "lookback-gap"));
});

test("usage: SSE stream yields final usage, stop reason and tool calls", () => {
  const sse =
    [
      `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: "msg_1", model: "claude-sonnet-5-5", usage: { input_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 20000, output_tokens: 1 } } })}`,
      `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "read", input: {} } })}`,
      `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 87 } })}`,
      `event: message_stop\ndata: {"type":"message_stop"}`,
    ].join("\n\n") + "\n\n";
  const s = summarizeSSE(sse);
  assert.equal(s.usage.cache_read_input_tokens, 20000);
  assert.equal(s.usage.output_tokens, 87);
  assert.equal(s.stopReason, "tool_use");
  assert.deepEqual(s.toolCalls, ["read"]);
});

test("prewarm: zero-output request keeps the shared prefix and drops rejected fields", () => {
  const real: MessagesRequest = { ...v1Request("x", "2026-10-19"), stream: true, output_config: { effort: "medium", format: { type: "json" } } };
  stabilizeRequest(real);
  const pw = buildPrewarm(real);
  assert.equal(pw.max_tokens, 0);
  assert.equal(pw.stream, undefined);
  assert.deepEqual(pw.output_config, { effort: "medium" });
  assert.equal(staticPrefixHash(pw), staticPrefixHash(real));
  assert.ok(!lintRequest(pw).some((f) => f.rule === "prewarm-invalid"));
});

test("quality: acted-on rate with coincidence baseline", () => {
  const diff = [
    "--- a/src/auth.ts",
    "+++ b/src/auth.ts",
    "@@ -40,3 +40,4 @@",
    " const a = 1;",
    "-if (token == null) return;",
    "+if (!token) throw new Error('no token');",
    "+audit(token);",
    " const b = 2;",
  ].join("\n");
  assert.ok(changedLines(diff).get("src/auth.ts")!.has(41));
  const r = actedOn(
    [
      { file: "src/auth.ts", line: 41 },
      { file: "src/db.ts", line: 10 },
    ],
    diff,
  );
  assert.equal(r.actedOn, 1);
  assert.equal(r.rate, 0.5);
  assert.equal(r.baselineRate, 0);
});

test("fanout: siblings wait until the writer starts streaming", async () => {
  const g = new PrefixGate(5_000);
  assert.equal(await g.acquire("k"), "writer");
  const t0 = Date.now();
  const reader = g.acquire("k");
  setTimeout(() => g.started("k"), 120);
  assert.equal(await reader, "reader");
  assert.ok(Date.now() - t0 >= 100);
});
