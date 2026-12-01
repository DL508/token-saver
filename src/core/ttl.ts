/**
 * TTL-aware cache accounting, from "The Cache Is Load-Bearing" (Culliton, 2026):
 * a long-horizon orchestrator or a fleet of subagents shares one big prefix; it is paid once and
 * read hundreds of times, but only while the cache entry stays warm. Work that stalls past the TTL
 * "re-pays to warm the prefix again — one of the few places the bill visibly jumps."
 *
 * Token-Saver already catches writes caused by volatile content (lint) and by parallel siblings (fan-out).
 * This module catches the third cause the article names: a write of a prefix that WAS cached, where
 * the gap since its last use exceeded the TTL, so the entry expired and had to be re-warmed. Those
 * are fixable two ways: a longer TTL, or keep-warm pings. Both have break-even math, below.
 *
 * Anthropic prices 5-minute writes at 1.25x input and 1-hour writes at 2x; reads at 0.05x on the
 * 5.5 tier. OpenAI GPT-5.6+ has a single 30-minute TTL and no 5m/1h choice, so the 1h recommendation
 * is Anthropic-only; keep-warm applies to both.
 */
import { priceFor, type Usage } from "./pricing.ts";

export interface TtlCall {
  ts: number;
  sessionId: string;
  agent: string;
  model: string;
  staticPrefixHash: string;
  staticPrefixTokens?: number;
  seq: number;
  usage: Usage;
  /** 5m | 1h for Anthropic; "30m" for OpenAI GPT-5.6+; undefined = provider default (5m). */
  ttl?: "5m" | "1h" | "30m";
}

/**
 *  - fresh:       first sight of this prefix, or first use after more than an hour.
 *  - fanout:      written within the fan-out window of the previous use (parallel siblings).
 *  - warm-miss:   written while the previous entry should still have been warm (gap within the TTL in
 *                 force). A longer TTL cannot fix this; look at cache keys, routing, or eviction.
 *  - ttl-rewarm:  written after the TTL in force had expired, but within an hour. A longer TTL or
 *                 keep-warm pings fix this.
 */
export type WriteClass = "fresh" | "fanout" | "warm-miss" | "ttl-rewarm";

const TTL_MS: Record<string, number> = { "5m": 5 * 60_000, "1h": 60 * 60_000, "30m": 30 * 60_000 };
export const ttlMs = (ttl?: string) => TTL_MS[ttl ?? "5m"] ?? TTL_MS["5m"]!;

export interface ClassifiedWrite {
  call: TtlCall;
  cls: WriteClass;
  /** For ttl-rewarm: ms since the same prefix was last seen on the same model. */
  gapMs?: number;
  /** Extra dollars this write cost beyond a cache read of the same tokens. */
  wasteUSD: number;
}

function writtenTokens(c: TtlCall): number {
  return Math.min(c.usage.cache_creation_input_tokens, c.staticPrefixTokens ?? c.usage.cache_creation_input_tokens);
}

function writeMinusRead(c: TtlCall): number {
  const t = priceFor(c.model);
  if (!t) return 0;
  const wr = c.ttl === "1h" ? t.write1h : t.write5m;
  return (writtenTokens(c) * (wr - t.read)) / 1_000_000;
}

/**
 * Classify every call that re-wrote the shared prefix (a cache write with no cache read) against the
 * history of the same prefix+model, using the TTL in force for that prefix (the TTL of its last use;
 * 5 minutes if unknown). See WriteClass. Calls that read the prefix and wrote only the conversation
 * tail are normal and are not classified.
 * A prefix whose bytes changed (volatile content) has a new hash, so it shows up as "fresh" here and
 * is explained by lint instead.
 */
export function classifyWrites(calls: TtlCall[], fanoutWindowMs = 20_000): ClassifiedWrite[] {
  const sorted = [...calls].sort((a, b) => a.ts - b.ts);
  const lastUse = new Map<string, { ts: number; ttl?: string }>(); // model|prefix -> last use
  const out: ClassifiedWrite[] = [];
  for (const c of sorted) {
    const key = `${c.model}|${c.staticPrefixHash}`;
    const prev = lastUse.get(key);
    const wrote = c.usage.cache_creation_input_tokens > 0;
    const read = c.usage.cache_read_input_tokens > 0;
    // A call that READ from cache did not miss the shared prefix: its write is the new conversation
    // tail (normal incremental caching), not a re-write of the prefix. Only pure writes are classified.
    if (wrote && !read) {
      let cls: WriteClass;
      let gapMs: number | undefined;
      if (prev === undefined) cls = "fresh";
      else {
        gapMs = c.ts - prev.ts;
        const ttlInForce = ttlMs(prev.ttl);
        if (gapMs <= fanoutWindowMs) cls = "fanout";
        else if (gapMs <= ttlInForce) cls = "warm-miss";
        else if (gapMs <= TTL_MS["1h"]!) cls = "ttl-rewarm";
        else cls = "fresh";
      }
      out.push({ call: c, cls, gapMs, wasteUSD: cls === "fresh" ? 0 : writeMinusRead(c) });
    }
    if (wrote || read) lastUse.set(key, { ts: c.ts, ttl: c.ttl });
  }
  return out;
}

