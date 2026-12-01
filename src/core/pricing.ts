/**
 * Claude price table, USD per million tokens, as published on the Anthropic
 * prompt-caching page (fetched 2026-10-19). Keep this table data-only so it can
 * be refreshed without code changes; `TOKEN_SAVER_PRICES` (JSON) overrides it.
 */
export interface PriceRow {
  input: number;
  output: number;
  write5m: number;
  write1h: number;
  read: number;
  /** Minimum cacheable prefix in tokens on the Claude API. */
  minCacheable: number;
}

export interface PriceTier extends PriceRow {
  /** Prompts above this many tokens use `long` pricing (prompt length includes cache reads/writes). */
  longAbove?: number;
  long?: Omit<PriceRow, "minCacheable">;
}

const row = (input: number, output: number, write5m: number, write1h: number, read: number, minCacheable: number): PriceTier => ({
  input,
  output,
  write5m,
  write1h,
  read,
  minCacheable,
});

export const PRICES: Record<string, PriceTier> = {
  "claude-fable-5-1": row(10, 50, 12.5, 20, 0.25, 512),
  "claude-mythos-5-1": row(10, 50, 12.5, 20, 0.25, 512),
  "claude-opus-5-5": row(4, 20, 5, 8, 0.2, 512),
  "claude-sonnet-5-5": row(2, 10, 2.5, 4, 0.1, 512),
  "claude-haiku-5-5": {
    ...row(0.1, 0.5, 0.125, 0.2, 0.01, 512),
    longAbove: 100_000,
    long: { input: 0.5, output: 2.5, write5m: 0.625, write1h: 1, read: 0.05 },
  },
  "claude-fable-5": row(10, 50, 12.5, 20, 1, 512),
  "claude-mythos-5": row(10, 50, 12.5, 20, 1, 512),
  "claude-opus-5": row(5, 25, 6.25, 10, 0.5, 512),
  "claude-sonnet-5": row(2, 10, 2.5, 4, 0.2, 1024),
  "claude-opus-4-8": row(5, 25, 6.25, 10, 0.5, 1024),
  "claude-opus-4-7": row(5, 25, 6.25, 10, 0.5, 2048),
  "claude-opus-4-6": row(5, 25, 6.25, 10, 0.5, 4096),
  "claude-opus-4-5": row(5, 25, 6.25, 10, 0.5, 4096),
  "claude-sonnet-4-6": row(3, 15, 3.75, 6, 0.3, 1024),
  "claude-sonnet-4-5": row(3, 15, 3.75, 6, 0.3, 1024),
  "claude-haiku-4-5": row(1, 5, 1.25, 2, 0.1, 4096),

  // OpenAI, standard tier, short context, from developers.openai.com/api/docs/pricing (2026-10-19).
  // Ids are stored normalized (dots → dashes). Models before GPT-5.6 have no cache-write charge,
  // so write5m = input price (OpenAI reports cache_write_tokens = 0 for them anyway).
  "gpt-6-astra": row(10, 50, 12.5, 12.5, 1, 1024),
  "gpt-6-1-sol": row(2, 10, 2.5, 2.5, 0.1, 1024),
  "gpt-6-luna": row(0.1, 0.5, 0.125, 0.125, 0.01, 1024),
  "gpt-5-6-sol": row(4, 20, 5, 5, 0.4, 1024),
  "gpt-5-3-codex": row(1.75, 14, 1.75, 1.75, 0.175, 1024),

  // Google Gemini, Standard tier, from ai.google.dev/gemini-api/docs/pricing (2026-10-19).
  // Implicit caching has no write or storage charge, so write5m = write1h = input. Cached reads bill at
  // the "context caching" rate. Minimums from the context-caching page (4,096 on Gemini 4 / 3.x;
  // 2,048 on 2.5); Flash-Lite and 3 Flash Preview minimums are not on the current page (assumed).
  // PROMOTIONAL PRICES CHANGE: Gemini 4 Argon doubles on 2026-12-01 ($4 / $20 / $0.20) and 3.8/3.6
  // Flash double on 2027-01-01 ($1.50 / $7.50 / $0.15). Override with TOKEN_SAVER_PRICES after those dates.
  "gemini-4-argon": row(2, 10, 2, 2, 0.1, 4096),
  "gemini-3-8-flash": row(0.75, 3.75, 0.75, 0.75, 0.075, 4096),
  "gemini-3-6-flash": row(0.75, 3.75, 0.75, 0.75, 0.075, 4096),
  "gemini-3-5-flash-lite": row(0.3, 2.5, 0.3, 0.3, 0.03, 4096),
  "gemini-3-1-flash-lite": row(0.25, 1.5, 0.25, 0.25, 0.025, 4096),
  "gemini-3-1-pro-preview": {
    ...row(2, 12, 2, 2, 0.2, 4096),
    longAbove: 200_000,
    long: { input: 4, output: 18, write5m: 4, write1h: 4, read: 0.4 },
  },
  "gemini-3-flash-preview": row(0.5, 3, 0.5, 0.5, 0.05, 1024),
  "gemini-2-5-pro": {
    ...row(1.25, 10, 1.25, 1.25, 0.125, 2048),
    longAbove: 200_000,
    long: { input: 2.5, output: 15, write5m: 2.5, write1h: 2.5, read: 0.25 },
  },
  "gemini-2-5-flash": row(0.3, 2.5, 0.3, 0.3, 0.03, 2048),
};

