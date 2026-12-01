import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProxy } from "../src/adapters/proxy/server.ts";
import type { MessagesRequest } from "../src/core/prefix.ts";
import { mockUpstream } from "../examples/mock-anthropic.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import { v1Request } from "./fixtures.ts";

async function send(port: number, body: MessagesRequest, session: string, agent = "reviewer") {
  const res = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": "test", "x-token-saver-session": session, "x-token-saver-agent": agent },
    body: JSON.stringify({ ...body, stream: true }),
  });
  return res.text();
}

async function run(gate: boolean, stabilize: boolean) {
  const up = await mockUpstream();
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-")), "ledger.jsonl");
  const proxy = await startProxy({ port: 0, upstream: up.url, ledgerPath: ledger, gate, stabilize, log: () => {} });
  // Three sibling reviewers in different repos start at the same moment.
  const bodies = ["team-a/api", "team-b/web", "team-c/edge"].map((r, i) => v1Request(r, `2026-10-1${i}`));
  const streams = await Promise.all(bodies.map((b, i) => send(proxy.port, b, `job-${i}`)));
  const report = await (await fetch(`http://127.0.0.1:${proxy.port}/token-saver/report`)).text();
  await proxy.close();
  await up.close();
  const recs = readFileSync(ledger, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CallRecord);
  return { up, recs, report, streams };
}

test("proxy: v1-style prompts, no gate → every sibling writes; the report says why", async () => {
  const { recs, report, streams } = await run(false, false);
  assert.equal(recs.length, 3);
  assert.ok(
    streams.every((s) => s.includes("message_stop")),
    "streams pass through unchanged",
  );
  assert.equal(recs.filter((r) => r.usage.cache_read_input_tokens > 0).length, 0);
  assert.ok(recs.every((r) => r.lint?.includes("volatile-before-breakpoint")));
  assert.match(report, /first prefixes differ per session/);
});

test("proxy: stabilize + gate → one write, two reads across three repos", async () => {
  const { up, recs } = await run(true, true);
  const reads = recs.filter((r) => r.usage.cache_read_input_tokens > 0).length;
  const writes = recs.filter((r) => r.usage.cache_creation_input_tokens > 0).length;
  assert.equal(writes, 1);
  assert.equal(reads, 2);
  // Upstream saw split system blocks with the breakpoint on the shared part only.
  const sys = up.received[0]!.system as { text: string; cache_control?: unknown }[];
  assert.equal(sys.length, 2);
  assert.ok(sys[0]!.cache_control && !sys[1]!.cache_control);
  assert.equal(new Set(recs.map((r) => r.staticPrefixHash)).size, 1, "the cached prefix is now identical across repos…");
  assert.ok(
    recs.every((r) => !r.lint?.includes("volatile-before-breakpoint")),
    "…but nothing volatile sits before the breakpoint",
  );
});

test("proxy: stabilize without gate → parallel siblings still collide", async () => {
  const { recs } = await run(false, true);
  assert.equal(recs.filter((r) => r.usage.cache_creation_input_tokens > 0).length, 3);
});

test("proxy: upstream 500 is passed through, not masked", async () => {
  const { createServer } = await import("node:http");
  const bad = createServer((_req, res) => {
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"type":"error"}');
  });
  await new Promise<void>((r) => bad.listen(0, "127.0.0.1", () => r()));
  const port = (bad.address() as { port: number }).port;
  const proxy = await startProxy({
    port: 0,
    upstream: `http://127.0.0.1:${port}`,
    ledgerPath: "/tmp/token-saver-err.jsonl",
    gate: false,
    stabilize: false,
    log: () => {},
  });
  const res = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(v1Request("x", "2026-10-19")),
  });
  assert.equal(res.status, 500);
  await res.text();
  await proxy.close();
  await new Promise<void>((r) => bad.close(() => r()));
});

test("proxy: an unreachable upstream returns a 502 with a token-saver error, not a hang", async () => {
  const proxy = await startProxy({
    port: 0,
    upstream: "http://127.0.0.1:1",
    ledgerPath: "/tmp/token-saver-err2.jsonl",
    gate: false,
    stabilize: false,
    log: () => {},
  });
  const res = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(v1Request("x", "2026-10-19")),
  });
  assert.equal(res.status, 502);
  const body = (await res.json()) as { error?: { type?: string } };
  assert.equal(body.error?.type, "token-saver_proxy_error");
  await proxy.close();
});

test("proxy: malformed JSON body is forwarded untouched (no crash)", async () => {
  const up = await mockUpstream(10);
  const proxy = await startProxy({ port: 0, upstream: up.url, ledgerPath: "/tmp/token-saver-err3.jsonl", gate: false, stabilize: false, log: () => {} });
  const res = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not valid json",
  });
  assert.ok([200, 400, 502].includes(res.status), `got ${res.status}`);
  await res.text();
  await proxy.close();
  await up.close();
});

test("proxy: host option binds a non-loopback interface (needed inside containers)", async () => {
  const up = await mockUpstream(10);
  const proxy = await startProxy({
    port: 0,
    host: "0.0.0.0",
    upstream: up.url,
    ledgerPath: "/tmp/token-saver-host.jsonl",
    gate: false,
    stabilize: false,
    log: () => {},
  });
  assert.equal(proxy.host, "0.0.0.0");
  const res = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(v1Request("x", "2026-10-19")),
  });
  assert.equal(res.status, 200);
  await res.text();
  await proxy.close();
  await up.close();
});

test("proxy: a 200 response that is not JSON is passed through intact and flagged, without a write-after-end", async () => {
  const { createServer } = await import("node:http");
  const { readFileSync } = await import("node:fs");
  const odd = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("definitely not json");
  });
  await new Promise<void>((r) => odd.listen(0, "127.0.0.1", () => r()));
  const port = (odd.address() as { port: number }).port;
  const ledger = `/tmp/token-saver-odd-${Date.now()}.jsonl`;
  const errors: string[] = [];
  const proxy = await startProxy({
    port: 0,
    upstream: `http://127.0.0.1:${port}`,
    ledgerPath: ledger,
    gate: false,
    stabilize: false,
    log: (l) => errors.push(l),
  });
  const res = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(v1Request("x", "2026-10-19")),
  });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "definitely not json");
  await proxy.close();
  await new Promise<void>((r) => odd.close(() => r()));
  assert.ok(!errors.some((e) => e.includes("proxy error")), "no proxy error logged");
  const rec = JSON.parse(readFileSync(ledger, "utf8").trim());
  assert.ok(rec.lint.includes("usage-unparseable"));
});
