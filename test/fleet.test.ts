import { test } from "node:test";
import assert from "node:assert/strict";
import { report, formatReport, type CallRecord } from "../src/core/ledger.ts";
import { analyze, assignArm, type Experiment, type SessionOutcome } from "../src/core/experiment.ts";

const u = (input: number, write: number, read: number, output: number) => ({
  input_tokens: input,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
  output_tokens: output,
});

function call(p: Partial<CallRecord> & Pick<CallRecord, "sessionId" | "seq" | "ts">): CallRecord {
  return {
    agent: "code-quality",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    staticPrefixTokens: 20_000,
    usage: u(50, 0, 20_000, 300),
    toolCalls: [],
    ...p,
  };
}

test("report: first-call reads, fan-out collisions, avoidable writes, hygiene", () => {
  const recs: CallRecord[] = [];
  // Three parallel siblings at t=0: s0 writes, s1/s2 also write before s0 streams (collisions).
  recs.push(call({ sessionId: "s0", seq: 0, ts: 0, ttfbMs: 3000, usage: u(50, 20_000, 0, 300) }));
  recs.push(call({ sessionId: "s1", seq: 0, ts: 100, ttfbMs: 3000, usage: u(50, 20_000, 0, 300) }));
  recs.push(call({ sessionId: "s2", seq: 0, ts: 200, ttfbMs: 3000, usage: u(50, 20_000, 0, 300) }));
  // s3 starts 60s later, after s0's entry is readable, but still writes: avoidable.
  recs.push(call({ sessionId: "s3", seq: 0, ts: 60_000, usage: u(50, 20_000, 0, 300) }));
  // s4 reads correctly; then makes serial reads, a rejected tool call, and a trailing call.
  recs.push(call({ sessionId: "s4", seq: 0, ts: 90_000 }));
  recs.push(call({ sessionId: "s4", seq: 1, ts: 91_000, toolCalls: ["read"] }));
  recs.push(call({ sessionId: "s4", seq: 2, ts: 92_000, toolCalls: ["post_review"], rejectedTools: ["post_review"] }));
  recs.push(call({ sessionId: "s4", seq: 3, ts: 93_000 }));
  const [r] = report(recs, { finalTools: ["post_review"] });
  assert.ok(r);
  assert.equal(r.sessions, 5);
  assert.equal(r.firstCallCacheReadRate, 0.2);
  assert.equal(r.distinctFirstPrefixes, 1);
  assert.equal(r.fanoutCollisions, 2);
  // 20k tokens × ($2.50 − $0.10)/MTok on Sonnet 5.5 = $0.048 per wasted write.
  assert.ok(Math.abs(r.fanoutWasteUSD - 0.096) < 1e-9);
  assert.ok(Math.abs(r.avoidableWriteUSD - 0.048) < 1e-9);
  assert.equal(r.rejectedToolCalls, 1);
  assert.equal(r.trailingCalls, 1);
  const text = formatReport([r]);
  assert.match(text, /gate fan-out/);
  assert.match(text, /remove these tools/);
  assert.match(text, /stop the session/);
});

const exp: Experiment = {
  id: "cq-2026-10",
  agent: "code-quality",
  control: "sonnet-high",
  arms: [
    { id: "sonnet-high", model: "anthropic/claude-sonnet-5-5", effort: "high" },
    { id: "sonnet-medium", model: "anthropic/claude-sonnet-5-5", effort: "medium" },
  ],
  qualityMetric: "actedOn",
  nonInferiorityMargin: 0.1,
  minSessionsPerArm: 50,
};

test("experiment: assignment is sticky per session and close to the weights", () => {
  assert.equal(assignArm(exp, "job-123").id, assignArm(exp, "job-123").id);
  let medium = 0;
  for (let i = 0; i < 4000; i++) if (assignArm(exp, `job-${i}`).id === "sonnet-medium") medium++;
  assert.ok(medium > 1850 && medium < 2150, `got ${medium}`);
});

function synth(n: number, costs: Record<string, number>, quality: Record<string, number>): SessionOutcome[] {
  const out: SessionOutcome[] = [];
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const arm = assignArm(exp, `job-${i}`).id;
    out.push({ sessionKey: `job-${i}`, arm, costUSD: costs[arm]! * (0.6 + 0.8 * rnd()), metrics: { actedOn: rnd() < quality[arm]! ? 1 : 0 } });
  }
  return out;
}

test("experiment: cheaper arm with equal outcomes is promoted", () => {
  const rs = analyze(exp, synth(1200, { "sonnet-high": 0.12, "sonnet-medium": 0.07 }, { "sonnet-high": 0.6, "sonnet-medium": 0.6 }));
  assert.equal(rs.find((r) => r.arm === "sonnet-medium")!.decision, "promote");
});

test("experiment: cheaper arm that loses outcomes is rejected (Cloudflare's medium-effort finding)", () => {
  const rs = analyze(exp, synth(1200, { "sonnet-high": 0.12, "sonnet-medium": 0.07 }, { "sonnet-high": 0.6, "sonnet-medium": 0.15 }));
  assert.equal(rs.find((r) => r.arm === "sonnet-medium")!.decision, "reject");
});

test("experiment: too few sessions means keep running", () => {
  const rs = analyze(exp, synth(40, { "sonnet-high": 0.12, "sonnet-medium": 0.07 }, { "sonnet-high": 0.6, "sonnet-medium": 0.6 }));
  assert.equal(rs.find((r) => r.arm === "sonnet-medium")!.decision, "continue");
});
