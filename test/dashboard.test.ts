import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDashboardData, pickBucket } from "../src/core/dashboard.ts";
import { DASHBOARD_CSP, DASHBOARD_CSP_HEADER, escapeHtml, fmtUSD, inlineCode, renderDashboard } from "../src/core/dashboard-html.ts";
import { classifyWrites } from "../src/core/ttl.ts";
import { costOf, priceFor } from "../src/core/pricing.ts";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { mockUpstream } from "../examples/mock-anthropic.ts";
import { sampleLedger } from "../examples/dashboard-sample.ts";
import type { CallRecord } from "../src/core/ledger.ts";

const T0 = Date.UTC(2026, 9, 12, 9, 0, 0);
const U = (input: number, write: number, read: number, output = 100) => ({
  input_tokens: input,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
  output_tokens: output,
});
const rec = (over: Partial<CallRecord> & Pick<CallRecord, "ts" | "sessionId">): CallRecord => ({
  agent: "rev",
  model: "claude-sonnet-5-5",
  staticPrefixHash: "P",
  staticPrefixTokens: 20000,
  seq: 0,
  usage: U(10, 0, 20000),
  toolCalls: [],
  ...over,
});

test("dashboard data: empty ledger → empty state, nothing divides by zero", () => {
  const d = buildDashboardData([], { now: new Date(T0) });
  assert.equal(d.empty, true);
  assert.equal(d.totals.perSessionUSD, 0);
  const html = renderDashboard(d);
  assert.match(html, /No calls recorded yet/);
  assert.match(html, /npm run proxy/);
});

test("dashboard data: totals, cache savings and first-call rate are exact", () => {
  const rs = [
    rec({ ts: T0, sessionId: "a", usage: U(10, 20000, 0) }), // first call writes
    rec({ ts: T0 + 60_000, sessionId: "b", usage: U(10, 0, 20000) }), // first call reads
    rec({ ts: T0 + 90_000, sessionId: "b", seq: 1, usage: U(10, 500, 20000) }), // tail write, normal
    rec({ ts: T0 + 120_000, sessionId: "c", model: "unpriced-x", usage: U(10, 0, 5000) }),
  ];
  const d = buildDashboardData(rs);
  const spend = rs.reduce((s, r) => s + costOf(r.model, r.usage).total, 0);
  assert.ok(Math.abs(d.totals.spendUSD - spend) < 1e-12);
  const p = priceFor("claude-sonnet-5-5")!;
  assert.ok(Math.abs(d.totals.cacheSavedUSD - (40000 * (p.input - p.read)) / 1e6) < 1e-12, "unpriced reads are not counted as savings");
  assert.equal(d.totals.firstCallReadRate, 2 / 3);
  assert.equal(d.totals.unpricedCalls, 1);
  assert.equal(d.totals.sessions, 3);
  assert.deepEqual(
    d.models.map((m) => m.model),
    ["claude-sonnet-5-5", "unpriced-x"],
    "sorted by spend",
  );
  assert.equal(d.models.find((m) => m.model === "unpriced-x")!.priced, false);
});

test("dashboard data: bucket choice and series aggregation", () => {
  assert.equal(pickBucket(3_600_000), "hour");
  assert.equal(pickBucket(3 * 86_400_000), "day");
  assert.equal(pickBucket(200 * 86_400_000), "week");
  const rs = [0, 1, 2].map((h) => rec({ ts: T0 + h * 3_600_000, sessionId: `s${h}` }));
  const d = buildDashboardData(rs);
  assert.equal(d.span.bucket, "hour");
  assert.equal(d.series.length, 3);
  assert.equal(
    d.series.reduce((s, p) => s + p.calls, 0),
    3,
  );
  const weeks = buildDashboardData([rec({ ts: T0, sessionId: "x" }), rec({ ts: T0 + 150 * 86_400_000, sessionId: "y" })]);
  assert.equal(weeks.span.bucket, "week");
  assert.ok(
    weeks.series.every((p) => new Date(p.t).getUTCDay() === 1),
    "weeks start on Monday (UTC)",
  );
});

test("dashboard data: waste by cause never double-counts a write", () => {
  const rs = sampleLedger();
  const d = buildDashboardData(rs, { report: { finalTools: ["publish_docs"] } });
  const writeCauses = d.waste.filter((w) => ["fanout", "warm-miss", "ttl-rewarm"].includes(w.cause));
  const classified = classifyWrites(rs).filter((w) => w.cls !== "fresh");
  assert.equal(
    writeCauses.reduce((s, w) => s + w.count, 0),
    classified.length,
    "each classified write in exactly one cause",
  );
  assert.ok(Math.abs(writeCauses.reduce((s, w) => s + w.usd, 0) - classified.reduce((s, w) => s + w.wasteUSD, 0)) < 1e-9);
  assert.ok(
    d.waste.some((w) => w.cause === "trailing-calls" && w.count > 0),
    "final-tool option wires through",
  );
  for (let i = 1; i < d.waste.length; i++) assert.ok(d.waste[i - 1]!.usd >= d.waste[i]!.usd, "sorted by dollars");
});

