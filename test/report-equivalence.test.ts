/**
 * The 0.10.0 report() rewrite (bounded backward scans instead of scanning every earlier session) must
 * give the SAME answers as the old O(n²) logic. The old logic is kept here verbatim as a reference and
 * compared on randomized ledgers. Ties (identical timestamps) are excluded from the equivalence check
 * because the old logic double-counted them; that fix is asserted separately below.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { report, type CallRecord } from "../src/core/ledger.ts";
import { priceFor } from "../src/core/pricing.ts";
import { sampleLedger } from "../examples/dashboard-sample.ts";

function writeWaste(r: CallRecord): number {
  const t = priceFor(r.model);
  if (!t) return 0;
  const tokens = Math.min(r.usage.cache_creation_input_tokens, r.staticPrefixTokens ?? r.usage.cache_creation_input_tokens);
  return (tokens * (t.write5m - t.read)) / 1_000_000;
}

/** The pre-1.0 avoidable-write and fan-out computation, verbatim in logic. */
function reference(records: CallRecord[], fanoutWindow = 20_000) {
  const TTL = 5 * 60_000;
  const firsts = records.filter((r) => r.seq === 0).sort((a, b) => a.ts - b.ts);
  const out = new Map<string, { avoidable: number; collisions: number; fanWaste: number }>();
  for (const agent of new Set(records.map((r) => r.agent))) {
    let avoidable = 0;
    for (const first of firsts.filter((f) => f.agent === agent)) {
      if (first.usage.cache_read_input_tokens > 0 || first.usage.cache_creation_input_tokens <= 0) continue;
      const earlier = firsts.find(
        (o) =>
          o !== first && o.staticPrefixHash === first.staticPrefixHash && o.model === first.model && first.ts - o.ts > (o.ttfbMs ?? 0) && first.ts - o.ts < TTL,
      );
      if (earlier) avoidable += writeWaste(first);
    }
    let collisions = 0;
    let fanWaste = 0;
    for (const f of firsts.filter((x) => x.agent === agent)) {
      const g = firsts.filter((o) => o.model === f.model && o.staticPrefixHash === f.staticPrefixHash);
      const writer = g.find((o) => o !== f && o.ts <= f.ts && f.ts - o.ts < fanoutWindow && f.ts - o.ts <= (o.ttfbMs ?? fanoutWindow));
      if (writer && f.usage.cache_read_input_tokens === 0 && f.usage.cache_creation_input_tokens > 0) {
        collisions += 1;
        fanWaste += writeWaste(f);
      }
    }
    out.set(agent, { avoidable, collisions, fanWaste });
  }
  return out;
}

function randomLedger(seed: number, n: number): CallRecord[] {
  let s = seed;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const used = new Set<number>();
  const out: CallRecord[] = [];
  for (let i = 0; i < n; i++) {
    let ts: number;
    do
      ts = Math.floor(rnd() * 3_600_000); // one hour, so many calls fall inside TTL and fan-out windows
    while (used.has(ts)); // unique timestamps: ties are tested separately
    used.add(ts);
    const wrote = rnd() < 0.6;
    out.push({
      ts,
      sessionId: `s${i}`,
      agent: ["a", "b", "c"][Math.floor(rnd() * 3)]!,
      model: rnd() < 0.7 ? "claude-sonnet-5-5" : "gpt-6.1-sol",
      staticPrefixHash: ["P1", "P2", "P3", "P4"][Math.floor(rnd() * 4)]!,
      staticPrefixTokens: 5000 + Math.floor(rnd() * 20000),
      seq: rnd() < 0.8 ? 0 : 1,
      usage: { input_tokens: 10, cache_creation_input_tokens: wrote ? 9000 : 0, cache_read_input_tokens: wrote ? 0 : 9000, output_tokens: 50 },
      toolCalls: [],
      ...(rnd() < 0.7 ? { ttfbMs: Math.floor(rnd() * 30_000) } : {}),
    });
  }
  return out;
}

test("report(): identical avoidable-write and fan-out results to the old O(n²) logic on 200 random ledgers", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rs = randomLedger(seed, 60 + (seed % 7) * 25);
    const ref = reference(rs);
    for (const a of report(rs)) {
      const r = ref.get(a.agent)!;
      assert.ok(Math.abs(a.avoidableWriteUSD - r.avoidable) < 1e-12, `seed ${seed} ${a.agent}: avoidable ${a.avoidableWriteUSD} vs ${r.avoidable}`);
      assert.equal(a.fanoutCollisions, r.collisions, `seed ${seed} ${a.agent}: collisions`);
      assert.ok(Math.abs(a.fanoutWasteUSD - r.fanWaste) < 1e-12, `seed ${seed} ${a.agent}: fan-out waste`);
    }
  }
});

test("report(): two siblings with the same timestamp count as ONE collision, not two", () => {
  const sib = (id: string): CallRecord => ({
    ts: 1000,
    sessionId: id,
    agent: "a",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    staticPrefixTokens: 20000,
    seq: 0,
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 20000, cache_read_input_tokens: 0 },
    toolCalls: [],
    ttfbMs: 3000,
  });
  const [r] = report([sib("x"), sib("y")]);
  assert.equal(r!.fanoutCollisions, 1, "the first is the writer; only the second collided");
  assert.equal(reference([sib("x"), sib("y")]).get("a")!.collisions, 2, "the old logic counted both (the bug this fixes)");
});

test("report(): 100,000 calls in well under a few seconds (was quadratic)", () => {
  const base = sampleLedger();
  const big: CallRecord[] = [];
  for (let i = 0; big.length < 100_000; i++) for (const r of base) big.push({ ...r, ts: r.ts + i * 7 * 86_400_000, sessionId: `${r.sessionId}-${i}` });
  big.length = 100_000;
  const t = performance.now();
  const out = report(big);
  const ms = performance.now() - t;
  assert.ok(ms < 3000, `took ${ms.toFixed(0)}ms`);
  assert.equal(
    out.reduce((s, a) => s + a.calls, 0),
    100_000,
  );
});
