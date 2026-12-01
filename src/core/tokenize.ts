/**
 * Token counting for Token-Saver's thresholds and estimates.
 *
 * Actual cost always comes from the provider's usage fields; token *estimates* are used only where
 * Token-Saver must judge a prompt before the provider answers: minimum-cacheable-length checks, prefix
 * sizes, and avoidable-write dollar estimates. The old estimate (characters ÷ 4) was off by ~29% on
 * average against a real BPE tokenizer, and wrong in both directions: it overcounted English prose and
 * badly undercounted IDs, numbers, hex, and CJK text. This module offers three tiers:
 *
 *   1. "heuristic" (default, zero dependencies) — mirrors how BPE tokenizers work: split text the way
 *      the o200k pre-tokenizer does (words, 1–3 digit groups, punctuation runs, whitespace), then cost
 *      each piece. Measured against o200k_base on a held-out corpus in the test suite.
 *   2. Calibration — providers tokenize differently (Claude's tokenizer is not o200k). Token-Saver learns a
 *      per-model correction factor from the provider's own usage numbers in the ledger
 *      (`token-saver calibrate`), so estimates converge on the provider's real counts with no network calls.
 *   3. Exact — `token-saver tokens --exact` asks the provider's free count-tokens endpoint.
 *
 * "chars4" remains available (TOKEN_SAVER_TOKENIZER=chars4) for comparison or backward compatibility.
 */
import { existsSync, readFileSync } from "node:fs";
import { normalizeModelId } from "./pricing.ts";

export type TokenizerKind = "heuristic" | "chars4";

/** o200k-style pre-tokenizer: same piece boundaries a GPT-4o-family BPE starts from. */
const PRE =
  /[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?:'s|'t|'re|'ve|'m|'ll|'d)?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?:'s|'t|'re|'ve|'m|'ll|'d)?|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;

/** Scripts where BPE vocabularies hold few whole words, so tokens track characters. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_G = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const LETTERS = /\p{L}/u;

/**
 * Tuned by grid search against o200k_base on the TRAINING corpus only (test/fixtures/token-corpus.ts),
 * then judged on a HELD-OUT corpus of styles it never saw (test/fixtures/token-holdout.ts):
 *   mean absolute error  — chars/4: 30.6% held-out · heuristic: 6.0% held-out (3.1% train)
 *   worst held-out piece — chars/4: -66% (Japanese) · heuristic: -13% (German prose)
 * The test suite re-measures this on every run, so a regression fails CI.
 */
export const HEURISTIC_PARAMS = {
  /** Letters a single word-token covers before BPE splits it. */
  wordChars: 11,
  /** Characters per additional sub-word token beyond that. */
  subwordChars: 2.5,
  /** CJK tokens per character. */
  cjkPerChar: 0.7,
  /** Punctuation characters per token inside a punctuation run. */
  punctChars: 3,
};

function pieceTokens(piece: string): number {
  const p = HEURISTIC_PARAMS;
  if (CJK.test(piece)) {
    const cjk = piece.match(CJK_G)?.length ?? 0;
    const rest = piece.length - cjk;
    return Math.max(1, Math.round(cjk * p.cjkPerChar + rest / 4));
  }
  if (LETTERS.test(piece)) {
    // A word with at most one leading space/punctuation character attached (" the", "(foo").
    const letters = piece.replace(/^[^\p{L}]/u, "").length;
    if (letters <= p.wordChars) return 1;
    return 1 + Math.ceil((letters - p.wordChars) / p.subwordChars);
  }
  if (/^\p{N}+$/u.test(piece)) return 1; // the pre-tokenizer already caps number groups at 3 digits
  if (/^\s+$/u.test(piece)) return 1;
  // Punctuation / symbol run, possibly with a leading space and trailing newline or slash.
  const core = piece.replace(/^ /, "").replace(/[\r\n/]+$/, "");
  return Math.max(1, Math.ceil(core.length / p.punctChars));
}