test("dashboard data: recommendations are ranked by dollars and skip trivial items", () => {
  const d = buildDashboardData(sampleLedger(), { report: { finalTools: ["publish_docs"] } });
  const dollars = d.recommendations.map((r) => Number(r.match(/\[\$([\d.]+)\]$/)?.[1] ?? 0));
  for (let i = 1; i < dollars.length; i++) assert.ok(dollars[i - 1]! >= dollars[i]!, `rank ${i}`);
  assert.ok(d.recommendations.length <= 12);
  assert.ok(!d.recommendations.some((r) => /keep it warm.*\$0\.0[0-4]/.test(r)), "sub-5-cent advice dropped");
});

test("dashboard data: lint rules counted once per call", () => {
  const d = buildDashboardData([rec({ ts: T0, sessionId: "a", lint: ["r1", "r1", "r2"] }), rec({ ts: T0 + 1, sessionId: "b", lint: ["r1"] })]);
  assert.deepEqual(d.lint, [
    { rule: "r1", count: 2 },
    { rule: "r2", count: 1 },
  ]);
});

test("dashboard html: escapes every ledger-derived string (XSS) and stays offline", () => {
  const evilAgent = `<img src=x onerror=alert(1)>`;
  const evilModel = `"><script>alert(2)</script>`;
  const d = buildDashboardData([rec({ ts: T0, sessionId: "a", agent: evilAgent, model: evilModel, lint: ["<b>rule</b>"] })], {
    source: "</script><script>alert(3)</script>",
  });
  const html = renderDashboard(d);
  for (const raw of [evilAgent, "<script>alert(2)</script>", "<b>rule</b>", "<script>alert(3)</script>"])
    assert.ok(!html.includes(raw), `raw markup leaked: ${raw}`);
  assert.ok(html.includes(escapeHtml(evilAgent)), "escaped form is shown");
  assert.equal((html.match(/<script/g) ?? []).length, 1, "only the inert JSON data island");
  assert.ok(!/https?:\/\//.test(html), "no external URLs: works offline, nothing to leak");
  assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${DASHBOARD_CSP}">`), "CSP forbids scripts and network");
  assert.match(DASHBOARD_CSP, /default-src 'none'/);
  assert.ok(!/script-src/.test(DASHBOARD_CSP), "no script source is ever allowed");
  assert.ok(!/frame-ancestors/.test(DASHBOARD_CSP), "frame-ancestors is header-only (browsers reject it in <meta>)");
  // The vulnerability condition is an event handler INSIDE a real tag. Escaped text such as
  // "&lt;img … onerror=…&gt;" is harmless (no tag is created), and so is the inert JSON data island.
  const withoutData = html.replace(/<script type="application\/json"[\s\S]*?<\/script>/, "");
  assert.equal((withoutData.match(/<[^<>]*\son\w+\s*=/gi) ?? []).length, 0, "no event-handler attributes in any tag");
  assert.equal((withoutData.match(/<img\b/gi) ?? []).length, 0, "no <img> element created from data");
});

test("dashboard html: embedded JSON round-trips exactly and cannot break out of its script tag", () => {
  const d = buildDashboardData([rec({ ts: T0, sessionId: "a", agent: "a</script>b" })]);
  const html = renderDashboard(d);
  const json = html.match(/<script type="application\/json" id="token-saver-data">([\s\S]*?)<\/script>/)![1]!;
  assert.ok(!json.includes("</"), "no closing tag inside the data island");
  assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(d)));
});

