/** npm run doctor — checks that everything needed is in place and says what to do if not. */
import { existsSync } from "node:fs";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const bad = (m: string, fix: string) => (console.log(`  ✗ ${m}\n      → ${fix}`), (failed = true));
let failed = false;
console.log("\nToken-Saver doctor\n");

const major = Number(process.versions.node.split(".")[0]);
major >= 22
  ? ok(`Node.js ${process.versions.node}`)
  : bad(`Node.js ${process.versions.node} is too old`, "Install the LTS version from https://nodejs.org (22 or newer), then open a new terminal.");
existsSync("node_modules/tsx") ? ok("Dependencies installed") : bad("Dependencies are missing", "Run: npm install");
existsSync("node_modules/@opencode/plugin")
  ? ok("OpenCode plugin library present (needed only for OpenCode)")
  : console.log("  · OpenCode plugin library not installed (fine if you use Claude Code)");

const key = process.env.ANTHROPIC_API_KEY;
key
  ? ok(`ANTHROPIC_API_KEY is set in this terminal (${key.slice(0, 7)}…${key.slice(-4)})`)
  : console.log("  · ANTHROPIC_API_KEY is not set in this terminal (needed only in the window where you run your coding tool)");
const base = process.env.ANTHROPIC_BASE_URL;
base
  ? ok(`ANTHROPIC_BASE_URL = ${base}`)
  : console.log("  · ANTHROPIC_BASE_URL is not set in this terminal (set it in the window where you run your coding tool)");

const okey = process.env.OPENAI_API_KEY;
okey
  ? ok(`OPENAI_API_KEY is set in this terminal (${okey.slice(0, 6)}…${okey.slice(-4)})`)
  : console.log("  · OPENAI_API_KEY is not set in this terminal (needed only for OpenAI tools)");
const obase = process.env.OPENAI_BASE_URL;
obase ? ok(`OPENAI_BASE_URL = ${obase}`) : console.log("  · OPENAI_BASE_URL is not set in this terminal (OpenAI SDK tools only; Codex uses config.toml)");

process.env.GEMINI_API_KEY ? ok("GEMINI_API_KEY is set in this terminal") : console.log("  · GEMINI_API_KEY is not set (needed only for Gemini)");
process.env.AWS_BEARER_TOKEN_BEDROCK
  ? ok("AWS_BEARER_TOKEN_BEDROCK is set (Bedrock API key — the auth Token-Saver can proxy)")
  : console.log("  · AWS_BEARER_TOKEN_BEDROCK is not set (needed only for Bedrock; SigV4 credentials cannot pass through a proxy)");

const port = Number(process.env.TOKEN_SAVER_PORT ?? 8787);
try {
  const r = await fetch(`http://127.0.0.1:${port}/token-saver/report`, { signal: AbortSignal.timeout(1500) });
  r.ok
    ? ok(`Token-Saver proxy is answering on port ${port}`)
    : bad(`Something answered on port ${port}, but not Token-Saver`, "Start Token-Saver on another port: npm run proxy -- --port 8788");
} catch {
  console.log(`  · Token-Saver proxy is not running on port ${port} (start it with: npm run proxy)`);
}
existsSync("token-saver-ledger.jsonl") ? ok("Calls have been recorded (run: npm run report)") : console.log("  · No calls recorded yet");
console.log(failed ? "\nFix the ✗ items above, then run npm run doctor again.\n" : "\nAll required checks passed.\n");
if (failed) process.exitCode = 1;