/** BPE-shaped estimate with no dependencies. */
export function heuristicTokens(text: string): number {
  if (!text) return 0;
  let n = 0;
  for (const m of text.matchAll(PRE)) n += pieceTokens(m[0]);
  return n;
}

export function chars4Tokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ---- configuration and per-model calibration --------------------------------------------------

let kind: TokenizerKind = process.env.TOKEN_SAVER_TOKENIZER === "chars4" ? "chars4" : "heuristic";
let calibration: Record<string, number> = loadCalibrationFile(process.env.TOKEN_SAVER_CALIBRATION ?? "token-saver-calibration.json");

export function setTokenizer(k: TokenizerKind): void {
  kind = k;
}
export function getTokenizer(): TokenizerKind {
  return kind;
}
/** Per-model multipliers (provider tokens ÷ estimated tokens), as produced by `token-saver calibrate`. */
export function setCalibration(c: Record<string, number>): void {
  calibration = { ...c };
}
export function getCalibration(): Record<string, number> {
  return { ...calibration };
}

function loadCalibrationFile(path: string): Record<string, number> {
  try {
    if (!existsSync(path)) return {};
    const raw = JSON.parse(readFileSync(path, "utf8")) as { factors?: Record<string, number> };
    const out: Record<string, number> = {};
    for (const [m, f] of Object.entries(raw.factors ?? {})) if (typeof f === "number" && f >= 0.5 && f <= 2.5) out[m] = f;
    return out;
  } catch {
    return {};
  }
}

/** Calibration keys use the same normalizer as the price table. */
export function calibrationKey(model: string): string {
  return normalizeModelId(model);
}

/** Estimated tokens for a piece of text, for the configured tokenizer and (optionally) a model. */
export function countTokens(text: string, model?: string): number {
  const base = kind === "chars4" ? chars4Tokens(text) : heuristicTokens(text);
  const f = model ? calibration[calibrationKey(model)] : undefined;
  return f ? Math.max(0, Math.round(base * f)) : base;
}

/**
 * Tokens for one prompt block. Text blocks are counted on their text (JSON escaping like \n would
 * otherwise inflate them) plus a small per-block framing overhead; structured blocks (tools, tool
 * calls, images-as-JSON) are counted on their serialized form.
 */
export function blockTokens(raw: string, text: string | undefined, model?: string): number {
  if (typeof text === "string") return countTokens(text, model) + 3;
  return countTokens(raw, model);
}

// ---- learning calibration from the ledger ------------------------------------------------------

export interface CalibrationSample {
  model: string;
  /** Token-Saver's estimate of the shared prefix (CallRecord.staticPrefixTokens). */
  estimated: number;
  /** What the provider reported reading from cache for that prefix. */
  actual: number;
}

export interface CalibrationResult {
  factors: Record<string, number>;
  detail: { model: string; samples: number; factor: number; spread: [number, number] }[];
}

/**
 * Learn per-model factors from first-call cache reads: on a session's first call that reads from
 * cache, the provider's cache-read token count is the true size of the shared prefix Token-Saver estimated.
 * Uses the median ratio (robust to outliers), discards implausible ratios, and needs at least
 * `minSamples` per model before trusting a factor.
 */
export function learnCalibration(samples: CalibrationSample[], minSamples = 5): CalibrationResult {
  const by = new Map<string, number[]>();
  for (const s of samples) {
    if (s.estimated < 256 || s.actual <= 0) continue;
    const r = s.actual / s.estimated;
    if (r < 0.5 || r > 2.5) continue;
    const k = calibrationKey(s.model);
    let a = by.get(k);
    if (!a) by.set(k, (a = []));
    a.push(r);
  }
  const factors: Record<string, number> = {};
  const detail: CalibrationResult["detail"] = [];
  for (const [model, rs] of by) {
    if (rs.length < minSamples) continue;
    const sorted = [...rs].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    const factor = Math.round(median * 1000) / 1000;
    factors[model] = factor;
    detail.push({ model, samples: rs.length, factor, spread: [sorted[0]!, sorted[sorted.length - 1]!] });
  }
  return { factors, detail };
}
