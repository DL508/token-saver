/**
 * What do first-call cache strategies cost? A discrete-event model priced from the published
 * Anthropic table (not measured traffic). Jobs arrive at random; each job fans out to 3 sibling
 * reviewers whose first request shares a 20k-token tools+system prefix (Cloudflare's 11k–21k range).
 *   v1:          prefix includes cwd/date → no sharing; every sibling writes.
 *   stabilized:  prefix shared across repos; siblings start together, so on a cold cache all write.
 *   + gate:      first sibling writes, the other two wait for its stream and read.
 * Usage: npx tsx examples/simulate.ts
 */
import { priceFor } from "../src/core/pricing.ts";

const PREFIX = 20_000,
  SIBLINGS = 3,
  TTL = 300,
  TTFB = 4,
  JOBS = 20_000;

function simulate(model: string, meanGapSec: number, mode: "v1" | "stabilized" | "gated", seed = 42) {
  const p = priceFor(model)!;
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let t = 0,
    warmUntil = -Infinity,
    readableAt = Infinity,
    cost = 0,
    writes = 0,
    reads = 0;
  for (let j = 0; j < JOBS; j++) {
    t += -Math.log(1 - rnd()) * meanGapSec;
    for (let k = 0; k < SIBLINGS; k++) {
      const start = t + (mode === "gated" && k > 0 ? Math.min(TTFB, 20) : 0);
      const hit = mode !== "v1" && start >= readableAt && start <= warmUntil;
      if (hit) {
        reads++;
        cost += (PREFIX * p.read) / 1e6;
      } else {
        writes++;
        cost += (PREFIX * p.write5m) / 1e6;
        if (mode !== "v1" && !(start >= readableAt && start <= warmUntil)) readableAt = Math.min(start + TTFB, start <= warmUntil ? readableAt : start + TTFB);
      }
      if (mode !== "v1") warmUntil = Math.max(warmUntil, start + TTL);
    }
  }
  return { costPer1kJobs: (cost / JOBS) * 1000, writeShare: writes / (writes + reads) };
}

for (const model of ["claude-sonnet-5-5", "claude-opus-5-5"]) {
  for (const gap of [60, 600]) {
    const row = (["v1", "stabilized", "gated"] as const).map((m) => [m, simulate(model, gap, m)] as const);
    const base = row[0]![1].costPer1kJobs;
    console.log(`${model}, one job every ${gap / 60} min on average:`);
    for (const [m, r] of row)
      console.log(
        `  ${m.padEnd(11)} $${r.costPer1kJobs.toFixed(2).padStart(7)} per 1k jobs (first-call prefix only) · writes ${(r.writeShare * 100).toFixed(0)}% · ${(100 - (r.costPer1kJobs / base) * 100).toFixed(0)}% below v1`,
      );
  }
}
