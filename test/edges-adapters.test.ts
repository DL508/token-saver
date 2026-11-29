/** Edge cases for the proxy and the OpenCode plugin (0.9.0 coverage pass). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProxy } from "../src/adapters/proxy/server.ts";
import plugin from "../src/adapters/opencode/plugin.ts";
import { mockUpstream } from "../examples/mock-anthropic.ts";
import { mockOpenAI } from "../examples/mock-openai.ts";
import { mockGemini } from "../examples/mock-gemini.ts";
import { mockBedrock } from "../examples/mock-bedrock.ts";
import type { CallRecord } from "../src/core/ledger.ts";

const RULES = "Rule: report concrete, measurable problems only.\n".repeat(300);
const tmp = () => join(mkdtempSync(join(tmpdir(), "token-saver-ad-")), "l.jsonl");
const rows = (p: string) =>
  readFileSync(p, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as CallRecord);

/** A tiny upstream that records what it receives and answers with a fixed body/content-type. */
async function echo(body: string, ctype: string | null) {
  const seen: { url: string; body: string; headers: IncomingMessage["headers"] }[] = [];
  const s = createServer((q, r) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", () => {
      seen.push({ url: q.url ?? "", body: b, headers: q.headers });
      r.writeHead(200, ctype ? { "content-type": ctype } : {});
      r.end(body);
    });
  });
  await new Promise<void>((x) => s.listen(0, "127.0.0.1", () => x()));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, seen, close: () => new Promise<void>((x) => s.close(() => x())) };
}

test("proxy: configuration from environment variables when no options are given", async () => {
  const up = await mockUpstream(5);
  const ledger = tmp();
  const saved = { ...process.env };
  Object.assign(process.env, {
    TOKEN_SAVER_UPSTREAM: up.url,
    TOKEN_SAVER_LEDGER: ledger,
    TOKEN_SAVER_STABILIZE: "1",
    TOKEN_SAVER_GATE: "0",
    TOKEN_SAVER_PORT: "0",
  });
  const lines: string[] = [];
  const orig = process.stderr.write.bind(process.stderr);
  (process.stderr as any).write = (c: string) => (lines.push(String(c)), true);
  try {
    const p = await startProxy();
    const body = {
      model: "claude-sonnet-5-5",
      max_tokens: 10,
      system: [{ type: "text", text: `${RULES}cwd: /home/x`, cache_control: { type: "ephemeral", ttl: "1h" } }],
      messages: [{ role: "user", content: "hi" }],
    };
    const h = { "content-type": "application/json", "x-token-saver-arm": "B", "x-token-saver-session": "env-s" };
    await (await fetch(`http://127.0.0.1:${p.port}/v1/messages`, { method: "POST", headers: h, body: JSON.stringify(body) })).text();
    // save mode fixes the volatile prefix, so nothing is logged for it; a mid-session model switch it
    // cannot fix, so that is what the default logger must report
    await (
      await fetch(`http://127.0.0.1:${p.port}/v1/messages`, { method: "POST", headers: h, body: JSON.stringify({ ...body, model: "claude-opus-5-5" }) })
    ).text();
    await p.close();
  } finally {
    (process.stderr as any).write = orig;
    process.env = saved;
    await up.close();
  }
  const [r] = rows(ledger);
  assert.equal(r!.arm, "B", "x-token-saver-arm recorded");
  assert.equal(r!.ttl, "1h", "1h TTL survives save mode and is recorded");
  assert.ok(
    lines.some((l) => l.startsWith("[token-saver]") && l.includes("model-switch")),
    "default logger writes to stderr",
  );
});

