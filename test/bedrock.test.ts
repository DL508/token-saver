import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import {
  bedrockBaseModel,
  bedrockCachedPrefix,
  bedrockLint,
  bedrockLintPair,
  bedrockMinTokens,
  bedrockRoute,
  bedrockStabilize,
  bedrockSummarizeJSON,
  bedrockUsage,
  countCachePoints,
  encodeEventStreamMessage,
  EventStreamParser,
  isSigV4,
  type BRequest,
} from "../src/core/bedrock.ts";
import { costOf } from "../src/core/pricing.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { mockBedrock } from "../examples/mock-bedrock.ts";

const RULES = "Rule: flag only concrete, exploitable or measurable problems in changed code.\n".repeat(400);
const MODEL = "us.anthropic.claude-sonnet-5-5";
const req = (repo: string, day: number, withCp = true): BRequest => ({
  system: [
    { text: `You are a careful code reviewer.\n${RULES}Working directory: /builds/${repo}\nToday's date is 2026-10-1${day}` },
    ...(withCp ? [{ cachePoint: { type: "default" as const } }] : []),
  ],
  toolConfig: { tools: [{ toolSpec: { name: "read", description: "Read a file", inputSchema: { json: { type: "object" } } } }] },
  messages: [{ role: "user", content: [{ text: `Review the latest change in ${repo}.` }] }],
});

test("bedrock: routes, model ids, minimums and SigV4 detection", () => {
  assert.deepEqual(bedrockRoute("/model/us.anthropic.claude-sonnet-5-5/converse"), { model: "us.anthropic.claude-sonnet-5-5", stream: false });
  assert.deepEqual(bedrockRoute("/model/arn%3Aaws%3Abedrock%3Aus-east-1%3A1%3Ainference-profile%2Fus.anthropic.claude-opus-5-5/converse-stream"), {
    model: "arn:aws:bedrock:us-east-1:1:inference-profile/us.anthropic.claude-opus-5-5",
    stream: true,
  });
  assert.equal(bedrockRoute("/model/x/invoke"), undefined, "InvokeModel is forwarded, not analyzed");
  assert.equal(bedrockBaseModel("anthropic.claude-opus-4-5-20251101-v1:0"), "claude-opus-4-5");
  assert.equal(bedrockMinTokens("us.anthropic.claude-opus-4-7"), 4096, "Bedrock's table, not Anthropic's 2,048");
  assert.equal(bedrockMinTokens(MODEL), 512);
  assert.equal(isSigV4({ authorization: "AWS4-HMAC-SHA256 Credential=AKIA/..." }), true);
  assert.equal(isSigV4({ authorization: "Bearer bedrock-key" }), false);
});

test("bedrock: usage (inputTokens already excludes cache) and pricing", () => {
  const u = bedrockUsage({ inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 8000, cacheWriteInputTokens: 0 });
  assert.deepEqual([u.input_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens, u.output_tokens], [100, 8000, 0, 50]);
  // Claude Sonnet 5.5 rates: input $2, read $0.10, output $10 per 1M (Anthropic list; Bedrock assumed equal).
  assert.ok(Math.abs(costOf(MODEL, u).total - (100 * 2 + 8000 * 0.1 + 50 * 10) / 1e6) < 1e-12);
  const s = bedrockSummarizeJSON(
    { output: { message: { content: [{ toolUse: { name: "grep" } }] } }, stopReason: "tool_use", usage: { inputTokens: 1 } },
    MODEL,
  );
  assert.deepEqual([s.toolCalls[0], s.stopReason], ["grep", "tool_use"]);
});

