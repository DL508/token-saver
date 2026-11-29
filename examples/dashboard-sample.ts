/**
 * npm run demo:dashboard — build a realistic sample ledger and render the dashboard, no keys needed.
 *
 * A week for a small fleet (3 agents on Claude, OpenAI and Gemini). Days 1–3 run as-is: volatile
 * prefixes (first calls write instead of reading), parallel siblings colliding, a reviewer whose
 * prefix expires between uses, and a bot that keeps calling after its final tool. On day 4 save mode
 * is switched on: prefixes stabilize, fan-out is gated, the TTL is raised, and the bot is fixed.
 * Deterministic (seeded), so the output is stable. Usage figures follow each provider's rules:
 * a first call either writes the shared prefix or reads it.
 *
 *   npm run demo:dashboard            → token-saver-sample-dashboard.html (+ token-saver-sample-ledger.jsonl)
 */
import { writeFileSync } from "node:fs";
import type { CallRecord } from "../src/core/ledger.ts";
import { buildDashboardData } from "../src/core/dashboard.ts";
import { renderDashboard } from "../src/core/dashboard-html.ts";

let seed = 20261019;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const SEED = 20261019;
const START = Date.UTC(2026, 9, 12, 8, 0, 0); // Mon 12 Oct 2026, 08:00 UTC
const DAY = 86_400_000;
const MIN = 60_000;

const AGENTS = [
  { agent: "code-review", model: "claude-sonnet-5-5", prefix: 30_000, perDay: 30, siblings: 3, ttl: "5m" as const },
  { agent: "ci-fixer", model: "gpt-6.1-sol", prefix: 18_000, perDay: 16, siblings: 1, ttl: "30m" as const },
  { agent: "docs-bot", model: "gemini-3.8-flash", prefix: 12_000, perDay: 10, siblings: 1, ttl: undefined },
];

export function sampleLedger(): CallRecord[] {
  seed = SEED; // reset on every call so the sample is genuinely deterministic, not just on first use
  const out: CallRecord[] = [];
  let sid = 0;
  for (let day = 0; day < 7; day++) {
    const fixed = day >= 3; // save mode on from day 4
    for (const a of AGENTS) {
      for (let job = 0; job < a.perDay; job++) {
        // Jobs spread over a 10-hour working day; the reviewer's jobs bunch up, then pause.
        const ts0 = START + day * DAY + Math.floor(rnd() * 10 * 60) * MIN;
        const prefixHash = fixed ? `${a.agent}-stable` : `${a.agent}-v${day}-${job}`; // volatile before the fix
        for (let s = 0; s < a.siblings; s++) {
          const sessionId = `s${++sid}`;
          // Before the fix siblings start together and collide; after, the gate staggers them.
          const ts = ts0 + (fixed ? s * 4000 : s * 300);
          const turns = 3 + Math.floor(rnd() * 5);
          for (let seq = 0; seq < turns; seq++) {
            const grow = seq * (2000 + Math.floor(rnd() * 3000));
            let write = 0;
            let read = 0;
            if (seq === 0) {
              const hit = fixed ? rnd() < 0.93 || s > 0 : s > 0 && rnd() < 0.15;
              if (hit) read = a.prefix;
              else write = a.prefix;
            } else {
              read = a.prefix + grow - 1500;
              write = 1500;
            }
            const final = a.agent === "docs-bot" && seq === turns - 2;
            out.push({
              ts: ts + seq * (20_000 + Math.floor(rnd() * 40_000)),
              sessionId,
              agent: a.agent,
              model: a.model,
              kind: "primary",
              staticPrefixHash: prefixHash,
              staticPrefixTokens: a.prefix,
              seq,
              usage: {
                input_tokens: 200 + Math.floor(rnd() * 400),
                cache_creation_input_tokens: write,
                cache_read_input_tokens: read,
                output_tokens: 300 + Math.floor(rnd() * 900),
              },
              toolCalls: final ? ["publish_docs"] : seq % 2 ? ["read"] : [],
              ...(a.ttl ? { ttl: fixed && a.ttl === "5m" ? ("1h" as const) : a.ttl } : {}),
              lint:
                !fixed && seq === 0
                  ? [
                      a.model.startsWith("gpt")
                        ? "oa-volatile-in-shared-prefix"
                        : a.model.startsWith("gemini")
                          ? "gm-volatile-in-system"
                          : "volatile-before-breakpoint",
                    ]
                  : [],
            });
            // After publishing, the unfixed docs bot makes one more pointless call.
            if (final && fixed) break;
          }
        }
      }
    }
    // The reviewer also re-runs one stable prefix every ~12 minutes in the afternoon: it expires on a
    // 5-minute TTL (before), and stays warm on the 1-hour TTL (after).
    for (let k = 0; k < 6; k++) {
      out.push({
        ts: START + day * DAY + 6 * 3_600_000 + k * 12 * MIN,
        sessionId: `rerun-${day}-${k}`,
        agent: "code-review",
        model: "claude-sonnet-5-5",
        kind: "primary",
        staticPrefixHash: "code-review-rerun",
        staticPrefixTokens: 30_000,
        seq: 0,
        usage: {
          input_tokens: 300,
          cache_creation_input_tokens: !fixed || k === 0 ? 30_000 : 0,
          cache_read_input_tokens: fixed && k > 0 ? 30_000 : 0,
          output_tokens: 600,
        },
        toolCalls: [],
        ttl: fixed ? "1h" : "5m",
      });
    }
  }
  return out.sort((x, y) => x.ts - y.ts);
}

if (process.argv[1] && process.argv[1].endsWith("dashboard-sample.ts")) {
  const ledger = sampleLedger();
  writeFileSync("token-saver-sample-ledger.jsonl", ledger.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const data = buildDashboardData(ledger, {
    source: "sample ledger (synthetic week)",
    now: new Date(START + 7 * DAY),
    report: { finalTools: ["publish_docs"] },
  });
  writeFileSync("token-saver-sample-dashboard.html", renderDashboard(data));
  console.log(`\nSample fleet: ${data.totals.calls} calls, ${data.totals.sessions} sessions, ${data.series.length} daily buckets`);
  console.log(
    `  spend ${data.totals.spendUSD.toFixed(2)} USD · saved by cache ${data.totals.cacheSavedUSD.toFixed(2)} USD · avoidable ${data.totals.wasteUSD.toFixed(2)} USD`,
  );
  for (const p of data.series)
    console.log(
      `  ${p.t.slice(0, 10)}  first-call cache reads ${String(Math.round((p.firstReads / Math.max(1, p.firstCalls)) * 100)).padStart(3)}%  spend $${p.spend.toFixed(2)}`,
    );
  console.log("\nWrote token-saver-sample-dashboard.html — open it in a browser.\n");
}
