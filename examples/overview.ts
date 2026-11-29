/**
 * npm run docs:overview — regenerate docs/assets/token-saver-overview.html, the one-page feature overview.
 *
 * One self-contained file: the real dashboard screenshot is embedded as a data: URI, there is no
 * JavaScript, and the same strict Content-Security-Policy as the dashboard forbids scripts and network.
 * The PNG version (docs/assets/token-saver-overview.png) is a screenshot of this page at 1280 px wide; any
 * headless browser can regenerate it (see docs/09-feature-tour.md).
 *
 * The figures below are the measured results of the release named in `FIGURES_AS_OF`. Update them
 * when a release changes a number; each one cites the command that reproduces it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { DASHBOARD_CSP } from "../src/core/dashboard-html.ts";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
const FIGURES_AS_OF = "0.12.0";
const shot = readFileSync(new URL("../docs/assets/dashboard.png", import.meta.url)).toString("base64");

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A command as <code>, where each argument is unbreakable so "--save" can never wrap as "--" / "save". */
const cmd = (c: string) =>
  `<code>${c
    .split(" ")
    .map((t) => `<span class="tok">${esc(t)}</span>`)
    .join(" ")}</code>`;

/** Feature groups. `cmd` is the command a user runs; every one exists in package.json or the CLI. */
const GROUPS: { title: string; tag: string; items: { name: string; what: string; cmd: string }[] }[] = [
  {
    title: "Save",
    tag: "save",
    items: [
      { name: "Prefix stabilizer", what: "Moves dates, paths and run IDs after the reusable prompt so jobs share one cache entry", cmd: "npm run proxy" },
      { name: "Fan-out gate", what: "Parallel siblings: one writes the shared prefix, the rest wait and read", cmd: "npm run proxy" },
      { name: "TTL advice", what: "1-hour TTL or keep-warm pings, recommended only where they actually help", cmd: "npm run cache" },
      { name: "Context checks", what: "Flags ballooning conversations and compaction churn worth a checkpoint", cmd: "npm run cache" },
    ],
  },
  {
    title: "See",
    tag: "see",
    items: [
      { name: "Fleet report", what: "Per agent: cost/session, first-call cache reads, avoidable writes, wasted calls", cmd: "npm run report" },
      { name: "Dashboard", what: "One offline HTML file, or live while the proxy runs; waste by cause, ranked fixes", cmd: "npm run dashboard" },
      { name: "Cache linter", what: "32 rules across the four providers, each naming its fix", cmd: "token-saver lint req.json" },
    ],
  },
  {
    title: "Count",
    tag: "count",
    items: [
      { name: "Token estimator", what: "BPE-shaped, no dependencies: 6% error vs 31% for characters ÷ 4 on held-out text", cmd: "npm run tokens -- req.json" },
      { name: "Calibration", what: "Learns each model's real tokenizer ratio from your own cache reads", cmd: "npm run calibrate" },
      {
        name: "Exact counts",
        what: "Free count endpoints (Anthropic, Gemini); one call calibrates a model",
        cmd: "token-saver tokens req.json --exact --save",
      },
    ],
  },
  {
    title: "Decide",
    tag: "decide",
    items: [
      {
        name: "Cache-safe experiments",
        what: "Model/effort A/B per session, judged by acted-on outcomes, non-inferiority rule",
        cmd: "token-saver experiment exp.json out.jsonl",
      },
      { name: "Live verify", what: "Two real requests prove caching on your own account (a few cents)", cmd: "npm run verify -- --yes" },
    ],
  },
];

const PROVIDERS = [
  { name: "Anthropic", note: "Claude Code, API · cache_control" },
  { name: "OpenAI", note: "Codex, SDK · Responses & Chat" },
  { name: "Google Gemini", note: "generateContent · implicit cache" },
  { name: "Amazon Bedrock", note: "Converse · cachePoint, API key" },
];

const RUNS = ["CLI", "Local proxy", "OpenCode plugin", "Docker image", "Dev Container", "npm package"];

