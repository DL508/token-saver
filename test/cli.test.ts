/** Every CLI command, run as a real subprocess (0.9.0 coverage pass). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mockAnthropicVerify } from "./verify-helpers.ts";
import { v1Request } from "./fixtures.ts";

const dir = mkdtempSync(join(tmpdir(), "token-saver-cli-"));
const env0 = { ...process.env, TOKEN_SAVER_CALIBRATION: join(dir, "none.json") };
const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { encoding: "utf8", env: { ...env0, ...env } });
/** Async variant: the parent must keep serving a mock API while the CLI talks to it. */
const runAsync = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const c = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { env: { ...env0, ...env } });
    let stdout = "";
    let stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("close", (status) => resolve({ status, stdout, stderr }));
  });

const write = (name: string, data: unknown) => {
  const p = join(dir, name);
  writeFileSync(p, typeof data === "string" ? data : JSON.stringify(data, null, 2));
  return p;
};

test("cli: no command prints the usage summary", () => {
  const r = run([]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /token-saver lint/);
  assert.match(r.stdout, /token-saver calibrate/);
});

test("cli: lint (single and pair) exits 1 on errors and 0 when clean", () => {
  const bad = write("bad.json", v1Request("a", "2026-10-19"));
  const r = run(["lint", bad]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /volatile-before-breakpoint/);
  const next = write("next.json", { ...v1Request("a", "2026-10-19"), model: "claude-opus-5-5" });
  assert.match(run(["lint", bad, next]).stdout, /model-switch/);
  const clean = write("clean.json", { model: "claude-sonnet-5-5", messages: [{ role: "user", content: "hi" }] });
  assert.equal(run(["lint", clean]).status, 0);
});

test("cli: stabilize and prewarm print valid JSON", () => {
  const f = write("s.json", v1Request("a", "2026-10-19"));
  const s = run(["stabilize", f]);
  assert.match(s.stderr, /changed=true method=marker/);
  assert.equal(JSON.parse(s.stdout).system.length, 2);
  const p = JSON.parse(run(["prewarm", f]).stdout);
  assert.equal(p.max_tokens, 0);
});

