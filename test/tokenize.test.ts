import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { countTokens as o200k } from "gpt-tokenizer/encoding/o200k_base";
import { CORPUS } from "./fixtures/token-corpus.ts";
import { HOLDOUT } from "./fixtures/token-holdout.ts";
import {
  blockTokens,
  calibrationKey,
  chars4Tokens,
  countTokens,
  getTokenizer,
  heuristicTokens,
  learnCalibration,
  setCalibration,
  setTokenizer,
} from "../src/core/tokenize.ts";
import { detectProvider, estimateRequest } from "../src/core/estimate.ts";
import { anthropicCountBody, exactCount, geminiCountBody } from "../src/core/exact.ts";

const mape = (set: { text: string }[], f: (t: string) => number) =>
  set.reduce((s, c) => s + Math.abs(f(c.text) - o200k(c.text)) / o200k(c.text), 0) / set.length;

test("tokenize: accuracy against o200k — the held-out bar that CI enforces", () => {
  const hHold = mape(HOLDOUT, heuristicTokens);
  const cHold = mape(HOLDOUT, chars4Tokens);
  assert.ok(hHold <= 0.08, `held-out heuristic error ${(hHold * 100).toFixed(1)}% exceeds 8%`);
  assert.ok(hHold * 3 < cHold, `heuristic (${(hHold * 100).toFixed(1)}%) must be at least 3x better than chars/4 (${(cHold * 100).toFixed(1)}%)`);
  assert.ok(mape(CORPUS, heuristicTokens) <= 0.05, "tuning-corpus error regressed above 5%");
  for (const s of HOLDOUT) {
    const t = o200k(s.text);
    const e = Math.abs(heuristicTokens(s.text) - t) / t;
    assert.ok(e <= 0.15, `${s.name}: ${(e * 100).toFixed(1)}% off (limit 15%)`);
  }
});

test("tokenize: the cases chars/4 got worst — IDs, numbers, CJK — are now close", () => {
  for (const name of ["paths-ids-timestamps", "numbers-table", "cjk-text"]) {
    const s = CORPUS.find((c) => c.name === name)!;
    const t = o200k(s.text);
    assert.ok(Math.abs(chars4Tokens(s.text) - t) / t > 0.5, `${name}: chars/4 should be >50% off (sanity)`);
    assert.ok(Math.abs(heuristicTokens(s.text) - t) / t < 0.1, `${name}: heuristic within 10%`);
  }
});

test("tokenize: edge cases are sane and never throw", () => {
  assert.equal(heuristicTokens(""), 0);
  assert.equal(heuristicTokens("   "), 1);
  assert.equal(heuristicTokens("\n\n\n"), 1);
  assert.ok(heuristicTokens("a".repeat(5000)) > 1000, "a pathological single 'word' still scales with length");
  assert.ok(heuristicTokens("🙂🙂🙂 emoji") >= 2);
  assert.ok(heuristicTokens("x".repeat(100_000)) > 0, "large input completes");
  // roughly additive: splitting text at a space barely changes the count
  const a = CORPUS[0]!.text;
  const mid = a.indexOf(" ", a.length / 2);
  assert.ok(Math.abs(heuristicTokens(a.slice(0, mid)) + heuristicTokens(a.slice(mid)) - heuristicTokens(a)) <= 2);
});

test("tokenize: text blocks are counted on decoded text, which is far closer than raw JSON", () => {
  // Providers tokenize the decoded text, not its JSON encoding. Counting raw JSON was measured at
  // -31% to +11% off on these samples (escapes fold newlines into words, quotes/keys add noise).
  for (const text of [
    "line one\nline two\nline three\n".repeat(50),
    "def f(x):\n    return x * 2\n\n".repeat(40),
    "Rules:\n- be concise\n- cite lines\n".repeat(60),
  ]) {
    const raw = JSON.stringify({ type: "text", text });
    const truth = o200k(text);
    assert.equal(blockTokens(raw, text), heuristicTokens(text) + 3, "text + fixed framing overhead");
    assert.ok(Math.abs(heuristicTokens(text) - truth) < Math.abs(heuristicTokens(raw) - truth), "decoded text beats raw JSON");
    assert.ok(Math.abs(heuristicTokens(text) - truth) / truth < 0.05, "decoded text within 5%");
  }
});

test("tokenize: chars4 mode remains available and is switchable", () => {
  const before = getTokenizer();
  setTokenizer("chars4");
  assert.equal(countTokens("abcdefgh"), 2);
  setTokenizer("heuristic");
  assert.equal(getTokenizer(), "heuristic");
  setTokenizer(before);
});

test("calibration: per-model factors apply through countTokens and normalize model ids", () => {
  setCalibration({ "claude-sonnet-5-5": 1.2 });
  const base = heuristicTokens(CORPUS[0]!.text);
  assert.equal(countTokens(CORPUS[0]!.text, "us.anthropic.claude-sonnet-5-5"), Math.round(base * 1.2), "Bedrock id maps to the same key");
  assert.equal(countTokens(CORPUS[0]!.text, "gpt-6.1-sol"), base, "uncalibrated model unchanged");
  assert.equal(calibrationKey("anthropic.claude-opus-4-5-20251101-v1:0"), "claude-opus-4-5");
  setCalibration({});
});