const PROOF = [
  { v: "87%", l: "Claude demo", c: "npm run demo" },
  { v: "87%", l: "OpenAI demo", c: "npm run demo:openai" },
  { v: "78%", l: "1h vs 5m TTL", c: "npm run demo:ttl" },
  { v: "81% / 84%", l: "Gemini / Bedrock", c: "npm run demo:providers" },
  { v: "6%", l: "token-count error (was 31%)", c: "npm run tokenizer:accuracy" },
  { v: "169", l: "tests, CI-enforced coverage", c: "npm test · npm run coverage" },
];

const TIMELINE = [
  ["0.1", "Core: stabilizer, linter, gate, report, experiments"],
  ["0.2", "OpenAI + ChatGPT validation"],
  ["0.3", "TTL and context strategies"],
  ["0.4", "Live verify, coverage, repo hygiene"],
  ["0.5", "npm package, live CI proof"],
  ["0.6", "Docker + Dev Container"],
  ["0.7", "Gemini + Bedrock adapters"],
  ["0.8", "Real token counting"],
  ["0.9", "Coverage 79% → 94.6%, 3 bugs fixed"],
  ["0.10", "Dashboard; docs; deploy helper"],
  ["0.11", "Landing page, demo & publish guide"],
  ["0.12", "Renamed to Token-Saver"],
];

const CSS = `
:root{--bg:#f7f7f5;--card:#fff;--ink:#1c1c1a;--muted:#6b6b66;--line:#e4e4df;
--save:#16a34a;--see:#2563eb;--count:#7c3aed;--decide:#d97706;--hero:#1c1c1a;--heroink:#f7f7f5;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--card:#1e1e1c;--ink:#ecece8;--muted:#a3a39c;--line:#33332f;
--save:#4ade80;--see:#60a5fa;--count:#a78bfa;--decide:#fbbf24;--hero:#262624;--heroink:#ecece8;color-scheme:dark}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:1240px;margin:0 auto;padding:28px 20px 36px}
.hero{background:var(--hero);color:var(--heroink);border-radius:14px;padding:26px 28px;display:grid;grid-template-columns:1.1fr 1fr;gap:24px;align-items:center}
.hero h1{margin:0;font-size:34px;letter-spacing:-.5px}.hero .v{font-size:13px;opacity:.75;margin-left:8px;font-weight:500}
.hero p{margin:8px 0 0;font-size:16px;opacity:.9;max-width:520px}
.flow{display:grid;grid-template-columns:1fr auto 1fr auto 1fr;gap:8px;align-items:center;font-size:13px;text-align:center}
.flow div{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:10px 6px}
.flow div b{display:block;font-size:14px}.flow .p{border-color:var(--save)}.flow span{opacity:.6;font-size:18px}
.groups{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0}
.g{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;border-top:4px solid var(--c)}
.g h2{margin:0 0 8px;font-size:15px;color:var(--c);text-transform:uppercase;letter-spacing:.06em}
.f{padding:8px 0;border-top:1px solid var(--line)}.f:first-of-type{border-top:0}
.f b{display:block;font-size:14px}.f p{margin:2px 0 4px;color:var(--muted);font-size:12.5px}
code{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--line);padding:1px 6px;border-radius:4px;overflow-wrap:break-word;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.tok{white-space:nowrap}@media (max-width:380px){.tok{white-space:normal}}
.save{--c:var(--save)}.see{--c:var(--see)}.count{--c:var(--count)}.decide{--c:var(--decide)}
.mid{display:grid;grid-template-columns:1.45fr 1fr;gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px}
.card h3{margin:0 0 10px;font-size:15px}.card p.sub{margin:-6px 0 10px;color:var(--muted);font-size:12.5px}
.shot{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:8px}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{border:1px solid var(--line);border-radius:999px;padding:5px 12px;font-size:13px}
.prov{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}.prov div{border:1px solid var(--line);border-radius:10px;padding:9px 10px}
.prov b{display:block;font-size:14px}.prov .note{color:var(--muted);font-size:12px}
.proof{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}.proof div{border:1px solid var(--line);border-radius:10px;padding:9px 10px}
.proof b{display:block;font-size:20px;color:var(--save)}.proof .lbl{display:block;font-size:12px;margin-bottom:3px}.proof code{font-size:11px}
.safe{margin-top:12px;font-size:12.5px;color:var(--muted)}.safe b{color:var(--ink)}
.time{display:grid;grid-template-columns:repeat(10,1fr);gap:6px;margin-top:12px}
.time div{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px;font-size:11.5px;color:var(--muted)}
.time b{display:block;color:var(--ink);font-size:13px}
footer{margin-top:14px;color:var(--muted);font-size:12px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
@media (max-width:900px){.hero,.mid{grid-template-columns:1fr}.groups{grid-template-columns:1fr 1fr}.time{grid-template-columns:repeat(5,1fr)}.proof{grid-template-columns:1fr 1fr}}
.groups>*,.mid>*,.prov>*,.proof>*,.time>*{min-width:0}
@media (max-width:520px){.groups,.prov{grid-template-columns:1fr}.flow{grid-template-columns:1fr}.flow span{transform:rotate(90deg)}}
`;

