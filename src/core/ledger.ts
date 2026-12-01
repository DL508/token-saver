import { costOf, priceFor, type Usage } from "./pricing.ts";
import { classifyWrites, recommend } from "./ttl.ts";
import { contextFindings } from "./context.ts";

export interface CallRecord {
  /** Request start, ms since epoch. Cache TTL is measured from here. */
  ts: number;
  sessionId: string;
  agent: string;
  model: string;
  /** primary | compaction | title | generate | warming | prewarm */
  kind?: string;
  /** Hash of tools + system as sent (see staticPrefixHash). */
  staticPrefixHash: string;
  /** Estimated tokens in tools + system. */
  staticPrefixTokens?: number;
  /** 0 for the first model call of the session. */
  seq: number;
  usage: Usage;
  stopReason?: string;
  toolCalls: string[];
  /** Tool calls the harness or server rejected (permission, unknown tool). */
  rejectedTools?: string[];
  durationMs?: number;
  /** Time from request start to first streamed byte. */
  ttfbMs?: number;
  arm?: string;
  lint?: string[];
  /**
   * Calibration factor applied to this record's token estimates when it was written (absent = none).
   * `token-saver calibrate` divides it back out, so re-calibrating never compounds an earlier factor.
   */
  calib?: number;
  /** Cache TTL as sent: "5m"|"1h" on Anthropic, "30m" on OpenAI GPT-5.6+. */
  ttl?: "5m" | "1h" | "30m";
}

export interface ReportOptions {
  /** Tool names that read a single file; used for the serial-read detector. */
  readTools?: string[];
  /** Tool names after which the session should end (e.g. "post_review"). */
  finalTools?: string[];
  /** Window for treating first calls as parallel siblings (ms). */
  fanoutWindowMs?: number;
}

export interface AgentReport {
  agent: string;
  sessions: number;
  calls: number;
  callsPerSession: number;
  costUSD: number;
  costPerSessionUSD: number;
  p50SessionUSD: number;
  p95SessionUSD: number;
  share: { input: number; write: number; read: number; output: number };
  /** Share of sessions whose first call read anything from cache (Cloudflare's key metric). */
  firstCallCacheReadRate: number;
  /** Distinct tools+system hashes seen on first calls; >1 means sessions cannot share a prefix. */
  distinctFirstPrefixes: number;
  /** First-call writes of a prefix another session wrote <5 min earlier. */
  avoidableWriteUSD: number;
  /** Parallel siblings that each wrote the same prefix instead of one writing and the rest reading. */
  fanoutCollisions: number;
  fanoutWasteUSD: number;
  /** Dollars written to re-warm a prefix that expired past its TTL between uses. */
  ttlRewarmUSD: number;
  ttlRewarms: number;
  /** Share of calls that made exactly one single-file read (parallel reads would collapse these). */
  serialReadCallShare: number;
  rejectedToolCalls: number;
  rejectedToolNames: string[];
  /** Calls made after a final tool already ran. */
  trailingCalls: number;
  trailingCallUSD: number;
  truncated: number;
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]!;
};

const TTL_MS = 5 * 60_000;

function writeWaste(r: CallRecord): number {
  const t = priceFor(r.model);
  if (!t) return 0;
  const tokens = Math.min(r.usage.cache_creation_input_tokens, r.staticPrefixTokens ?? r.usage.cache_creation_input_tokens);
  return (tokens * (t.write5m - t.read)) / 1_000_000;
}

