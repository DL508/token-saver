# Setup guide (no coding needed)

From zero to a measured saving on your own AI coding work. About 45 minutes.

- **Part A (Steps 1–4)** is free: it needs no account and makes no paid calls.
- **Part B** connects your tool. Billing starts here.
- **Part C** measures your spend, switches on saving, and proves the result on your bill.
- **Part D** is optional: token counting, calibration, Docker and experiments.

Text in grey boxes is something you type into a terminal, then press Enter. Every "You should
see" block is real output from the current release.

![Everything Token-Saver does, on one page](assets/token-saver-overview.png)

---

## Part A — Get it running (free)

### Step 1 — Install Node.js

Download the **LTS** version (22 or newer) from [nodejs.org](https://nodejs.org) and run the
installer. Then open a **new** terminal (Terminal on Mac or Linux, PowerShell on Windows) and check:

```
node --version
```

You should see `v22` or higher. If you see `command not found`, close the terminal and open a new
one; if that fails, restart the computer.

> **Prefer Docker?** Skip to [Option: run with Docker](#option-run-with-docker). You still need
> this guide's Part B to point your tool at Token-Saver.

### Step 2 — Get Token-Saver

Pick **one**:

| Way | Command | Best for |
| --- | --- | --- |
| Download the zip | unzip `token-saver.zip`, then open a terminal in the `token-saver` folder | No git needed |
| Clone from GitHub | `git clone https://github.com/DL508/token-saver.git && cd token-saver` | Following updates |

> **Publishing your own copy to GitHub?** See `START-HERE.md` in the download, or run
> `npm run github:setup -- <your-github-name>` after pushing.
| No install at all | `npx token-saver <command>` | Just `verify`, `tokens` or `dashboard` (once published to npm) |

To **open a terminal in the folder**:
- **Mac:** type `cd `, drag the folder into the window, press Enter.
- **Windows:** click the folder's address bar, type `powershell`, press Enter.

Check you're in the right place:

```
npm pkg get name
```

You should see `"token-saver"`.

### Step 3 — Install and self-test

```
npm install
npm run doctor
npm test
```

**You should see** green ticks for Node.js and dependencies. Lines starting with `·` are just
information: they tell you which keys aren't set yet, which is fine for now.

```
  ✓ Node.js 22.22.2
  ✓ Dependencies installed
  ✓ OpenCode plugin library present (needed only for OpenCode)
  · ANTHROPIC_API_KEY is not set in this terminal (needed only in the window where you run your coding tool)
  ...
  · Token-Saver proxy is not running on port 8787 (start it with: npm run proxy)
```

The tests end with:

```
# tests 169
# pass 169
# fail 0
```

### Step 4 — See it work, free

Each demo runs against a local imitation of a provider's real caching rules, priced at list
rates. No key is needed and nothing is billed.

```
npm run demo              # Claude: 87% cheaper
npm run demo:openai       # OpenAI GPT-5.6+: 87% cheaper
npm run demo:ttl          # 1-hour vs 5-minute cache TTL: 78% cheaper
npm run demo:providers    # Gemini 81%, Bedrock 84% cheaper
npm run demo:dashboard    # a sample week, as a dashboard
```

The last one writes `token-saver-sample-dashboard.html`; open it in any browser. **You should see:**

```
Sample fleet: 4036 calls, 854 sessions, 7 daily buckets
  spend 78.73 USD · saved by cache 230.15 USD · avoidable 13.92 USD
  2026-10-12  first-call cache reads   4%  spend $15.51
  ...
  2026-10-15  first-call cache reads  98%  spend $8.34
```

That jump on day 4 is save mode being switched on. Your real numbers depend on how your tool
already builds its prompts, which Part C measures.

---

## Part B — Connect your AI tool (billing starts here)

**5a. Start Token-Saver in watch mode.** Watch mode measures and changes nothing, which gives you a fair
"before". Leave this window open while you work:

```
npm run proxy:watch
```

**5b. Point your tool at Token-Saver** in a second terminal. Copy-paste configs for each are in
[`examples/harness-configs/`](../examples/harness-configs/README.md).

| Your tool | What to set |
| --- | --- |
| **Claude Code** | `ANTHROPIC_BASE_URL=http://127.0.0.1:8787` and your `ANTHROPIC_API_KEY`, then run `claude` |
| **Codex CLI** (API key) | in `~/.codex/config.toml`: a `token-saver` provider with `base_url = "http://127.0.0.1:8787/v1"`, `wire_api = "responses"`, `env_key = "OPENAI_API_KEY"`, and `model_provider = "token-saver"` |
| **OpenAI SDK tools** | `OPENAI_BASE_URL=http://127.0.0.1:8787/v1` and your `OPENAI_API_KEY` |
| **OpenCode** (Claude models) | the plugin entry in `opencode.jsonc` ([config](../examples/harness-configs/opencode.jsonc)) |
| **Gemini** | your client's Gemini base URL `http://127.0.0.1:8787`; your API key passes through |
| **Amazon Bedrock** | a **Bedrock API key** (`AWS_BEARER_TOKEN_BEDROCK`) and endpoint `http://127.0.0.1:8787` |

Setting variables in the second terminal:

- **Mac/Linux:** `export ANTHROPIC_BASE_URL=http://127.0.0.1:8787`
- **Windows PowerShell:** `$env:ANTHROPIC_BASE_URL="http://127.0.0.1:8787"`

> **Not supported:** flat-fee subscriptions (ChatGPT, Claude Pro/Max) gain nothing from token
> savings, and that traffic can't be routed through Token-Saver. Bedrock with **SigV4** (access-key)
> signing can't pass through *any* proxy, because the signature covers the host; use a Bedrock API
> key instead. See [provider differences](05-provider-differences.md).

**5c. Check it's connected.** Give your tool a small task, then open
`http://127.0.0.1:8787/token-saver/report` in a browser. A line starting with `■` means calls are flowing
through Token-Saver.

---

## Part C — Measure, save, prove

### Step 6 — See where the money goes

After 15–30 minutes of normal work, open the **dashboard**:

- **Live, while the proxy runs:** `http://127.0.0.1:8787/token-saver/dashboard` (refreshes every 15 s).
- **As a file you can keep or share:** `npm run dashboard`, which writes `token-saver-dashboard.html`.

Or read the same numbers as text:

```
npm run report     # per-agent cost, cache-read rate, and each problem with its fix
npm run cache      # TTL and context advice
```

The number to watch is **"sessions start with a cache read"**: aim for 80% or more. What every
panel means, and what to do about it: [the dashboard](08-dashboard.md) ·
[the wastes](03-the-wastes-token-saver-finds.md).

### Step 7 — Switch on saving and compare

```
# in the proxy window, stop it:  Ctrl + C
npm run save-baseline        # keeps your "before" numbers
npm run proxy                # save mode: stabilize prompts, gate parallel calls
```

Do a similar amount of similar work, then compare:

```
npm run report:before
npm run report
```

You're saving if cost per session falls, first-call cache reads rise, and the dashboard's
"avoidable spend" shrinks. If answers ever seem worse, go back to `npm run proxy:watch`.

### Step 8 — Prove it on your bill

Everything so far is priced at list rates. To confirm caching on *your* account, run two real
requests (a few cents):

```
npm run verify -- --yes
```

You'll see `PASS` with the cached-token count, or `FAIL` with the likely reason. Also check your
provider's own usage page over a few days.

---

## Part D — Go further (optional)

### Count tokens properly

Token-Saver's estimator is about 5× more accurate than "characters ÷ 4". To check a request:

```
npm run tokens -- request.json
```

```
anthropic / claude-sonnet-5-5 — tokenizer: heuristic
  estimated input tokens: 3,398   (tools 59 · system 3,329 · messages 10)
  shared cacheable prefix: 3,388
  old chars÷4 estimate:   4,693
```

Claude and Gemini tokenize differently from the estimator's reference, so calibrate once per
model:

```
npm run calibrate                                   # learns from your ledger (needs 5+ cache reads per model)
npx token-saver tokens request.json --exact --save   # or: one free exact count (Anthropic, Gemini)
```

Background: [counting tokens](07-counting-tokens.md).

### Option: run with Docker

```
docker build -t token-saver .
docker run --rm -p 127.0.0.1:8787:8787 -v token-saver-data:/data token-saver
```

That's the proxy in save mode on `127.0.0.1:8787`, with your ledger kept in the `token-saver-data`
volume. Then do Part B as above. Any other command works the same way, for example
`docker run --rm -e ANTHROPIC_API_KEY=… token-saver verify --yes`.

### Option: Dev Container

Open the repo in VS Code with the Dev Containers extension, or in GitHub Codespaces. It installs
everything and forwards port 8787 for you.

### Pick a cheaper model safely

Token-Saver can A/B two models (or effort levels) per session and keep the cheaper one only if your
outcomes hold. See the `experiment` section of the [feature tour](09-feature-tour.md#experiments-pick-the-cheapest-model-that-still-works) and
[the strategies](04-strategies.md#pick-the-cheapest-model-that-still-works-experiments).

---

## Everyday use

- **Each session:** start `npm run proxy` first, then your tool. If your tool's base URL points at
  Token-Saver while Token-Saver is off, the tool will show a connection error.
- **Turn Token-Saver off:** open a fresh terminal (or `unset ANTHROPIC_BASE_URL`; on Windows
  `Remove-Item Env:ANTHROPIC_BASE_URL`), or remove the plugin entry from `opencode.jsonc`.
- **Clear your data:** delete `token-saver-ledger.jsonl` and `token-saver-ledger-before.jsonl`.
- **Update:** pull or re-download, then run `npm install && npm test`. What changed between
  versions: [upgrading](10-upgrading.md).

## Troubleshooting

| What you see | Fix |
| --- | --- |
| `npm test` ends with `fail` above 0 | Run `npm install` again; check `node --version` is 22+ |
| `EADDRINUSE` when starting Token-Saver | Another Token-Saver is running: close it, or run `npm run proxy -- --port 8788` and use port 8788 |
| Your tool shows `ECONNREFUSED` / connection error | Token-Saver isn't running, or the base URL points at the wrong port |
| `401` / `authentication_error` | The API key is wrong or out of credit; Token-Saver passes keys through unchanged |
| Report or dashboard says "No calls recorded yet" | The tool isn't going through Token-Saver: check its base URL in the window you started it from |
| `token-saver: skipped N malformed lines` | A ledger line was hand-edited or cut off; Token-Saver ignored it and carried on |
| Bedrock calls fail through Token-Saver | You're using SigV4 credentials; switch to a Bedrock API key |
| Windows: `running scripts is disabled` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or type `npm.cmd` instead of `npm` |
| Docker: tool can't connect | Publish the port as `-p 127.0.0.1:8787:8787`; inside the image Token-Saver listens on `0.0.0.0` |

Still stuck? `npm run doctor` checks most of these for you.
