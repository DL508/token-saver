#!/usr/bin/env node
/**
 * token-saver lint <request.json> [next-request.json]   lint cache structure (one request or a consecutive pair)
 * token-saver stabilize <request.json>                  print the request with a stable system prefix
 * token-saver prewarm <request.json>                    print a max_tokens:0 pre-warm request
 * token-saver report <ledger.jsonl> [--final-tool X]    fleet report from proxy/plugin call records
 * token-saver cache <ledger.jsonl>                      TTL re-warm + context recommendations
 * token-saver verify [--provider anthropic|openai] [--model M] [--yes]   LIVE cache check (uses your API key, costs a few cents)
 * token-saver tokens <request.json> [--provider P] [--model M] [--exact] [--save]   estimate tokens; --exact asks the provider (free)
 * token-saver calibrate [ledger.jsonl] [--min-samples N]   learn per-model token factors from your own usage
 * token-saver dashboard [ledger.jsonl] [--out f.html] [--final-tool X]   one-file HTML dashboard (offline, shareable)
 * token-saver acted-on <findings.json> <next-push.diff> outcome quality for one review
 * token-saver experiment <experiment.json> <outcomes.jsonl>  analyze a session-level A/B
 * token-saver proxy [--port 8787] [--watch]             run the proxy (saving mode; --watch = measure only)
 */
import { existsSync, readFileSync } from "node:fs";
import { formatFindings, lintPair, lintRequest } from "./core/lint.ts";
import { stabilizeRequest, type MessagesRequest } from "./core/prefix.ts";
import { buildPrewarm } from "./core/prewarm.ts";
import { formatCacheStrategy, formatReport, report, type CallRecord } from "./core/ledger.ts";
import { buildVerifyPlan, formatVerify, interpretVerify, type VerifyProvider } from "./core/verify.ts";
import { costOf, priceFor } from "./core/pricing.ts";
import { calibrationKey, getCalibration, getTokenizer, learnCalibration, type CalibrationSample } from "./core/tokenize.ts";
import { detectProvider, estimateRequest, type RequestProvider } from "./core/estimate.ts";
import { exactCount } from "./core/exact.ts";
import { buildDashboardData } from "./core/dashboard.ts";
import { renderDashboard } from "./core/dashboard-html.ts";
import { writeFileSync } from "node:fs";
import { actedOn, type Finding } from "./core/quality.ts";
import { analyze, formatAnalysis, type Experiment, type SessionOutcome } from "./core/experiment.ts";