/**
 * The ONE model-id normalizer, shared by price lookup, price overrides, calibration and Bedrock ids:
 * strips provider/Gemini/ARN path prefixes, Bedrock region and vendor prefixes and version suffixes,
 * maps dots/underscores to dashes, and drops 8-digit date suffixes.
 *   "us.anthropic.claude-opus-4-5-20251101-v1:0" → "claude-opus-4-5"   "gpt-6.1-sol" → "gpt-6-1-sol"
 */
export function normalizeModelId(model: string): string {
  return model
    .toLowerCase()
    .replace(/^.*\//, "") // provider prefix ("openai/…"), Gemini "models/…", Bedrock ARN paths
    .replace(/^(us|eu|apac|global|jp|au|ca|us-gov)\./, "") // Bedrock cross-region inference profiles
    .replace(/^(anthropic|amazon|openai|meta|mistral|cohere|ai21|deepseek|qwen|writer)\./, "") // Bedrock vendor prefix
    .replace(/-v\d+(:\d+)?$/, "") // Bedrock version suffix ("-v1:0")
    .replace(/[._]/g, "-")
    .replace(/-\d{8}$/, "");
}

/**
 * TOKEN_SAVER_PRICES overrides, e.g. '{"gpt-6.1-sol":{"input":2,"output":10,"read":0.1}}'. Keys are normalized
 * like lookups (so the model's real name with dots works). Each entry needs numeric input, output and
 * read; write5m defaults to input (no write premium), write1h to write5m, minCacheable to 1024.
 * Malformed JSON or malformed entries are ignored rather than crashing the proxy.
 */
export function parsePriceOverrides(raw: string | undefined): Record<string, PriceTier> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const out: Record<string, PriceTier> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, Partial<PriceTier>>)) {
    if (!v || typeof v !== "object") continue;
    const { input, output, read } = v;
    if (![input, output, read].every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0)) continue;
    const write5m = typeof v.write5m === "number" ? v.write5m : input!;
    out[normalizeModelId(k)] = {
      ...v,
      input: input!,
      output: output!,
      read: read!,
      write5m,
      write1h: typeof v.write1h === "number" ? v.write1h : write5m,
      minCacheable: typeof v.minCacheable === "number" ? v.minCacheable : 1024,
    };
  }
  return out;
}

function loadOverrides(): Record<string, PriceTier> {
  return parsePriceOverrides(typeof process !== "undefined" ? process.env.TOKEN_SAVER_PRICES : undefined);
}

const OVERRIDES = loadOverrides();

/** Resolve a model id (with or without provider prefix or date suffix) to its price row. */
export function priceFor(model: string): PriceTier | undefined {
  const id = normalizeModelId(model);
  const table = { ...PRICES, ...OVERRIDES };
  if (table[id]) return table[id];
  // Longest key that prefixes the id, e.g. "claude-sonnet-5-5-latest".
  const keys = Object.keys(table)
    .filter((k) => id.startsWith(k))
    .sort((a, b) => b.length - a.length);
  return keys[0] ? table[keys[0]] : undefined;
}

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
}

export interface CostBreakdown {
  input: number;
  write5m: number;
  write1h: number;
  read: number;
  output: number;
  total: number;
  priced: boolean;
}

export function emptyUsage(): Usage {
  return { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
}

export function totalInputTokens(u: Usage): number {
  return u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens;
}

/** Cost of one response's usage. Unknown models return zeros with priced=false. */
export function costOf(model: string, u: Usage): CostBreakdown {
  const tier = priceFor(model);
  if (!tier) return { input: 0, write5m: 0, write1h: 0, read: 0, output: 0, total: 0, priced: false };
  const long = tier.longAbove !== undefined && tier.long && totalInputTokens(u) > tier.longAbove;
  const p = long && tier.long ? tier.long : tier;
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const w5m = u.cache_creation?.ephemeral_5m_input_tokens ?? Math.max(0, u.cache_creation_input_tokens - w1h);
  const M = 1_000_000;
  const parts = {
    input: (u.input_tokens * p.input) / M,
    write5m: (w5m * p.write5m) / M,
    write1h: (w1h * p.write1h) / M,
    read: (u.cache_read_input_tokens * p.read) / M,
    output: (u.output_tokens * p.output) / M,
  };
  return { ...parts, total: parts.input + parts.write5m + parts.write1h + parts.read + parts.output, priced: true };
}

/** How many cache reads one 5-minute write costs on this model (25 on Opus 5.5 / Sonnet 5.5). */
export function writeToReadRatio(model: string): number | undefined {
  const t = priceFor(model);
  return t ? t.write5m / t.read : undefined;
}
