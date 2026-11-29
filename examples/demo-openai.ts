/**
 * npm run demo:openai — see Token-Saver save money on OpenAI with no API key and no spending.
 * Runs a local imitation of OpenAI's GPT-5.6+ prompt cache (see mock-openai.ts for the rules and
 * the one undocumented assumption), sends the same 12 Responses API calls twice (without Token-Saver,
 * then with it), and prices both at gpt-6.1-sol list prices.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { costOf } from "../src/core/pricing.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import { mockOpenAI } from "./mock-openai.ts";

const RULES = "Rule: flag only concrete, exploitable or measurable problems in the changed code.\n".repeat(1000);
const JOBS = ["payments-api", "web-frontend", "edge-proxy", "billing-worker"];

async function run(save: boolean) {
  const up = await mockOpenAI(150);
  const ledger = join(mkdtempSync(join(tmpdir(), "token-saver-oa-demo-")), "ledger.jsonl");
  const p = await startProxy({ port: 0, openaiUpstream: up.url, ledgerPath: ledger, stabilize: save, gate: save, log: () => {} });
  for (const [day, repo] of JOBS.entries()) {
    await Promise.all(
      ["quality", "security", "performance"].map((role) =>
        fetch(`http://127.0.0.1:${p.port}/v1/responses`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer demo", "x-token-saver-session": `${repo}-${role}` },
          body: JSON.stringify({
            model: "gpt-6.1-sol",
            stream: true,
            tools: [{ type: "function", name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } }],
            instructions: `You are a careful code reviewer.\n${RULES}Working directory: /builds/${repo}\nToday's date is 2026-10-${10 + day}`,
            input: [{ role: "user", content: `Review the latest change in ${repo} for ${role} issues.` }],
          }),
        }).then((r) => r.text()),
      ),
    );
  }
  await p.close();
  await up.close();
  const recs = readFileSync(ledger, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CallRecord);
  return {
    calls: recs.length,
    reads: recs.filter((r) => r.usage.cache_read_input_tokens > 0).length,
    written: recs.reduce((s, r) => s + r.usage.cache_creation_input_tokens, 0),
    usd: recs.reduce((s, r) => s + costOf(r.model, r.usage).total, 0),
  };
}

console.log("\nRunning 4 code reviews × 3 reviewers through a local imitation of OpenAI's GPT-5.6+ cache (no key, no cost)...\n");
const before = await run(false);
const after = await run(true);
const line = (label: string, r: typeof before) =>
  `  ${label}  ${r.calls} calls · ${String(r.reads).padStart(2)} calls read the cache · ${String(Math.round(r.written / 1000)).padStart(4)}k tokens written at 1.25× · $${r.usd.toFixed(4)}`;
console.log(line("Without Token-Saver:", before));
console.log(line("With Token-Saver:   ", after));
console.log(`\n  Token-Saver cut the cost of these calls by ${((1 - after.usd / before.usd) * 100).toFixed(0)}% (gpt-6.1-sol list prices).`);
console.log("  Why: the folder and date sat in `instructions`, and GPT-5.6+ implicit caching writes through the user");
console.log("  message, so no two jobs could share anything. Token-Saver moves the changing lines into the first user message,");
console.log("  marks an explicit cache breakpoint after the shared instructions, and lets one reviewer store them first.\n");
if (!(after.usd < before.usd)) process.exitCode = 1;
