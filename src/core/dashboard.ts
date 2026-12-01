/**
 * Dashboard data: one pure pass over the ledger that produces everything the dashboard shows.
 * Kept separate from rendering so every number is unit-testable.
 *
 * Waste is counted by cause WITHOUT overlap: each cache write gets exactly one class from
 * classifyWrites (fan-out, warm-miss, ttl-rewarm, or fresh — fresh is not waste), and the other
 * causes (calls after the final tool, context growth, compaction) measure different spend.
 */
import { costOf, priceFor, type Usage } from "./pricing.ts";
import { report, type CallRecord, type ReportOptions } from "./ledger.ts";
import { classifyWrites, recommend } from "./ttl.ts";
import { contextFindings } from "./context.ts";

export type Bucket = "hour" | "day" | "week";

export interface SeriesPoint {
  /** Bucket start, ISO-8601 UTC. */
  t: string;
  calls: number;
  input: number;
  write: number;
  read: number;
  output: number;
  spend: number;
  /** First calls of sessions in this bucket, and how many of them read from cache. */
  firstCalls: number;
  firstReads: number;
}

export interface WasteItem {
  cause: "fanout" | "warm-miss" | "ttl-rewarm" | "trailing-calls" | "context-growth" | "compaction";
  label: string;
  usd: number;
  count: number;
  fix: string;
}

export interface DashboardData {
  generatedAt: string;
  source: string;
  empty: boolean;
  span: { from?: string; to?: string; bucket: Bucket };
  totals: {
    calls: number;
    sessions: number;
    agents: number;
    models: number;
    spendUSD: number;
    perSessionUSD: number;
    /** What the cache-read tokens would have cost at the normal input price, minus what they did cost. */
    cacheSavedUSD: number;
    /** Share of sessions whose first call read from cache. */
    firstCallReadRate: number;
    wasteUSD: number;
    unpricedCalls: number;
    tokens: { input: number; write: number; read: number; output: number };
  };
  split: { input: number; write: number; read: number; output: number };
  series: SeriesPoint[];
  waste: WasteItem[];
  agents: { agent: string; sessions: number; calls: number; spendUSD: number; perSessionUSD: number; firstCallReadRate: number; ttlRewarms: number }[];
  models: {
    model: string;
    calls: number;
    spendUSD: number;
    priced: boolean;
    tokens: { input: number; write: number; read: number; output: number };
    readShare: number;
  }[];
  lint: { rule: string; count: number }[];
  recommendations: string[];
}

const HOUR = 3_600_000;
const num = (x: number) => x.toLocaleString("en-US");
const usd = (x: number) => (x >= 1 ? `$${x.toFixed(2)}` : `$${x.toFixed(4)}`);
const DAY = 24 * HOUR;

export function pickBucket(spanMs: number): Bucket {
  if (spanMs <= 2 * DAY) return "hour";
  if (spanMs <= 120 * DAY) return "day";
  return "week";
}

function bucketStart(ts: number, b: Bucket): number {
  if (b === "hour") return Math.floor(ts / HOUR) * HOUR;
  const day = Math.floor(ts / DAY) * DAY;
  if (b === "day") return day;
  const dow = new Date(day).getUTCDay(); // weeks start Monday (UTC)
  return day - ((dow + 6) % 7) * DAY;
}

const tokensOf = (u: Usage) => ({ input: u.input_tokens, write: u.cache_creation_input_tokens, read: u.cache_read_input_tokens, output: u.output_tokens });