test("proxy: TTL detection from string system and top-level cache_control", async () => {
  const up = await mockUpstream(5);
  const ledger = tmp();
  const p = await startProxy({ port: 0, upstream: up.url, ledgerPath: ledger, gate: false, stabilize: false, log: () => {} });
  const send = (b: unknown) =>
    fetch(`http://127.0.0.1:${p.port}/v1/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) =>
      r.text(),
    );
  await send({ model: "claude-sonnet-5-5", system: "plain", messages: [{ role: "user", content: "a" }] });
  await send({ model: "claude-sonnet-5-5", cache_control: { type: "ephemeral", ttl: "1h" }, system: "plain", messages: [{ role: "user", content: "b" }] });
  await send({ model: "claude-sonnet-5-5", cache_control: { type: "ephemeral" }, system: "plain", messages: [{ role: "user", content: "c" }] });
  await p.close();
  await up.close();
  assert.deepEqual(
    rows(ledger).map((r) => r.ttl ?? null),
    [null, "1h", "5m"],
  );
});

test("proxy: multi-turn sessions run pair-lint on every provider", async () => {
  const [an, oa, gm, br] = await Promise.all([mockUpstream(5), mockOpenAI(5), mockGemini(5), mockBedrock(5)]);
  const logs: string[] = [];
  const p = await startProxy({
    port: 0,
    upstream: an.url,
    openaiUpstream: oa.url,
    geminiUpstream: gm.url,
    bedrockUpstream: br.url,
    ledgerPath: tmp(),
    gate: false,
    stabilize: false,
    log: (l) => logs.push(l),
  });
  const base = `http://127.0.0.1:${p.port}`;
  const twice = async (path: string, headers: Record<string, string>, a: unknown, b: unknown) => {
    for (const body of [a, b])
      await (
        await fetch(base + path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-token-saver-session": `s-${path}`, ...headers },
          body: JSON.stringify(body),
        })
      ).text();
  };
  await twice(
    "/v1/messages",
    {},
    { model: "claude-sonnet-5-5", system: RULES, messages: [{ role: "user", content: "1" }] },
    { model: "claude-opus-5-5", system: RULES, messages: [{ role: "user", content: "1" }] },
  );
  await twice(
    "/v1/responses",
    { authorization: "Bearer t" },
    { model: "gpt-6.1-sol", prompt_cache_key: "a", input: "1" },
    { model: "gpt-6.1-sol", prompt_cache_key: "b", input: "1" },
  );
  await twice(
    "/v1beta/models/gemini-3.8-flash:generateContent",
    {},
    { contents: [{ role: "user", parts: [{ text: "1" }] }] },
    { generationConfig: { thinkingConfig: { thinkingBudget: 1 } }, contents: [{ role: "user", parts: [{ text: "1" }] }] },
  );
  await twice(
    "/model/us.anthropic.claude-sonnet-5-5/converse",
    { authorization: "Bearer t" },
    { messages: [{ role: "user", content: [{ text: "1" }] }] },
    { toolConfig: { tools: [{ toolSpec: { name: "x" } }] }, messages: [{ role: "user", content: [{ text: "1" }] }] },
  );
  await p.close();
  await Promise.all([an.close(), oa.close(), gm.close(), br.close()]);
  const all = logs.join("\n");
  for (const rule of ["model-switch", "oa-cache-key-changed", "thinking-switch"]) assert.ok(all.includes(rule), `${rule} raised on the second turn`);
});

test("proxy: routing fallbacks for unanalyzed paths, GET passthrough, and missing content-type", async () => {
  const a = await echo('{"data":[]}', null);
  const o = await echo('{"data":[]}', "application/json");
  const p = await startProxy({ port: 0, upstream: a.url, openaiUpstream: o.url, ledgerPath: tmp(), gate: false, stabilize: false, log: () => {} });
  await (await fetch(`http://127.0.0.1:${p.port}/v1/models`, { headers: { "x-api-key": "k" } })).text();
  await (await fetch(`http://127.0.0.1:${p.port}/v1/models`, { headers: { authorization: "Bearer k" } })).text();
  await p.close();
  await a.close();
  await o.close();
  assert.equal(a.seen.length, 1, "x-api-key → Anthropic upstream");
  assert.equal(o.seen.length, 1, "bearer → OpenAI upstream");
  assert.equal(a.seen[0]!.body, "", "GET forwarded without a body");
});

test("proxy: chat streams get include_usage injected in save mode; usage-missing flagged when a stream has none", async () => {
  const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "x" } }] })}\n\ndata: [DONE]\n\n`;
  const up = await echo(sse, "text/event-stream");
  const ledger = tmp();
  const p = await startProxy({ port: 0, openaiUpstream: up.url, ledgerPath: ledger, gate: false, stabilize: true, log: () => {} });
  await (
    await fetch(`http://127.0.0.1:${p.port}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer t" },
      body: JSON.stringify({ model: "gpt-6.1-sol", stream: true, messages: [{ role: "user", content: "hi" }] }),
    })
  ).text();
  await p.close();
  await up.close();
  assert.equal(JSON.parse(up.seen[0]!.body).stream_options.include_usage, true);
  assert.ok(rows(ledger)[0]!.lint!.includes("usage-missing"), "the mock sent no usage chunk, so the record says so");
});

