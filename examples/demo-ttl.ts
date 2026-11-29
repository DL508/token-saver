/**
 * npm run demo:ttl — the TTL strategy from "The Cache Is Load-Bearing", priced with no API key.
 * A long-horizon reviewer reuses one 40k-token prefix every ~12 minutes for an hour. On a 5-minute
 * TTL the prefix expires between uses and is re-warmed each time (a full 1.25x write); on a 1-hour
 * TTL it is written once and read thereafter. Priced at Claude Sonnet 5.5 list rates.
 */
import { costOf } from "../src/core/pricing.ts";
import { classifyWrites, recommend, type TtlCall } from "../src/core/ttl.ts";

const PREFIX = 40_000,
  MODEL = "claude-sonnet-5-5";
const uses = [0, 12, 24, 36, 48, 60].map((m) => m * 60_000); // one reuse every 12 minutes

function run(ttl: "5m" | "1h"): { usd: number; writes: number; reads: number } {
  const calls: TtlCall[] = uses.map((ts, i) => {
    // 5m TTL: every gap > 5 min expires, so every call writes. 1h TTL: first writes, rest read.
    const expired = ttl === "5m" || i === 0;
    const usage = expired
      ? { input_tokens: 10, cache_creation_input_tokens: PREFIX, cache_read_input_tokens: 0, output_tokens: 200 }
      : { input_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: PREFIX, output_tokens: 200 };
    return { ts, sessionId: `turn-${i}`, agent: "reviewer", model: MODEL, staticPrefixHash: "P", staticPrefixTokens: PREFIX, seq: 0, usage, ttl };
  });
  return {
    usd: calls.reduce((s, c) => s + costOf(c.model, c.usage).total, 0),
    writes: calls.filter((c) => c.usage.cache_creation_input_tokens > 0).length,
    reads: calls.filter((c) => c.usage.cache_read_input_tokens > 0).length,
  };
}

const fiveMin = run("5m");
const oneHour = run("1h");
console.log("\nOne prefix reused every ~12 minutes for an hour (6 uses), Claude Sonnet 5.5 list prices:\n");
const line = (label: string, r: ReturnType<typeof run>) => `  ${label}  ${r.writes} writes · ${r.reads} reads · $${r.usd.toFixed(4)}`;
console.log(line("5-minute TTL (default):", fiveMin));
console.log(line("1-hour TTL:            ", oneHour));
console.log(`\n  A 1-hour TTL cut the cost of this prefix by ${((1 - oneHour.usd / fiveMin.usd) * 100).toFixed(0)}%.`);

// Token-Saver's recommender, run on the 5-minute ledger, should reach the same conclusion.
const fiveMinCalls: TtlCall[] = uses.map((ts, i) => ({
  ts,
  sessionId: `turn-${i}`,
  agent: "reviewer",
  model: MODEL,
  staticPrefixHash: "P",
  staticPrefixTokens: PREFIX,
  seq: 0,
  usage: { input_tokens: 10, cache_creation_input_tokens: PREFIX, cache_read_input_tokens: 0, output_tokens: 200 },
  ttl: "5m",
}));
const rewarms = classifyWrites(fiveMinCalls).filter((c) => c.cls === "ttl-rewarm").length;
const [rec] = recommend(fiveMinCalls);
console.log(`\n  Token-Saver saw ${rewarms} TTL re-warms and recommends: ${rec?.action} (est. saving $${rec?.savingUSD.toFixed(4)}).\n`);
if (!(oneHour.usd < fiveMin.usd)) process.exitCode = 1;
