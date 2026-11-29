/**
 * npm run demo:providers — Token-Saver on Gemini and Amazon Bedrock, with no keys and no spending.
 * Same workload as the other demos (4 code reviews × 3 reviewers), each run twice through a local
 * imitation of the provider's documented cache rules: once as-is, once through Token-Saver's save mode.
 * Priced at list rates (gemini-3.8-flash; Claude Sonnet 5.5 on Bedrock, assumed equal to Anthropic's list).
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startProxy } from "../src/adapters/proxy/server.ts";
import { costOf } from "../src/core/pricing.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import { mockGemini } from "./mock-gemini.ts";
import { mockBedrock } from "./mock-bedrock.ts";

const RULES = "Rule: flag only concrete, exploitable or measurable problems in the changed code.\n".repeat(1000);
const JOBS = ["payments-api", "web-frontend", "edge-proxy", "billing-worker"];
const system = (repo: string, day: number) =>
  `You are a careful code reviewer.\n${RULES}Working directory: /builds/${repo}\nToday's date is 2026-10-${10 + day}`;

async function run(kind: "gemini" | "bedrock", save: boolean) {
  const up = kind === "gemini" ? await mockGemini(120) : await mockBedrock(120);
  const ledger = join(mkdtempSync(join(tmpdir(), `token-saver-${kind}-`)), "ledger.jsonl");
  const p = await startProxy({
    port: 0,
    ...(kind === "gemini" ? { geminiUpstream: up.url } : { bedrockUpstream: up.url }),
    ledgerPath: ledger,
    stabilize: save,
    gate: save,
    log: () => {},
  });
  for (const [day, repo] of JOBS.entries()) {
    await Promise.all(
      ["quality", "security", "performance"].map((role) => {
        const ask = `Review the latest change in ${repo} for ${role} issues.`;
        const [path, headers, body] =
          kind === "gemini"
            ? [
                "/v1beta/models/gemini-3.8-flash:generateContent",
                { "x-goog-api-key": "demo" },
                { systemInstruction: { parts: [{ text: system(repo, day) }] }, contents: [{ role: "user", parts: [{ text: ask }] }] },
              ]
            : [
                "/model/us.anthropic.claude-sonnet-5-5/converse",
                { authorization: "Bearer demo" },
                { system: [{ text: system(repo, day) }], messages: [{ role: "user", content: [{ text: ask }] }] },
              ];
        return fetch(`http://127.0.0.1:${p.port}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-token-saver-session": `${repo}-${role}`, ...headers },
          body: JSON.stringify(body),
        }).then((r) => r.text());
      }),
    );
  }
  await p.close();
  await up.close();
  const recs = readFileSync(ledger, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as CallRecord);
  return {
    reads: recs.filter((r) => r.usage.cache_read_input_tokens > 0).length,
    usd: recs.reduce((s, r) => s + costOf(r.model, r.usage).total, 0),
    n: recs.length,
  };
}

console.log("\n4 code reviews × 3 reviewers per provider, through local imitations of each cache (no keys, no cost):\n");
for (const kind of ["gemini", "bedrock"] as const) {
  const before = await run(kind, false);
  const after = await run(kind, true);
  const label = kind === "gemini" ? "Gemini 3.8 Flash (implicit cache)" : "Bedrock Claude Sonnet 5.5 (cachePoint)";
  console.log(`  ${label}`);
  console.log(`    without Token-Saver: ${before.n} calls · ${String(before.reads).padStart(2)} read the cache · $${before.usd.toFixed(4)}`);
  console.log(
    `    with Token-Saver:    ${after.n} calls · ${String(after.reads).padStart(2)} read the cache · $${after.usd.toFixed(4)}  (${((1 - after.usd / before.usd) * 100).toFixed(0)}% less)\n`,
  );
  if (!(after.usd < before.usd)) process.exitCode = 1;
}
console.log("  Gemini: no write charge, so the saving is the 90% read discount on the shared head.");
console.log("  Bedrock: Token-Saver adds the missing cachePoint and moves per-job text after it (Bedrock API keys only).\n");