export function renderOverview(): string {
  const groups = GROUPS.map(
    (g) =>
      `<section class="g ${g.tag}"><h2>${esc(g.title)}</h2>${g.items.map((i) => `<div class="f"><b>${esc(i.name)}</b><p>${esc(i.what)}</p>${cmd(i.cmd)}</div>`).join("")}</section>`,
  ).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${DASHBOARD_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Token-Saver — feature overview</title><style>${CSS}</style></head><body><main>
<header class="hero"><div><h1>Token-Saver<span class="v">v${esc(pkg.version)}</span></h1><p>Stop paying twice for the same prompt. Token-Saver keeps the prompt cache working for AI coding agents, shows where the money goes, and helps pick the cheapest model that still does the job.</p></div>
<div class="flow"><div><b>Your coding tool</b>Claude Code · Codex · OpenCode · SDKs</div><span>→</span><div class="p"><b>Token-Saver</b>proxy or plugin, on your machine</div><span>→</span><div><b>AI provider</b>Anthropic · OpenAI · Gemini · Bedrock</div></div></header>
<div class="groups">${groups}</div>
<div class="mid"><section class="card"><h3>The dashboard</h3><p class="sub">Offline HTML file or live view · spend over time, cache-read health, avoidable spend by cause, ranked fixes. Sample week shown (synthetic).</p><img class="shot" src="data:image/png;base64,${shot}" alt="Token-Saver dashboard: spend falls and first-call cache reads jump from under 10% to over 90% when save mode is turned on"></section>
<section class="card"><h3>Works with</h3><div class="prov">${PROVIDERS.map((p) => `<div><b>${esc(p.name)}</b><span class="note">${esc(p.note)}</span></div>`).join("")}</div>
<h3>Runs as</h3><div class="chips">${RUNS.map((r) => `<span class="chip">${esc(r)}</span>`).join("")}</div>
<h3 style="margin-top:14px">Measured, not claimed</h3><div class="proof">${PROOF.map((p) => `<div><b>${esc(p.v)}</b><span class="lbl">${esc(p.l)}</span>${cmd(p.c)}</div>`).join("")}</div>
<p class="safe"><b>Local and private.</b> Binds to 127.0.0.1 · never stores prompts, code or keys · zero runtime dependencies · dashboards block all scripts and network. Demo savings are modeled at list prices; ${cmd("npm run verify -- --yes")} proves caching on your own bill.</p></section></div>
<div class="time">${TIMELINE.map(([v, t]) => `<div><b>v${esc(v!)}</b>${esc(t!)}</div>`).join("")}</div>
<footer><span>MIT licensed · Node 22+ · figures as of v${FIGURES_AS_OF}</span><span>Start here: docs/setup-guide.md · Feature tour: docs/09-feature-tour.md</span></footer>
</main></body></html>`;
}

if (process.argv[1] && process.argv[1].endsWith("overview.ts")) {
  const out = new URL("../docs/assets/token-saver-overview.html", import.meta.url);
  writeFileSync(out, renderOverview());
  console.log(`Wrote docs/assets/token-saver-overview.html (v${pkg.version}). Screenshot it at 1280 px wide for the PNG.`);
}
