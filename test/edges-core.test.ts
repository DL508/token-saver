/** Edge cases for the core library (0.9.0 coverage pass). Each test asserts a behavior, not just a line. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lintPair, lintRequest } from "../src/core/lint.ts";
import { canonicalJSON, positions, stabilizeRequest, type MessagesRequest } from "../src/core/prefix.ts";
import { buildPrewarm } from "../src/core/prewarm.ts";
import { SSEUsageParser, summarizeJSON } from "../src/core/usage.ts";
import { actedOn, changedLines } from "../src/core/quality.ts";
import { classifyWrites, recommend, ttlMs, type TtlCall } from "../src/core/ttl.ts";
import { analyze, assignArm, type Experiment } from "../src/core/experiment.ts";
import { formatCacheStrategy, formatReport, report, type CallRecord } from "../src/core/ledger.ts";
import { contextFindings, sessionContextStats } from "../src/core/context.ts";
import { costOf, parsePriceOverrides, priceFor, writeToReadRatio } from "../src/core/pricing.ts";
import { heuristicTokens, learnCalibration } from "../src/core/tokenize.ts";
import { buildVerifyPlan, interpretVerify } from "../src/core/verify.ts";
import { geminiCountBody } from "../src/core/exact.ts";
import { detectProvider, estimateRequest } from "../src/core/estimate.ts";
import * as api from "../src/core/index.ts";

const RULES = "Rule: report concrete, measurable problems only.\n".repeat(300);
const U = (input: number, write: number, read: number, output = 10) => ({
  input_tokens: input,
  cache_creation_input_tokens: write,
  cache_read_input_tokens: read,
  output_tokens: output,
});

test("public API: the package entry point exports every documented module", () => {
  for (const name of [
    "costOf",
    "priceFor",
    "normalizeModelId",
    "positions",
    "lintRequest",
    "report",
    "analyze",
    "assignArm",
    "buildPrewarm",
    "PrefixGate",
    "classifyWrites",
    "recommend",
    "sessionContextStats",
    "buildVerifyPlan",
    "countTokens",
    "heuristicTokens",
    "learnCalibration",
    "estimateRequest",
    "exactCount",
  ]) {
    assert.equal(typeof (api as Record<string, unknown>)[name], "function", `${name} exported`);
  }
  assert.equal(typeof api.quality.actedOn, "function", "quality namespace exported");
});

test("lint: no-breakpoint severity scales with size; lookback gaps; auto-cache on a volatile last block; prewarm misuse", () => {
  const small: MessagesRequest = { model: "claude-sonnet-5-5", messages: [{ role: "user", content: "hi" }] };
  assert.equal(lintRequest(small).find((f) => f.rule === "no-breakpoint")?.severity, "info");
  assert.equal(lintRequest({ ...small, system: RULES }).find((f) => f.rule === "no-breakpoint")?.severity, "error");
  const gap: MessagesRequest = {
    model: "claude-sonnet-5-5",
    system: [{ type: "text", text: RULES, cache_control: { type: "ephemeral" } }],
    messages: Array.from({ length: 24 }, (_, i) => ({
      role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
      content: [{ type: "text", text: `turn ${i}`, ...(i === 23 ? { cache_control: { type: "ephemeral" as const } } : {}) }],
    })),
  };
  assert.ok(lintRequest(gap).some((f) => f.rule === "lookback-gap"));
  const auto: MessagesRequest = {
    model: "claude-sonnet-5-5",
    cache_control: { type: "ephemeral" },
    system: [{ type: "text", text: `${RULES}cwd: /home/x` }],
    messages: [],
  };
  assert.ok(lintRequest(auto).some((f) => f.rule === "auto-cache-on-volatile"));
  const pw: MessagesRequest = {
    model: "claude-sonnet-5-5",
    max_tokens: 0,
    stream: true,
    thinking: { type: "enabled" },
    output_config: { format: { type: "json" } },
    system: [{ type: "text", text: RULES, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: "w" }],
  };
  const bad = lintRequest(pw).find((f) => f.rule === "prewarm-invalid")!;
  assert.match(bad.message, /stream, thinking, output_config\.format/);
});

test("lint pairs: effort and thinking switches; message divergence is a warning", () => {
  const a: MessagesRequest = { model: "claude-sonnet-5-5", system: RULES, messages: [{ role: "user", content: "1" }] };
  const rules = lintPair({ ...a, output_config: { effort: "low" } }, { ...a, output_config: { effort: "high" }, thinking: { type: "enabled" } }).map(
    (f) => f.rule,
  );
  assert.ok(rules.includes("effort-switch") && rules.includes("thinking-switch"));
  const next = { ...a, messages: [{ role: "user" as const, content: "2" }] };
  assert.equal(lintPair(a, next).find((f) => f.rule === "prefix-diverged")?.severity, "warn");
});

test("prefix: canonical JSON sorts keys; positions read text from odd block shapes; stabilize edge paths", () => {
  assert.equal(canonicalJSON({ b: 1, a: [{ d: 2, c: 3 }] }), canonicalJSON({ a: [{ c: 3, d: 2 }], b: 1 }));
  const ps = positions({
    model: "m",
    tools: [{ name: "t", description: "does things" }],
    messages: [{ role: "user", content: [{ type: "image", source: { data: "x" } }] }],
  });
  assert.equal(ps[0]!.text, "t does things");
  assert.ok(ps[1]!.text.includes("image"));
  const str: MessagesRequest = { model: "claude-sonnet-5-5", system: `${RULES}<!-- token-saver:stable-end -->\ncwd: /x`, messages: [] };
  const r = stabilizeRequest(str, undefined, "1h");
  assert.equal(r.method, "marker");
  assert.deepEqual((str.system as any[])[0].cache_control, { type: "ephemeral", ttl: "1h" });
  const mixed: MessagesRequest = {
    model: "m",
    system: [
      { type: "image", source: {} },
      { type: "text", text: RULES },
    ],
    messages: [],
  };
  assert.equal(stabilizeRequest(mixed).changed, false, "nothing volatile → untouched");
  assert.equal(stabilizeRequest({ model: "m", messages: [] }).changed, false, "no system → untouched");
});

test("prewarm: string system, tools-only breakpoint, existing breakpoint kept, safe thinking passes through", () => {
  const s = buildPrewarm({ model: "m", system: RULES, messages: [] });
  assert.deepEqual((s.system as any[])[0].cache_control, { type: "ephemeral" });
  const t = buildPrewarm({ model: "m", tools: [{ name: "x" }], messages: [] }, "1h");
  assert.deepEqual(t.tools![0]!.cache_control, { type: "ephemeral", ttl: "1h" });
  const k = buildPrewarm({ model: "m", system: [{ type: "text", text: "a", cache_control: { type: "ephemeral", ttl: "1h" } }], messages: [] });
  assert.equal((k.system as any[])[0].cache_control.ttl, "1h");
  assert.deepEqual(buildPrewarm({ model: "m", system: RULES, thinking: { type: "disabled" }, messages: [] }).thinking, { type: "disabled" });
});

test("usage: JSON and SSE parsers tolerate missing and junk input", () => {
  assert.equal(summarizeJSON(undefined).usage.input_tokens, 0);
  assert.deepEqual(summarizeJSON({ content: [{ type: "tool_use" }, { type: "tool_use", name: "r" }] }).toolCalls, ["r"]);
  const p = new SSEUsageParser();
  p.push("data: [DONE]\n\ndata: {bad\n\nevent: x\n\n");
  p.push(`data: ${JSON.stringify({ type: "message_delta", delta: {}, usage: { output_tokens: 9 } })}`);
  assert.equal(p.end().usage.output_tokens, 9, "trailing frame without a blank line is still read");
});

test("quality: new files, deleted files and context-only diffs", () => {
  const diff = [
    "--- /dev/null",
    "+++ b/src/new.ts",
    "@@ -0,0 +1,2 @@",
    "+a",
    "+b",
    "--- a/src/gone.ts",
    "+++ /dev/null",
    "@@ -1,2 +0,0 @@",
    "-x",
    "-y",
    "--- a/src/same.ts",
    "+++ b/src/same.ts",
    "@@ -5,2 +5,2 @@",
    " ctx",
    "",
  ].join("\n");
  const ch = changedLines(diff);
  assert.ok(ch.get("src/new.ts")!.size > 0, "new file recorded under its b/ path");
  assert.ok(ch.get("src/gone.ts")!.has(1), "deleted lines recorded");
  assert.equal(ch.get("src/same.ts")!.size, 0, "context-only hunk touches nothing");
  assert.deepEqual(actedOn([], diff), { findings: 0, actedOn: 0, rate: 0, baselineRate: 0, lift: 0 });
  assert.equal(actedOn([{ file: "src/gone.ts", line: 1 }], diff).actedOn, 1);
});

test("ttl: unknown TTLs fall back to 5m; 1h writes priced at 1h; unpriced and tiny re-warms recommend nothing", () => {
  assert.equal(ttlMs("weird"), 5 * 60_000);
  const mk = (ts: number, over: Partial<TtlCall> = {}): TtlCall => ({
    ts,
    sessionId: `${ts}`,
    agent: "a",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    seq: 0,
    usage: U(1, 20000, 0),
    ...over,
  });
  const oneHour = classifyWrites([mk(0, { ttl: "1h" }), mk(70 * 60_000, { ttl: "1h" })]);
  assert.equal(oneHour[1]!.cls, "fresh", ">1h gap is a fresh write");
  const priced = classifyWrites([mk(0, { ttl: "1h", staticPrefixTokens: 10000 }), mk(10 * 60_000, { ttl: "1h", staticPrefixTokens: 10000 })]);
  assert.ok(Math.abs(priced[1]!.wasteUSD - (10000 * (4 - 0.1)) / 1e6) < 1e-9, "1h write price used");
  const unpriced = recommend([mk(0, { model: "nova-x" }), mk(10 * 60_000, { model: "nova-x" })]);
  assert.equal(unpriced[0]!.action, "none");
  const tiny = recommend([
    mk(0, { usage: U(1, 1, 0), staticPrefixTokens: 1 }),
    mk(10 * 60_000, { usage: U(1, 1, 0), staticPrefixTokens: 1, model: "claude-haiku-5-5" }),
  ]);
  assert.ok(tiny.every((r) => r.savingUSD >= 0));
});

test("experiment: weighted arms, zero-cost control, missing metrics, better-but-costlier decisions", () => {
  const exp: Experiment = {
    id: "e",
    agent: "a",
    control: "c",
    arms: [
      { id: "c", model: "m", weight: 0 },
      { id: "t", model: "m2", weight: 1 },
    ],
    qualityMetric: "q",
    nonInferiorityMargin: 0.1,
    minSessionsPerArm: 30,
  };
  assert.equal(assignArm(exp, "any-session").id, "t", "zero-weight arm is never chosen");
  const outcomes = [
    ...Array.from({ length: 40 }, (_, i) => ({ sessionKey: `c${i}`, arm: "c", costUSD: 0, metrics: {} })),
    ...Array.from({ length: 40 }, (_, i) => ({ sessionKey: `t${i}`, arm: "t", costUSD: 0.1, metrics: { q: 1 } })),
  ];
  const r = analyze(
    {
      ...exp,
      arms: [
        { id: "c", model: "m" },
        { id: "t", model: "m2" },
      ],
    },
    outcomes,
  );
  assert.equal(r[0]!.qualityPerDollar, 0, "zero-cost control does not divide by zero");
  assert.ok(Number.isFinite(r[1]!.costDelta![0]));
  // better quality at higher cost but WORSE quality-per-dollar → continue (a judgment call)
  const pricey = [
    ...Array.from({ length: 60 }, (_, i) => ({ sessionKey: `c${i}`, arm: "c", costUSD: 0.1, metrics: { q: i % 2 } })),
    ...Array.from({ length: 60 }, (_, i) => ({ sessionKey: `t${i}`, arm: "t", costUSD: 1.0, metrics: { q: i % 5 ? 1 : 0 } })),
  ];
  const d = analyze(
    {
      ...exp,
      arms: [
        { id: "c", model: "m" },
        { id: "t", model: "m2" },
      ],
    },
    pricey,
  )[1]!;
  assert.equal(d.decision, "continue");
  assert.match(d.reason!, /quality per dollar/);
});

test("ledger: empty input, unpriced models, truncations, serial reads and the strategy text", () => {
  assert.deepEqual(report([]), []);
  const rec = (i: number, over: Partial<CallRecord> = {}): CallRecord => ({
    ts: i,
    sessionId: `s${i}`,
    agent: "a",
    model: "unpriced-model",
    staticPrefixHash: "P",
    seq: 0,
    usage: U(10, 0, 0),
    toolCalls: [],
    ...over,
  });
  const r = report([rec(1, { stopReason: "max_tokens", toolCalls: ["read"] }), rec(2, { toolCalls: ["read"] }), rec(3)])[0]!;
  assert.equal(r.costUSD, 0, "unpriced models cost nothing rather than crashing");
  assert.equal(r.truncated, 1);
  const text = formatReport([r]);
  assert.match(text, /hit max_tokens/);
  assert.match(text, /read exactly one file/);
  assert.match(formatReport([{ ...r, costUSD: 12.5, costPerSessionUSD: 4.17 }]), /\$12\.50/, "large amounts use 2 decimals");
  assert.equal(formatCacheStrategy([rec(1)]), "No TTL or context problems found.");
  // ~$0.50 of growth overhead on Opus 5.5 reads: above the $0.25 threshold that keeps trivial sessions quiet
  const grow = Array.from({ length: 6 }, (_, i) =>
    rec(i, { sessionId: "g", seq: i, model: "claude-opus-5-5", usage: U(10, i ? 0 : 20000, 10000 + i * 200000) }),
  );
  assert.match(formatCacheStrategy(grow), /Context — sessions worth checkpointing/);
});

test("context: compaction churn needs two compactions and real money; unsorted input is ordered", () => {
  const c = (seq: number, hash: string, write: number, read: number) => ({
    ts: seq,
    sessionId: "c",
    model: "claude-opus-5-5",
    staticPrefixHash: hash,
    seq,
    usage: U(10, write, read),
  });
  const calls = [c(3, "C", 400000, 0), c(0, "A", 900000, 0), c(2, "B", 0, 900000), c(1, "B", 400000, 0)];
  const [s] = sessionContextStats(calls);
  assert.equal(s!.turns, 4);
  assert.ok(contextFindings(calls, { growthUSD: 0.01 }).some((f) => f.kind === "compaction-churn"));
  assert.equal(contextFindings(calls, { growthUSD: 1e9 }).length, 0, "below the dollar threshold → silent");
});

test("pricing: override parsing validates, defaults and normalizes; long-tier and 1h splits", () => {
  assert.deepEqual(parsePriceOverrides("not json"), {});
  assert.deepEqual(parsePriceOverrides("[1,2]"), {});
  const o = parsePriceOverrides(JSON.stringify({ "Gemini-4.Argon": { input: 4, output: 20, read: 0.2 }, bad: { input: "x" }, nul: null }));
  assert.deepEqual(Object.keys(o), ["gemini-4-argon"]);
  assert.deepEqual([o["gemini-4-argon"]!.write5m, o["gemini-4-argon"]!.write1h, o["gemini-4-argon"]!.minCacheable], [4, 4, 1024]);
  assert.equal(priceFor("totally-unknown"), undefined);
  assert.equal(writeToReadRatio("totally-unknown"), undefined);
  const split = costOf("claude-sonnet-5-5", {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 3000,
    cache_read_input_tokens: 0,
    cache_creation: { ephemeral_1h_input_tokens: 1000 },
  });
  assert.ok(Math.abs(split.write5m - (2000 * 2.5) / 1e6) < 1e-12 && Math.abs(split.write1h - (1000 * 4) / 1e6) < 1e-12);
});

test("tokenizer: CJK mixed with Latin; calibration with an even sample count uses the true median", () => {
  assert.ok(heuristicTokens("缓存 cache 缓存") >= 3);
  const r = learnCalibration(
    [1.1, 1.2, 1.3, 1.4, 1.5, 1.6].map((x) => ({ model: "m", estimated: 1000, actual: 1000 * x })),
    5,
  );
  assert.equal(r.factors["m"], 1.35);
});

test("tokenizer: TOKEN_SAVER_TOKENIZER and a malformed or out-of-range calibration file are handled at startup", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-saver-tok-"));
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "{oops");
  const range = join(dir, "range.json");
  writeFileSync(range, JSON.stringify({ factors: { "claude-sonnet-5-5": 9, "gpt-6-1-sol": 1.1 } }));
  const run = (env: Record<string, string>) =>
    spawnSync(
      process.execPath,
      ["--import", "tsx", "-e", `import("./src/core/tokenize.ts").then(m => console.log(JSON.stringify({ k: m.getTokenizer(), c: m.getCalibration() })))`],
      { encoding: "utf8", env: { ...process.env, ...env } },
    );
  assert.deepEqual(
    JSON.parse(run({ TOKEN_SAVER_TOKENIZER: "chars4", TOKEN_SAVER_CALIBRATION: bad }).stdout),
    { k: "chars4", c: {} },
    "bad file ignored, mode honored",
  );
  assert.deepEqual(JSON.parse(run({ TOKEN_SAVER_CALIBRATION: range }).stdout).c, { "gpt-6-1-sol": 1.1 }, "implausible factor dropped");
});

test("verify: unpriced models still report tokens; zero-input responses do not divide by zero", () => {
  const plan = buildVerifyPlan("anthropic", "claude-unknown-9");
  const r = interpretVerify(
    plan,
    { usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
    { usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 5 } },
  );
  assert.equal(r.pass, true);
  assert.equal(r.savedPct, 0);
  assert.ok(r.notes.some((n) => n.includes("No price row")));
});

test("exact + estimate: Gemini count body keeps tools/toolConfig and accepts models/ ids; bedrock and chat estimates", () => {
  const b = geminiCountBody({ contents: [], tools: [{ x: 1 }], toolConfig: { y: 2 } }, "models/gemini-3.8-flash") as any;
  assert.equal(b.generateContentRequest.model, "models/gemini-3.8-flash");
  assert.ok(b.generateContentRequest.tools && b.generateContentRequest.toolConfig);
  const br = estimateRequest(
    { system: [{ text: RULES }, { cachePoint: { type: "default" } }], messages: [{ role: "user", content: [{ text: "q" }] }] },
    "bedrock",
  );
  assert.ok(br.prefix > 0 && br.model.includes("claude"));
  const chat = {
    model: "gpt-6.1-sol",
    messages: [
      { role: "developer", content: RULES },
      { role: "user", content: "q" },
    ],
  };
  assert.equal(detectProvider(chat), "openai-chat");
  assert.ok(estimateRequest(chat, "openai-chat").sections.system > 0);
});
