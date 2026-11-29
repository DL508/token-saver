/**
 * npm run demo — see Token-Saver save money with no API key and no spending.
 * Runs a fake AI service on your own computer that follows Anthropic's real cache rules,
 * sends the same 12 coding-agent calls through it twice (without Token-Saver, then with Token-Saver),
 * and prices both runs with real Claude Sonnet 5.5 list prices.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { costOf } from "../src/core/pricing.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import type { MessagesRequest } from "../src/core/prefix.ts";
import { mockUpstream } from "./mock-anthropic.ts";

const RULES = "Rule: flag only concrete, exploitable or measurable problems in the changed code.\n".repeat(1000);
const JOBS = ["payments-api", "web-frontend", "edge-proxy", "billing-worker"];

/** How many coding tools build their first request: shared instructions + per-project details in ONE block. */
function request(repo: string, day: number, role: string): MessagesRequest {
  return {
    model: "claude-sonnet-5-5",
    max_tokens: 4096,
    stream: true,
    tools: [{ name: "read", description: "Read a file", input_schema: { type: "object", properties: { path: { type: "string" } } } }],
    system: [
      {
        type: "text",
        text: `You are a careful code reviewer.\n${RULES}\nWorking directory: /builds/${repo}\nToday's date is 2026-10-${10 + day}`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [{ role: "user", content: `Review the latest change in ${repo} for ${role} issues.` }],
  };
}

async function run(save: boolean) {
  const upstream = await mockUpstream(150);
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-demo-")), "ledger.jsonl");
  const proxy = await startProxy({ port: 0, upstream: upstream.url, ledgerPath: ledger, stabilize: save, gate: save, log: () => {} });
  for (const [day, repo] of JOBS.entries()) {
    // Each job starts three reviewers at the same moment, like a CI review bot does.
    await Promise.all(
      ["quality", "security", "performance"].map((role) =>
        fetch(`http://127.0.0.1:${proxy.port}/v1/messages`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": "demo", "x-token-saver-session": `${repo}-${role}`, "x-token-saver-agent": role },
          body: JSON.stringify(request(repo, day, role)),
        }).then((r) => r.text()),
      ),
    );
  }
  await proxy.close();
  await upstream.close();
  const recs = readFileSync(ledger, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CallRecord);
  return {
    calls: recs.length,
    writes: recs.filter((r) => r.usage.cache_creation_input_tokens > 0).length,
    reads: recs.filter((r) => r.usage.cache_read_input_tokens > 0).length,
    usd: recs.reduce((s, r) => s + costOf(r.model, r.usage).total, 0),
  };
}

console.log("\nRunning 4 code reviews × 3 reviewers through a local fake AI service (no key, no cost)...\n");
const before = await run(false);
const after = await run(true);
const line = (label: string, r: typeof before) =>
  `  ${label}  ${r.calls} calls · ${String(r.writes).padStart(2)} full-price cache writes · ${String(r.reads).padStart(2)} cheap cache reads · $${r.usd.toFixed(4)}`;
console.log(line("Without Token-Saver:", before));
console.log(line("With Token-Saver:   ", after));
const pct = (1 - after.usd / before.usd) * 100;
console.log(`\n  Token-Saver cut the cost of these calls by ${pct.toFixed(0)}% (Claude Sonnet 5.5 list prices).`);
console.log("  Why: without Token-Saver the folder name and date sit inside the reusable part of the prompt, so every call");
console.log("  pays to store it again. Token-Saver moves them after the reusable part and lets one reviewer store it first.\n");
if (!(after.usd < before.usd)) process.exitCode = 1;
