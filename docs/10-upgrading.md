# 10. Upgrading, and what changed for you

How to upgrade, then, version by version, **what you need to do** and **which numbers will move**.
Several releases corrected Token-Saver's own accounting. When a report number changes after an upgrade, the
entries below say whether your spending actually changed (it usually didn't).

Full detail for every release: [CHANGELOG](../CHANGELOG.md) · [release notes](releases/README.md).

## How to upgrade

```
git pull                      # or download the new zip
npm install
npm test                      # all tests should pass
npm run report                # compare with your last report
```

Your ledger (`token-saver-ledger.jsonl`) and calibration (`token-saver-calibration.json`) carry over as they are.
Nothing in an upgrade rewrites them.

## At a glance

| From → to | Must you do anything? | Numbers that move (your spend doesn't) |
| --- | --- | --- |
| 0.12.1 → 0.12.2 | No | None. The demo now deploys from `/docs` or `/ (root)` — pick whichever GitHub offers |
| 0.12.0 → 0.12.1 | No | None. Live-demo setup is now "Deploy from a branch → / (root)" |
| 0.11.1 → 0.12.0 | **Yes, if you scripted it** | The project is renamed to Token-Saver: `PLUMB_*` env vars, `plumb-ledger.jsonl`, `/plumb/*` endpoints and the `plumb` command all change |
| 0.11.0 → 0.11.1 | No | None. Adds the publishing guide, demo page, and social image |
| 0.10.2 → 0.11.0 | No | None. Adds the `site/` landing page and a Pages workflow |
| 0.10.1 → 0.10.2 | No | None. Adds `npm run github:setup` |
| 0.10.0 → 0.10.1 | No | None. Docs, the feature overview and `docs:check` only |
| 0.9 → 0.10 | No | TTL re-warms ↓, fan-out and warm-miss waste ↓, tied-timestamp collisions counted once |
| 0.8 → 0.9 | Only if you use `TOKEN_SAVER_PRICES` with dotted names | Costs, if those overrides now take effect |
| 0.7 → 0.8 | No | Token estimates and demo dollars (percentages unchanged) |
| 0.6 → 0.7 | Bedrock users: switch to a Bedrock API key | None |
| 0.5 → 0.6 | No | None |
| 0.4 → 0.5 | No | None |
| ≤ 0.3 → 0.4 | No | None |

## Version by version

### 0.12.2 — GitHub Pages works from / (root) OR /docs
- **Do:** when turning on the demo, choose **Settings → Pages → Deploy from a branch → `main`**, then
  the folder **`/docs`** (always available) or **`/ (root)`** — either serves the committed demo page.

### 0.12.1 — Reliable GitHub Pages (deploy from branch)
- **Do:** when turning on the demo, choose **Settings → Pages → Deploy from a branch → `main` →
  `/ (root)`** (not "GitHub Actions"). The repo now ships a committed `index.html` for this.

### 0.12.0 — Renamed to Token-Saver
- **Do:** if you set `PLUMB_*` environment variables, used `plumb-ledger.jsonl`, hit the `/plumb/*`
  proxy endpoints, set `x-plumb-*` headers, or called the `plumb` command directly, switch them to
  their `token-saver` / `TOKEN_SAVER_*` / `x-token-saver-*` equivalents. If you only use the
  `npm run ...` scripts, nothing changes.

### 0.11.1 — Beginner publishing guide, demo page, and social preview
- **Do:** nothing. New: `docs/publishing-guide.md`, `npm run docs:demo` (a single shareable HTML demo),
  and `docs/assets/social-preview.png` for the GitHub share card.

### 0.11.0 — Landing page and GitHub Pages site
- **Do:** nothing. To publish the landing page, enable Pages (Settings → Pages → Source: GitHub
  Actions); the included workflow deploys `site/` on every push to main. Edit the page in
  `examples/site.ts` and run `npm run docs:site`.

### 0.10.2 — GitHub deploy helper
- **Do:** nothing. When you publish your own copy, run `npm run github:setup -- <your-github-name>` once
  instead of editing the placeholders by hand. Add `--dry-run` to preview the changes.

### 0.10.1 — Documentation and feature overview
- **Do:** nothing.
- **New:** a one-page feature overview (`docs/assets/token-saver-overview.png`/`.html`); a rewritten
  [setup guide](setup-guide.md) covering every tool, Docker, the dashboard and token counting; the
  [feature tour](09-feature-tour.md), which restores the experiments how-to that had dropped out of
  the README; this page; and `npm run docs:check`, which CI now runs so a broken link or `#anchor`
  fails the build.

### 0.10.0 — Dashboard
- **Do:** nothing. Try `npm run dashboard`, or open `http://127.0.0.1:8787/token-saver/dashboard` while the
  proxy runs.
- **Numbers that move.** These are accounting fixes; your spend didn't change:
  - **TTL re-warms go down.** Misses that happened while an entry should still have been alive are
    now **warm-misses**: a longer TTL can't fix them, so Token-Saver no longer recommends one for them.
  - **Fan-out and warm-miss waste go down.** Normal conversation caching (reading the shared prompt
    while writing the new turn) is no longer counted as waste. In the sample week, reported avoidable
    spend fell from $27.80 to $13.74.
  - **Two calls with the identical timestamp count as one collision**, not two.
- **Also:** `token-saver report` is far faster on big ledgers (100,000 calls: never finished → 225 ms), and
  malformed ledger lines are skipped instead of crashing.

### 0.9.0 — Coverage and three fixes
- **Do:** if you set `TOKEN_SAVER_PRICES` with model names containing dots (for example `"gpt-6.1-sol"`),
  check your report. Those overrides were silently ignored before and now take effect.
- **Behaviour fixes:**
  - **Save mode keeps a 1-hour cache TTL.** Before, it quietly reset it to 5 minutes.
  - **A provider connection that drops mid-answer now surfaces as an error** in your tool, instead of
    a truncated answer that looked complete.

### 0.8.0 — Real token counting
- **Do:** nothing. Optionally run `npm run calibrate` once you have some traffic. You can also run
  `npx tsx src/cli.ts tokens request.json --exact --save` for one exact count on Anthropic or Gemini.
- **Numbers that move:** token *estimates* are now about 5× more accurate than "characters ÷ 4". On
  English-heavy prompts, estimated sizes and demo dollars are about 27% lower, because characters ÷ 4
  overcounted English. A few minimum-length lint warnings may appear or disappear accordingly. Your
  real costs always came from the provider's own numbers and are unaffected.
- **To compare with the old estimate:** `TOKEN_SAVER_TOKENIZER=chars4`.

### 0.7.0 — Gemini and Amazon Bedrock
- **Do:** Bedrock users must use a **Bedrock API key** (`AWS_BEARER_TOKEN_BEDROCK`). Requests signed
  with SigV4 (access keys) can't pass through any proxy, because the signature covers the host. Token-Saver
  detects them and tells you why they fail.
- **Gemini:** point your client's base URL at Token-Saver. Caching is automatic and best-effort, so savings
  are a ceiling, not a promise.
- **Note:** Gemini 4 Argon's price doubles on 2026-12-01, and 3.8/3.6 Flash on 2027-01-01. Update with
  `TOKEN_SAVER_PRICES` after those dates.

### 0.6.0 — Docker and Dev Container
- **Do:** nothing. New: `docker build -t token-saver .` and the Dev Container.
- **New option:** `--host` / `TOKEN_SAVER_HOST`. The default stays `127.0.0.1` (local only); the Docker
  image sets `0.0.0.0` inside the container.

### 0.5.0 — npm package and live CI proof
- **Do:** nothing. The CLI is now also compiled to `dist/`, so `npx token-saver …` works once the
  package is published, and all the `npm run …` scripts behave as before.
- **Optional:** add your API key as a repository secret to turn on the weekly *Live verify* workflow.

### 0.4.0 — Live verify
- **New:** `npm run verify -- --yes` proves caching on your own account, for a few cents.

### 0.3.0 — TTL and context strategies
- **New:** `npm run cache` (TTL and context advice) and `npm run demo:ttl`.

### 0.2.0 — OpenAI
- **New:** OpenAI routes (`/v1/responses`, `/v1/chat/completions`) through the same proxy; Codex
  (API key) and OpenAI SDK setup.

### 0.1.0 — First release
The stabilizer, the cache linter, the fan-out gate, the fleet report, experiments, the OpenCode
plugin and the CLI.
