# Limitations and shortfalls

Token-Saver is useful today, but it is pre-1.0 and there is a lot it does not yet do. This page is the
honest list, so you can judge whether it fits before you rely on it.

## Not yet verified against a live bill

- **No live provider run in this project.** Every measured figure (README, STUDY) is modeled against
  local imitations of the providers' documented cache rules, at list prices. The Anthropic proxy
  route reached the real API endpoint (a bad key was correctly rejected); the OpenAI route did not,
  because this build environment blocks api.openai.com. **You can close this gap yourself** in one
  command: `npm run verify -- --yes` makes two real requests and confirms caching on your account.
- **A full Claude Code or Codex session through Token-Saver** has not been run end to end. The setup guide
  is written so you can verify it on your own traffic.
- **The OpenCode plugin** is tested against OpenCode's published types, not inside a live OpenCode.
  Its experiment-arm rewrite in particular is unconfirmed on a running agent.

## Known approximations

- **Token counts for thresholds are estimates.** Since 0.8.0 the estimator is BPE-shaped, about 6%
  off a real tokenizer on held-out text, versus 31% for characters ÷ 4. Its ground truth is OpenAI's
  o200k; Claude and Gemini tokenize differently until you calibrate (`token-saver calibrate`, or
  `token-saver tokens --exact --save`). Exact counting covers Anthropic and Gemini only; OpenAI and
  Bedrock rely on calibration. Cost itself always comes from provider usage fields.
- **TTL re-warm detection infers expiry from timing gaps.** A same-prefix write after 5–60 minutes is
  read as a re-warm; if the real breakpoint used a longer TTL it might instead be genuine volatility.
  Token-Saver records the TTL it sent, so it can tell these apart when the proxy set the TTL, not when the
  harness set its own.
- **Compaction detection is heuristic** (a mid-session prefix change plus a prompt shrink). An agent
  that rewrites its prefix without shrinking, or shrinks without changing the prefix, is missed.
- **Long-context pricing** (roughly double on both providers) is not modeled; Token-Saver prices every
  request at the short-context rate, so it may under-report very long requests.

## Scope boundaries (by design)

- **Keep-warm is a schedule, not a running pinger.** Token-Saver computes when to ping and proves the
  economics; firing the pings (and stopping when work is done) is left to the operator, because a
  stray ping is pure waste.
- **Context growth is measured, not fixed.** Token-Saver cannot clear an agent's context or write its
  checkpoints.
- **"Never clear without a checkpoint" is out of scope.** A proxy sees the wire, not the disk.
- **ChatGPT and Claude subscriptions are out of scope.** Flat-fee plans do not benefit from token
  savings, and that traffic cannot be routed through Token-Saver.
- **Four providers are analyzed:** Anthropic Messages, OpenAI (Responses and Chat), Gemini
  generateContent, and Bedrock Converse. Not analyzed (forwarded only): Gemini's Interactions API,
  Bedrock InvokeModel, and any other provider.
- **Bedrock requires a Bedrock API key.** SigV4 signs the host and body, so a SigV4 request cannot
  pass through any proxy. Token-Saver detects it and explains, rather than fixing it.
- **Bedrock prices for Claude are assumed equal to Anthropic's list.** Regional and cross-region
  profiles can differ. Amazon Nova and other non-Claude Bedrock models are unpriced: tokens are
  counted, dollars are not. Set `TOKEN_SAVER_PRICES` to add them.
- **Gemini prices are promotional and change soon.** Gemini 4 Argon doubles on 2026-12-01; 3.8 and
  3.6 Flash double on 2027-01-01. Update with `TOKEN_SAVER_PRICES` after those dates.
- **Gemini implicit caching is best-effort.** Even a perfect prefix is not guaranteed a hit, so
  Gemini savings are a ceiling, not a promise.

## Dashboard
- **Dollars are list prices** from Token-Saver's table, like the rest of Token-Saver; confirm against your bill.
- **Time buckets are UTC** (hour, day or week, chosen by the span of the ledger).
- **Live view refreshes by reloading** every 15 seconds; it doesn't push updates.
- **The screenshot and sample in `docs/assets` are synthetic** (`npm run demo:dashboard`), clearly
  labeled as such.

## Operational caveats

- **The proxy is a single-process, local tool**, not hardened infrastructure. It listens only on
  `127.0.0.1`. Do not expose it to a network.
- **OpenAI routes caches per machine**; above ~15 requests/minute per prefix, entries can overflow to
  other machines. Token-Saver does not yet spread busy fleets across multiple `prompt_cache_key` values.
- **Model/effort experiments need enough sessions** (default 50 per arm) and a usable outcome metric
  before they decide; on low volume they correctly say "keep running."

## Wanted contributions

See [CONTRIBUTING.md](CONTRIBUTING.md). High-value gaps: a live-API integration test harness,
Bedrock InvokeModel and Gemini Interactions analysis, and a safe keep-warm runner with budget guards.