export function buildDashboardData(records: CallRecord[], opts: { source?: string; now?: Date; report?: ReportOptions } = {}): DashboardData {
  const generatedAt = (opts.now ?? new Date()).toISOString();
  const source = opts.source ?? "token-saver-ledger.jsonl";
  const zero = { input: 0, write: 0, read: 0, output: 0 };
  if (!records.length) {
    return {
      generatedAt,
      source,
      empty: true,
      span: { bucket: "hour" },
      totals: {
        calls: 0,
        sessions: 0,
        agents: 0,
        models: 0,
        spendUSD: 0,
        perSessionUSD: 0,
        cacheSavedUSD: 0,
        firstCallReadRate: 0,
        wasteUSD: 0,
        unpricedCalls: 0,
        tokens: { ...zero },
      },
      split: { ...zero },
      series: [],
      waste: [],
      agents: [],
      models: [],
      lint: [],
      recommendations: [],
    };
  }
  const sorted = [...records].sort((a, b) => a.ts - b.ts);
  const from = sorted[0]!.ts;
  const to = sorted[sorted.length - 1]!.ts;
  const bucket = pickBucket(to - from);

  const split = { ...zero };
  const tokens = { ...zero };
  let cacheSaved = 0;
  let unpriced = 0;
  const points = new Map<number, SeriesPoint>();
  const models = new Map<string, DashboardData["models"][number]>();
  const lint = new Map<string, number>();
  const sessions = new Set<string>();
  let firstCalls = 0;
  let firstReads = 0;

  for (const r of sorted) {
    const c = costOf(r.model, r.usage);
    const t = tokensOf(r.usage);
    if (!c.priced) unpriced += 1;
    split.input += c.input;
    split.write += c.write5m + c.write1h;
    split.read += c.read;
    split.output += c.output;
    for (const k of ["input", "write", "read", "output"] as const) tokens[k] += t[k];
    const price = priceFor(r.model);
    if (price) cacheSaved += (t.read * Math.max(0, price.input - price.read)) / 1_000_000;
    sessions.add(r.sessionId);

    const key = bucketStart(r.ts, bucket);
    const p = points.get(key) ?? { t: new Date(key).toISOString(), calls: 0, input: 0, write: 0, read: 0, output: 0, spend: 0, firstCalls: 0, firstReads: 0 };
    p.calls += 1;
    p.input += c.input;
    p.write += c.write5m + c.write1h;
    p.read += c.read;
    p.output += c.output;
    p.spend += c.total;
    if (r.seq === 0) {
      p.firstCalls += 1;
      firstCalls += 1;
      if (r.usage.cache_read_input_tokens > 0) {
        p.firstReads += 1;
        firstReads += 1;
      }
    }
    points.set(key, p);

    const m = models.get(r.model) ?? { model: r.model, calls: 0, spendUSD: 0, priced: c.priced, tokens: { ...zero }, readShare: 0 };
    m.calls += 1;
    m.spendUSD += c.total;
    for (const k of ["input", "write", "read", "output"] as const) m.tokens[k] += t[k];
    models.set(r.model, m);

    for (const rule of new Set(r.lint ?? [])) lint.set(rule, (lint.get(rule) ?? 0) + 1);
  }
  for (const m of models.values()) {
    const inTok = m.tokens.input + m.tokens.write + m.tokens.read;
    m.readShare = inTok ? m.tokens.read / inTok : 0;
  }

  // Waste by cause — each cache write has exactly one class, so these do not overlap.
  const writes = classifyWrites(sorted);
  const sum = (cls: string) => writes.filter((w) => w.cls === cls);
  const agentReports = report(sorted, opts.report);
  const ctx = contextFindings(sorted);
  const growth = ctx.filter((f) => f.kind === "context-growth");
  const churn = ctx.filter((f) => f.kind === "compaction-churn");
  const waste: WasteItem[] = [
    { cause: "fanout", label: "Parallel calls each wrote the same prefix", fix: "Save mode gates fan-out (npm run proxy)", ws: sum("fanout") },
    {
      cause: "warm-miss",
      label: "Missed a cache entry that should have been warm",
      fix: "Check cache keys, workspace/routing, and volatile bytes; a longer TTL will not help",
      ws: sum("warm-miss"),
    },
    {
      cause: "ttl-rewarm",
      label: "Prefix expired between uses (TTL re-warm)",
      fix: "Use a 1-hour TTL (Anthropic/Bedrock) or keep-warm pings",
      ws: sum("ttl-rewarm"),
    },
  ].map(({ ws, ...w }) => ({ ...w, cause: w.cause as WasteItem["cause"], usd: ws.reduce((s, x) => s + x.wasteUSD, 0), count: ws.length }));
  waste.push({
    cause: "trailing-calls",
    label: "Calls after the session's final tool",
    fix: "Stop the session when the final tool returns",
    usd: agentReports.reduce((s, a) => s + a.trailingCallUSD, 0),
    count: agentReports.reduce((s, a) => s + a.trailingCalls, 0),
  });
  waste.push({
    cause: "context-growth",
    label: "Carrying an ever-growing context",
    fix: "Checkpoint to disk and start a smaller context",
    usd: growth.reduce((s, f) => s + f.usd, 0),
    count: growth.length,
  });
  waste.push({
    cause: "compaction",
    label: "Frequent compactions re-warming the prefix",
    fix: "Compact less often; keep reusable instructions stable",
    usd: churn.reduce((s, f) => s + f.usd, 0),
    count: churn.length,
  });
  const wasteSorted = waste.filter((w) => w.count > 0).sort((a, b) => b.usd - a.usd);

  // Recommendations, ranked by estimated dollars at stake. Trivial items are dropped so the list stays
  // actionable; warm-misses are aggregated per model rather than listed per prefix.
  const recs: { usd: number; text: string }[] = [];
  for (const a of agentReports) {
    if (a.fanoutCollisions > 0)
      recs.push({
        usd: a.fanoutWasteUSD,
        text: `${a.agent}: ${num(a.fanoutCollisions)} parallel first calls each wrote the same prefix — turn on save mode to gate fan-out`,
      });
    if (a.firstCallCacheReadRate < 0.8 && a.sessions >= 3)
      recs.push({
        usd: a.avoidableWriteUSD,
        text: `${a.agent}: only ${(a.firstCallCacheReadRate * 100).toFixed(0)}% of sessions start with a cache read — run \`token-saver lint\` on a request to find the cause`,
      });
    if (a.rejectedToolCalls > 0) recs.push({ usd: 0, text: `${a.agent}: remove tools it cannot use (${a.rejectedToolNames.join(", ")})` });
    if (a.trailingCalls > 0)
      recs.push({ usd: a.trailingCallUSD, text: `${a.agent}: stop sessions when the final tool returns (${num(a.trailingCalls)} extra calls)` });
  }
  const warmByModel = new Map<string, number>();
  for (const r of recommend(sorted)) {
    if (r.action === "use-1h-ttl" && r.savingUSD >= 0.05)
      recs.push({ usd: r.savingUSD, text: `Prefix ${r.prefixHash.slice(0, 8)} on ${r.model}: switch to a 1-hour TTL (≈${usd(r.savingUSD)} saved)` });
    if (r.action === "keep-warm" && r.savingUSD >= 0.05)
      recs.push({ usd: r.savingUSD, text: `Prefix ${r.prefixHash.slice(0, 8)} on ${r.model}: keep it warm with pre-warm pings (≈${usd(r.savingUSD)} saved)` });
    if (r.warmMisses > 0) warmByModel.set(r.model, (warmByModel.get(r.model) ?? 0) + r.warmMisses);
  }
  const warmUSD = (m: string) => writes.filter((w) => w.cls === "warm-miss" && w.call.model === m).reduce((x, w) => x + w.wasteUSD, 0);
  for (const [m, n] of warmByModel)
    if (n >= 5)
      recs.push({
        usd: warmUSD(m),
        text: `${m}: ${num(n)} prefix writes missed an entry that should have been warm — check cache keys and routing; a longer TTL will not fix these`,
      });
  for (const f of ctx) recs.push({ usd: f.usd, text: `Session ${f.sessionId.slice(0, 8)}: ${f.action}` });
  const recommendations = recs.sort((x, y) => y.usd - x.usd).map((r) => (r.usd >= 0.01 ? `${r.text} [${usd(r.usd)}]` : r.text));

  const spend = split.input + split.write + split.read + split.output;
  return {
    generatedAt,
    source,
    empty: false,
    span: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), bucket },
    totals: {
      calls: sorted.length,
      sessions: sessions.size,
      agents: agentReports.length,
      models: models.size,
      spendUSD: spend,
      perSessionUSD: spend / sessions.size,
      cacheSavedUSD: cacheSaved,
      firstCallReadRate: firstCalls ? firstReads / firstCalls : 0,
      wasteUSD: wasteSorted.reduce((s, w) => s + w.usd, 0),
      unpricedCalls: unpriced,
      tokens,
    },
    split,
    series: [...points.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p),
    waste: wasteSorted,
    agents: agentReports.map((a) => ({
      agent: a.agent,
      sessions: a.sessions,
      calls: a.calls,
      spendUSD: a.costUSD,
      perSessionUSD: a.costPerSessionUSD,
      firstCallReadRate: a.firstCallCacheReadRate,
      ttlRewarms: a.ttlRewarms,
    })),
    models: [...models.values()].sort((a, b) => b.spendUSD - a.spendUSD),
    lint: [...lint.entries()].map(([rule, count]) => ({ rule, count })).sort((a, b) => b.count - a.count),
    recommendations,
  };
}
