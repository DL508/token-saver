import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCalibration } from "../src/core/tokenize.ts";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { mockUpstream } from "../examples/mock-anthropic.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import { v1Request } from "./fixtures.ts";

const cli = (args: string[], env: Record<string, string>) =>
  spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { encoding: "utf8", env: { ...process.env, ...env } });

test("proxy stamps the calibration factor in force on each record", async () => {
  setCalibration({ "claude-sonnet-5-5": 1.15 });
  const up = await mockUpstream(5);
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-cal-")), "l.jsonl");
  const p = await startProxy({ port: 0, upstream: up.url, ledgerPath: ledger, gate: false, stabilize: false, log: () => {} });
  await (
    await fetch(`http://127.0.0.1:${p.port}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(v1Request("x", "2026-10-19")),
    })
  ).text();
  await p.close();
  await up.close();
  setCalibration({});
  const rec = JSON.parse(readFileSync(ledger, "utf8").trim()) as CallRecord;
  assert.equal(rec.calib, 1.15);
});

test("token-saver calibrate learns the true factor and never compounds an earlier one", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-saver-cal-"));
  const ledger = join(dir, "ledger.jsonl");
  const out = join(dir, "cal.json");
  // Provider's tokenizer produces 1.25x Token-Saver's raw estimate. Half the records were written while an
  // older 1.10 calibration was active, so their stored estimate is already scaled by 1.10.
  const rows: CallRecord[] = [];
  for (let i = 0; i < 10; i++) {
    const raw = 8000 + i * 50;
    const calib = i % 2 ? 1.1 : undefined;
    rows.push({
      ts: i * 1000,
      sessionId: `s${i}`,
      agent: "rev",
      model: "claude-sonnet-5-5",
      staticPrefixHash: "P",
      staticPrefixTokens: Math.round(raw * (calib ?? 1)),
      seq: 0,
      usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: Math.round(raw * 1.25) },
      toolCalls: [],
      ...(calib ? { calib } : {}),
    });
  }
  writeFileSync(ledger, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const r = cli(["calibrate", ledger], { TOKEN_SAVER_CALIBRATION: out });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(out));
  const f = JSON.parse(readFileSync(out, "utf8")).factors["claude-sonnet-5-5"];
  assert.ok(Math.abs(f - 1.25) < 0.005, `learned ${f}; compounding would give ~1.14 for half the rows`);
  assert.match(r.stdout, /×1\.25/);
});

test("token-saver calibrate explains when there is not enough data", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-saver-cal-"));
  const ledger = join(dir, "ledger.jsonl");
  writeFileSync(
    ledger,
    JSON.stringify({
      ts: 0,
      sessionId: "a",
      agent: "x",
      model: "claude-sonnet-5-5",
      staticPrefixHash: "P",
      staticPrefixTokens: 9000,
      seq: 0,
      usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 9000, cache_read_input_tokens: 0 },
      toolCalls: [],
    }) + "\n",
  );
  const r = cli(["calibrate", ledger], { TOKEN_SAVER_CALIBRATION: join(dir, "cal.json") });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Not enough data yet/);
  assert.ok(!existsSync(join(dir, "cal.json")), "no file written without data");
});

test("token-saver tokens prints an estimate and handles --exact without a key", () => {
  const r = cli(["tokens", "examples/v1-request.json"], {});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /estimated input tokens: [\d,]+/);
  assert.match(r.stdout, /old chars÷4 estimate:/);
  const e = cli(["tokens", "examples/v1-request.json", "--exact"], { ANTHROPIC_API_KEY: "" });
  assert.equal(e.status, 1);
  assert.match(e.stderr, /set ANTHROPIC_API_KEY for --exact/);
});
