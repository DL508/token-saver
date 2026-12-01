# Changelog

All notable changes to Token-Saver are recorded here. Dates are when the work was done in this project's
build log. Versions follow [semantic versioning](https://semver.org/); Token-Saver is pre-1.0, so minor
versions may still change behaviour.

## [0.12.2] — 2026-11-21 — GitHub Pages works from / (root) OR /docs

Some repositories only let you pick `/docs` in the Pages "Deploy from a branch" folder dropdown. The
demo page is now committed in **both** the repo root and `docs/` (each with a `.nojekyll`), so Pages
works whichever folder GitHub offers you. `npm run docs:demo` writes both.

- Guides now recommend **Deploy from a branch → `main` → `/docs`** (always available), noting
  `/ (root)` also works if selectable.
- The self-contained demo is identical in both places and inlines its image, so serving from `/docs`
  (alongside the markdown docs) is safe.
- 169 tests pass; `docs/index.html` is included in `github:setup` like the other published files.

## [0.12.1] — 2026-11-21 — Reliable GitHub Pages (deploy from branch)

A publishing fix. Turning on the live demo now uses the simplest, most reliable path.

- **The demo is served from a committed `index.html` at the repo root** (plus `.nojekyll`), so GitHub
  Pages can host it with **Settings → Pages → Deploy from a branch → `main` → `/ (root)`** — no build
  step, and it works even if you uploaded through the browser. `npm run docs:demo` regenerates it.
- **The Actions-based Pages workflow is now optional and manual** (`workflow_dispatch` only), renamed
  "Deploy site to Pages (optional)". It no longer runs automatically, so it can't show a confusing
  failed run when you use branch deploy. Use it only if you prefer to publish the richer `site/` folder.
- **Both publishing guides now agree** on "Deploy from a branch → / (root)" and explain why the
  "GitHub Actions" source could silently fail on a first setup.
- All 169 tests pass; the committed `index.html` is included in `github:setup` (its owner links are
  rewritten like the other published files).

## [0.12.0] — 2026-11-21 — Renamed to Token-Saver

The project is now **Token-Saver** (previously Plumb). This is a rename only — behaviour and features
are unchanged — but because user-facing names changed, treat it as a breaking update if you scripted
against the old ones.

**What changed**
- **Package / command:** `plumb-agent-cost` -> `token-saver`; the CLI is now `token-saver` (e.g.
  `npx token-saver verify`). The npm scripts are unchanged (`npm run proxy`, `demo`, `dashboard`, ...).
- **Environment variables:** every `PLUMB_*` is now `TOKEN_SAVER_*` (e.g. `TOKEN_SAVER_LEDGER`,
  `TOKEN_SAVER_PORT`, `TOKEN_SAVER_UPSTREAM`).
- **Files:** the ledger is `token-saver-ledger.jsonl`, calibration `token-saver-calibration.json`,
  and generated pages/images use the `token-saver-` prefix.
- **Proxy endpoints:** `/plumb/report` and `/plumb/dashboard` are now `/token-saver/report` and
  `/token-saver/dashboard`.
- **Request headers:** `x-plumb-*` -> `x-token-saver-*`.
- **Prompt marker:** `<!-- plumb:stable-end -->` -> `<!-- token-saver:stable-end -->`.
- **OpenCode commands:** `/plumb-report` and `/plumb-reset` -> `/token-saver-report`, `/token-saver-reset`.
- The landing page, demo page, overview and social-preview image are rebranded.
- Every test was updated in lockstep; all 169 pass, with typecheck, format, docs-check and the
  coverage gate green.

## [0.11.1] — 2026-11-21 — Beginner publishing guide, demo page, and social preview

Documentation and presentation only; Token-Saver's behaviour is unchanged.

- **A complete beginner's publishing guide** (`docs/publishing-guide.md`): step by step from installing
  Git to a public repo, a live demo site, a filled-in **About** panel, and the version history on the
  **Releases** page. Every "you'll see" block is real output.
- **A single-file demo page** (`npm run docs:demo` -> `token-saver-demo.html`): one self-contained HTML file
  with a pure-CSS "save mode" toggle, the real dashboard inlined, and the origin story. (First shipped here.)
- **A social-preview image** (`docs/assets/social-preview.png`, 1280x640) for the share card, plus a
  ready-to-paste About description and topics that avoid absolute claims.
- `github:setup` leaves the publishing guide and generators untouched, with tests to match.
- Tests: 166 -> 169.

## [0.11.0] — 2026-11-21 — Landing page and GitHub Pages site

- **A GitHub Pages landing page** in `site/`: an animated hero (pure CSS, with a `prefers-reduced-motion`
  fallback) that shows cost dropping and cache-read health rising when save mode turns on, a short
  "Why Token-Saver exists" origin story, the feature grid, the providers, the measured results, and two live
  demo links (the dashboard and the feature overview). One self-contained page: no JavaScript, no
  network, a strict CSP, and GitHub links derived from `package.json` so `npm run github:setup` fixes
  them too. Built by `npm run docs:site`.
- **`.github/workflows/pages.yml`** deploys `site/` to Pages via GitHub Actions (enable once under
  Settings → Pages → Source: GitHub Actions). It rebuilds the page from source so the published site
  always matches the repo.
- START-HERE gains a step for turning the site on, and the download links to it.
- Verified in headless Chromium: the hero animates (price ticks $0.63 → $0.08), reduced motion shows
  the saved state, no console errors, no network requests, no overflow on phone or desktop, and both
  demo links resolve.
- Tests: 160 → 166.

## [0.10.2] — 2026-11-20 — GitHub deploy helper

- **`npm run github:setup -- <owner> [repo]`** replaces every placeholder owner name (7 files): the
  README badge, package.json links, CODEOWNERS, FUNDING, the issue-template link, the CHANGELOG release
  links and the setup-guide clone URL. It validates the owner and repo against GitHub's naming rules,
  supports `--dry-run`, applies a custom repo name to `.git` and `#readme` URLs too, and confirms
  nothing is left. Running it twice is harmless.
- Ships in the consolidated download alongside **START-HERE.md**, a step-by-step GitHub deployment
  guide.
- Tests: 155 → 160.

## [0.10.1] — 2026-10-20 — Documentation and feature overview

A documentation release with no changes to how Token-Saver behaves. It makes every iteration since 0.1
followable.

- **Feature overview image.** `docs/assets/token-saver-overview.png` (light and dark) and a
  self-contained interactive `token-saver-overview.html`: every feature group with its command, the real
  dashboard, providers, run modes, measured results and the version timeline. Generated by
  `npm run docs:overview` so it stays in sync. Checked in headless Chromium from 320 to 1600 px wide:
  no console messages, no network requests, no overflow, and no command broken inside an argument.
- **Setup guide rewritten** to cover every path: zip/clone/npx/Docker; all six tools including Gemini
  and Bedrock; the dashboard; save mode and baseline comparison; live verify; token counting and
  calibration; Dev Container; troubleshooting. Every "You should see" block is real output from this
  release.
- **New: feature tour** (*docs/09*). Every feature with its command and real output, verified by
  diffing against the actual commands. It restores the experiments how-to (config format, outcome
  scoring, reading PROMOTE / REJECT / CONTINUE) that dropped out of the README in the
  GitHub-publishing rewrite, with runnable files in `examples/experiment/`.
- **New: upgrading** (*docs/10*). Per version: what you must do, and which report numbers move
  without your spend changing.
- **Release notes for every version.** 0.1.0–0.5.0 are backfilled from this changelog, and
  `docs/releases/README.md` indexes them all.
- **New: `npm run docs:check`, now in CI.** Every Markdown link, image and `#anchor` must resolve,
  using GitHub's heading-slug rules. It found the broken experiments link this release fixes. The
  checker has its own tests.
- **Fixed stale numbers:** the README and CONTRIBUTING said 37 tests, and the setup guide said 65.
  The cache-linter count on the overview is now the measured 32 rules across four providers.
- Tests: 152 → 155.

## [0.10.0] — 2026-10-20 — Ledger dashboard, and four bugs it found

Adds a dashboard. Building it, and *looking* at its output, found four real bugs.

- **Dashboard** (`token-saver dashboard`, `npm run dashboard`, live at `/token-saver/dashboard` while the proxy
  runs, JSON at `/token-saver/dashboard.json`). One self-contained HTML file with these panels:
  - five headline numbers (spend, per session, saved by cache reads, avoidable spend, and the
    share of sessions starting with a cache read);
  - spend over time, stacked by component;
  - first-call cache-read rate over time;
  - avoidable spend by cause, with each write counted once;
  - ranked next steps;
  - per-model, per-lint-rule and per-agent tables.

  It is offline, needs no JavaScript (inline SVG charts), and themes itself light or dark. It is
  readable on phones: charts scroll inside their card and labels stay at 9 px or more.
- **Security.** Every ledger-derived string is HTML-escaped (agent names come from a header any local
  process can set). Embedded data cannot break out of its script tag. A strict Content-Security-Policy
  forbids all scripts and network access, as a `<meta>` tag in the file and a header on the live
  view, which also blocks framing. Proven in headless Chromium with hostile strings in every field:
  no dialog fired, no element was injected, and an injected `<script>` was blocked.
- **Sample and screenshots.** `npm run demo:dashboard` renders a deterministic synthetic week
  (before/after save mode); `docs/assets/` holds the sample and optimized light/dark screenshots.
- **`--final-tool` / `TOKEN_SAVER_FINAL_TOOLS`** let the dashboard detect calls made after an agent's
  final tool.
- **Fixed — TTL re-warms were over-reported, and the advice was wrong.** Any write 20 s–1 h after
  the last use was labeled a TTL re-warm, even 60 s after a use on a 5-minute TTL, when the entry was
  still alive. Token-Saver then recommended a 1-hour TTL, which cannot fix such misses. A new **warm-miss**
  class covers writes inside the TTL in force. The documented "volatility" class, which the code
  never produced, is gone from the docs.
- **Fixed — normal conversation caching was counted as waste.** A call that reads the shared prefix
  and writes only the new conversation tail was classified as a prefix re-write, which inflated the
  fan-out and warm-miss figures. Only pure re-writes are now classified. In the sample this cut
  reported avoidable spend from $27.80 to $13.74.
- **Fixed — `token-saver report` was quadratic.** List appends copied the whole list, and every session
  rescanned all earlier ones. 100,000 calls never finished; 20,000 took 1.1 s. Now it uses bounded
  backward scans: 100,000 calls in 225 ms, with results proven identical to the old logic on 200
  randomized ledgers. This also fixed fan-out double-counting for calls with identical timestamps:
  the writer was counted as a collision too.
- **Fixed — the sample generator wasn't deterministic** across calls: its seed was never reset.
- **Hardened:** the report endpoint and the CLI skip malformed ledger lines (a hand edit, or a line
  caught mid-write) instead of crashing; the CLI says how many it skipped.
- New teaching article: *docs/08 — The dashboard*.
- Tests: 134 → 152. Each fix has a regression test confirmed to fail on 0.9.0. One existing test
  encoded the TTL bug and was corrected.

## [0.9.0] — 2026-10-19 — Branch coverage, and three bugs it found

Raises test coverage across all source and enforces it. The coverage work found three real bugs.

- **Coverage now measures everything.** Before, the config excluded the proxy, the OpenCode plugin
  and the CLI, which flattered the headline number. Measured honestly, branch coverage was
  **79.0%** (CLI 43%, plugin 61%). It is now **94.6% branch, 100% functions, 99.1% statements**,
  and every file is at or above 90% branch.
- **Enforced in CI.** `npm run coverage` fails if any file drops below 85% branch or the project
  below 90% branch / 100% functions. Negative controls confirm it fails at impossible bars.
- **55 new tests (79 → 134)**, aimed at behavior rather than lines: every CLI command as a real
  subprocess (including `verify` PASS and FAIL and `tokens --exact` against mock APIs), every AWS
  event-stream header type, stateful OpenAI requests, multi-turn pair-lint on all four providers,
  plugin skip and error paths, and the public API surface.
- **Fixed — price overrides ignored for dotted model names.** `TOKEN_SAVER_PRICES` keys were never
  normalized, but lookups were. An override for `"gpt-6.1-sol"` (the model's real name) was
  silently ignored; that is the documented fix for Gemini's upcoming price change. One shared
  model-ID normalizer now serves pricing, overrides, calibration and Bedrock, replacing three copies
  whose drift caused this. Overrides are also validated: malformed JSON or entries are ignored, and
  missing write prices default sensibly.
- **Fixed — a mid-stream upstream failure corrupted the client's stream.** If the provider
  connection died after the response had started, the proxy appended a JSON error onto the event
  stream. The client could then mistake a truncated answer for a complete one. The proxy now aborts
  the connection, so the client sees an error.
- **Fixed — save mode downgraded a 1-hour TTL to 5 minutes.** Rebuilding the cache breakpoint
  dropped the caller's `ttl: "1h"`, silently undoing the advice Token-Saver's own TTL recommender gives
  and turning cheap reads back into re-warms. The longest existing TTL is now kept; an explicit TTL
  argument still wins. This also affected the OpenCode plugin's wire-level path.
- Each fix has a regression test confirmed to fail on 0.8.0.

## [0.8.0] — 2026-10-19 — Real token counting

Replaces the characters ÷ 4 estimate behind every threshold.

- **BPE-shaped estimator (default, zero runtime dependencies).** It splits text the way the o200k
  pre-tokenizer does (words, 1–3-digit groups, punctuation runs, whitespace) and prices each piece.
  Tuned on one corpus, judged on a held-out corpus of 10 styles it never saw:
  **6.0% mean error vs 30.6%** for characters ÷ 4; worst case −13% vs −66%. Characters ÷ 4 was
  wrong in both directions: about +30% on English, −55 to −66% on IDs, numbers and CJK text.
- **Text blocks are counted on decoded text**, not their JSON encoding. Measured: decoded text was
  within 5% on every sample; raw JSON was off by −31% to +11%.
- **Per-model calibration** (`token-saver calibrate`). Token-Saver learns provider-tokens ÷ estimate from
  first-call cache reads in the ledger (median, outlier-rejecting, 5+ samples) and loads
  `token-saver-calibration.json` automatically. Each record stores the factor in force, so re-calibrating
  never compounds.
- **Exact counts** (`token-saver tokens <request.json> --exact [--save]`) via Anthropic's free
  `/v1/messages/count_tokens` and Gemini's `:countTokens`. `--save` turns one exact count into that
  model's calibration factor. Verified against the real Anthropic endpoint (invalid-key 401 surfaced
  cleanly).
- `token-saver tokens` estimates any request (all four providers), broken down by tools, system and
  messages, alongside the old characters ÷ 4 figure for comparison.
- `npm run tokenizer:accuracy` reproduces the accuracy table. The test suite enforces it: CI fails if
  held-out error exceeds 8%, any held-out sample exceeds 15%, or the gain over characters ÷ 4 drops
  below 3×.
- `TOKEN_SAVER_TOKENIZER=chars4` restores the old estimate for comparison.
- New teaching article: *docs/07 — Counting tokens*.
- Demo dollars changed; percentages did not. The demo mocks now count with the new estimator, and
  their English-heavy prompts were overcounted by characters ÷ 4, so absolute figures fell by about
  27%. Every savings percentage is identical.
- Dev-only dependency: `gpt-tokenizer@4.0.0` (MIT, no dependencies), used as ground truth in tests.
  Newer releases were skipped as under two weeks old. The shipped package stays dependency-free.
- Tests: 65 → 79.

## [0.7.0] — 2026-10-19 — Gemini and Amazon Bedrock adapters

Token-Saver now analyzes and optimizes four providers.

- **Google Gemini** (`generateContent` / `streamGenerateContent`, with or without `alt=sse`). Implicit
  caching only on current models, with no write charge; Token-Saver keeps `systemInstruction` byte-identical
  by moving per-job lines into the first user turn. Lint: volatile system text, heads below the
  4,096-token minimum (2,048 on 2.5), and `cachedContent` on Gemini 4 Argon (unsupported). Usage is
  normalized from `usageMetadata`, where `promptTokenCount` includes cached tokens and thinking is
  billed as output. Prices for 9 Gemini models, including the >200k long-context tiers.
- **Amazon Bedrock** (Converse and ConverseStream). Token-Saver inserts the missing `cachePoint` on Claude
  after the stable system text and moves per-job text after it. It keeps any existing TTL, never
  exceeds 4 checkpoints, and never adds a checkpoint on non-Claude models. Lint: volatile-before-
  checkpoint, missing or too many checkpoints, per-model minimums (from Bedrock's own table — Opus 4.7
  is 4,096 there vs 2,048 on Anthropic's API), and TTL ordering and support. A binary **AWS
  event-stream parser** meters ConverseStream. Bedrock model IDs (region profiles, vendor prefixes,
  `-v1:0`, ARNs) resolve to price rows.
- **SigV4 is detected and explained.** A SigV4 signature covers the host and body, so no proxy can
  forward it. Token-Saver never rewrites a signed body, logs `br-sigv4-through-proxy`, and passes AWS's 403
  through. Bedrock is supported via Bedrock API keys (Bearer auth).
- **Bug fix:** a successful response whose body was not valid JSON made the proxy throw *after* the
  response was sent, logging a spurious proxy error and attempting a write-after-end. Summarizing is
  now guarded, flagged `usage-unparseable`, and the error path never writes to a finished response.
- **Bug fix (found by the compiled-build parity check):** without an `x-token-saver-session` header, the
  proxy derived a session key by reading the first user turn's `content`. Gemini turns use `parts`,
  so the key builder crashed with a 502. It now handles `parts` and never assumes a string. A new test
  sends every provider a request with no session header, and it fails on the old code.
- `npm run demo:providers` (no keys): Gemini 3.8 Flash **81%** less, Bedrock Claude Sonnet 5.5
  **84%** less on the standard 12-call workload. Local mock services for both providers follow their
  documented cache rules.
- CLI banner, `doctor`, docs, and harness configs cover both providers.
- Tests: 46 → 65.

## [0.6.0] — 2026-10-19 — Docker and devcontainer

Zero-setup ways to run and try Token-Saver.

- **Dockerfile** (multi-stage). The build stage compiles `src/` to `dist/`; the runtime stage ships
  only `dist/` on `node:22-bookworm-slim` with **no `node_modules`**, because the compiled CLI uses
  only Node built-ins. Runs as a non-root user, exposes 8787, and keeps the ledger on a `/data`
  volume. `docker run … token-saver` starts the proxy; `docker run … token-saver verify --yes` runs any command.
- **Configurable bind host.** The proxy now honours `--host` / `TOKEN_SAVER_HOST` (default `127.0.0.1`,
  local-only). The image sets `0.0.0.0` so a published port reaches it; map `-p 127.0.0.1:8787:8787`
  to keep it local on the host.
- **Dev Container** (`.devcontainer/devcontainer.json`): open in VS Code / Codespaces and it installs
  deps, forwards 8787, and sets up Prettier-on-save.
- `.dockerignore` keeps the build context small.
- Validated without a Docker daemon by reproducing the exact runtime image (dist + package.json, no
  node_modules) and running the proxy from it against a mock upstream on `0.0.0.0`: it served a
  request and wrote the ledger to the volume. Tests: 45 → 46.

## [0.5.0] — 2026-10-19 — Packaging and live CI proof

Makes Token-Saver installable and continuously verified.

- **npm packaging.** The CLI and library now compile to a plain-JS `dist/` (via `tsc` with import-
  extension rewriting), so `npx token-saver verify` runs on any machine with Node and **no
  runtime dependencies** — no tsx needed. `bin`, `main`, `types`, and `exports` point at `dist`;
  `prepublishOnly` builds and tests before any publish. Verified by packing a tarball and running the
  installed bin in a clean project.
- **Live verify in CI.** A new opt-in `Live verify` workflow runs `token-saver verify` against a real
  provider on a weekly schedule and on demand, gated on an `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`
  repository secret. It skips cleanly without the secret, so forks and PRs never fail or incur cost.
- The main CI now also runs `npm run build`, so a broken package build fails fast.
- Dev workflow is unchanged: `npm run proxy`, `test`, etc. still run the TypeScript directly via tsx.

## [0.4.0] — 2026-10-19 — Verification and release hardening

Aimed at user adoption, testing, and a top-rated repo.

- **`token-saver verify`** — a one-command live cache check against your own API key (Anthropic or
  OpenAI). Sends two prefix-sharing requests and confirms the second reads from cache, converting
  Token-Saver's "all figures are modeled" caveat into something a user can check on their own bill. The
  decision logic is unit-tested against mocks; `--yes` is required before any paid call.
- **Prettier** with a `format:check` CI gate, and **c8 coverage** (`npm run coverage`; core library
  ~93% lines). An `.editorconfig` too.
- **Proxy error-path tests**: upstream 500 passed through, unreachable upstream returns a clean 502,
  malformed JSON does not crash the proxy (and the mock now returns 400 like the real API).
- **Repo scaffolding**: `ROADMAP.md`, copy-paste harness configs in `examples/harness-configs/`, a
  CI node matrix (22 and 24), Dependabot, CODEOWNERS, FUNDING, and an issue-template config.
- Tests: 37 → 45.

## [0.3.0] — 2026-10-19 — TTL and context strategies

Added the cache strategies from the article *The Cache Is Load-Bearing*.

- **TTL re-warm accounting.** Every cache write is now classified as fresh, fan-out, volatility, or
  `ttl-rewarm` (a prefix reused after its cache entry expired). Re-warm waste is reported per agent.
- **1-hour vs 5-minute TTL recommendation** (Anthropic), with break-even math, per prefix.
- **Keep-warm scheduler** for prefixes where a longer TTL is unavailable (OpenAI's single TTL is 30m)
  or gaps exceed an hour.
- **Context-growth and compaction accounting.** Flags sessions whose ever-growing context costs real
  money in cache reads, and sessions that compact so often the re-warms outweigh the saving.
- New `token-saver cache` command and `npm run demo:ttl` (no API key). Demo: one 40k-token prefix reused
  every ~12 minutes for an hour costs 78% less on a 1-hour TTL.
- Tests: 30 → 37.

## [0.2.0] — 2026-10-19 — OpenAI and ChatGPT validation

Extended Token-Saver from Anthropic-only to OpenAI.

- **One proxy serves both providers.** `/v1/responses` and `/v1/chat/completions` route to OpenAI;
  `/v1/messages` to Anthropic.
- **OpenAI cache adapter** for the GPT-5.6+ rules (writes billed at 1.25×, explicit breakpoints) and
  the pre-5.6 rules (no write charge, `prompt_cache_key` routing). Usage is normalized from OpenAI's
  `input_tokens_details`, whose `input_tokens` includes cached tokens unlike Anthropic's.
- **OpenAI stabilizer and linter**: moves per-job content out of the shared head, adds an explicit
  breakpoint after stable instructions on the Responses API, adds a stable `prompt_cache_key` on
  older models.
- Codex CLI (API-key) and OpenAI SDK setup documented. ChatGPT subscriptions found out of scope.
- New `npm run demo:openai` (no API key): the same 87% cut as the Claude demo on gpt-6.1-sol.
- Tests: 21 → 30.

## [0.1.0] — 2026-10-19 — First build

The original cost-quality control plane for coding-agent fleets.

- **Prefix stabilizer**: splits stable from volatile prompt parts so jobs share one cache entry.
- **Cache linter**: 13 structural rules (volatile-in-prefix, below-minimum, too-many-breakpoints,
  TTL order, lookback gap, key-order instability, tool edits, model/effort switches, pre-warm).
- **Fan-out gate**: one sibling writes a shared prefix; the rest wait and read.
- **Fleet report**: first-call cache-read rate, avoidable writes, fan-out collisions, serial reads,
  rejected tools, trailing calls.
- **Cache-safe experiments**: session-level model/effort A/B with bootstrap intervals and a
  non-inferiority rule, judged by acted-on outcomes from version control.
- Two entry points: an OpenCode v2 plugin and an Anthropic-compatible proxy, plus a CLI.
- Tests: 21 passing; typechecks against the real `@opencode/plugin` types.

[0.12.2]: https://github.com/DL508/token-saver/releases/tag/v0.12.2
[0.12.1]: https://github.com/DL508/token-saver/releases/tag/v0.12.1
[0.12.0]: https://github.com/DL508/token-saver/releases/tag/v0.12.0
[0.11.1]: https://github.com/DL508/token-saver/releases/tag/v0.11.1
[0.11.0]: https://github.com/DL508/token-saver/releases/tag/v0.11.0
[0.10.2]: https://github.com/DL508/token-saver/releases/tag/v0.10.2
[0.10.1]: https://github.com/DL508/token-saver/releases/tag/v0.10.1
[0.10.0]: https://github.com/DL508/token-saver/releases/tag/v0.10.0
[0.9.0]: https://github.com/DL508/token-saver/releases/tag/v0.9.0
[0.8.0]: https://github.com/DL508/token-saver/releases/tag/v0.8.0
[0.7.0]: https://github.com/DL508/token-saver/releases/tag/v0.7.0
[0.6.0]: https://github.com/DL508/token-saver/releases/tag/v0.6.0
[0.5.0]: https://github.com/DL508/token-saver/releases/tag/v0.5.0
[0.4.0]: https://github.com/DL508/token-saver/releases/tag/v0.4.0
[0.3.0]: https://github.com/DL508/token-saver/releases/tag/v0.3.0
[0.2.0]: https://github.com/DL508/token-saver/releases/tag/v0.2.0
[0.1.0]: https://github.com/DL508/token-saver/releases/tag/v0.1.0
