/**
 * Regression: real clients often send no x-token-saver-session header, so the proxy derives a session key
 * from the first user turn. Every provider must survive that path (a Gemini request once crashed it,
 * because Gemini turns use `parts`, not `content`). One request per provider, no session header.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { mockUpstream } from "../examples/mock-anthropic.ts";
import { mockOpenAI } from "../examples/mock-openai.ts";
import { mockGemini } from "../examples/mock-gemini.ts";
import { mockBedrock } from "../examples/mock-bedrock.ts";
import type { CallRecord } from "../src/core/ledger.ts";

test("proxy: every provider works with NO x-token-saver-session header", async () => {
  const [an, oa, gm, br] = await Promise.all([mockUpstream(10), mockOpenAI(10), mockGemini(10), mockBedrock(10)]);
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-nosess-")), "l.jsonl");
  const errors: string[] = [];
  const p = await startProxy({
    port: 0,
    upstream: an.url,
    openaiUpstream: oa.url,
    geminiUpstream: gm.url,
    bedrockUpstream: br.url,
    ledgerPath: ledger,
    stabilize: true,
    gate: true,
    log: (l) => l.includes("proxy error") && errors.push(l),
  });
  const base = `http://127.0.0.1:${p.port}`;
  const post = (path: string, headers: Record<string, string>, body: unknown) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }).then(async (r) => ({
      status: r.status,
      text: await r.text(),
    }));
  const results = await Promise.all([
    post("/v1/messages", { "x-api-key": "t" }, { model: "claude-sonnet-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }),
    post("/v1/responses", { authorization: "Bearer t" }, { model: "gpt-6.1-sol", input: "hi" }),
    post("/v1/chat/completions", { authorization: "Bearer t" }, { model: "gpt-6.1-sol", messages: [{ role: "user", content: "hi" }] }),
    post("/v1beta/models/gemini-3.8-flash:generateContent", { "x-goog-api-key": "t" }, { contents: [{ role: "user", parts: [{ text: "hi" }] }] }),
    post("/v1beta/models/gemini-3.8-flash:generateContent", { "x-goog-api-key": "t" }, { contents: [{ parts: [{ text: "role omitted" }] }] }),
    post("/model/us.anthropic.claude-sonnet-5-5/converse", { authorization: "Bearer t" }, { messages: [{ role: "user", content: [{ text: "hi" }] }] }),
  ]);
  await p.close();
  await Promise.all([an.close(), oa.close(), gm.close(), br.close()]);
  assert.deepEqual(errors, [], "no proxy errors");
  assert.ok(
    results.every((r) => r.status === 200),
    `statuses: ${results.map((r) => r.status).join(",")}`,
  );
  const recs = readFileSync(ledger, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CallRecord);
  assert.equal(recs.length, 6);
  assert.ok(recs.every((r) => typeof r.sessionId === "string" && r.sessionId.length > 0));
});
