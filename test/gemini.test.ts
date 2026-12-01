import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  explicitCacheSupported,
  geminiCachedPrefix,
  geminiLint,
  geminiLintPair,
  geminiMinTokens,
  geminiRoute,
  GeminiSSEParser,
  geminiStabilize,
  geminiSummarizeJSON,
  geminiUsage,
  type GRequest,
} from "../src/core/gemini.ts";
import { costOf } from "../src/core/pricing.ts";
import { report, type CallRecord } from "../src/core/ledger.ts";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { mockGemini } from "../examples/mock-gemini.ts";

const RULES = "Rule: flag only concrete, exploitable or measurable problems in changed code.\n".repeat(400);
const MODEL = "gemini-3.8-flash";
const req = (repo: string, day: number): GRequest => ({
  systemInstruction: { parts: [{ text: `You are a careful code reviewer.\n${RULES}Working directory: /builds/${repo}\nToday's date is 2026-10-1${day}` }] },
  tools: [{ functionDeclarations: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } }] }],
  contents: [{ role: "user", parts: [{ text: `Review the latest change in ${repo}.` }] }],
});

test("gemini: routes, minimums and explicit-cache support", () => {
  assert.deepEqual(geminiRoute("/v1beta/models/gemini-3.8-flash:generateContent"), { model: "gemini-3.8-flash", stream: false });
  assert.deepEqual(geminiRoute("/v1beta/models/gemini-4-argon:streamGenerateContent?alt=sse"), { model: "gemini-4-argon", stream: true });
  assert.equal(geminiRoute("/v1/messages"), undefined);
  assert.equal(geminiMinTokens("gemini-4-argon"), 4096);
  assert.equal(geminiMinTokens("gemini-2.5-flash"), 2048);
  assert.equal(explicitCacheSupported("gemini-4-argon"), false);
  assert.equal(explicitCacheSupported("gemini-2.5-pro"), true);
});

test("gemini: usage mapping (prompt includes cached; thinking billed as output) and pricing", () => {
  const u = geminiUsage({ promptTokenCount: 10000, cachedContentTokenCount: 8000, candidatesTokenCount: 200, thoughtsTokenCount: 300 });
  assert.deepEqual([u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.output_tokens], [2000, 8000, 0, 500]);
  // gemini-3.8-flash: input $0.75, cached $0.075, output $3.75 per 1M.
  const c = costOf(MODEL, u);
  assert.ok(Math.abs(c.total - (2000 * 0.75 + 8000 * 0.075 + 500 * 3.75) / 1e6) < 1e-12);
  // gemini-3.1-pro-preview long-context tier above 200k prompt tokens.
  const long = costOf("gemini-3.1-pro-preview", geminiUsage({ promptTokenCount: 250000, candidatesTokenCount: 0 }));
  assert.ok(Math.abs(long.input - (250000 * 4) / 1e6) < 1e-9);
});

test("gemini: lint flags volatile system text, short heads and unsupported explicit caching", () => {
  const rules = geminiLint(req("a", 0), MODEL).map((f) => f.rule);
  assert.ok(rules.includes("gm-volatile-in-system"));
  const short: GRequest = { systemInstruction: { parts: [{ text: "Be brief." }] }, contents: [{ role: "user", parts: [{ text: "hi" }] }] };
  assert.ok(geminiLint(short, MODEL).some((f) => f.rule === "gm-below-minimum"));
  assert.ok(geminiLint({ ...short, cachedContent: "cachedContents/x" }, "gemini-4-argon").some((f) => f.rule === "gm-explicit-cache-unsupported"));
  assert.ok(!geminiLint({ ...short, cachedContent: "cachedContents/x" }, "gemini-2.5-pro").some((f) => f.rule === "gm-explicit-cache-unsupported"));
  const pair = geminiLintPair(req("a", 0), req("a", 0), MODEL, "gemini-4-argon").map((f) => f.rule);
  assert.ok(pair.includes("model-switch"));
});

test("gemini: stabilize gives two repos one shared head and keeps per-job details", () => {
  const a = req("team-a/api", 0);
  const b = req("team-b/web", 1);
  assert.notEqual(geminiCachedPrefix(a, MODEL).hash, geminiCachedPrefix(b, MODEL).hash);
  const r = geminiStabilize(a);
  geminiStabilize(b);
  assert.ok(r.changed && r.movedLines > 0);
  assert.equal(geminiCachedPrefix(a, MODEL).hash, geminiCachedPrefix(b, MODEL).hash);
  assert.match(a.contents[0]!.parts[0]!.text!, /^Session context:\nWorking directory: \/builds\/team-a\/api/);
  assert.ok(!geminiLint(a, MODEL).some((f) => f.severity === "error"));
  assert.equal(geminiStabilize({ contents: [] }).changed, false, "no system instruction → no-op");
});

test("gemini: SSE parser (CRLF framing) and JSON-array stream summary", () => {
  const p = new GeminiSSEParser(MODEL);
  p.push(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: "read" } }] } }] })}\r\n\r\n`);
  p.push(
    `data: ${JSON.stringify({ candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 5000, cachedContentTokenCount: 4100, candidatesTokenCount: 7 } })}\r\n\r\n`,
  );
  const s = p.end();
  assert.deepEqual([s.usage.cache_read_input_tokens, s.usage.input_tokens, s.toolCalls[0], s.stopReason, p.sawUsage], [4100, 900, "read", "STOP", true]);
  const arr = geminiSummarizeJSON([
    { candidates: [{}] },
    { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 }, candidates: [{ finishReason: "STOP" }] },
  ]);
  assert.deepEqual([arr.usage.input_tokens, arr.usage.output_tokens, arr.stopReason], [10, 2, "STOP"]);
});

async function siblings(save: boolean, path: string) {
  const up = await mockGemini();
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-gm-")), "l.jsonl");
  const p = await startProxy({ port: 0, geminiUpstream: up.url, ledgerPath: ledger, stabilize: save, gate: save, log: () => {} });
  const bodies = await Promise.all(
    ["team-a/api", "team-b/web", "team-c/edge"].map((r, i) =>
      fetch(`http://127.0.0.1:${p.port}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": "test", "x-token-saver-session": `job-${i}` },
        body: JSON.stringify(req(r, i)),
      }).then((x) => x.text()),
    ),
  );
  await p.close();
  await up.close();
  return {
    recs: readFileSync(ledger, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as CallRecord),
    bodies,
  };
}

test("gemini proxy: as-is, three sibling repos never hit the implicit cache", async () => {
  const { recs } = await siblings(false, `/v1beta/models/${MODEL}:generateContent`);
  assert.equal(recs.length, 3);
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 0);
  assert.ok(recs.every((r) => r.lint?.includes("gm-volatile-in-system")));
  assert.equal(report(recs)[0]!.firstCallCacheReadRate, 0);
});

test("gemini proxy: save mode → shared head, two of three read from cache (SSE stream)", async () => {
  const { recs, bodies } = await siblings(true, `/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`);
  assert.ok(
    bodies.every((b) => b.includes("usageMetadata")),
    "client still receives the full stream",
  );
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 2);
  assert.equal(new Set(recs.map((r) => r.staticPrefixHash)).size, 1);
  assert.ok(recs.every((r) => !r.lint?.includes("usage-missing")));
});

test("gemini proxy: non-SSE stream (JSON array) is metered", async () => {
  const { recs } = await siblings(false, `/v1beta/models/${MODEL}:streamGenerateContent`);
  assert.ok(recs.every((r) => r.usage.output_tokens === 40 && !r.lint?.includes("usage-unparseable")));
});