test("bedrock: lint covers SigV4, volatility, missing/too-many checkpoints, minimums and TTL rules", () => {
  const r = (b: BRequest, m = MODEL, sigv4 = false) => bedrockLint(b, m, { sigv4 }).map((f) => f.rule);
  assert.ok(r(req("a", 0), MODEL, true).includes("br-sigv4-through-proxy"));
  assert.ok(r(req("a", 0)).includes("br-volatile-before-cachepoint"));
  assert.ok(r(req("a", 0, false)).includes("br-no-cachepoint"));
  const tiny: BRequest = { system: [{ text: "Be brief." }, { cachePoint: { type: "default" } }], messages: [{ role: "user", content: [{ text: "hi" }] }] };
  assert.ok(r(tiny).includes("br-below-minimum"));
  const five: BRequest = {
    ...req("a", 0),
    messages: [{ role: "user", content: [1, 2, 3, 4].flatMap((i) => [{ text: `t${i}` }, { cachePoint: { type: "default" as const } }]) }],
  };
  assert.equal(countCachePoints(five), 5);
  assert.ok(r(five).includes("br-too-many-cachepoints"));
  const order: BRequest = {
    system: [{ text: RULES }, { cachePoint: { type: "default" } }, { text: RULES }, { cachePoint: { type: "default", ttl: "1h" } }],
    messages: [{ role: "user", content: [{ text: "go" }] }],
  };
  assert.ok(r(order).includes("ttl-order"));
  const old: BRequest = { system: [{ text: RULES }, { cachePoint: { type: "default", ttl: "1h" } }], messages: [{ role: "user", content: [{ text: "go" }] }] };
  assert.ok(r(old, "anthropic.claude-3-7-sonnet-20250219-v1:0").includes("br-ttl-unsupported"));
  assert.ok(bedrockLintPair(req("a", 0), req("a", 0), MODEL, "us.anthropic.claude-opus-5-5").some((f) => f.rule === "model-switch"));
});

test("bedrock: stabilize moves volatile text after the checkpoint, keeps TTL, never adds cachePoints to non-Claude", () => {
  const a = req("team-a/api", 0, false);
  const b = req("team-b/web", 1, false);
  const ra = bedrockStabilize(a, MODEL);
  bedrockStabilize(b, MODEL);
  assert.ok(ra.changed && ra.cachePointAdded && ra.movedLines > 0);
  assert.deepEqual(
    a.system!.map((x) => (x.cachePoint ? "cp" : x.text?.startsWith("Session context:") ? "ctx" : "stable")),
    ["stable", "cp", "ctx"],
  );
  assert.equal(bedrockCachedPrefix(a, MODEL).hash, bedrockCachedPrefix(b, MODEL).hash);
  assert.ok(!bedrockLint(a, MODEL).some((f) => f.severity === "error"));
  // existing 1h TTL is preserved
  const withTtl: BRequest = {
    system: [{ text: `${RULES}cwd: /home/x/repo` }, { cachePoint: { type: "default", ttl: "1h" } }],
    messages: [{ role: "user", content: [{ text: "go" }] }],
  };
  bedrockStabilize(withTtl, MODEL);
  assert.equal(withTtl.system!.find((x) => x.cachePoint)!.cachePoint!.ttl, "1h");
  assert.equal(bedrockCachedPrefix(withTtl, MODEL).ttl, "1h");
  // non-Claude: volatile moved, but no checkpoint inserted
  const nova = req("x", 0, false);
  const rn = bedrockStabilize(nova, "amazon.nova-pro-v1:0");
  assert.ok(rn.changed && !rn.cachePointAdded);
  assert.equal(countCachePoints(nova), 0);
  // never exceed 4 checkpoints
  const full: BRequest = {
    system: [{ text: `${RULES}cwd: /home/x` }],
    messages: [{ role: "user", content: [1, 2, 3, 4].flatMap((i) => [{ text: `t${i}` }, { cachePoint: { type: "default" as const } }]) }],
  };
  bedrockStabilize(full, MODEL);
  assert.equal(countCachePoints(full), 4);
});