test("proxy: the report endpoint renders recorded calls", async () => {
  const up = await mockUpstream(5);
  const ledger = tmp();
  const p = await startProxy({ port: 0, upstream: up.url, ledgerPath: ledger, gate: false, stabilize: false, log: () => {} });
  await (
    await fetch(`http://127.0.0.1:${p.port}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-token-saver-agent": "rev" },
      body: JSON.stringify({ model: "claude-sonnet-5-5", system: RULES, messages: [{ role: "user", content: "x" }] }),
    })
  ).text();
  const rep = await (await fetch(`http://127.0.0.1:${p.port}/token-saver/report`)).text();
  await p.close();
  await up.close();
  assert.match(rep, /■ rev: 1 sessions/);
});

// ---- OpenCode plugin ------------------------------------------------------------------------------

function ctxFor(options: Record<string, unknown>, pageSize = 500) {
  const hooks = new Map<string, ((e: any) => unknown)[]>();
  const store = new Map<string, unknown>();
  const commands: { name: string; execute: (i: any) => Promise<void> }[] = [];
  const out: string[] = [];
  const reg = { dispose: async () => {} };
  const ctx = {
    options,
    session: {
      hook: async (n: string, cb: any) => (hooks.set(n, [...(hooks.get(n) ?? []), cb]), reg),
      synthetic: async ({ text }: any) => void out.push(text),
    },
    tool: { hook: async (n: string, cb: any) => (hooks.set(`tool.${n}`, [...(hooks.get(`tool.${n}`) ?? []), cb]), reg) },
    command: { transform: async (cb: any) => (cb({ add: (d: any) => commands.push(d) }), reg) },
    storage: {
      set: async (k: string, v: unknown) => void store.set(k, v),
      remove: async (k: string) => void store.delete(k),
      scan: async ({ prefix, after, limit }: any) => {
        const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort();
        const start = after ? keys.indexOf(after) + 1 : 0;
        const page = keys.slice(start, start + Math.min(limit ?? 500, pageSize));
        return { entries: page.map((key) => ({ key, value: store.get(key) })), next: start + page.length < keys.length ? page[page.length - 1] : undefined };
      },
    },
  };
  const fire = async (n: string, e: any) => {
    for (const cb of hooks.get(n) ?? []) await cb(e);
    return e;
  };
  return { ctx, fire, store, commands, out };
}

test("opencode: stabilize off leaves system parts alone; sortTools orders tools; empty report message", async () => {
  const { ctx, fire, commands, out } = ctxFor({ stabilize: false, sortTools: true });
  await plugin.setup(ctx as any);
  const e = await fire("context", { agent: "a", system: [{ type: "text", text: `${RULES}cwd: /x` }], tools: { zeta: {}, alpha: {} } });
  assert.equal(e.system.length, 1, "not split when stabilize is false");
  assert.deepEqual(Object.keys(e.tools), ["alpha", "zeta"]);
  await commands.find((c) => c.name === "token-saver-report")!.execute({ sessionID: "s" });
  assert.equal(out[0], "token-saver: no calls recorded yet.");
});

test("opencode: http hooks skip non-Anthropic providers, non-POST, bad bodies and bodies without messages", async () => {
  const { ctx, fire, store } = ctxFor({});
  await plugin.setup(ctx as any);
  const mk = (providerID: string, method: string, body: string) => ({
    sessionID: "s",
    agent: "a",
    kind: "primary",
    model: { providerID, id: "m" },
    request: new Request("https://x/v1/messages", { method, ...(method === "POST" ? { body } : {}) }),
  });
  for (const e of [
    mk("openai", "POST", "{}"),
    mk("anthropic", "GET", ""),
    mk("anthropic", "POST", "{not json"),
    mk("anthropic", "POST", JSON.stringify({ model: "m" })),
  ])
    await fire("http.request", e);
  await fire("http.response", { sessionID: "s", response: new Response("{}") }); // no pending request → ignored
  assert.equal(store.size, 0, "nothing recorded for skipped requests");
});

test("opencode: JSON responses are metered, failed responses are not, and the report pages through storage", async () => {
  const { ctx, fire, store, commands, out } = ctxFor(
    {
      experiments: [
        {
          id: "e",
          agent: "a",
          control: "c",
          arms: [{ id: "c", model: "anthropic/claude-sonnet-5-5", effort: "medium" }],
          qualityMetric: "q",
          nonInferiorityMargin: 0.1,
          minSessionsPerArm: 1,
        },
      ],
    },
    1,
  );
  await plugin.setup(ctx as any);
  const body = { model: "claude-sonnet-5-5", system: RULES, messages: [{ role: "user", content: "x" }] };
  const req = (sid: string) => ({
    sessionID: sid,
    agent: "a",
    kind: "primary",
    model: { providerID: "anthropic", id: "claude-sonnet-5-5" },
    request: new Request("https://x/v1/messages", { method: "POST", body: JSON.stringify(body) }),
  });
  const sent = await fire("http.request", req("s1"));
  assert.equal(JSON.parse(await sent.request.text()).output_config.effort, "medium", "arm effort applied");
  await fire("http.response", {
    sessionID: "s1",
    response: new Response(JSON.stringify({ usage: { input_tokens: 5, output_tokens: 7, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }), {
      headers: { "content-type": "application/json" },
    }),
  });
  await fire("http.request", req("s2"));
  await fire("http.response", { sessionID: "s2", response: new Response('{"error":{}}', { status: 500, headers: { "content-type": "application/json" } }) });
  await fire("http.request", req("s3"));
  await fire("http.response", {
    sessionID: "s3",
    response: new Response(JSON.stringify({ usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { "content-type": "application/json" } }),
  });
  await new Promise((r) => setTimeout(r, 30));
  const recs = [...store.values()] as CallRecord[];
  assert.equal(recs.length, 2, "the 500 response is not recorded as spend");
  assert.equal(recs.find((r) => r.sessionId === "s1")!.usage.output_tokens, 7);
  await commands.find((c) => c.name === "token-saver-report")!.execute({ sessionID: "s1" });
  assert.match(out[0]!, /2 sessions/, "both records read across storage pages of size 1");
});
