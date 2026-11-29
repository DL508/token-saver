<p align="center"><a href="https://DL508.github.io/token-saver/"><img src="docs/assets/social-preview.png" alt="Token-Saver — stop paying twice for the same prompt" width="100%"></a></p>

# Token-Saver

**Stop paying twice for the same prompt.** Token-Saver is a local tool that cuts token spend on AI coding
agents by keeping the prompt cache working, then helps you choose the cheapest model that still does
the job. It works with Claude (Claude Code, OpenCode, the Anthropic API), OpenAI (Codex with an API key,
the OpenAI SDK), Google Gemini, and Amazon Bedrock (with a Bedrock API key).

```sh
npx token-saver verify --yes   # confirm caching on your own key (a few cents)
# or, from a clone:
npm install && npm run demo         # see 87% off a sample workload — no API key
```

[![CI](https://github.com/DL508/token-saver/actions/workflows/ci.yml/badge.svg)](https://github.com/DL508/token-saver/actions/workflows/ci.yml)

![Everything Token-Saver does, on one page](docs/assets/token-saver-overview.png)

*Every feature on one page. [Interactive version](docs/assets/token-saver-overview.html) · [feature tour](docs/09-feature-tour.md).*
· MIT licensed · Node 22+ · 169 tests · CI-enforced coverage · 4 providers · no network needed

---

## Why I built this

I kept watching AI coding agents quietly run up bills. They resend the same instructions on every
step, and a single stray detail — a date, a folder path — turns a cheap cached read back into a
full-price write. The fix was known, but it lived inside the kind of platform team most of us don't
have. So I packaged that discipline into a small tool that runs on your own machine, never uploads
your code, and explains what it's doing as it goes. I wanted the savings to be something anyone could
get, and something you could understand rather than just trust.

**Who benefits, and how**

- **Solo developers** — stop a surprise bill, with one local proxy and no account.
- **Teams and platform owners** — see spend by agent and by cause, and cut it without guesswork.
- **Anyone learning** — the docs explain prompt caching and token cost in plain language.
- **The privacy-conscious** — it's local-first and open-source; your prompts and keys never leave your machine.

## Why this exists

In a long agent run you re-send the instructions, tools, and conversation on every turn. The prompt
cache makes that affordable — a reused prefix costs about a twentieth of fresh input — but only if
the prefix stays byte-identical and warm. A date in the wrong place, or a pause past the cache's
time-to-live, quietly turns cheap reads back into full-price writes. One real session served
**149M tokens from cache vs under 400k fresh (96%)**; without the cache it would have cost ~$450
instead of ~$68, and hit a spend ceiling mid-task. Token-Saver finds and fixes the leaks that break that.

New to tokens and caching? Start with **[docs/01 — Tokens and caching](docs/01-tokens-and-caching.md)**.

## What it does

- **Stabilizes the prefix** — moves volatile content (dates, paths, run IDs) after the stable part so
  jobs share one cache entry. No quality cost.
- **Gates fan-out** — when siblings share a prefix, one writes it and the rest read.
- **Classifies and fixes TTL re-warms**: every prefix re-write is labeled fan-out, warm-miss or
  TTL re-warm, and Token-Saver recommends a 1-hour TTL or keep-warm pings only where they actually help,
  with break-even math.
- **Measures context growth and compaction** — flags sessions worth checkpointing instead of carrying.
- **Reports the fleet** — per agent: cost/session, first-call cache-read rate, avoidable writes,
  fan-out collisions, serial reads, rejected tools, trailing calls.
- **Counts tokens properly** — a BPE-shaped estimator ~5× more accurate than characters ÷ 4
  (6% vs 31% error on held-out text), self-calibrated per model from your own usage, with exact
  counts from the provider on request.
- **Runs cache-safe experiments** — session-level model/effort A/B judged by whether authors acted on
  the output.

It never writes prompts, code, or keys to disk; the ledger holds only hashes, counts, and rule IDs.

## Quick start (no coding, no key)

```sh
npm install          # once
npm run doctor       # checks your setup
npm test             # 169 self-tests
npm run demo         # Anthropic savings demo
npm run demo:openai  # OpenAI savings demo
npm run demo:ttl     # 1-hour vs 5-minute TTL
npm run demo:providers  # Gemini + Bedrock savings demo
```

Then connect a real tool and start saving — see **[the setup guide](docs/setup-guide.md)**.

```sh
npm run proxy:watch  # measure only (fair "before")
npm run proxy        # save mode: stabilize + gate
npm run report       # per-agent report + fixes
npm run cache        # TTL + context recommendations
npm run tokens -- request.json   # token estimate (add --exact for the provider's count)
npm run calibrate    # learn per-model token factors from your own usage
```

### Verify it on your own bill

Everything above is modeled at list prices. To confirm caching actually works on *your* account,
run two real requests (a few cents) and watch the second read the first's prefix from cache:

```sh
export ANTHROPIC_API_KEY=sk-ant-…   # or OPENAI_API_KEY=sk-…
npx token-saver verify --yes   # or, from a clone: npm run verify -- --yes
```

It prints `PASS` with the cached-token count, or `FAIL` with the likely reason. A scheduled
**Live verify** GitHub workflow runs the same check in CI once you add an API key as a repository
secret (it skips cleanly without one, so forks never fail or incur cost).

### Run with Docker

The image is tiny — the compiled CLI uses only Node built-ins, so it ships `dist/` with no
dependencies.

```sh
docker build -t token-saver .
# proxy in save mode, reachable at 127.0.0.1:8787, ledger kept in a named volume:
docker run --rm -p 127.0.0.1:8787:8787 -v token-saver-data:/data token-saver
# any other command, e.g. verify (pass your key in):
docker run --rm -e ANTHROPIC_API_KEY=sk-ant-… token-saver verify --yes
```

Inside the container the proxy binds `0.0.0.0` (via `TOKEN_SAVER_HOST`) so the published port works;
mapping `-p 127.0.0.1:8787:8787` keeps it local on your host. A **devcontainer** is included too —
open the repo in a Dev Container / Codespace and it runs `npm install` for you.

Point your tool at the proxy:

| Tool | How |
| --- | --- |
| Claude Code | `ANTHROPIC_BASE_URL=http://127.0.0.1:8787` |
| Codex (API key) | `~/.codex/config.toml` provider with `base_url = "http://127.0.0.1:8787/v1"`, `wire_api = "responses"` |
| OpenAI SDK | `OPENAI_BASE_URL=http://127.0.0.1:8787/v1` |
| OpenCode (Anthropic) | plugin entry in `opencode.jsonc` (below) |
| Gemini | client base URL `http://127.0.0.1:8787` (API key passes through) |
| Amazon Bedrock | endpoint `http://127.0.0.1:8787` with a **Bedrock API key** (SigV4 can't be proxied) |

OpenCode plugin:
```jsonc
{ "plugins": [{ "package": "token-saver/opencode",
  "options": { "stabilize": true, "gateFanout": true } }] }
```

## Dashboard

![Token-Saver dashboard](docs/assets/dashboard.png)

One self-contained HTML file: offline, no JavaScript, script- and network-blocking CSP, safe to share.
It shows spend over time, the share of sessions starting with a cache read, avoidable spend by cause
(each write counted once), ranked next steps, and per-model and per-agent tables.

```sh
npm run dashboard            # token-saver-dashboard.html from your ledger
npm run demo:dashboard       # the sample above, no API key
# live while the proxy runs: http://127.0.0.1:8787/token-saver/dashboard
```

How to read each panel: **[docs/08 — The dashboard](docs/08-dashboard.md)**.

## Experiments

Pick the cheapest model or effort level that still does the job. Each session gets one arm, so the
cache survives, and arms are judged by real outcomes (did the author act on the finding?) with a
non-inferiority rule:

```sh
npx tsx src/cli.ts experiment examples/experiment/experiment.json examples/experiment/outcomes.jsonl
```

Config format, scoring outcomes, and how to read PROMOTE / REJECT / CONTINUE:
**[feature tour → experiments](docs/09-feature-tour.md#experiments-pick-the-cheapest-model-that-still-works)**.

## Proof

Every figure is reproducible with the commands above and is **modeled at list prices against local
imitations of the providers' documented cache rules** — not a live invoice. Full detail in
**[STUDY.md](STUDY.md)**.

| Demo | Before | After | Cut |
| --- | --- | --- | --- |
| `demo` (Sonnet 5.5) | $0.4570 | $0.0594 | 87% |
| `demo:openai` (gpt-6.1-sol) | $0.4570 | $0.0601 | 87% |
| `demo:ttl` (1h vs 5m) | $0.6121 | $0.1321 | 78% |
| `demo:providers` — Gemini 3.8 Flash | $0.1372 | $0.0258 | 81% |
| `demo:providers` — Bedrock Claude Sonnet 5.5 | $0.3640 | $0.0579 | 84% |

## Documentation

- **Start:** [setup guide](docs/setup-guide.md) (every tool, Docker, dashboard, token counting) ·
  [feature tour](docs/09-feature-tour.md) · [upgrading](docs/10-upgrading.md)
- **Learn:** [tokens & caching](docs/01-tokens-and-caching.md) ·
  [why agents are cache-shaped](docs/02-why-agents-are-cache-shaped.md)
- **Use well:** [the wastes](docs/03-the-wastes-token-saver-finds.md) · [the strategies](docs/04-strategies.md) ·
  [providers compared](docs/05-provider-differences.md) · [counting tokens](docs/07-counting-tokens.md) ·
  [the dashboard](docs/08-dashboard.md) · [glossary](docs/06-glossary.md)
- **Reference:** [STUDY.md](STUDY.md) · [LIMITATIONS.md](LIMITATIONS.md) · [CHANGELOG.md](CHANGELOG.md) ·
  [release notes](docs/releases/README.md) · [ROADMAP.md](ROADMAP.md)

## Limitations

Token-Saver is pre-1.0. The big ones: no figure here is from a live bill (all modeled); token counts for
thresholds are estimated; ChatGPT/Claude subscriptions and non-Anthropic/OpenAI providers are out of
scope. The full, honest list is in **[LIMITATIONS.md](LIMITATIONS.md)** — read it before you rely on
Token-Saver.

## Project layout

```
src/core/       pricing · prefix · lint · usage · ledger · experiment · quality · fanout · prewarm · ttl · context · verify
                tokenize · estimate · exact  (token counting)
                dashboard · dashboard-html  (the dashboard)
                openai · gemini · bedrock  (provider adapters)
src/adapters/   opencode/plugin.ts · proxy/server.ts
src/cli.ts
test/           core · fleet · proxy · opencode · openai · gemini · bedrock · ttl · verify · tokenize · calibrate
                dashboard · report-equivalence · regressions · cli · edges-*
examples/       demos · simulation · provider mocks · doctor
docs/           the articles and setup guide
```

## Roadmap

Token-Saver is pre-1.0; the path to 1.0 (live-bill proof, more providers, npm/Docker packaging) is in
**[ROADMAP.md](ROADMAP.md)**.

## Live site

A ready-made landing page lives in [`site/`](site/) — an animated hero, the origin story, and links to
the live dashboard and feature demos. To publish it, enable **Settings → Pages → Source: GitHub
Actions**; the included workflow deploys it to `https://<you>.github.io/token-saver/` on every push. Rebuild
it locally with `npm run docs:site`.

## Deploying your own copy

New to GitHub? Follow the step-by-step [publishing guide](docs/publishing-guide.md) — it covers
uploading, publishing versions as releases, the About panel, and turning on the live demo.


Push it to GitHub, then set your name in every link, badge and owner file in one command:

```sh
npm run github:setup -- <your-github-name> [repo-name]   # add --dry-run to preview
```

## Contributing

Issues and PRs welcome; see **[CONTRIBUTING.md](CONTRIBUTING.md)**. The bar is "measured, not
asserted": new savings need a test and a no-key demo. Most-wanted gaps are listed in LIMITATIONS.

## License

[MIT](LICENSE). Prices are from the Anthropic and OpenAI pricing pages as of 2026-10-19; override
with the `TOKEN_SAVER_PRICES` environment variable.
