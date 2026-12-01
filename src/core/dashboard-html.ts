/**
 * Render DashboardData as ONE self-contained HTML file: no external fonts, scripts or stylesheets,
 * no JavaScript required (charts are server-rendered SVG), light/dark via prefers-color-scheme.
 * It works offline and is safe to share: the ledger holds hashes and counts, never prompts or keys.
 *
 * Every string that came from the ledger (agent and model names, rule ids, recommendations) is
 * HTML-escaped: agent names arrive in an HTTP header any local process can set.
 */
import type { DashboardData, SeriesPoint } from "./dashboard.ts";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Escape, THEN turn `code` spans into <code>. Order matters: escaping first means a backtick span can
 *  never smuggle markup, because any < or > inside it is already &lt; / &gt;. */
export function inlineCode(s: string): string {
  return escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>");
}

export function fmtUSD(x: number): string {
  if (!Number.isFinite(x)) return "$0";
  const a = Math.abs(x);
  if (a >= 1000) return `$${x.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (a >= 1) return `$${x.toFixed(2)}`;
  if (a === 0) return "$0";
  return `$${x.toFixed(4)}`;
}
const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 && x > 0 ? 1 : 0)}%`;
const num = (x: number) => x.toLocaleString("en-US");

const SEGMENTS = [
  { key: "write", label: "Cache writes" },
  { key: "read", label: "Cache reads" },
  { key: "input", label: "Uncached input" },
  { key: "output", label: "Output" },
] as const;

function tickLabel(iso: string, bucket: DashboardData["span"]["bucket"]): string {
  const d = new Date(iso);
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  if (bucket === "hour") return `${String(d.getUTCHours()).padStart(2, "0")}:00`;
  return `${mon} ${d.getUTCDate()}`;
}

/** Stacked spend bars over time. */
function spendChart(series: SeriesPoint[], bucket: DashboardData["span"]["bucket"]): string {
  const W = 800;
  const H = 240;
  const L = 56;
  const R = 12;
  const T = 12;
  const B = 28;
  const max = Math.max(...series.map((p) => p.spend), 0) || 1;
  const n = series.length;
  const slot = (W - L - R) / Math.max(1, n);
  const bw = Math.max(1, Math.min(48, slot * 0.72));
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map(
      (f) =>
        `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}"/><text class="axis" x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end">${fmtUSD(max * f)}</text>`,
    )
    .join("");
  const every = Math.max(1, Math.ceil(n / 8));
  const bars = series
    .map((p, i) => {
      const x = L + i * slot + (slot - bw) / 2;
      let acc = 0;
      const rects = SEGMENTS.map(({ key, label }) => {
        const v = p[key];
        if (v <= 0) return "";
        const y1 = y(acc + v);
        const h = y(acc) - y1;
        acc += v;
        return `<rect class="seg-${key}" x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0.5, h).toFixed(1)}"><title>${escapeHtml(`${tickLabel(p.t, bucket)} · ${label}: ${fmtUSD(v)}`)}</title></rect>`;
      }).join("");
      const tick =
        i % every === 0
          ? `<text class="axis" x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${escapeHtml(tickLabel(p.t, bucket))}</text>`
          : "";
      return `<g>${rects}<title>${escapeHtml(`${tickLabel(p.t, bucket)}: ${fmtUSD(p.spend)} over ${p.calls} calls`)}</title></g>${tick}`;
    })
    .join("");
  const legend = SEGMENTS.map(({ key, label }) => `<span class="key"><i class="sw seg-${key}"></i>${label}</span>`).join("");
  return `<div class="chart"><svg class="wide" viewBox="0 0 ${W} ${H}" role="img" aria-label="Spend over time by component, peak ${fmtUSD(max)} per ${bucket}">${grid}${bars}</svg></div><div class="legend">${legend}</div>`;
}

/** First-call cache-read rate per bucket (only buckets with first calls). */
function rateChart(series: SeriesPoint[], bucket: DashboardData["span"]["bucket"]): string {
  // Sized for a half-width card so labels render at ~11px; R leaves room for the last date label.
  const W = 520;
  const H = 220;
  const L = 44;
  const R = 30;
  const T = 12;
  const B = 28;
  const pts = series
    .map((p, i) => ({ i, t: p.t, rate: p.firstCalls ? p.firstReads / p.firstCalls : undefined, n: p.firstCalls }))
    .filter((p) => p.rate !== undefined) as { i: number; t: string; rate: number; n: number }[];
  const n = series.length;
  const x = (i: number) => L + (n <= 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R));
  const y = (v: number) => T + (H - T - B) * (1 - v);
  const grid = [0, 0.5, 0.8, 1]
    .map(
      (f) =>
        `<line class="grid${f === 0.8 ? " target" : ""}" x1="${L}" x2="${W - R}" y1="${y(f)}" y2="${y(f)}"/><text class="axis" x="${L - 6}" y="${y(f) + 4}" text-anchor="end">${f * 100}%</text>`,
    )
    .join("");
  const path = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.rate).toFixed(1)}`).join(" ");
  const dots = pts
    .map(
      (p) =>
        `<circle class="dot" cx="${x(p.i).toFixed(1)}" cy="${y(p.rate).toFixed(1)}" r="3.5"><title>${escapeHtml(`${tickLabel(p.t, bucket)}: ${pct(p.rate)} of ${p.n} sessions started with a cache read`)}</title></circle>`,
    )
    .join("");
  const every = Math.max(1, Math.ceil(n / 8));
  const ticks = series
    .map((p, i) =>
      i % every === 0 ? `<text class="axis" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${escapeHtml(tickLabel(p.t, bucket))}</text>` : "",
    )
    .join("");
  return `<div class="chart"><svg class="half" viewBox="0 0 ${W} ${H}" role="img" aria-label="First-call cache-read rate over time; dashed line marks the 80% healthy level">${grid}${path ? `<path class="line" d="${path}"/>` : ""}${dots}${ticks}</svg></div>`;
}

/** Horizontal bars for a ranked list. */
function hbars(items: { label: string; value: number; note?: string }[], fmt: (v: number) => string): string {
  const max = Math.max(...items.map((i) => i.value), 0) || 1;
  return `<div class="hbars">${items
    .map(
      (i) =>
        `<div class="hbar"><div class="hlabel">${escapeHtml(i.label)}</div><div class="htrack"><div class="hfill" style="width:${((i.value / max) * 100).toFixed(1)}%"></div></div><div class="hval">${fmt(i.value)}</div>${i.note ? `<div class="hnote">${escapeHtml(i.note)}</div>` : ""}</div>`,
    )
    .join("")}</div>`;
}

const CSS = `
:root{--bg:#f7f7f5;--card:#fff;--ink:#1c1c1a;--muted:#6b6b66;--line:#e4e4df;--accent:#2563eb;
--write:#d97706;--read:#16a34a;--input:#2563eb;--output:#7c3aed;--warn:#b45309;--good:#15803d;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--card:#1e1e1c;--ink:#ecece8;--muted:#a3a39c;--line:#33332f;--accent:#60a5fa;
--write:#fbbf24;--read:#4ade80;--input:#60a5fa;--output:#a78bfa;--warn:#fbbf24;--good:#4ade80;color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:1080px;margin:0 auto;padding:24px 16px 48px}
header h1{font-size:22px;margin:0 0 4px}header p{margin:0;color:var(--muted)}
.live{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:999px;background:var(--read);color:var(--card);font-size:12px;font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:20px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px}
.kpi b{display:block;font-size:22px;font-variant-numeric:tabular-nums}.kpi span{color:var(--muted);font-size:12px}
.kpi.good b{color:var(--good)}.kpi.warn b{color:var(--warn)}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:12px 0}
section h2{font-size:15px;margin:0 0 10px}section p.sub{margin:-4px 0 10px;color:var(--muted);font-size:13px}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}.cols section{margin:0}
svg{width:100%;height:auto;display:block}.chart{overflow-x:auto}svg.wide{min-width:600px}svg.half{min-width:440px}
svg .grid{stroke:var(--line);stroke-width:1}svg .grid.target{stroke-dasharray:4 4;stroke:var(--good)}
svg .axis{fill:var(--muted);font-size:11px}svg .line{fill:none;stroke:var(--accent);stroke-width:2}svg .dot{fill:var(--accent)}
.seg-write{fill:var(--write);background:var(--write)}.seg-read{fill:var(--read);background:var(--read)}
.seg-input{fill:var(--input);background:var(--input)}.seg-output{fill:var(--output);background:var(--output)}
.legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:6px;color:var(--muted);font-size:12px}.key{display:inline-flex;align-items:center;gap:6px}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px}
.hbars{display:grid;gap:10px}.hbar{display:grid;grid-template-columns:minmax(120px,38%) 1fr auto;gap:4px 10px;align-items:center}
.hlabel{font-size:13px;overflow-wrap:anywhere}.htrack{background:var(--line);border-radius:4px;height:10px;overflow:hidden}
.hfill{background:var(--warn);height:100%}.hval{font-variant-numeric:tabular-nums;font-size:13px;text-align:right}
.hnote{grid-column:1/-1;color:var(--muted);font-size:12px;margin-top:-2px}
.tbl{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--muted);font-weight:600}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}td.bad{color:var(--warn)}td.ok{color:var(--good)}
ol.recs{margin:0;padding-left:20px}ol.recs code,.hnote code{background:var(--line);padding:0 4px;border-radius:3px;font-size:12px}ol.recs li{margin:4px 0;overflow-wrap:anywhere}
.empty{text-align:center;padding:48px 16px;color:var(--muted)}.empty code{background:var(--line);padding:2px 6px;border-radius:4px}
footer{color:var(--muted);font-size:12px;margin-top:20px}
`;

/**
 * No scripts, no network; inline styles only (the page's own stylesheet). This is the policy embedded in
 * the HTML <meta> tag, so it also protects the static file.
 */
export const DASHBOARD_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
/** frame-ancestors only works as an HTTP header (browsers ignore it, with an error, in <meta>). */
export const DASHBOARD_CSP_HEADER = `${DASHBOARD_CSP}; frame-ancestors 'none'`;

export interface RenderOptions {
  /** Live mode: auto-refresh while served by the proxy. */
  live?: boolean;
  refreshSeconds?: number;
}

export function renderDashboard(d: DashboardData, opts: RenderOptions = {}): string {
  const refresh = opts.live ? `<meta http-equiv="refresh" content="${Math.max(5, opts.refreshSeconds ?? 15)}">` : "";
  // Defense in depth: the page needs no JavaScript and no network, so forbid both. Even if an escaping
  // mistake ever let markup through, no script could run and nothing could be fetched or sent.
  const csp = `<meta http-equiv="Content-Security-Policy" content="${DASHBOARD_CSP}">`;
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1">${refresh}<title>Token-Saver dashboard</title><style>${CSS}</style></head><body><main>`;
  const live = opts.live ? `<span class="live" title="Refreshes every ${Math.max(5, opts.refreshSeconds ?? 15)} seconds">LIVE</span>` : "";
  const data = `<script type="application/json" id="token-saver-data">${JSON.stringify(d).replace(/</g, "\\u003c")}</script>`;
  const foot = `<footer>Generated ${escapeHtml(d.generatedAt)} from ${escapeHtml(d.source)}. Costs use list prices${d.totals.unpricedCalls ? `; ${num(d.totals.unpricedCalls)} calls on unpriced models count tokens only` : ""}. The ledger holds hashes, token counts and timings — never prompts, code or keys.</footer>`;

  if (d.empty) {
    return `${head}<header><h1>Token-Saver dashboard${live}</h1></header><div class="empty"><p>No calls recorded yet.</p><p>Start the proxy (<code>npm run proxy</code>), point your coding tool at it, and this page fills in.</p></div>${foot}${data}</main></body></html>`;
  }

  const t = d.totals;
  const kpis = [
    { v: fmtUSD(t.spendUSD), l: `spend · ${num(t.calls)} calls`, c: "" },
    { v: fmtUSD(t.perSessionUSD), l: `per session · ${num(t.sessions)} sessions`, c: "" },
    { v: fmtUSD(t.cacheSavedUSD), l: "saved by cache reads", c: "good" },
    { v: fmtUSD(t.wasteUSD), l: "avoidable spend found", c: t.wasteUSD > 0 ? "warn" : "good" },
    { v: pct(t.firstCallReadRate), l: "sessions start with a cache read", c: t.firstCallReadRate >= 0.8 ? "good" : "warn" },
  ]
    .map((k) => `<div class="kpi ${k.c}"><b>${k.v}</b><span>${k.l}</span></div>`)
    .join("");

  const span =
    d.span.from && d.span.to
      ? `${new Date(d.span.from).toUTCString().slice(5, 22)} – ${new Date(d.span.to).toUTCString().slice(5, 22)} UTC · per ${d.span.bucket}`
      : "";
  const spendSec = `<section><h2>Spend over time</h2><p class="sub">${escapeHtml(span)}</p>${spendChart(d.series, d.span.bucket)}</section>`;
  const rateSec = `<section><h2>Sessions starting with a cache read</h2><p class="sub">The single best health signal. Dashed line: 80%.</p>${rateChart(d.series, d.span.bucket)}</section>`;

  const wasteSec = d.waste.length
    ? `<section><h2>Avoidable spend by cause</h2><p class="sub">Each cache write is counted under one cause only.</p>${hbars(
        d.waste.map((w) => ({ label: `${w.label} (${num(w.count)})`, value: w.usd, note: w.fix })),
        fmtUSD,
      )}</section>`
    : `<section><h2>Avoidable spend by cause</h2><p class="sub">Nothing to fix — no avoidable cache writes, trailing calls, or context problems found.</p></section>`;

  const modelSec = `<section><h2>Spend by model</h2>${hbars(
    d.models.map((m) => ({
      label: m.model,
      value: m.spendUSD,
      note: `${num(m.calls)} calls · ${pct(m.readShare)} of input read from cache${m.priced ? "" : " · unpriced"}`,
    })),
    fmtUSD,
  )}</section>`;

  const agentRows = d.agents
    .map(
      (a) =>
        `<tr><td>${escapeHtml(a.agent)}</td><td class="n">${num(a.sessions)}</td><td class="n">${num(a.calls)}</td><td class="n">${fmtUSD(a.spendUSD)}</td><td class="n">${fmtUSD(a.perSessionUSD)}</td><td class="n ${a.firstCallReadRate >= 0.8 ? "ok" : "bad"}">${pct(a.firstCallReadRate)}</td><td class="n">${num(a.ttlRewarms)}</td></tr>`,
    )
    .join("");
  const agentSec = `<section><h2>Agents</h2><div class="tbl"><table><thead><tr><th>Agent</th><th class="n">Sessions</th><th class="n">Calls</th><th class="n">Spend</th><th class="n">Per session</th><th class="n">First-call reads</th><th class="n">TTL re-warms</th></tr></thead><tbody>${agentRows}</tbody></table></div></section>`;

  const lintSec = d.lint.length
    ? `<section><h2>Cache problems seen</h2><p class="sub">Calls flagged per lint rule.</p><div class="tbl"><table><thead><tr><th>Rule</th><th class="n">Calls</th></tr></thead><tbody>${d.lint
        .slice(0, 15)
        .map((l) => `<tr><td><code>${escapeHtml(l.rule)}</code></td><td class="n">${num(l.count)}</td></tr>`)
        .join("")}</tbody></table></div></section>`
    : "";

  const recSec = d.recommendations.length
    ? `<section><h2>What to do next</h2><ol class="recs">${d.recommendations
        .slice(0, 12)
        .map((r) => `<li>${inlineCode(r)}</li>`)
        .join("")}</ol></section>`
    : "";

  return `${head}<header><h1>Token-Saver dashboard${live}</h1><p>${num(t.agents)} agents · ${num(t.models)} models · ${num(t.tokens.read + t.tokens.write + t.tokens.input).toString()} input tokens (${pct(
    t.tokens.read / Math.max(1, t.tokens.read + t.tokens.write + t.tokens.input),
  )} from cache)</p></header><div class="kpis">${kpis}</div>${spendSec}<div class="cols">${rateSec}${wasteSec}</div>${recSec}<div class="cols">${modelSec}${lintSec}</div>${agentSec}${foot}${data}</main></body></html>`;
}
