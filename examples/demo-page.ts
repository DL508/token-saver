/**
 * npm run docs:demo — build the self-contained GitHub Pages home. Written to BOTH the repo root
 * and docs/ (each with a .nojekyll), so GitHub Pages works whether you "Deploy from a branch" with
 * folder / (root) OR /docs — whichever your repo lets you pick.
 *
 * Unlike the multi-file Pages site, this is a single file: the dashboard screenshot is inlined as a
 * data URI, there is no JavaScript, no network, and the interactive "save mode" toggle is pure CSS
 * (a hidden checkbox + sibling selectors). Open it from disk, email it, host it anywhere, or publish
 * it. GitHub links come from package.json so `npm run github:setup` fixes them too.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(ROOT + "package.json", "utf8")) as { version: string; repository?: { url?: string }; homepage?: string };

export function repoBase(p = pkg): string {
  const src = p.repository?.url ?? p.homepage ?? "https://github.com/your-org/token-saver";
  const m = /github\.com[/:]([^/]+)\/([^/.#]+)/.exec(src);
  return m ? `https://github.com/${m[1]}/${m[2]}` : "https://github.com/your-org/token-saver";
}

function dataUri(rel: string, mime: string): string {
  return `data:${mime};base64,${readFileSync(ROOT + rel).toString("base64")}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const BARS = [96, 94, 92, 42, 40, 42, 38];
const FEATURES = [
  ["◆", "Stabilize the prompt", "Moves the date, folder and run IDs that change each job out of the reusable part, so the cache keeps hitting."],
  ["⚡", "Gate parallel calls", "When sub-agents fire together, one writes the shared prompt and the rest read it, instead of all paying to store it."],
  ["▮", "See every dollar", "A report and an offline dashboard: spend over time, cache-read health, avoidable spend by cause, with the fix for each."],
  ["◱", "Count tokens properly", "A tokenizer-shaped estimator about 5× more accurate than characters ÷ 4, and exact counts on request."],
  [
    "⚖",
    "Pick the cheaper model safely",
    "A/B a model or effort level per session, judged by whether people acted on the output, promoted only if quality holds.",
  ],
  ["✓", "Prove it on your bill", "Two real requests confirm caching on your own account. Demo numbers are modeled; this one isn't."],
];

const CSS = `
:root{--bg:#0e0e0d;--card:#1b1b20;--ink:#ecece8;--muted:#9a9a93;--line:#2a2a30;--accent:#5b8cff;--save:#34d399;--write:#f59e0b}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:1000px;margin:0 auto;padding:0 20px}
.tag{display:inline-block;background:#10281e;color:var(--save);border:1px solid #1c4535;border-radius:999px;padding:4px 12px;font-size:13px;font-weight:600;margin-bottom:18px}
header{background:linear-gradient(160deg,#101014,#171a26);border-bottom:1px solid var(--line);padding:56px 0 64px}
header .wrap{display:grid;grid-template-columns:1.05fr .95fr;gap:36px;align-items:center}
h1{font-size:42px;line-height:1.08;letter-spacing:-1px;margin:0 0 14px}h1 .hl{color:var(--save)}
header p.sub{font-size:18px;color:#c9c9c2;margin:0 0 24px;max-width:30em}
.cta{display:flex;gap:12px;flex-wrap:wrap}
.btn{display:inline-block;padding:11px 18px;border-radius:9px;font-weight:600;font-size:15px;border:1px solid transparent}
.btn.primary{background:var(--save);color:#06281c}.btn.primary:hover{filter:brightness(1.08);text-decoration:none}
.btn.ghost{border-color:var(--line);color:var(--ink)}.btn.ghost:hover{border-color:var(--muted);text-decoration:none}
@media(max-width:860px){header .wrap{grid-template-columns:1fr}h1{font-size:33px}}

/* interactive demo: a real checkbox drives the before/after via CSS :checked */
#savemode{position:absolute;opacity:0;pointer-events:none}
.demo{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.demo .top{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.demo .title{font-size:13px;color:var(--muted)}
.toggle{display:inline-flex;align-items:center;gap:9px;cursor:pointer;user-select:none;font-size:12px;color:var(--muted)}
.toggle .track{width:40px;height:22px;border-radius:999px;background:#3a2a12;border:1px solid var(--line);position:relative;transition:background .3s}
.toggle .knob{position:absolute;top:1px;left:1px;width:18px;height:18px;border-radius:50%;background:var(--write);transition:left .3s,background .3s}
.hint{color:var(--save);font-weight:600}
#savemode:checked ~ .demo .toggle .track{background:#10281e}
#savemode:checked ~ .demo .toggle .knob{left:19px;background:var(--save)}
#savemode:checked ~ .demo .toggle .hint{opacity:0}
#savemode:focus-visible ~ .demo .toggle .track{outline:2px solid var(--accent);outline-offset:2px}
.chart{height:172px;display:flex;align-items:flex-end;gap:10px;padding:10px 2px 0}
.bar{flex:1;border-radius:5px 5px 0 0;background:linear-gradient(var(--write),#b45309);transform-origin:bottom;transform:scaleY(var(--h));transition:transform .5s cubic-bezier(.4,0,.2,1),filter .5s}
#savemode:checked ~ .demo .bar{transform:scaleY(var(--hs));background:linear-gradient(var(--save),#059669)}
.axis{display:flex;justify-content:space-between;font-size:10px;color:#6b6b63;margin-top:6px}
.readout{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.big{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;transition:color .3s}
.price-after,.cut{display:none}.price-before{color:var(--write)}
#savemode:checked ~ .demo .price-before{display:none}
#savemode:checked ~ .demo .price-after{display:inline;color:var(--save)}
#savemode:checked ~ .demo .cut{display:inline}
.cap{font-size:12px;color:var(--muted)}.cap .cut{color:var(--save);font-weight:700}
.demo .explain{margin:12px 0 0;font-size:12.5px;color:var(--muted);min-height:2.6em}
.demo .explain .b2{display:none}#savemode:checked ~ .demo .explain .b1{display:none}#savemode:checked ~ .demo .explain .b2{display:block}

section{padding:56px 0;border-bottom:1px solid var(--line)}
h2{font-size:28px;letter-spacing:-.5px;margin:0 0 8px;text-align:center}
.lead{text-align:center;color:var(--muted);max-width:40em;margin:0 auto 30px}
.proof{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;max-width:760px;margin:0 auto}
.proof div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;text-align:center}
.proof b{display:block;font-size:28px;color:var(--save);font-variant-numeric:tabular-nums}.proof span{font-size:12.5px;color:var(--muted)}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
.feat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px}
.feat .ic{font-size:19px;color:var(--save)}.feat h3{margin:7px 0 5px;font-size:16px}.feat p{margin:0;color:var(--muted);font-size:14px}
.shotwrap{max-width:900px;margin:0 auto;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--card)}
.shotwrap img{display:block;width:100%;height:auto}
.story{max-width:680px;margin:0 auto}.story p{color:#c9c9c2;font-size:16.5px}
.story blockquote{margin:20px 0;padding:12px 18px;border-left:3px solid var(--save);background:var(--card);border-radius:0 10px 10px 0}
.install code{display:block;max-width:640px;margin:0 auto;background:#000;border:1px solid var(--line);border-radius:12px;padding:16px 18px;color:#d7d7d0;font:14px/1.9 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.install .c{color:#6b6b63}
.chips{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}.chip{border:1px solid var(--line);border-radius:999px;padding:7px 13px;font-size:14px;color:var(--muted)}.chip b{color:var(--ink);font-weight:600}
.safe{max-width:680px;margin:22px auto 0;color:var(--muted);font-size:13.5px;text-align:center}
footer{padding:36px 0;color:var(--muted);font-size:14px}footer .wrap{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}footer a{color:var(--muted)}
@media(max-width:820px){.grid3{grid-template-columns:1fr 1fr}.proof{grid-template-columns:1fr 1fr}}
@media(max-width:520px){.grid3{grid-template-columns:1fr}}
@media (prefers-reduced-motion: reduce){.bar,.knob,.track,.big{transition:none}}
`;

function demoPanel(): string {
  const bars = BARS.map((h) => `<div class="bar" style="--h:${(h / 100).toFixed(2)};--hs:${((h * 0.42) / 100).toFixed(2)};height:150px"></div>`).join("");
  return `<input type="checkbox" id="savemode">
<div class="demo">
  <div class="top"><span class="title">Cost per day · one agent fleet</span>
    <label class="toggle" for="savemode"><span class="hint">click →</span><span>save mode</span><span class="track"><span class="knob"></span></span></label></div>
  <div class="chart" role="img" aria-label="Daily cost bars. Turn on save mode to see them drop and turn green.">${bars}</div>
  <div class="axis"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
  <div class="readout"><span class="big"><span class="price-before">$0.63</span><span class="price-after">$0.08</span></span>
    <span class="cap">per 1k agent calls<span class="cut"> · 87% less</span></span></div>
  <p class="explain"><span class="b1">Right now each job rewrites the whole prompt to the cache at full price. Flip the switch →</span><span class="b2">Save mode moved the changing bits out of the reusable prompt, so the cache keeps hitting — the same work, 87% cheaper.</span></p>
</div>`;
}

export function renderDemoPage(): string {
  const GH = repoBase();
  const shot = dataUri("docs/assets/dashboard.png", "image/png");
  const feats = FEATURES.map(([ic, t, b]) => `<div class="feat"><div class="ic">${ic}</div><h3>${esc(t!)}</h3><p>${esc(b!)}</p></div>`).join("");
  const proof = [
    ["87%", "cheaper on the Claude demo"],
    ["6%", "token-count error (was 31%)"],
    ["4", "providers supported"],
    ["0", "runtime dependencies"],
  ]
    .map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`)
    .join("");
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'">
<title>Token-Saver — stop paying twice for the same prompt</title>
<meta name="description" content="A live demo of Token-Saver: keep the prompt cache working for AI coding agents, see where the token money goes, and pick the cheapest model that still does the job. Free, local, open-source.">
<style>${CSS}</style></head><body>
<header><div class="wrap">
  <div>
    <span class="tag">Open-source · runs on your machine</span>
    <h1>Stop paying twice for the <span class="hl">same prompt</span>.</h1>
    <p class="sub">AI coding agents resend the same instructions on every step. Token-Saver keeps the provider's prompt cache working, so you pay to store a prompt once and read it for pennies after. Try the switch →</p>
    <div class="cta"><a class="btn primary" href="${GH}">View on GitHub</a><a class="btn ghost" href="#dashboard">See the dashboard ↓</a></div>
  </div>
  ${demoPanel()}
</div></header>

<section><div class="wrap"><div class="proof">${proof}</div>
  <p class="safe">Demo savings are modeled at list prices against each provider's documented cache rules. <code>npm run verify</code> proves caching on your own bill.</p></div></section>

<section><div class="wrap"><h2>What Token-Saver does</h2>
  <p class="lead">Six things, all local, none of which ever see your prompts or keys.</p>
  <div class="grid3">${feats}</div></div></section>

<section id="dashboard"><div class="wrap"><h2>See where the money goes</h2>
  <p class="lead">Token-Saver's dashboard, from a sample week: spend over time, how often sessions start with a cache read, and avoidable spend broken down by cause — each with its fix. One offline HTML file, safe to share.</p>
  <div class="shotwrap"><img src="${shot}" alt="The Token-Saver dashboard: spend falls and the cache-read rate jumps from under 10% to over 90% once save mode is on"></div></div></section>

<section><div class="wrap story"><h2 style="text-align:left">Why it exists</h2>
  <p>In 2026, AI coding agents became a normal part of shipping software — and the bills came with them. Teams burned annual budgets in months, and spend kept climbing even as prices fell, because agents simply made more and larger calls.</p>
  <p>The fix, buried in one company's write-up of a 68% cut, wasn't a cleverer model or smaller text. It was mundane: keep the reusable part of each prompt byte-for-byte identical so the cache keeps working, and pick the right model per job. A single stray date was quietly turning cheap reads back into full-price writes.</p>
  <blockquote>Those savings were real, but they lived inside one company's platform team. Most developers don't have one.</blockquote>
  <p>Token-Saver hands that same discipline to everyone else, for free. It runs on your machine, never uploads your code or prompts, explains the ideas as it goes, and is honest about its numbers. If it saves your team money or teaches someone how caching works, it's done its job.</p>
</div></section>

<section><div class="wrap"><h2>Works with your stack</h2>
  <p class="lead">Point your tool at Token-Saver; your key passes straight through.</p>
  <div class="chips"><span class="chip"><b>Anthropic</b></span><span class="chip"><b>OpenAI</b></span><span class="chip"><b>Google Gemini</b></span><span class="chip"><b>Amazon Bedrock</b></span>
    <span class="chip">CLI</span><span class="chip">Proxy</span><span class="chip">OpenCode plugin</span><span class="chip">Docker</span><span class="chip">npm</span></div></div></section>

<section class="install"><div class="wrap"><h2>Get started</h2>
  <p class="lead">Node.js 22+. The first lines cost nothing and need no key.</p>
  <code>npm install
npm run demo            <span class="c"># see 87% off a sample workload</span>
npm run proxy           <span class="c"># start saving on your own agent</span>
npm run dashboard       <span class="c"># open the dashboard above</span></code>
  <p class="safe">Full setup for every tool is in <a href="${GH}/blob/main/docs/setup-guide.md">the setup guide</a>.</p></div></section>

<footer><div class="wrap">
  <span>Token-Saver v${esc(pkg.version)} · MIT licensed · no runtime dependencies · nothing phones home</span>
  <span><a href="${GH}">GitHub</a> · <a href="${GH}/blob/main/docs/09-feature-tour.md">Features</a></span>
</div></footer>
</body></html>`;
}

if (process.argv[1] && process.argv[1].endsWith("demo-page.ts")) {
  const html = renderDemoPage();
  // Pages home in both locations so "Deploy from a branch" works with EITHER folder: / (root) or /docs.
  mkdirSync(ROOT + "docs", { recursive: true });
  for (const dir of ["", "docs/"]) {
    writeFileSync(ROOT + dir + "index.html", html);
    writeFileSync(ROOT + dir + ".nojekyll", ""); // serve the HTML as-is, no Jekyll build
  }
  console.log(`Wrote index.html + .nojekyll to the root and docs/ (v${pkg.version}) — Pages home for "/ (root)" OR "/docs".`);
}
