/**
 * npm run docs:site — build the GitHub Pages landing page into `site/`.
 *
 * `site/` is a self-contained static site: index.html (this page), the two demos and the images it
 * links, all with relative paths, and a .nojekyll marker. It is deployed by
 * .github/workflows/pages.yml and can also be opened straight from disk. No JavaScript is required —
 * the hero animation is pure CSS and respects `prefers-reduced-motion` — and nothing is fetched from
 * the network. The figures come from one table below and from package.json, so they stay in sync.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(ROOT + "package.json", "utf8")) as { version: string; repository?: { url?: string }; homepage?: string };

/** The GitHub repo base URL, taken from package.json so `npm run github:setup` also fixes this page. */
export function repoBase(p = pkg): string {
  const src = p.repository?.url ?? p.homepage ?? "https://github.com/your-org/token-saver";
  const m = /github\.com[/:]([^/]+)\/([^/.#]+)/.exec(src);
  return m ? `https://github.com/${m[1]}/${m[2]}` : "https://github.com/your-org/token-saver";
}
const GH = repoBase();

const PROOF = [
  { v: "87%", l: "cheaper on the Claude demo" },
  { v: "6%", l: "token-count error (was 31%)" },
  { v: "4", l: "providers supported" },
  { v: "0", l: "runtime dependencies" },
];

const FEATURES = [
  {
    icon: "◆",
    title: "Stabilize the prompt",
    body: "Moves the date, folder and run IDs that change each job out of the reusable part, so the provider's cache keeps hitting.",
  },
  {
    icon: "⚡",
    title: "Gate parallel calls",
    body: "When sub-agents fire together, one writes the shared prompt and the rest read it, instead of all paying to store it at once.",
  },
  {
    icon: "▮",
    title: "See every dollar",
    body: "A report and an offline dashboard show spend over time, cache-read health, and avoidable spend by cause, with the fix for each.",
  },
  { icon: "◱", title: "Count tokens properly", body: "A tokenizer-shaped estimator about 5× more accurate than characters ÷ 4, and exact counts on request." },
  {
    icon: "⚖",
    title: "Pick the cheaper model safely",
    body: "A/B a model or effort level per session, judged by whether people acted on the output, promoted only if quality holds.",
  },
  {
    icon: "✓",
    title: "Prove it on your bill",
    body: "Two real requests confirm caching works on your own account, for a few cents. Demo numbers are modeled; this one isn't.",
  },
];

const PROVIDERS = [
  { name: "Anthropic", note: "Claude Code · API" },
  { name: "OpenAI", note: "Codex · SDKs" },
  { name: "Google Gemini", note: "generateContent" },
  { name: "Amazon Bedrock", note: "Converse · API key" },
];

const RUNS = ["CLI", "Local proxy", "OpenCode plugin", "Docker", "Dev Container", "npm"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Seven day-bars: days 1–3 tall and orange (paying writes), days 4–7 short and green (reading). */
const BARS = [96, 94, 92, 42, 40, 42, 38];

const CSS = `
:root{
  --bg:#0e0e0d;--panel:#16161a;--card:#1b1b20;--ink:#ececE8;--muted:#9a9a93;--line:#2a2a30;
  --accent:#5b8cff;--save:#34d399;--write:#f59e0b;--read:#34d399;--output:#a78bfa;--hero1:#101014;--hero2:#171a26;--ink:#ecece8;
}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1060px;margin:0 auto;padding:0 20px}
nav{position:sticky;top:0;z-index:20;background:rgba(14,14,13,.82);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav .wrap{display:flex;align-items:center;gap:18px;height:56px}
nav .brand{font-weight:700;font-size:18px;letter-spacing:-.3px}
nav .brand b{color:var(--save)}
nav .links{margin-left:auto;display:flex;gap:18px;font-size:14px;color:var(--muted)}
nav .links a{color:var(--muted)}nav .links a:hover{color:var(--ink);text-decoration:none}
@media(max-width:680px){nav .links a.opt{display:none}}
.btn{display:inline-block;padding:11px 18px;border-radius:9px;font-weight:600;font-size:15px;border:1px solid transparent}
.btn.primary{background:var(--save);color:#06281c}.btn.primary:hover{filter:brightness(1.08);text-decoration:none}
.btn.ghost{border-color:var(--line);color:var(--ink)}.btn.ghost:hover{border-color:var(--muted);text-decoration:none}
.hero{background:linear-gradient(160deg,var(--hero1),var(--hero2));border-bottom:1px solid var(--line)}
.hero .wrap{display:grid;grid-template-columns:1.05fr .95fr;gap:36px;align-items:center;padding:64px 20px 72px}
.hero h1{font-size:44px;line-height:1.08;letter-spacing:-1px;margin:0 0 14px}
.hero h1 .hl{color:var(--save)}
.hero p.sub{font-size:19px;color:#c9c9c2;margin:0 0 26px;max-width:30em}
.hero .cta{display:flex;gap:12px;flex-wrap:wrap}
.hero .meta{margin-top:18px;color:var(--muted);font-size:13px}
.hero .meta code{background:#000;border:1px solid var(--line);border-radius:6px;padding:2px 7px;color:#d7d7d0}
@media(max-width:860px){.hero .wrap{grid-template-columns:1fr;padding:44px 20px 52px}.hero h1{font-size:34px}}

/* --- animated hero chart --- */
.demo{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 18px 14px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.demo .top{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
.demo .title{font-size:13px;color:var(--muted)}
.demo .switch{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted)}
.demo .track{width:38px;height:20px;border-radius:999px;background:#3a2a12;position:relative;border:1px solid var(--line)}
.demo .knob{position:absolute;top:1px;left:1px;width:16px;height:16px;border-radius:50%;background:var(--write);animation:knob 8s ease-in-out infinite}
.demo .switch .lbl{min-width:84px;text-align:right}
.chart{height:168px;display:flex;align-items:flex-end;gap:10px;padding:6px 2px 0}
.bar{flex:1;border-radius:5px 5px 0 0;background:linear-gradient(var(--write),#b45309);transform-origin:bottom;animation:bar 8s ease-in-out infinite;position:relative}
.bar::after{content:"";position:absolute;inset:0;border-radius:5px 5px 0 0;background:linear-gradient(var(--read),#059669);opacity:0;animation:recolor 8s ease-in-out infinite}
.axis{display:flex;justify-content:space-between;font-size:10px;color:#6b6b63;margin-top:6px}
.save-tag{position:relative;height:0}
.save-tag span{position:absolute;right:0;top:-150px;background:var(--save);color:#06281c;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;opacity:0;animation:tag 8s ease-in-out infinite}
.readout{display:flex;justify-content:space-between;align-items:baseline;margin-top:10px;padding-top:10px;border-top:1px solid var(--line)}
.readout .big{font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}
.readout .pct{color:var(--save);font-weight:700}
.readout .cap{font-size:12px;color:var(--muted)}
@keyframes bar{0%,34%{transform:scaleY(var(--h))}44%,96%,100%{transform:scaleY(var(--hs))}}
@keyframes recolor{0%,36%{opacity:0}46%,100%{opacity:1}}
@keyframes knob{0%,34%{left:1px;background:var(--write)}44%,96%,100%{left:19px;background:var(--save)}}
@keyframes tag{0%,36%{opacity:0;transform:translateY(4px)}46%,92%{opacity:1;transform:translateY(0)}100%{opacity:0}}
.price::before{content:"$0.63";animation:price 8s ease-in-out infinite}
@keyframes price{0%,34%{content:"$0.63"}44%,100%{content:"$0.08"}}
.sw-on,.sw-off{transition:opacity .3s}
@media (prefers-reduced-motion: reduce){
  .bar{animation:none;transform:scaleY(var(--hs))}
  .bar::after{animation:none;opacity:1}
  .knob{animation:none;left:19px;background:var(--save)}
  .save-tag span{animation:none;opacity:1}
  .price::before{content:"$0.08";animation:none}
}

section{padding:62px 0;border-bottom:1px solid var(--line)}
section h2{font-size:30px;letter-spacing:-.5px;margin:0 0 8px;text-align:center}
section .lead{text-align:center;color:var(--muted);max-width:40em;margin:0 auto 34px}
.proof{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;max-width:820px;margin:0 auto}
.proof div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;text-align:center}
.proof b{display:block;font-size:30px;color:var(--save);font-variant-numeric:tabular-nums}
.proof span{font-size:13px;color:var(--muted)}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.feat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px}
.feat .ic{font-size:20px;color:var(--save)}
.feat h3{margin:8px 0 6px;font-size:17px}
.feat p{margin:0;color:var(--muted);font-size:14.5px}
@media(max-width:820px){.grid3{grid-template-columns:1fr 1fr}.proof{grid-template-columns:1fr 1fr}}
@media(max-width:520px){.grid3{grid-template-columns:1fr}}
.story{background:var(--panel)}
.story .wrap{max-width:720px}
.story h2{text-align:left}
.story p{color:#c9c9c2;font-size:17px}
.story blockquote{margin:22px 0;padding:14px 20px;border-left:3px solid var(--save);color:var(--ink);background:var(--card);border-radius:0 10px 10px 0}
.story .sign{color:var(--muted);font-size:14px;margin-top:22px}
.demolinks{display:grid;grid-template-columns:1fr 1fr;gap:16px;max-width:820px;margin:0 auto}
.demolinks a.tile{display:block;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;color:var(--ink)}
.demolinks a.tile:hover{border-color:var(--save);text-decoration:none}
.demolinks .shot{display:block;width:100%;border-radius:8px;border:1px solid var(--line);margin-bottom:12px}
.demolinks h3{margin:0 0 4px;font-size:17px}.demolinks p{margin:0;color:var(--muted);font-size:14px}
@media(max-width:620px){.demolinks{grid-template-columns:1fr}}
.chips{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.chip{border:1px solid var(--line);border-radius:999px;padding:7px 14px;font-size:14px;color:var(--muted)}
.chip b{color:var(--ink);font-weight:600}
.install code{display:block;max-width:680px;margin:0 auto;background:#000;border:1px solid var(--line);border-radius:12px;padding:18px 20px;color:#d7d7d0;font:14px/1.9 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.install .c{color:#6b6b63}
.safe{max-width:720px;margin:26px auto 0;color:var(--muted);font-size:14px;text-align:center}
footer{padding:40px 0;color:var(--muted);font-size:14px}
footer .wrap{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
footer a{color:var(--muted)}footer a:hover{color:var(--ink)}
`;

function heroChart(): string {
  const bars = BARS.map((h) => {
    const hs = Math.round(h * 0.42);
    return `<div class="bar" style="--h:${(h / 100).toFixed(2)};--hs:${(hs / 100).toFixed(2)};height:140px"></div>`;
  }).join("");
  return `<div class="demo" role="img" aria-label="Animated chart: when save mode turns on, the daily cost bars drop and turn green, and the total falls from 0.63 to 0.08 dollars, an 87% cut.">
  <div class="top"><span class="title">Cost per day</span>
    <span class="switch"><span class="lbl">save mode</span><span class="track"><span class="knob"></span></span></span></div>
  <div class="save-tag"><span>save mode on &#8594; cache working</span></div>
  <div class="chart">${bars}</div>
  <div class="axis"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
  <div class="readout"><span class="big price"></span><span class="cap">per 1k agent calls &middot; <span class="pct">87% less</span></span></div>
</div>`;
}

export function renderSite(): string {
  const proof = PROOF.map((p) => `<div><b>${esc(p.v)}</b><span>${esc(p.l)}</span></div>`).join("");
  const feats = FEATURES.map((f) => `<div class="feat"><div class="ic">${f.icon}</div><h3>${esc(f.title)}</h3><p>${esc(f.body)}</p></div>`).join("");
  const provs = PROVIDERS.map((p) => `<span class="chip"><b>${esc(p.name)}</b> &middot; ${esc(p.note)}</span>`).join("");
  const runs = RUNS.map((r) => `<span class="chip">${esc(r)}</span>`).join("");
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self'; frame-src 'self'; base-uri 'none'">
<title>Token-Saver — stop paying twice for the same prompt</title>
<meta name="description" content="Token-Saver keeps the prompt cache working for AI coding agents, shows where the token money goes, and helps pick the cheapest model that still does the job. Free, local, open-source.">
<style>${CSS}</style></head><body>
<nav><div class="wrap"><span class="brand">Token-Saver<b>.</b></span>
  <span class="links"><a href="#how">How it works</a><a class="opt" href="#story">Why</a><a href="#demo">Demo</a><a class="opt" href="#start">Get started</a><a href="${GH}">GitHub</a></span></div></nav>

<header class="hero"><div class="wrap">
  <div>
    <h1>Stop paying twice for the <span class="hl">same prompt</span>.</h1>
    <p class="sub">AI coding agents resend the same instructions on every step. Token-Saver keeps the provider's prompt cache working, so you pay to store a prompt once and read it for pennies after.</p>
    <div class="cta"><a class="btn primary" href="#start">Get started</a><a class="btn ghost" href="#demo">See the demo &#8594;</a></div>
    <div class="meta">Free &amp; open-source (MIT) &middot; runs on your machine &middot; works with <code>Claude</code> <code>OpenAI</code> <code>Gemini</code> <code>Bedrock</code></div>
  </div>
  ${heroChart()}
</div></header>

<section id="proof"><div class="wrap"><div class="proof">${proof}</div>
  <p class="safe">Demo savings are modeled at list prices against each provider's documented cache rules. <code>npm&nbsp;run&nbsp;verify</code> proves caching on your own bill.</p></div></section>

<section id="how"><div class="wrap">
  <h2>What Token-Saver does</h2>
  <p class="lead">Six things, all local, none of which ever see your prompts or keys.</p>
  <div class="grid3">${feats}</div>
</div></section>

<section id="story" class="story"><div class="wrap">
  <h2>Why Token-Saver exists</h2>
  <p>In 2026, AI coding agents went from a novelty to a normal part of shipping software &mdash; and the bills went with them. Teams burned through annual AI budgets in a few months, and the spend kept climbing even when prices per token fell, because agents simply made more and larger calls.</p>
  <p>The surprising part, buried in an engineering write-up from a company that cut its own review bill by 68%, was that the fix wasn't a cleverer model or squeezing the text smaller. It was mundane: keep the reusable part of each prompt <em>byte-for-byte identical</em> so the provider's cache keeps working, and pick the right model for each job. A single stray date in the wrong place was quietly turning cheap cache reads back into full-price writes.</p>
  <blockquote>Those savings were real, but they lived inside one company's platform team. Most developers don't have a platform team.</blockquote>
  <p>Token-Saver exists to hand that same discipline to everyone else, for free. It packages the hard-won lessons &mdash; stabilize the prefix, gate the fan-out, watch the cache, choose the model by outcome &mdash; into a small tool you run on your own machine. It never uploads your code or prompts. It explains the ideas as it goes, so you come away understanding your own token bill, not just paying a smaller one. And it's honest: the demo numbers are modeled and labelled as such, and one command proves the real saving on your account.</p>
  <p>If it saves your team money, teaches someone how caching works, or just stops a budget surprise, it's done its job.</p>
  <p class="sign">Built in the open, MIT-licensed, with no runtime dependencies and nothing to phone home. Contributions welcome.</p>
</div></section>

<section id="demo"><div class="wrap">
  <h2>See it for yourself</h2>
  <p class="lead">Two things you can open right now &mdash; no install, no account.</p>
  <div class="demolinks">
    <a class="tile" href="demo-dashboard.html"><img class="shot" src="assets/dashboard.png" alt="The Token-Saver dashboard"><h3>The dashboard &#8594;</h3><p>A sample week of a small agent fleet: spend over time, cache-read health, avoidable spend by cause, ranked fixes.</p></a>
    <a class="tile" href="overview.html"><img class="shot" src="assets/token-saver-overview.png" alt="Every Token-Saver feature on one page"><h3>Every feature on one page &#8594;</h3><p>The full feature map with the command for each, the providers, and the measured results.</p></a>
  </div>
</div></section>

<section id="providers"><div class="wrap">
  <h2>Works with your stack</h2>
  <p class="lead">Point your tool at Token-Saver; your API key passes straight through.</p>
  <div class="chips" style="margin-bottom:16px">${provs}</div>
  <p class="lead" style="margin:18px auto 10px">Run it however you like</p>
  <div class="chips">${runs}</div>
</div></section>

<section id="start" class="install"><div class="wrap">
  <h2>Get started</h2>
  <p class="lead">Node.js 22+. The first three lines cost nothing and need no key.</p>
  <code><span class="c"># clone your copy, then:</span>
npm install
npm run demo            <span class="c"># see 87% off a sample workload</span>
npm run proxy           <span class="c"># start saving on your own agent</span>
npm run dashboard       <span class="c"># open the dashboard</span></code>
  <p class="safe">Full walkthrough for every tool (Claude Code, Codex, OpenCode, SDKs, Docker) in <a href="${GH}/blob/main/docs/setup-guide.md">the setup guide</a>, and the deploy-to-GitHub steps in <a href="${GH}/blob/main/START-HERE.md">START-HERE</a>.</p>
</div></section>

<footer><div class="wrap">
  <span>Token-Saver v${esc(pkg.version)} &middot; MIT licensed &middot; no runtime dependencies</span>
  <span><a href="${GH}">GitHub</a> &middot; <a href="${GH}/blob/main/docs/09-feature-tour.md">Features</a> &middot; <a href="${GH}/blob/main/CHANGELOG.md">Changelog</a></span>
</div></footer>
</body></html>`;
}

if (process.argv[1] && process.argv[1].endsWith("site.ts")) {
  const site = ROOT + "site/";
  mkdirSync(site + "assets", { recursive: true });
  writeFileSync(site + "index.html", renderSite());
  writeFileSync(site + ".nojekyll", "");
  // demos and the images the page links, copied in with the relative paths the page expects
  copyFileSync(ROOT + "docs/assets/sample-dashboard.html", site + "demo-dashboard.html");
  copyFileSync(ROOT + "docs/assets/token-saver-overview.html", site + "overview.html");
  for (const a of ["dashboard.png", "token-saver-overview.png"]) copyFileSync(ROOT + "docs/assets/" + a, site + "assets/" + a);
  console.log(`Wrote site/index.html (v${pkg.version}), demo-dashboard.html, overview.html and assets.`);
}
