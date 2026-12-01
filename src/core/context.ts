/**
 * Context-growth accounting, from the article's "disk is the memory, context is disposable": even
 * cached, a bloated context is the expensive thing, because cache reads bill per token. A session
 * that carries an ever-growing conversation pays 0.05-0.1x on more and more tokens every turn; the
 * article's discipline is to checkpoint to disk and rehydrate a smaller context instead.
 *
 * Token-Saver cannot manage an agent's disk state, but from the ledger it can:
 *  - measure how a session's prompt grows turn over turn and what the growth costs in cache reads;
 *  - detect compaction (the prefix changes mid-session and the total prompt shrinks), and price the
 *    re-warm it forces (OpenAI documents that compaction can reset cache reuse);
 *  - flag when carried context has grown enough that reads cost more than re-paying a fresh, smaller
 *    prefix would, i.e. when a checkpoint-and-clear would have paid off.
 */
import { costOf, priceFor, type Usage } from "./pricing.ts";

export interface CtxCall {
  ts: number;
  sessionId: string;
  model: string;
  staticPrefixHash: string;
  seq: number;
  usage: Usage;
}

const promptTokens = (u: Usage) => u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;

export interface SessionContextStats {
  sessionId: string;
  model: string;
  turns: number;
  firstPromptTokens: number;
  lastPromptTokens: number;
  peakPromptTokens: number;
  /** Total dollars spent reading cached context across the session. */
  cacheReadUSD: number;
  /** Compaction events: the static prefix changed and the prompt shrank. */
  compactions: number;
  /** Dollars written to re-warm the prefix right after a compaction. */
  compactionRewarmUSD: number;
  /**
   * Dollars that carrying the growing context cost in cache reads beyond a flat baseline (the first
   * turn's prompt re-read every turn). An estimate of what checkpoint-and-rehydrate could have saved.
   */
  growthReadOverheadUSD: number;
}

export function sessionContextStats(calls: CtxCall[]): SessionContextStats[] {
  const bySession = new Map<string, CtxCall[]>();
  for (const c of calls) {
    let a = bySession.get(c.sessionId);
    if (!a) bySession.set(c.sessionId, (a = []));
    a.push(c);
  }
  const out: SessionContextStats[] = [];
  for (const [sessionId, cs] of bySession) {
    cs.sort((a, b) => a.seq - b.seq || a.ts - b.ts);
    const first = cs[0]!;
    const model = first.model;
    const t = priceFor(model);
    let peak = 0;
    let cacheRead = 0;
    let compactions = 0;
    let compactionRewarm = 0;
    let growthOverhead = 0;
    const baseline = promptTokens(first.usage);
    let prevPrefix = first.staticPrefixHash;
    let prevPrompt = baseline;
    for (const c of cs) {
      const p = promptTokens(c.usage);
      peak = Math.max(peak, p);
      cacheRead += costOf(c.model, { ...c.usage, input_tokens: 0, cache_creation_input_tokens: 0 }).read;
      if (c !== first) {
        if (c.staticPrefixHash !== prevPrefix && p < prevPrompt * 0.9) {
          compactions += 1;
          if (t) compactionRewarm += (c.usage.cache_creation_input_tokens * (t.write5m - t.read)) / 1_000_000;
        }
        if (t && p > baseline) growthOverhead += ((p - baseline) * t.read) / 1_000_000;
      }
      prevPrefix = c.staticPrefixHash;
      prevPrompt = p;
    }
    out.push({
      sessionId,
      model,
      turns: cs.length,
      firstPromptTokens: baseline,
      lastPromptTokens: prevPrompt,
      peakPromptTokens: peak,
      cacheReadUSD: cacheRead,
      compactions,
      compactionRewarmUSD: compactionRewarm,
      growthReadOverheadUSD: growthOverhead,
    });
  }
  return out.sort((a, b) => b.growthReadOverheadUSD + b.compactionRewarmUSD - (a.growthReadOverheadUSD + a.compactionRewarmUSD));
}

export interface ContextFinding {
  sessionId: string;
  kind: "context-growth" | "compaction-churn";
  message: string;
  action: string;
  usd: number;
}

/**
 * Flag sessions where carried context cost enough to be worth a checkpoint-and-clear, and sessions
 * that compact so often the re-warms outweigh the saving. Thresholds are deliberately conservative;
 * they only fire when there is real money on the line.
 */
export function contextFindings(calls: CtxCall[], opts: { growthUSD?: number; growthFactor?: number } = {}): ContextFinding[] {
  const minUSD = opts.growthUSD ?? 0.25;
  const factor = opts.growthFactor ?? 3;
  const out: ContextFinding[] = [];
  for (const s of sessionContextStats(calls)) {
    if (s.growthReadOverheadUSD >= minUSD && s.lastPromptTokens >= s.firstPromptTokens * factor) {
      out.push({
        sessionId: s.sessionId,
        kind: "context-growth",
        message: `Session grew from ~${s.firstPromptTokens} to ~${s.lastPromptTokens} prompt tokens over ${s.turns} turns; carrying it cost about $${s.growthReadOverheadUSD.toFixed(2)} in extra cache reads.`,
        action: "Checkpoint state to disk and rehydrate a smaller context, rather than carrying the whole conversation.",
        usd: s.growthReadOverheadUSD,
      });
    }
    if (s.compactions >= 2 && s.compactionRewarmUSD >= minUSD) {
      out.push({
        sessionId: s.sessionId,
        kind: "compaction-churn",
        message: `${s.compactions} compactions re-warmed the prefix, costing about $${s.compactionRewarmUSD.toFixed(2)}.`,
        action: "Compact less often, or keep the reusable instructions stable so only the tail is rebuilt.",
        usd: s.compactionRewarmUSD,
      });
    }
  }
  return out;
}