export interface PrefixTtlStats {
  model: string;
  prefixHash: string;
  prefixTokens: number;
  /** Distinct times the prefix was written (fresh + every re-warm). */
  writes: number;
  rewarms: number;
  /** Writes while the entry should still have been warm: not fixable by a longer TTL. */
  warmMisses: number;
  reads: number;
  /** Gaps (ms) between consecutive uses that exceeded 5m but not 1h: what a 1h TTL would cover. */
  rewarmGapsMs: number[];
  rewarmWasteUSD: number;
}

export function prefixStats(calls: TtlCall[], fanoutWindowMs = 20_000): PrefixTtlStats[] {
  const cw = classifyWrites(calls, fanoutWindowMs);
  const byPrefix = new Map<string, PrefixTtlStats>();
  const get = (c: TtlCall) => {
    const key = `${c.model}|${c.staticPrefixHash}`;
    let s = byPrefix.get(key);
    if (!s) {
      s = {
        model: c.model,
        prefixHash: c.staticPrefixHash,
        prefixTokens: c.staticPrefixTokens ?? 0,
        writes: 0,
        rewarms: 0,
        warmMisses: 0,
        reads: 0,
        rewarmGapsMs: [],
        rewarmWasteUSD: 0,
      };
      byPrefix.set(key, s);
    }
    return s;
  };
  for (const c of calls) if (c.usage.cache_read_input_tokens > 0) get(c).reads += 1;
  for (const w of cw) {
    const s = get(w.call);
    s.writes += 1;
    s.prefixTokens = Math.max(s.prefixTokens, w.call.staticPrefixTokens ?? 0);
    if (w.cls === "warm-miss") s.warmMisses += 1;
    if (w.cls === "ttl-rewarm") {
      s.rewarms += 1;
      if (w.gapMs !== undefined) s.rewarmGapsMs.push(w.gapMs);
      s.rewarmWasteUSD += w.wasteUSD;
    }
  }
  return [...byPrefix.values()].sort((a, b) => b.rewarmWasteUSD - a.rewarmWasteUSD);
}

export type TtlAction = "use-1h-ttl" | "keep-warm" | "none";

export interface TtlRecommendation extends PrefixTtlStats {
  action: TtlAction;
  /** Estimated dollars saved over the observed window by the recommended action. */
  savingUSD: number;
  reason: string;
}

/**
 * Recommend per prefix. A 1-hour TTL turns each 5m-to-1h re-warm into a read, at the price of making
 * the fresh write cost 2x instead of 1.25x (once). It wins when:
 *     rewarms * (write5m - read)  >  (write1h - write5m)
 * i.e. the re-warm waste it removes exceeds the one extra 0.75x on the first write.
 * Keep-warm is the fallback when 1h is unavailable (OpenAI) or gaps exceed 1 hour: a prewarm ping
 * each TTL costs one read, which beats a full write when the prefix is large and reuse is likely.
 */
export function recommend(calls: TtlCall[], fanoutWindowMs = 20_000): TtlRecommendation[] {
  return prefixStats(calls, fanoutWindowMs).map((s) => {
    const t = priceFor(s.model);
    const anthropic1h = t && (s.model.startsWith("claude") || /^.*\/claude/.test(s.model));
    const perMTok = (mult: number) => (s.prefixTokens * mult) / 1_000_000;
    if (s.rewarms === 0) return { ...s, action: "none" as const, savingUSD: 0, reason: "no TTL re-warms observed" };
    if (t && anthropic1h) {
      const extraFirstWrite = perMTok(t.write1h - t.write5m); // paid once
      const saved = s.rewarmWasteUSD - extraFirstWrite;
      if (saved > 0)
        return {
          ...s,
          action: "use-1h-ttl" as const,
          savingUSD: saved,
          reason: `${s.rewarms} re-warms within the hour; a 1h breakpoint turns them into reads`,
        };
    }
    // Keep-warm: one ping per TTL costs a read; worth it versus re-warming on resume.
    const pingCost = t ? perMTok(t.read) : 0;
    const saved = s.rewarmWasteUSD - pingCost * s.rewarms;
    if (saved > 0)
      return {
        ...s,
        action: "keep-warm" as const,
        savingUSD: saved,
        reason: `${s.rewarms} re-warms; keep-warm pings are cheaper than re-writing a ${s.prefixTokens}-token prefix`,
      };
    return { ...s, action: "none" as const, savingUSD: 0, reason: "re-warms too small to beat the fix cost" };
  });
}

export interface WarmPing {
  atMs: number;
  reason: "pre-session" | "keep-alive";
}

/**
 * A keep-warm schedule for one prefix across a known active window: a ping just before the window
 * starts, then one every (ttl - margin) until it ends. Pure; the caller issues the pings with a
 * prewarm request (buildPrewarm for Anthropic, prompt_cache_options.prewarm for OpenAI).
 */
export function keepWarmSchedule(startMs: number, endMs: number, ttl: "5m" | "1h" | "30m" = "5m", marginMs = 30_000): WarmPing[] {
  const period = Math.max(60_000, ttlMs(ttl) - marginMs);
  const pings: WarmPing[] = [{ atMs: Math.max(0, startMs - marginMs), reason: "pre-session" }];
  for (let t = startMs + period; t < endMs; t += period) pings.push({ atMs: t, reason: "keep-alive" });
  return pings;
}
