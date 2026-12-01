/**
 * Regression tests for bugs found while raising branch coverage (0.9.0). Each was confirmed to FAIL
 * on 0.8.0 before the fix.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { v1Request } from "./fixtures.ts";
import { stabilizeRequest, type MessagesRequest } from "../src/core/prefix.ts";

test("regression: TOKEN_SAVER_PRICES works with a model's real dotted name (gpt-6.1-sol)", () => {
  // Before 0.9.0, override keys were not normalized while lookups were, so this override was silently ignored.
  const prices = JSON.stringify({ "gpt-6.1-sol": { input: 9, output: 99, write5m: 9, write1h: 9, read: 0.9, minCacheable: 1024 } });
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", "-e", `import("./src/core/pricing.ts").then(m => console.log(JSON.stringify(m.priceFor("gpt-6.1-sol"))))`],
    { encoding: "utf8", env: { ...process.env, TOKEN_SAVER_PRICES: prices } },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout.trim()).input, 9, "override must win over the built-in $2");
});

test("regression: an upstream that dies mid-stream makes the client see an error, not a 'complete' corrupted stream", async () => {
  // Before 0.9.0 the proxy appended a JSON error object onto the already-started event stream.
  const dying = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":5}}}\n\n`);
    setTimeout(() => res.socket?.destroy(), 30); // connection lost mid-answer
  });
  await new Promise<void>((r) => dying.listen(0, "127.0.0.1", () => r()));
  const port = (dying.address() as { port: number }).port;
  const proxy = await startProxy({
    port: 0,
    upstream: `http://127.0.0.1:${port}`,
    ledgerPath: "/tmp/token-saver-midstream.jsonl",
    gate: false,
    stabilize: false,
    log: () => {},
  });
  const res = await fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...v1Request("x", "2026-10-19"), stream: true }),
  });
  assert.equal(res.status, 200, "headers were already forwarded");
  let body = "";
  let errored = false;
  try {
    body = await res.text();
  } catch {
    errored = true;
  }
  await proxy.close();
  await new Promise<void>((r) => dying.close(() => r()));
  assert.ok(errored, "the client must see the truncation as an error");
  assert.ok(!body.includes("token-saver_proxy_error"), "no JSON error injected into the event stream");
});

test("regression: stabilizing never downgrades a user's 1-hour TTL to 5 minutes", () => {
  // Before 0.9.0, save mode rebuilt the breakpoint as {type:"ephemeral"}, silently undoing the 1h TTL
  // that Token-Saver's own TTL recommender (0.3.0) tells users to set.
  const r: MessagesRequest = {
    model: "claude-sonnet-5-5",
    system: [{ type: "text", text: `${"Rules.\n".repeat(50)}cwd: /home/x`, cache_control: { type: "ephemeral", ttl: "1h" } }],
    messages: [],
  };
  assert.equal(stabilizeRequest(r).changed, true);
  const cps = (r.system as { cache_control?: { ttl?: string } }[]).filter((b) => b.cache_control);
  assert.equal(cps.length, 1);
  assert.equal(cps[0]!.cache_control!.ttl, "1h");
  // an explicit ttl argument still wins
  const r2: MessagesRequest = {
    ...r,
    system: [{ type: "text", text: `${"Rules.\n".repeat(50)}cwd: /home/x`, cache_control: { type: "ephemeral", ttl: "1h" } }],
  };
  stabilizeRequest(r2, undefined, "5m");
  assert.equal((r2.system as { cache_control?: { ttl?: string } }[]).find((b) => b.cache_control)!.cache_control!.ttl, "5m");
});

test("regression: writes inside the TTL are warm-misses, not TTL re-warms, and do not trigger a 1h-TTL recommendation", async () => {
  // Before 0.10.0, any same-prefix write 20s–1h after the last use was labeled "ttl-rewarm", even 60s
  // after a use on a 5-minute TTL (when the entry was still alive). Token-Saver then advised a 1-hour TTL,
  // which cannot fix such misses.
  const { classifyWrites, recommend } = await import("../src/core/ttl.ts");
  const W = { input_tokens: 10, cache_creation_input_tokens: 20000, cache_read_input_tokens: 0, output_tokens: 5 };
  const mk = (ts: number, ttl: "5m" | "1h" | "30m" = "5m") => ({
    ts,
    sessionId: `s${ts}`,
    agent: "a",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    staticPrefixTokens: 20000,
    seq: 0,
    usage: W,
    ttl,
  });
  const inside = [0, 60_000, 120_000, 180_000].map((t) => mk(t));
  assert.deepEqual(
    classifyWrites(inside).map((c) => c.cls),
    ["fresh", "warm-miss", "warm-miss", "warm-miss"],
  );
  assert.equal(recommend(inside)[0]!.action, "none", "a 1h TTL would not help");
  assert.equal(recommend(inside)[0]!.warmMisses, 3);
  // genuine expiries still recommend a longer TTL
  const expired = [0, 10 * 60_000, 20 * 60_000].map((t) => mk(t));
  assert.deepEqual(
    classifyWrites(expired).map((c) => c.cls),
    ["fresh", "ttl-rewarm", "ttl-rewarm"],
  );
  assert.equal(recommend(expired)[0]!.action, "use-1h-ttl");
  // the TTL in force matters: on a 30m TTL a 10-minute gap is still warm
  assert.equal(classifyWrites([mk(0, "30m"), mk(10 * 60_000, "30m")])[1]!.cls, "warm-miss");
});

test("regression: a call that reads the prefix and writes only the conversation tail is not waste", async () => {
  // Before 0.10.0 every cache write was classified as a prefix re-write, so normal multi-turn sessions
  // (read the shared prefix, write the new tail) showed up as fan-out and warm-miss "waste".
  const { classifyWrites } = await import("../src/core/ttl.ts");
  const turn = (ts: number, seq: number, write: number, read: number) => ({
    ts,
    sessionId: "s",
    agent: "a",
    model: "claude-sonnet-5-5",
    staticPrefixHash: "P",
    staticPrefixTokens: 30000,
    seq,
    usage: { input_tokens: 10, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: 5 },
  });
  const session = [turn(0, 0, 30000, 0), turn(15_000, 1, 1500, 30000), turn(40_000, 2, 1500, 31500), turn(90_000, 3, 1500, 33000)];
  const cls = classifyWrites(session);
  assert.deepEqual(
    cls.map((c) => c.cls),
    ["fresh"],
    "only the first call re-wrote the prefix",
  );
  assert.equal(
    cls.reduce((s, c) => s + c.wasteUSD, 0),
    0,
  );
});
