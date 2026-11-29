/**
 * npm run tokenizer:accuracy — how accurate are Token-Saver's token estimates?
 * Compares characters÷4 and Token-Saver's heuristic against a real BPE tokenizer (o200k_base, via the
 * gpt-tokenizer dev dependency) on two corpora: the one the heuristic was tuned on, and a held-out
 * one in styles it never saw. The held-out number is the honest one.
 */
import { countTokens as o200k } from "gpt-tokenizer/encoding/o200k_base";
import { CORPUS } from "../test/fixtures/token-corpus.ts";
import { HOLDOUT } from "../test/fixtures/token-holdout.ts";
import { chars4Tokens, heuristicTokens } from "../src/core/tokenize.ts";

const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(0)}%`;
for (const [label, set] of [
  ["TUNING corpus", CORPUS],
  ["HELD-OUT corpus (never tuned on)", HOLDOUT],
] as const) {
  console.log(`\n${label}`);
  console.log(`  ${"sample".padEnd(22)} ${"o200k".padStart(6)} ${"heuristic".padStart(10)} ${"chars÷4".padStart(9)}`);
  let eh = 0;
  let ec = 0;
  for (const s of set) {
    const t = o200k(s.text);
    const h = heuristicTokens(s.text);
    const c = chars4Tokens(s.text);
    eh += Math.abs(h - t) / t;
    ec += Math.abs(c - t) / t;
    console.log(`  ${s.name.padEnd(22)} ${String(t).padStart(6)} ${pct((h - t) / t).padStart(10)} ${pct((c - t) / t).padStart(9)}`);
  }
  console.log(`  mean absolute error:   heuristic ${((eh / set.length) * 100).toFixed(1)}%   chars÷4 ${((ec / set.length) * 100).toFixed(1)}%`);
}
console.log("\no200k is OpenAI's tokenizer. Claude and Gemini tokenize differently; `token-saver calibrate` and");
console.log("`token-saver tokens --exact` correct for that per model using the provider's own counts.\n");