export function report(records: CallRecord[], opts: ReportOptions = {}): AgentReport[] {
  const readTools = new Set((opts.readTools ?? ["read", "Read", "read_file", "view", "cat"]).map((s) => s.toLowerCase()));
  const finalTools = new Set(opts.finalTools ?? []);
  const fanoutWindow = opts.fanoutWindowMs ?? 20_000;
  const byAgent = new Map<string, CallRecord[]>();
  for (const r of records) {
    let a = byAgent.get(r.agent);
    if (!a) byAgent.set(r.agent, (a = []));
    a.push(r);
  }

  // First calls grouped by model+prefix, each group sorted by time, with each call's position. Both
  // the avoidable-write and fan-out checks only look BACKWARD a bounded time window from a call's
  // position, so the whole report stays near-linear (it used to scan every earlier session: O(n²)).
  const firsts = records.filter((r) => r.seq === 0).sort((a, b) => a.ts - b.ts);
  const groupKey = (r: CallRecord) => `${r.model}|${r.staticPrefixHash}`;
  const groups = new Map<string, CallRecord[]>();
  const pos = new Map<CallRecord, number>();
  for (const f of firsts) {
    let g = groups.get(groupKey(f));
    if (!g) groups.set(groupKey(f), (g = []));
    pos.set(f, g.length);
    g.push(f);
  }
  /** Is there an EARLIER first call of the same model+prefix within windowMs that satisfies pred? */
  const earlierWithin = (f: CallRecord, windowMs: number, pred: (o: CallRecord, gap: number) => boolean): boolean => {
    const g = groups.get(groupKey(f))!;
    for (let i = pos.get(f)! - 1; i >= 0; i--) {
      const o = g[i]!;
      const gap = f.ts - o.ts;
      if (gap >= windowMs) break;
      if (pred(o, gap)) return true;
    }
    return false;
  };

  // TTL re-warm waste per agent (prefix expired between uses).
  const ttlByAgent = new Map<string, { usd: number; count: number }>();
  for (const w of classifyWrites(records)) {
    if (w.cls !== "ttl-rewarm") continue;
    const e = ttlByAgent.get(w.call.agent) ?? { usd: 0, count: 0 };
    e.usd += w.wasteUSD;
    e.count += 1;
    ttlByAgent.set(w.call.agent, e);
  }

  const out: AgentReport[] = [];
  for (const [agent, rs] of byAgent) {
    const sessions = new Map<string, CallRecord[]>();
    for (const r of rs) {
      let a = sessions.get(r.sessionId);
      if (!a) sessions.set(r.sessionId, (a = []));
      a.push(r);
    }
    let cost = 0;
    const share = { input: 0, write: 0, read: 0, output: 0 };
    const sessionCosts: number[] = [];
    let firstRead = 0;
    let firstCount = 0;
    const firstHashes = new Set<string>();
    let avoidable = 0;
    let serialReads = 0;
    let rejected = 0;
    const rejectedNames = new Set<string>();
    let trailing = 0;
    let trailingUSD = 0;
    let truncated = 0;

    for (const calls of sessions.values()) {
      calls.sort((a, b) => a.seq - b.seq);
      let sc = 0;
      let finalSeen = false;
      for (const c of calls) {
        const cb = costOf(c.model, c.usage);
        sc += cb.total;
        share.input += cb.input;
        share.write += cb.write5m + cb.write1h;
        share.read += cb.read;
        share.output += cb.output;
        if (finalSeen) {
          trailing += 1;
          trailingUSD += cb.total;
        }
        if (c.toolCalls.some((t) => finalTools.has(t))) finalSeen = true;
        if (c.toolCalls.length === 1 && readTools.has(c.toolCalls[0]!.toLowerCase())) serialReads += 1;
        for (const t of c.rejectedTools ?? []) {
          rejected += 1;
          rejectedNames.add(t);
        }
        if (c.stopReason === "max_tokens") truncated += 1;
      }
      cost += sc;
      sessionCosts.push(sc);
      const first = calls.find((c) => c.seq === 0);
      if (first) {
        firstCount += 1;
        firstHashes.add(first.staticPrefixHash);
        if (first.usage.cache_read_input_tokens > 0) firstRead += 1;
        else if (first.usage.cache_creation_input_tokens > 0) {
          // An earlier session's entry for this prefix was already readable (its response had started)
          // and still within the TTL, yet this first call wrote: an avoidable write.
          if (earlierWithin(first, TTL_MS, (o, gap) => gap > (o.ttfbMs ?? 0))) avoidable += writeWaste(first);
        }
      }
    }

    // Fan-out: first calls of this agent's prefix that started inside one window and all wrote.
    let collisions = 0;
    let fanWaste = 0;
    for (const f of firsts) {
      if (f.agent !== agent) continue;
      if (!(f.usage.cache_read_input_tokens === 0 && f.usage.cache_creation_input_tokens > 0)) continue;
      // A writer is an EARLIER call (by time, then by order) whose response had not started yet when this
      // one began. Only earlier positions qualify, so of two calls with the same timestamp only the
      // second counts as a collision (both used to be counted, doubling the waste for ties).
      if (earlierWithin(f, fanoutWindow, (o, gap) => gap <= (o.ttfbMs ?? fanoutWindow))) {
        collisions += 1;
        fanWaste += writeWaste(f);
      }
    }

    const calls = rs.length;
    out.push({
      agent,
      sessions: sessions.size,
      calls,
      callsPerSession: calls / Math.max(1, sessions.size),
      costUSD: cost,
      costPerSessionUSD: cost / Math.max(1, sessions.size),
      p50SessionUSD: quantile(sessionCosts, 0.5),
      p95SessionUSD: quantile(sessionCosts, 0.95),
      share: {
        input: share.input / (cost || 1),
        write: share.write / (cost || 1),
        read: share.read / (cost || 1),
        output: share.output / (cost || 1),
      },
      firstCallCacheReadRate: firstRead / Math.max(1, firstCount),
      distinctFirstPrefixes: firstHashes.size,
      avoidableWriteUSD: avoidable,
      fanoutCollisions: collisions,
      fanoutWasteUSD: fanWaste,
      ttlRewarmUSD: rs.filter((r) => r.seq >= 0).length ? (ttlByAgent.get(agent)?.usd ?? 0) : 0,
      ttlRewarms: ttlByAgent.get(agent)?.count ?? 0,
      serialReadCallShare: serialReads / Math.max(1, calls),
      rejectedToolCalls: rejected,
      rejectedToolNames: [...rejectedNames],
      trailingCalls: trailing,
      trailingCallUSD: trailingUSD,
      truncated,
    });
  }
  return out.sort((a, b) => b.costUSD - a.costUSD);
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${x.toFixed(x < 1 ? 4 : 2)}`;

/** Plain-text fleet report with the actions each number implies. */
export function formatReport(rs: AgentReport[]): string {
  const lines: string[] = [];
  for (const r of rs) {
    lines.push(
      `■ ${r.agent}: ${r.sessions} sessions, ${r.calls} calls (${r.callsPerSession.toFixed(1)}/session), ${usd(r.costUSD)} total, ${usd(r.costPerSessionUSD)}/session (p50 ${usd(r.p50SessionUSD)}, p95 ${usd(r.p95SessionUSD)})`,
    );
    lines.push(
      `  spend split: writes ${pct(r.share.write)} · reads ${pct(r.share.read)} · output ${pct(r.share.output)} · uncached input ${pct(r.share.input)}`,
    );
    lines.push(`  first-call cache reads: ${pct(r.firstCallCacheReadRate)} of sessions · distinct first prefixes: ${r.distinctFirstPrefixes}`);
    const actions: string[] = [];
    if (r.firstCallCacheReadRate < 0.8 && r.sessions >= 3)
      actions.push(
        r.distinctFirstPrefixes > Math.max(1, r.sessions * 0.2)
          ? "first prefixes differ per session (dates or folder names inside the reusable prompt) → turn on save mode: `npm run proxy`, or OpenCode option stabilize: true"
          : "first calls miss although prefixes match → turn on save mode so parallel calls are staggered",
      );
    if (r.avoidableWriteUSD > 0) actions.push(`avoidable first-call writes: ${usd(r.avoidableWriteUSD)}`);
    if (r.fanoutCollisions > 0)
      actions.push(
        `${r.fanoutCollisions} parallel siblings each wrote the same prefix (${usd(r.fanoutWasteUSD)}) → gate fan-out (save mode does this: "npm run proxy", or OpenCode option gateFanout: true)`,
      );
    if (r.serialReadCallShare > 0.3)
      actions.push(`${pct(r.serialReadCallShare)} of calls read exactly one file → instruct/allow parallel reads or preload shared context`);
    if (r.rejectedToolCalls > 0)
      actions.push(`${r.rejectedToolCalls} rejected tool calls (${r.rejectedToolNames.join(", ")}) → remove these tools from this agent`);
    if (r.trailingCalls > 0)
      actions.push(`${r.trailingCalls} calls after the final tool (${usd(r.trailingCallUSD)}) → stop the session when the final tool returns`);
    if (r.truncated > 0) actions.push(`${r.truncated} responses hit max_tokens → raise the limit or retry policy`);
    if (r.ttlRewarms > 0) actions.push(`${r.ttlRewarms} TTL re-warms (${usd(r.ttlRewarmUSD)}) → prefix expired between uses; see the TTL section`);
    for (const a of actions) lines.push(`  → ${a}`);
  }
  return lines.join("\n");
}

/** TTL and context recommendations, printed under the per-agent report. */
export function formatCacheStrategy(records: CallRecord[]): string {
  const lines: string[] = [];
  const recs = recommend(records).filter((r) => r.action !== "none" && r.savingUSD > 0);
  if (recs.length) {
    lines.push("TTL — prefixes that expired between uses:");
    for (const r of recs.slice(0, 8))
      lines.push(
        `  ${r.prefixHash.slice(0, 8)} on ${r.model} (~${r.prefixTokens} tok): ${r.rewarms} re-warms → ${r.action === "use-1h-ttl" ? "switch this prefix to a 1-hour TTL" : "keep it warm with prewarm pings"} (saves ~${usd(r.savingUSD)})`,
      );
  }
  const cf = contextFindings(records);
  if (cf.length) {
    lines.push("Context — sessions worth checkpointing instead of carrying:");
    for (const f of cf.slice(0, 8)) lines.push(`  ${f.sessionId.slice(0, 8)}: ${f.message}\n      → ${f.action}`);
  }
  return lines.length ? lines.join("\n") : "No TTL or context problems found.";
}