test("cli: report and cache — with data, with --final-tool, and with no ledger", () => {
  const rows = [0, 1, 2].map((i) => ({
    ts: i * 600_000,
    sessionId: `s${i}`,
    agent: "rev",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    staticPrefixTokens: 30000,
    seq: 0,
    usage: { input_tokens: 5, output_tokens: 5, cache_creation_input_tokens: 30000, cache_read_input_tokens: 0 },
    toolCalls: i === 0 ? ["post"] : [],
  }));
  const ledger = write("ledger.jsonl", rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const r = run(["report", ledger, "--final-tool", "post"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /■ rev: 3 sessions/);
  assert.match(r.stdout, /TTL — prefixes that expired/);
  assert.match(run(["cache", ledger]).stdout, /re-warms/);
  assert.match(run(["report", join(dir, "missing.jsonl")]).stdout, /No calls recorded yet/);
  assert.match(run(["cache", join(dir, "missing.jsonl")]).stdout, /No calls recorded yet/);
  assert.match(run(["calibrate", join(dir, "missing.jsonl")]).stdout, /No ledger at/);
});

test("cli: acted-on and experiment", () => {
  const findings = write("f.json", [{ file: "a.ts", line: 3 }]);
  const diff = write("d.diff", "--- a/a.ts\n+++ b/a.ts\n@@ -2,3 +2,3 @@\n x\n-y\n+z\n w\n");
  assert.equal(JSON.parse(run(["acted-on", findings, diff]).stdout).actedOn, 1);
  const exp = write("exp.json", {
    id: "e",
    agent: "a",
    control: "c",
    arms: [
      { id: "c", model: "m" },
      { id: "t", model: "m" },
    ],
    qualityMetric: "q",
    nonInferiorityMargin: 0.1,
    minSessionsPerArm: 2,
  });
  const outcomes = write(
    "o.jsonl",
    ["c", "c", "t", "t"].map((arm, i) => JSON.stringify({ sessionKey: `k${i}`, arm, costUSD: arm === "c" ? 1 : 0.5, metrics: { q: 1 } })).join("\n"),
  );
  const r = run(["experiment", exp, outcomes]);
  assert.match(r.stdout, /Experiment e on a/);
  assert.match(r.stdout, /\[control\]/);
});

test("cli: verify — needs a key, needs --yes, then passes against a caching API", async () => {
  const noKey = run(["verify"], { ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "" });
  assert.equal(noKey.status, 1);
  assert.match(noKey.stderr, /Set ANTHROPIC_API_KEY/);
  const noYes = run(["verify", "--provider", "openai"], { OPENAI_API_KEY: "sk-test" });
  assert.equal(noYes.status, 0);
  assert.match(noYes.stderr, /Re-run with --yes/);
  const mock = await mockAnthropicVerify();
  const ok = await runAsync(["verify", "--yes"], { ANTHROPIC_API_KEY: "k", TOKEN_SAVER_UPSTREAM: mock.url });
  await mock.close();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /PASS — caching works on this account/);
});

test("cli: verify reports provider errors with exit 1", async () => {
  const bad = createServer((_q, s) => s.writeHead(401, { "content-type": "application/json" }).end('{"error":"nope"}'));
  await new Promise<void>((r) => bad.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(bad.address() as { port: number }).port}`;
  const r = await runAsync(["verify", "--yes", "--provider", "openai"], { OPENAI_API_KEY: "k", TOKEN_SAVER_OPENAI_UPSTREAM: url });
  await new Promise<void>((x) => bad.close(() => x()));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /verify failed: openai returned 401/);
});

test("cli: tokens — usage error, calibrated display, unsupported --exact, exact + --save against a mock", async () => {
  assert.equal(run(["tokens"]).status, 1);
  const req = write("req.json", v1Request("a", "2026-10-19"));
  const cal = write("cal.json", { factors: { "claude-sonnet-5-5": 1.2 } });
  assert.match(run(["tokens", req], { TOKEN_SAVER_CALIBRATION: cal }).stdout, /× calibration 1\.2/);
  const oa = write("oa.json", { model: "gpt-6.1-sol", input: "hi" });
  assert.match(run(["tokens", oa, "--exact"]).stdout, /--exact supports anthropic and gemini/);
  const gm = write("gm.json", { contents: [{ role: "user", parts: [{ text: "hi" }] }] });
  assert.match(run(["tokens", gm, "--exact"], { GEMINI_API_KEY: "" }).stderr, /set GEMINI_API_KEY/);
  const api = createServer((q, s) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", () => s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 4000 })));
  });
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  const out = join(dir, "saved.json");
  const r = await runAsync(["tokens", req, "--exact", "--save"], { ANTHROPIC_API_KEY: "k", TOKEN_SAVER_UPSTREAM: url, TOKEN_SAVER_CALIBRATION: out });
  const fail = await runAsync(["tokens", req, "--exact"], { ANTHROPIC_API_KEY: "k", TOKEN_SAVER_UPSTREAM: "http://127.0.0.1:1" });
  await new Promise<void>((x) => api.close(() => x()));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /EXACT \(anthropic count endpoint\): 4,000/);
  assert.ok(existsSync(out));
  assert.ok(JSON.parse(readFileSync(out, "utf8")).factors["claude-sonnet-5-5"] > 0);
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /exact count failed/);
});

test("cli: proxy --watch starts, prints its banner, and stops cleanly", async () => {
  const c = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "proxy", "--watch", "--port", "0"], {
    env: { ...env0, TOKEN_SAVER_LEDGER: join(dir, "p.jsonl") },
  });
  let err = "";
  c.stderr.on("data", (d) => (err += d));
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no banner: ${err}`)), 15000);
    c.stderr.on("data", () => {
      if (err.includes("WATCH mode")) {
        clearTimeout(t);
        resolve();
      }
    });
  });
  c.kill("SIGTERM");
  await new Promise((r) => c.on("close", r));
  assert.match(err, /Gemini \(generateContent\)/);
});

