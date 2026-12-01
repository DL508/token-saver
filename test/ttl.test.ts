import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyWrites, keepWarmSchedule, prefixStats, recommend, type TtlCall } from "../src/core/ttl.ts";
import { contextFindings, sessionContextStats, type CtxCall } from "../src/core/context.ts";
import { report, formatCacheStrategy, type CallRecord } from "../src/core/ledger.ts";

const u = (input: number, write: number, read: number, output = 50) => ({
  input_tokens: input,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
  output_tokens: output,
});
const W = u(10, 20000, 0); // a write of a 20k prefix
const R = u(10, 0, 20000); // a read of it
const MIN = 60_000,
  HOUR = 3_600_000;

function call(ts: number, over: Partial<TtlCall> = {}): TtlCall {
  return { ts, sessionId: "s", agent: "reviewer", model: "claude-sonnet-5-5", staticPrefixHash: "P", staticPrefixTokens: 20000, seq: 0, usage: W, ...over };
}

test("ttl: classify fresh / fanout / ttl-rewarm / long-gap-fresh", () => {
  const calls: TtlCall[] = [
    call(0), // fresh
    call(5_000, { usage: W }), // 5s later, still writing → fanout
    call(10 * MIN, { usage: W }), // 10 min later, prefix expired (5m TTL) → ttl-rewarm
    call(10 * MIN + 30_000, { usage: R }), // read keeps it warm
    call(2 * HOUR, { usage: W }), // 2h later → fresh again
  ];
  const cls = classifyWrites(calls).map((c) => c.cls);
  assert.deepEqual(cls, ["fresh", "fanout", "ttl-rewarm", "fresh"]);
  const rewarm = classifyWrites(calls).find((c) => c.cls === "ttl-rewarm")!;
  // 20k tokens × ($2.50 − $0.10)/MTok on Sonnet 5.5 = $0.048 of avoidable write.
  assert.ok(Math.abs(rewarm.wasteUSD - 0.048) < 1e-9);
});

test("ttl: 1h recommended when re-warm waste beats the extra first-write cost", () => {
  // Same prefix written, then re-warmed three times at ~15-minute gaps.
  const calls = [call(0), call(15 * MIN), call(30 * MIN), call(45 * MIN)].map((c) => ({ ...c, sessionId: `${c.ts}` }));
  const [r] = recommend(calls);
  assert.ok(r);
  assert.equal(r!.action, "use-1h-ttl");
  // 3 re-warms × $0.048 = $0.144 saved, minus one extra 0.75× write (20k × ($4−$2.5)/M = $0.03).
  assert.ok(Math.abs(r!.savingUSD - (0.144 - 0.03)) < 1e-6);
});

test("ttl: keep-warm recommended when 1h is unavailable (OpenAI)", () => {
  // 45-minute gaps genuinely exceed OpenAI's 30-minute TTL (15-minute gaps would still be warm: warm-misses)
  const calls = [0, 45 * MIN, 90 * MIN].map((ts) => call(ts, { model: "gpt-6.1-sol", ttl: "30m", sessionId: `${ts}` }));
  const [r] = recommend(calls);
  assert.ok(r);
  assert.equal(r!.action, "keep-warm");
  assert.ok(r!.savingUSD > 0);
});

test("ttl: no recommendation when the prefix never expires between uses", () => {
  const calls = [call(0), call(MIN, { usage: R }), call(2 * MIN, { usage: R })];
  assert.equal(
    recommend(calls).every((r) => r.action === "none"),
    true,
  );
  assert.equal(prefixStats(calls)[0]!.rewarms, 0);
});

test("ttl: keep-warm schedule covers an active window at TTL-sized gaps", () => {
  const pings = keepWarmSchedule(0, 20 * MIN, "5m");
  assert.equal(pings[0]!.reason, "pre-session");
  assert.ok(pings.length >= 4 && pings.length <= 6);
  for (let i = 2; i < pings.length; i++) assert.ok(pings[i]!.atMs - pings[i - 1]!.atMs <= 5 * MIN);
});

test("context: growth overhead and compaction re-warm are measured", () => {
  const grow = (seq: number, read: number): CtxCall => ({
    ts: seq * 1000,
    sessionId: "g",
    model: "claude-opus-5-5",
    staticPrefixHash: "P",
    seq,
    usage: u(10, seq === 0 ? 20000 : 0, read),
  });
  // Context climbs 20k → 120k over six turns.
  const session = [0, 1, 2, 3, 4, 5].map((i) => grow(i, 10000 + i * 40000));
  const [s] = sessionContextStats(session);
  assert.ok(s);
  assert.equal(s.turns, 6);
  assert.ok(s.lastPromptTokens > s.firstPromptTokens * 3);
  assert.ok(s.growthReadOverheadUSD > 0);
  assert.ok(contextFindings(session, { growthUSD: 0.001 }).some((f) => f.kind === "context-growth"));

  // Two genuine compactions: grow, shrink (A→B), grow, shrink (B→C).
  const comp: CtxCall[] = [
    { ts: 0, sessionId: "c", model: "claude-sonnet-5-5", staticPrefixHash: "A", seq: 0, usage: u(10, 60000, 0) },
    { ts: 1, sessionId: "c", model: "claude-sonnet-5-5", staticPrefixHash: "A", seq: 1, usage: u(10, 0, 60000) },
    { ts: 2, sessionId: "c", model: "claude-sonnet-5-5", staticPrefixHash: "B", seq: 2, usage: u(10, 15000, 0) }, // compaction: A→B, 15k < 60k
    { ts: 3, sessionId: "c", model: "claude-sonnet-5-5", staticPrefixHash: "B", seq: 3, usage: u(10, 0, 60000) }, // grows back to 60k on B
    { ts: 4, sessionId: "c", model: "claude-sonnet-5-5", staticPrefixHash: "C", seq: 4, usage: u(10, 15000, 0) }, // compaction: B→C, 15k < 60k
  ];
  const [cs] = sessionContextStats(comp);
  assert.equal(cs!.compactions, 2);
  assert.ok(cs!.compactionRewarmUSD > 0);
});

test("ledger: report surfaces TTL re-warm per agent and formatCacheStrategy prints actions", () => {
  const rec = (ts: number, sid: string, usage: CallRecord["usage"]): CallRecord => ({
    ts,
    sessionId: sid,
    agent: "code-quality",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    staticPrefixTokens: 20000,
    seq: 0,
    usage,
    toolCalls: [],
  });
  const records = [rec(0, "a", W), rec(15 * MIN, "b", W), rec(30 * MIN, "c", W)];
  const [r] = report(records);
  assert.equal(r!.ttlRewarms, 2);
  assert.ok(r!.ttlRewarmUSD > 0);
  const text = formatCacheStrategy(records);
  assert.match(text, /1-hour TTL/);
});