test("bedrock: event-stream parser handles frames split at every byte boundary", () => {
  const usage = { inputTokens: 12, outputTokens: 34, cacheReadInputTokens: 5000, cacheWriteInputTokens: 0 };
  const stream = Buffer.concat([
    encodeEventStreamMessage("messageStart", { role: "assistant" }, crc32),
    encodeEventStreamMessage("contentBlockStart", { start: { toolUse: { name: "read" } } }, crc32),
    encodeEventStreamMessage("messageStop", { stopReason: "tool_use" }, crc32),
    encodeEventStreamMessage("metadata", { usage }, crc32),
  ]);
  for (const size of [1, 3, 7, 64, stream.length]) {
    const p = new EventStreamParser(MODEL);
    for (let i = 0; i < stream.length; i += size) p.push(stream.subarray(i, i + size));
    const s = p.end();
    assert.deepEqual(
      [s.usage.cache_read_input_tokens, s.usage.output_tokens, s.toolCalls[0], s.stopReason, p.sawUsage],
      [5000, 34, "read", "tool_use", true],
      `chunk size ${size}`,
    );
  }
  const bad = new EventStreamParser();
  bad.push(Buffer.from([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0])); // impossible length: parser stops, no throw
  assert.equal(bad.end().usage.input_tokens, 0);
});

async function run(save: boolean, path: string, auth = "Bearer bedrock-key") {
  const up = await mockBedrock();
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-br-")), "l.jsonl");
  const logs: string[] = [];
  const p = await startProxy({ port: 0, bedrockUpstream: up.url, ledgerPath: ledger, stabilize: save, gate: save, log: (l) => logs.push(l) });
  const statuses: number[] = [];
  const bodies = await Promise.all(
    ["team-a/api", "team-b/web", "team-c/edge"].map((r, i) =>
      fetch(`http://127.0.0.1:${p.port}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: auth, "x-token-saver-session": `job-${i}` },
        body: JSON.stringify(req(r, i, false)),
      }).then(async (x) => (statuses.push(x.status), Buffer.from(await x.arrayBuffer()))),
    ),
  );
  await p.close();
  await up.close();
  let recs: CallRecord[] = [];
  try {
    recs = readFileSync(ledger, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as CallRecord);
  } catch {
    recs = [];
  }
  return { recs, statuses, logs, bodies };
}

test("bedrock proxy: as-is (no cachePoint) nothing is cached; the report and lint say why", async () => {
  const { recs } = await run(false, `/model/${MODEL}/converse`);
  assert.equal(recs.length, 3);
  assert.ok(recs.every((r) => r.usage.cache_read_input_tokens === 0 && r.usage.cache_creation_input_tokens === 0));
  assert.ok(recs.every((r) => r.lint?.includes("br-no-cachepoint")));
});

test("bedrock proxy: save mode (Bearer) → checkpoint added, one write, two reads", async () => {
  const { recs } = await run(true, `/model/${MODEL}/converse`);
  assert.equal(recs.filter((r) => r.usage.cache_creation_input_tokens > 0).length, 1);
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 2);
  assert.equal(new Set(recs.map((r) => r.staticPrefixHash)).size, 1);
});

test("bedrock proxy: converse-stream binary events pass through and are metered", async () => {
  const { recs, bodies } = await run(true, `/model/${MODEL}/converse-stream`);
  assert.ok(
    bodies.every((b) => b.length > 0 && b.readUInt32BE(0) > 16),
    "client receives raw event-stream frames",
  );
  assert.equal(recs.length, 3);
  assert.ok(recs.every((r) => r.toolCalls[0] === "read" && !r.lint?.includes("usage-missing")));
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 2);
});

test("bedrock proxy: SigV4 requests are never rewritten, are explained, and AWS's 403 passes through", async () => {
  const { statuses, logs, recs } = await run(
    true,
    `/model/${MODEL}/converse`,
    "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261019/us-east-1/bedrock/aws4_request",
  );
  assert.deepEqual(statuses, [403, 403, 403]);
  assert.ok(logs.some((l) => l.includes("br-sigv4-through-proxy")));
  assert.equal(recs.length, 0, "failed calls are not recorded as spend");
});