const [cmd, ...args] = process.argv.slice(2);
const json = <T>(p: string) => JSON.parse(readFileSync(p, "utf8")) as T;
/** Read JSONL, skipping malformed lines (a hand-edited file, or a line caught mid-write) with a warning. */
const jsonl = <T>(p: string): T[] => {
  const out: T[] = [];
  let bad = 0;
  for (const l of readFileSync(p, "utf8").split("\n")) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l) as T);
    } catch {
      bad += 1;
    }
  }
  if (bad) console.error(`token-saver: skipped ${bad} malformed line${bad === 1 ? "" : "s"} in ${p}`);
  return out;
};
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  switch (cmd) {
    case "lint": {
      const a = json<MessagesRequest>(args[0]!);
      const fs = [...lintRequest(a), ...(args[1] ? [...lintRequest(json<MessagesRequest>(args[1])), ...lintPair(a, json<MessagesRequest>(args[1]))] : [])];
      console.log(formatFindings(fs));
      process.exitCode = fs.some((f) => f.severity === "error") ? 1 : 0;
      break;
    }
    case "stabilize": {
      const r = json<MessagesRequest>(args[0]!);
      const rep = stabilizeRequest(r);
      console.error(`changed=${rep.changed} method=${rep.method} moved=${rep.movedLines}`);
      console.log(JSON.stringify(r, null, 2));
      break;
    }
    case "prewarm":
      console.log(JSON.stringify(buildPrewarm(json<MessagesRequest>(args[0]!)), null, 2));
      break;
    case "report": {
      const file = args[0] ?? "token-saver-ledger.jsonl";
      if (!existsSync(file)) {
        console.log(`No calls recorded yet (${file} does not exist). Start the proxy, use your coding tool for a few minutes, then run this again.`);
        break;
      }
      args[0] = file;
      const finals = args.filter((_, i) => args[i - 1] === "--final-tool");
      const recs = jsonl<CallRecord>(args[0]!);
      console.log(formatReport(report(recs, { finalTools: finals })));
      console.log("\n" + formatCacheStrategy(recs));
      break;
    }
    case "cache": {
      const file = args[0] ?? "token-saver-ledger.jsonl";
      if (!existsSync(file)) {
        console.log(`No calls recorded yet (${file} does not exist).`);
        break;
      }
      console.log(formatCacheStrategy(jsonl<CallRecord>(file)));
      break;
    }
    case "acted-on": {
      const r = actedOn(json<Finding[]>(args[0]!), readFileSync(args[1]!, "utf8"));
      console.log(JSON.stringify(r, null, 2));
      break;
    }
    case "experiment": {
      const exp = json<Experiment>(args[0]!);
      console.log(formatAnalysis(exp, analyze(exp, jsonl<SessionOutcome>(args[1]!))));
      break;
    }
    case "proxy": {
      const { startProxy } = await import("./adapters/proxy/server.ts");
      const watch = args.includes("--watch");
      const p = await startProxy({
        port: Number(flag("--port") ?? process.env.TOKEN_SAVER_PORT ?? 8787),
        host: flag("--host"),
        stabilize: !watch,
        gate: !watch,
      });
      console.error(
        [
          "",
          `  Token-Saver proxy is running on ${p.host}:${p.port} (${watch ? "WATCH mode: measuring only, changing nothing" : "SAVE mode: stabilizing prompts and gating parallel calls"}).`,
          "",
          `  Claude Code / Anthropic:     ANTHROPIC_BASE_URL=http://127.0.0.1:${p.port}`,
          `  OpenAI SDKs / Codex:         base URL http://127.0.0.1:${p.port}/v1`,
          `  Gemini (generateContent):    base URL http://127.0.0.1:${p.port}`,
          `  Bedrock (Converse, API key): endpoint http://127.0.0.1:${p.port}  (SigV4 cannot be proxied)`,
          `  See your report any time:    http://127.0.0.1:${p.port}/token-saver/report   (or: npm run report)`,
          "  Stop the proxy:              press Ctrl + C in this window",
          "",
        ].join("\n"),
      );
      break;
    }
    case "tokens": {
      if (!args[0] || !existsSync(args[0])) {
        console.error("usage: token-saver tokens <request.json> [--provider anthropic|openai|openai-chat|gemini|bedrock] [--model M] [--exact] [--save]");
        process.exitCode = 1;
        break;
      }
      const body = json<Record<string, unknown>>(args[0]);
      const provider = (flag("--provider") as RequestProvider) ?? detectProvider(body);
      const e = estimateRequest(body, provider, flag("--model"));
      const factor = getCalibration()[calibrationKey(e.model)];
      console.log(`${provider} / ${e.model} — tokenizer: ${getTokenizer()}${factor ? ` × calibration ${factor}` : ""}`);
      console.log(
        `  estimated input tokens: ${e.total.toLocaleString()}   (tools ${e.sections.tools.toLocaleString()} · system ${e.sections.system.toLocaleString()} · messages ${e.sections.messages.toLocaleString()})`,
      );
      console.log(`  shared cacheable prefix: ${e.prefix.toLocaleString()}`);
      console.log(`  old chars÷4 estimate:   ${e.chars4Total.toLocaleString()}`);
      if (args.includes("--exact")) {
        const exactProvider = provider === "anthropic" ? "anthropic" : provider === "gemini" ? "gemini" : undefined;
        const key = exactProvider === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
        if (!exactProvider) {
          console.log("  --exact supports anthropic and gemini; for other providers run `token-saver calibrate` on your ledger.");
          break;
        }
        if (!key) {
          console.error(`  set ${exactProvider === "anthropic" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY"} for --exact (counting is free).`);
          process.exitCode = 1;
          break;
        }
        try {
          const exact = await exactCount(body, { provider: exactProvider, model: e.model, key });
          const ratio = exact / Math.max(1, factor ? Math.round(e.total / factor) : e.total);
          console.log(
            `  EXACT (${exactProvider} count endpoint): ${exact.toLocaleString()}   heuristic off by ${(((e.total - exact) / exact) * 100).toFixed(1)}%`,
          );
          if (args.includes("--save")) {
            const path = process.env.TOKEN_SAVER_CALIBRATION ?? "token-saver-calibration.json";
            const prev = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { factors?: Record<string, number> }) : {};
            const factors = { ...(prev.factors ?? {}), [calibrationKey(e.model)]: Math.round(ratio * 1000) / 1000 };
            writeFileSync(path, JSON.stringify({ generated: new Date().toISOString(), source: "token-saver tokens --exact", factors }, null, 2) + "\n");
            console.log(`  saved calibration ${calibrationKey(e.model)} = ${factors[calibrationKey(e.model)]} to ${path}`);
          }
        } catch (err) {
          console.error(`  exact count failed: ${(err as Error).message}`);
          process.exitCode = 1;
        }
      }
      break;
    }
    case "dashboard": {
      const file = args[0] && !args[0].startsWith("--") ? args[0] : "token-saver-ledger.jsonl";
      const out = flag("--out") ?? "token-saver-dashboard.html";
      const records = existsSync(file) ? jsonl<CallRecord>(file) : [];
      if (!records.length) console.error(`No calls in ${file} yet — writing an empty dashboard.`);
      const finalTools = args.filter((_, i) => args[i - 1] === "--final-tool");
      const data = buildDashboardData(records, { source: file, report: { finalTools } });
      writeFileSync(out, renderDashboard(data));
      console.log(`Wrote ${out} (${data.totals.calls} calls, ${data.series.length} ${data.span.bucket} buckets). Open it in any browser; it works offline.`);
      break;
    }
    case "calibrate": {
      const file = args[0] && !args[0].startsWith("--") ? args[0] : "token-saver-ledger.jsonl";
      if (!existsSync(file)) {
        console.log(`No ledger at ${file}. Run the proxy for a while first; calibration learns from first-call cache reads.`);
        break;
      }
      const min = Number(flag("--min-samples") ?? 5);
      const samples: CalibrationSample[] = jsonl<CallRecord>(file)
        .filter((r) => r.seq === 0 && r.usage.cache_read_input_tokens > 0 && (r.staticPrefixTokens ?? 0) > 0)
        .map((r) => ({ model: r.model, estimated: (r.staticPrefixTokens ?? 0) / (r.calib ?? 1), actual: r.usage.cache_read_input_tokens }));
      const result = learnCalibration(samples, min);
      if (!result.detail.length) {
        console.log(`Not enough data yet: need ${min}+ first-call cache reads per model (found ${samples.length} usable reads in total).`);
        break;
      }
      console.log("Per-model token calibration (provider tokens ÷ Token-Saver estimate):");
      for (const d of result.detail)
        console.log(`  ${d.model.padEnd(28)} ×${d.factor.toFixed(3)}   from ${d.samples} reads (range ${d.spread[0].toFixed(2)}–${d.spread[1].toFixed(2)})`);
      const path = process.env.TOKEN_SAVER_CALIBRATION ?? "token-saver-calibration.json";
      writeFileSync(
        path,
        JSON.stringify(
          { generated: new Date().toISOString(), source: file, tokenizer: getTokenizer(), factors: result.factors, detail: result.detail },
          null,
          2,
        ) + "\n",
      );
      console.log(`Saved to ${path}. Token-Saver loads it automatically on the next start.`);
      break;
    }
    case "verify": {
      const provider = (flag("--provider") as VerifyProvider) ?? (process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY ? "openai" : "anthropic");
      const key = provider === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.OPENAI_API_KEY;
      const model = flag("--model") ?? (provider === "anthropic" ? "claude-sonnet-5-5" : "gpt-6.1-sol");
      if (!key) {
        console.error(
          `Set ${provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"} in this terminal first. This command makes two real API calls (a few cents).`,
        );
        process.exitCode = 1;
        break;
      }
      const plan = buildVerifyPlan(provider, model);
      const tier = priceFor(model);
      const estWrite = tier
        ? costOf(model, { input_tokens: 32, output_tokens: 32, cache_creation_input_tokens: plan.prefixTokens, cache_read_input_tokens: 0 }).total
        : 0;
      const est = tier
        ? estWrite + costOf(model, { input_tokens: 32, output_tokens: 32, cache_creation_input_tokens: 0, cache_read_input_tokens: plan.prefixTokens }).total
        : 0;
      console.error(
        `token-saver verify will make 2 real ${provider} calls on ${model} (~${plan.prefixTokens} prefix tokens, est. ${tier ? "$" + est.toFixed(4) : "unknown cost"}).`,
      );
      if (!args.includes("--yes")) {
        console.error("Re-run with --yes to proceed.");
        break;
      }
      const base =
        provider === "anthropic"
          ? (process.env.TOKEN_SAVER_UPSTREAM ?? "https://api.anthropic.com")
          : (process.env.TOKEN_SAVER_OPENAI_UPSTREAM ?? "https://api.openai.com");
      const path = provider === "anthropic" ? "/v1/messages" : "/v1/responses";
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (provider === "anthropic") {
        headers["x-api-key"] = key;
        headers["anthropic-version"] = "2023-06-01";
      } else headers["authorization"] = `Bearer ${key}`;
      const send = async (body: unknown) => {
        const res = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body) });
        if (!res.ok) throw new Error(`${provider} returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
        return res.json();
      };
      try {
        const firstBody = await send(plan.first);
        await new Promise((r) => setTimeout(r, 1500)); // let the write become readable
        const secondBody = await send(plan.second);
        const result = interpretVerify(plan, firstBody, secondBody);
        console.log(formatVerify(result));
        process.exitCode = result.pass ? 0 : 2;
      } catch (e) {
        console.error(`verify failed: ${(e as Error).message}`);
        process.exitCode = 1;
      }
      break;
    }
    default:
      console.log(
        readFileSync(new URL(import.meta.url), "utf8")
          .split("\n")
          .slice(1, 15)
          .join("\n")
          .replace(/^ \* ?/gm, ""),
      );
  }
}
main();