test("dashboard html: sections, live mode and helpers", () => {
  const d = buildDashboardData(sampleLedger(), { report: { finalTools: ["publish_docs"] } });
  const html = renderDashboard(d);
  for (const h of ["Spend over time", "Sessions starting with a cache read", "Avoidable spend by cause", "What to do next", "Spend by model", "Agents"])
    assert.ok(html.includes(h), h);
  assert.ok(!html.includes('http-equiv="refresh"'), "static export does not auto-refresh");
  assert.match(renderDashboard(d, { live: true, refreshSeconds: 1 }), /http-equiv="refresh" content="5"/, "live refresh floor is 5s");
  assert.equal(fmtUSD(0), "$0");
  assert.equal(fmtUSD(0.01234), "$0.0123");
  assert.equal(fmtUSD(12.345), "$12.35");
  assert.equal(fmtUSD(12345.6), "$12,346");
  assert.equal(fmtUSD(Number.NaN), "$0");
  assert.equal(inlineCode("run `a<b>`"), "run <code>a&lt;b&gt;</code>", "code spans cannot smuggle markup");
  const empty = buildDashboardData([rec({ ts: T0, sessionId: "a" })]);
  assert.match(renderDashboard(empty), /Nothing to fix/, "clean ledger says so");
});

test("dashboard: 100,000 calls build and render quickly", () => {
  const base = sampleLedger();
  const big: CallRecord[] = [];
  for (let i = 0; big.length < 100_000; i++) for (const r of base) big.push({ ...r, ts: r.ts + i * 7 * 86_400_000, sessionId: `${r.sessionId}-${i}` });
  big.length = 100_000;
  const t = performance.now();
  const html = renderDashboard(buildDashboardData(big));
  const ms = performance.now() - t;
  assert.ok(ms < 5000, `took ${ms.toFixed(0)}ms`);
  assert.ok(html.length < 500_000, `output stays small (${html.length} bytes) — aggregates only, never raw records`);
});

test("sample ledger: deterministic, and tells the before/after story", () => {
  assert.deepEqual(sampleLedger(), sampleLedger());
  const d = buildDashboardData(sampleLedger());
  const rate = (p: { firstReads: number; firstCalls: number }) => p.firstReads / p.firstCalls;
  assert.ok(
    d.series.slice(0, 3).every((p) => rate(p) < 0.1),
    "before save mode",
  );
  assert.ok(
    d.series.slice(3).every((p) => rate(p) > 0.9),
    "after save mode",
  );
});

test("proxy: live dashboard (HTML, no-store) and JSON, tolerant of a corrupt ledger line", async () => {
  const up = await mockUpstream(5);
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-dash-")), "l.jsonl");
  const p = await startProxy({ port: 0, upstream: up.url, ledgerPath: ledger, gate: false, stabilize: false, log: () => {} });
  const base = `http://127.0.0.1:${p.port}`;
  const empty = await fetch(`${base}/token-saver/dashboard`);
  assert.match(await empty.text(), /No calls recorded yet/);
  await (
    await fetch(`${base}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-token-saver-agent": "rev" },
      body: JSON.stringify({ model: "claude-sonnet-5-5", system: "x".repeat(4000), messages: [{ role: "user", content: "q" }] }),
    })
  ).text();
  writeFileSync(ledger, readFileSync(ledger, "utf8") + '{"truncated":\n'); // a half-written line
  const html = await fetch(`${base}/token-saver/dashboard`);
  assert.equal(html.headers.get("cache-control"), "no-store");
  assert.equal(html.headers.get("content-security-policy"), DASHBOARD_CSP_HEADER);
  assert.match(DASHBOARD_CSP_HEADER, /frame-ancestors 'none'/, "the live page cannot be framed");
  assert.equal(html.headers.get("x-content-type-options"), "nosniff");
  const body = await html.text();
  assert.match(body, /LIVE/);
  assert.match(body, /http-equiv="refresh"/);
  const json = (await (await fetch(`${base}/token-saver/dashboard.json`)).json()) as { totals: { calls: number } };
  assert.equal(json.totals.calls, 1, "corrupt line skipped, real call counted");
  const rep = await (await fetch(`${base}/token-saver/report`)).text();
  assert.match(rep, /■ rev: 1 sessions/, "report endpoint also tolerates the corrupt line");
  await p.close();
  await up.close();
});

test("cli: dashboard writes a file, honors --out and --final-tool, warns on corrupt lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-saver-dash-cli-"));
  const ledger = join(dir, "l.jsonl");
  writeFileSync(
    ledger,
    sampleLedger()
      .slice(0, 400)
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n{bad line\n",
  );
  const out = join(dir, "d.html");
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "dashboard", ledger, "--out", out, "--final-tool", "publish_docs"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Wrote .*d\.html \(400 calls/);
  assert.match(r.stderr, /skipped 1 malformed line/);
  assert.ok(existsSync(out) && readFileSync(out, "utf8").startsWith("<!doctype html>"));
  const none = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "dashboard", join(dir, "missing.jsonl"), "--out", join(dir, "e.html")], {
    encoding: "utf8",
  });
  assert.equal(none.status, 0);
  assert.match(none.stderr, /writing an empty dashboard/);
});