test("cli: verify FAILs with exit 2 when the account does not cache, and handles unpriced models", async () => {
  // A mock that never reports cache reads: verify must say FAIL and exit 2 (not 0, not 1).
  const noCache = createServer((q, s) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", () =>
      s
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ usage: { input_tokens: 9000, output_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } })),
    );
  });
  await new Promise<void>((r) => noCache.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(noCache.address() as { port: number }).port}`;
  const r = await runAsync(["verify", "--yes"], { ANTHROPIC_API_KEY: "k", TOKEN_SAVER_UPSTREAM: url });
  await new Promise<void>((x) => noCache.close(() => x()));
  assert.equal(r.status, 2);
  assert.match(r.stdout, /FAIL — no cache read observed/);
  const unpriced = run(["verify", "--model", "claude-unknown-9"], { ANTHROPIC_API_KEY: "k" });
  assert.match(unpriced.stderr, /est\. unknown cost/);
});

test("cli: verify picks OpenAI automatically when only an OpenAI key is set", () => {
  const r = run(["verify"], { ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "sk-x" });
  assert.match(r.stderr, /2 real openai calls on gpt-6\.1-sol/);
});

test("cli: tokens --exact --save merges into an existing calibration file instead of overwriting it", async () => {
  const cal = write("merge.json", { factors: { "gpt-6-1-sol": 1.07, "claude-sonnet-5-5": 1.5 } });
  const api = createServer((q, s) => {
    q.resume();
    q.on("end", () => s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 3000 })));
  });
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", () => r()));
  const url = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  const req = write("req2.json", v1Request("a", "2026-10-19"));
  const r = await runAsync(["tokens", req, "--exact", "--save"], { ANTHROPIC_API_KEY: "k", TOKEN_SAVER_UPSTREAM: url, TOKEN_SAVER_CALIBRATION: cal });
  await new Promise<void>((x) => api.close(() => x()));
  assert.equal(r.status, 0, r.stderr);
  const factors = JSON.parse(readFileSync(cal, "utf8")).factors;
  assert.equal(factors["gpt-6-1-sol"], 1.07, "other models' factors survive");
  assert.notEqual(factors["claude-sonnet-5-5"], 1.5, "this model's factor is replaced");
  // the new factor is relative to the RAW estimate even though 1.5 was active when it was measured
  const raw = run(["tokens", req], { TOKEN_SAVER_CALIBRATION: join(dir, "absent.json") })
    .stdout.match(/estimated input tokens: ([\d,]+)/)![1]!
    .replace(/,/g, "");
  assert.ok(Math.abs(factors["claude-sonnet-5-5"] - 3000 / Number(raw)) < 0.01);
});

test("cli: report, cache and calibrate default to token-saver-ledger.jsonl in the working directory", () => {
  const cwd = mkdtempSync(join(tmpdir(), "token-saver-cwd-"));
  const row = (i: number) =>
    JSON.stringify({
      ts: i,
      sessionId: `s${i}`,
      agent: "rev",
      model: "claude-sonnet-5-5",
      staticPrefixHash: "P",
      staticPrefixTokens: 9000,
      seq: 0,
      usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 9900 },
      toolCalls: [],
    });
  writeFileSync(join(cwd, "token-saver-ledger.jsonl"), [0, 1].map(row).join("\n") + "\n");
  // run from a different working directory: reference the repo's tsx loader by absolute URL
  const loader = pathToFileURL(join(process.cwd(), "node_modules/tsx/dist/loader.mjs")).href;
  const go = (args: string[]) =>
    spawnSync(process.execPath, ["--import", loader, join(process.cwd(), "src/cli.ts"), ...args], {
      cwd,
      encoding: "utf8",
      env: { ...env0, TOKEN_SAVER_CALIBRATION: join(cwd, "c.json") },
    });
  assert.match(go(["report"]).stdout, /■ rev: 2 sessions/);
  assert.match(go(["cache"]).stdout, /No TTL or context problems found/);
  const cal = go(["calibrate", "--min-samples", "2"]);
  assert.match(cal.stdout, /×1\.100/, "two reads at 9900/9000 → factor 1.1");
});