test("calibration: learned from first-call cache reads, robust to outliers, needs enough samples", () => {
  const mk = (model: string, est: number, actual: number) => ({ model, estimated: est, actual });
  const samples = [
    ...[1.18, 1.2, 1.21, 1.19, 1.22, 1.2].map((r) => mk("claude-sonnet-5-5", 10_000, Math.round(10_000 * r))),
    mk("claude-sonnet-5-5", 10_000, 90_000), // implausible ratio 9.0 → discarded
    mk("claude-sonnet-5-5", 100, 140), // tiny prefix → discarded
    ...[0.98, 1.01, 1.0].map((r) => mk("gemini-3.8-flash", 8_000, Math.round(8_000 * r))), // only 3 samples
  ];
  const r = learnCalibration(samples, 5);
  assert.ok(Math.abs(r.factors["claude-sonnet-5-5"]! - 1.2) < 0.011, `factor ${r.factors["claude-sonnet-5-5"]}`);
  assert.equal(r.factors["gemini-3-8-flash"], undefined, "too few samples → no factor");
  assert.equal(r.detail[0]!.samples, 6);
});

test("estimate: request shapes are detected and broken down by section", () => {
  const anth = { model: "claude-sonnet-5-5", max_tokens: 100, system: "You are helpful.", messages: [{ role: "user", content: "hi" }] };
  assert.equal(detectProvider(anth), "anthropic");
  assert.equal(detectProvider({ model: "gpt-6.1-sol", input: "hi" }), "openai");
  assert.equal(detectProvider({ contents: [] }), "gemini");
  assert.equal(detectProvider({ messages: [{ role: "user", content: [{ text: "hi" }] }] }), "bedrock");
  assert.equal(
    detectProvider({
      model: "gpt-6.1-sol",
      messages: [
        { role: "system", content: "x" },
        { role: "user", content: "y" },
      ],
    }),
    "openai-chat",
  );
  const e = estimateRequest(anth, "anthropic");
  assert.equal(e.total, e.sections.tools + e.sections.system + e.sections.messages);
  assert.ok(e.sections.system > 0 && e.sections.messages > 0);
  const g = estimateRequest({ systemInstruction: { parts: [{ text: CORPUS[0]!.text }] }, contents: [{ role: "user", parts: [{ text: "q" }] }] }, "gemini");
  assert.ok(g.prefix > 200 && g.prefix === g.sections.system);
});

test("exact: count bodies match each provider's endpoint contract", () => {
  const body = anthropicCountBody({ model: "claude-sonnet-5-5", max_tokens: 4096, stream: true, system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.deepEqual(Object.keys(body).sort(), ["messages", "model", "system"], "generation-only fields dropped");
  const gb = geminiCountBody(
    { systemInstruction: { parts: [{ text: "s" }] }, contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    "gemini-3.8-flash",
  ) as any;
  assert.equal(gb.generateContentRequest.model, "models/gemini-3.8-flash");
  assert.ok(gb.generateContentRequest.systemInstruction, "system instruction included in the count");
});

test("exact: calls the count endpoints and surfaces provider errors", async () => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push(`${req.url} ${req.headers["x-api-key"] ?? req.headers["x-goog-api-key"]}`);
      res.writeHead(req.url?.includes("bad") ? 400 : 200, { "content-type": "application/json" });
      if (req.url?.includes("bad")) return res.end(JSON.stringify({ error: { message: "model not found" } }));
      res.end(JSON.stringify(req.url?.includes("count_tokens") ? { input_tokens: 1234 } : { totalTokens: 987 }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  assert.equal(await exactCount({ messages: [{ role: "user", content: "hi" }] }, { provider: "anthropic", model: "claude-sonnet-5-5", key: "k1", base }), 1234);
  assert.equal(await exactCount({ contents: [] }, { provider: "gemini", model: "gemini-3.8-flash", key: "k2", base }), 987);
  await assert.rejects(exactCount({ contents: [] }, { provider: "gemini", model: "bad-model", key: "k2", base }), /model not found/);
  await new Promise<void>((r) => server.close(() => r()));
  assert.ok(seen[0]!.startsWith("/v1/messages/count_tokens k1"));
  assert.ok(seen[1]!.startsWith("/v1beta/models/gemini-3.8-flash:countTokens k2"));
});

test("exact: errors without a message body, and env-configured bases", async () => {
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(req.url?.includes("count_tokens") ? 200 : 503, { "content-type": "application/json" });
      res.end(req.url?.includes("count_tokens") ? "{}" : "not json at all");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const saved = { ...process.env };
  process.env.TOKEN_SAVER_UPSTREAM = base;
  process.env.TOKEN_SAVER_GEMINI_UPSTREAM = base;
  try {
    await assert.rejects(exactCount({ messages: [] }, { provider: "anthropic", model: "m", key: "k" }), /no input_tokens in response/);
    await assert.rejects(exactCount({ contents: [] }, { provider: "gemini", model: "models/g", key: "k" }), /503: no totalTokens in response/);
  } finally {
    process.env = saved;
    await new Promise<void>((r) => server.close(() => r()));
  }
});
