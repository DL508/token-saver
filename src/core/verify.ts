/**
 * Live verification turns Token-Saver's single biggest caveat — "every number here is modeled" — into a
 * one-command check a user can run against their own API key. It sends two requests that share a
 * large prefix: the first writes the prefix to the provider's cache, the second should read it back.
 * If the second response reports cached tokens, caching is real on this account and Token-Saver's cost
 * accounting is confirmed against the provider's own usage numbers.
 *
 * This module is pure: it builds the request bodies and interprets the usage, with no network. The
 * CLI (token-saver verify) does the two fetches and feeds the responses here, so the decision logic is
 * unit-tested against the same mocks the rest of the suite uses.
 */
import { costOf, priceFor } from "./pricing.ts";
import type { MessagesRequest } from "./prefix.ts";
import { countTokens } from "./tokenize.ts";
import { summarizeJSON, type ResponseSummary } from "./usage.ts";
import { oaStabilize, oaSummarizeJSON, type OARequest, type OpenAIApi } from "./openai.ts";

export type VerifyProvider = "anthropic" | "openai";

/** A stable prefix comfortably above every provider's minimum cacheable length (~5k tokens). */
function sharedPrefixText(): string {
  return (
    "You are a code reviewer used only to verify prompt caching. " +
    "Follow these rules precisely and consistently on every request.\n" +
    "Rule: report only concrete, exploitable or measurable problems in the code under review.\n".repeat(400)
  );
}

export interface VerifyPlan {
  provider: VerifyProvider;
  model: string;
  /** The two request bodies, in order: request 1 writes, request 2 should read. */
  first: Record<string, unknown>;
  second: Record<string, unknown>;
  /** Rough prefix size, for the cost estimate shown before running. */
  prefixTokens: number;
}

export function buildVerifyPlan(provider: VerifyProvider, model: string): VerifyPlan {
  const shared = sharedPrefixText();
  if (provider === "anthropic") {
    const mk = (q: string): MessagesRequest => {
      // Breakpoint goes directly on the shared system block: it is identical across both requests,
      // so request 2 reuses it. (stabilizeRequest only adds a breakpoint when it finds volatile
      // content to move, and this prompt has none.)
      return {
        model,
        max_tokens: 16,
        system: [{ type: "text", text: shared, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: q }],
      };
    };
    const first = mk("Reply with the single word: one.");
    const second = mk("Reply with the single word: two.");
    return {
      provider,
      model,
      first: first as unknown as Record<string, unknown>,
      second: second as unknown as Record<string, unknown>,
      prefixTokens: countTokens(shared, model),
    };
  }
  const api: OpenAIApi = "responses";
  const mk = (q: string): OARequest => {
    const r: OARequest = {
      model,
      max_output_tokens: 16,
      instructions: shared,
      input: [{ role: "user", content: q }],
      prompt_cache_options: { mode: "explicit" },
    } as OARequest;
    oaStabilize(r, api); // moves instructions into a developer message with an explicit breakpoint
    return r;
  };
  const first = mk("Reply with the single word: one.");
  const second = mk("Reply with the single word: two.");
  return {
    provider,
    model,
    first: first as unknown as Record<string, unknown>,
    second: second as unknown as Record<string, unknown>,
    prefixTokens: countTokens(shared, model),
  };
}

function summarize(provider: VerifyProvider, body: unknown): ResponseSummary {
  return provider === "anthropic" ? summarizeJSON(body) : oaSummarizeJSON(body, "responses");
}

export interface VerifyResult {
  provider: VerifyProvider;
  model: string;
  pass: boolean;
  /** Cached-read tokens the provider reported on the second request. */
  cachedTokens: number;
  /** Cache-write tokens the provider reported on the first request. */
  writeTokens: number;
  firstCostUSD: number;
  secondCostUSD: number;
  /** What the two requests would have cost with no caching, for the before/after line. */
  uncachedCostUSD: number;
  savedPct: number;
  priced: boolean;
  notes: string[];
}

/** Interpret the two provider responses and decide whether caching is working on this account. */
export function interpretVerify(plan: VerifyPlan, firstBody: unknown, secondBody: unknown): VerifyResult {
  const s1 = summarize(plan.provider, firstBody);
  const s2 = summarize(plan.provider, secondBody);
  const notes: string[] = [];
  const cached = s2.usage.cache_read_input_tokens;
  const wrote = s1.usage.cache_creation_input_tokens;
  const tier = priceFor(plan.model);
  const firstCost = costOf(plan.model, s1.usage);
  const secondCost = costOf(plan.model, s2.usage);
  // Uncached counterfactual: both requests pay full input on the whole prompt.
  const totalInput = (u: typeof s1.usage) => u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
  const uncached = tier
    ? ((totalInput(s1.usage) + totalInput(s2.usage)) * tier.input + (s1.usage.output_tokens + s2.usage.output_tokens) * tier.output) / 1_000_000
    : 0;
  const actual = firstCost.total + secondCost.total;
  const pass = cached > 0;
  if (!pass) {
    notes.push(
      "The second request reported no cached tokens. Caching may be disabled, the prefix may be below the minimum cacheable length, or routing sent the two requests to different machines.",
    );
    if (plan.provider === "openai") notes.push("On OpenAI, retry: the first request may not have finished writing before the second arrived.");
  } else {
    notes.push(`Caching is live on this account: the second request reused ${cached.toLocaleString()} cached tokens.`);
    if (!tier) notes.push(`No price row for "${plan.model}"; token counts are shown but costs could not be computed.`);
  }
  return {
    provider: plan.provider,
    model: plan.model,
    pass,
    cachedTokens: cached,
    writeTokens: wrote,
    firstCostUSD: firstCost.total,
    secondCostUSD: secondCost.total,
    uncachedCostUSD: uncached,
    savedPct: uncached > 0 ? (1 - actual / uncached) * 100 : 0,
    priced: firstCost.priced && secondCost.priced,
    notes,
  };
}

export function formatVerify(r: VerifyResult): string {
  const usd = (x: number) => `$${x.toFixed(5)}`;
  const lines = [
    `Live cache verification — ${r.provider} / ${r.model}`,
    `  result:        ${r.pass ? "PASS — caching works on this account" : "FAIL — no cache read observed"}`,
    `  request 1:     wrote ${r.writeTokens.toLocaleString()} tokens to cache · ${usd(r.firstCostUSD)}`,
    `  request 2:     read  ${r.cachedTokens.toLocaleString()} tokens from cache · ${usd(r.secondCostUSD)}`,
  ];
  if (r.priced)
    lines.push(`  both requests: ${usd(r.firstCostUSD + r.secondCostUSD)} with caching vs ${usd(r.uncachedCostUSD)} without (${r.savedPct.toFixed(0)}% less)`);
  for (const n of r.notes) lines.push(`  note: ${n}`);
  return lines.join("\n");
}
