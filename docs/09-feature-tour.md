# 9. Feature tour

Every Token-Saver feature in one place: what it does, the command to run it, real output, and where to
read more. The one-page picture below has the same groups; the
[interactive version](https://DL508.github.io/token-saver/assets/token-saver-overview.html) opens the
rendered page on your live site. (A `.html` link on github.com's file view only shows the source code —
it renders once it's served by GitHub Pages.)

![Token-Saver feature overview](assets/token-saver-overview.png)

New to tokens and caching? Read [01 — Tokens and caching](01-tokens-and-caching.md) first. To install
and connect your tool, follow the [setup guide](setup-guide.md).

---

## Save

### Prefix stabilizer
Many tools put a date, a folder path or a run ID inside the instructions they resend on every call.
That one changing line makes every prompt look new, so the provider charges a cache **write** each
time instead of a cheap **read**. In save mode Token-Saver moves those lines after the reusable part, and
the model still sees them.

```
npm run proxy          # save mode (npm run proxy:watch measures only)
```

Works on all four providers, each in its own way: an explicit breakpoint for Anthropic and Bedrock,
an explicit breakpoint after the shared head for OpenAI GPT-5.6+, and a stable head for Gemini's
implicit cache. → [the wastes](03-the-wastes-token-saver-finds.md#1-volatile-content-in-the-cached-prefix) ·
[providers compared](05-provider-differences.md)

### Fan-out gate
When an agent launches several sub-agents at once with the same instructions, they would all store
the same prefix at the same moment. The gate lets the first one go, and holds the rest (up to 20 s)
until it has started answering, so they read instead of write. On in save mode.

### TTL advice and keep-warm
Cache entries expire: 5 minutes or 1 hour on Claude, 30 minutes on recent OpenAI models. Token-Saver
labels every re-write of a shared prefix:
- **fan-out:** parallel calls collided;
- **warm-miss:** the entry should still have been alive, so a longer TTL won't help;
- **TTL re-warm:** the entry genuinely expired.

It recommends a longer TTL or keep-warm pings **only for genuine expiries**, with the break-even
math.

```
npm run cache
```

```
TTL — prefixes that expired between uses:
  P on claude-sonnet-5-5 (~40000 tok): 2 re-warms → switch this prefix to a 1-hour TTL (saves ~$0.1320)
```

→ [the strategies](04-strategies.md#choose-the-ttl-deliberately)

### Context checks
Even cached, a conversation that keeps growing costs more every turn. Token-Saver flags sessions where
carrying context, or compacting it too often, cost real money. → [the wastes](03-the-wastes-token-saver-finds.md#4-context-growth)

---

## See

### Fleet report
Per agent:
- cost per session;
- how many sessions start with a cache read (aim for 80%+);
- avoidable writes in dollars;
- parallel collisions;
- serial reads, rejected tools, and calls after the final tool.

Each problem comes with its fix.

```
npm run report                       # or open http://127.0.0.1:8787/token-saver/report while the proxy runs
```

### Dashboard
The same numbers, visual, in one offline HTML file. It's safe to share: no prompts, no scripts, no
network.

```
npm run dashboard                    # writes token-saver-dashboard.html
# live while the proxy runs:  http://127.0.0.1:8787/token-saver/dashboard
npm run demo:dashboard               # a sample week, no key needed
```

→ [the dashboard](08-dashboard.md), panel by panel

### Cache linter
32 rules across the four providers, each naming its fix. Run it on any saved request:

```
npx tsx src/cli.ts lint examples/v1-request.json
```

```
ERROR volatile-before-breakpoint @ system[0]
      Per-job content (date: "Today's date is 2026-10-19"; ...) sits inside the cached prefix ...
      fix: Token-Saver save mode moves it after the reusable part automatically (`npm run proxy`). ...
```

It exits with code 1 if anything is an error, so it works as a CI check.

---

## Count

### Token estimator
Token-Saver counts tokens to judge prompts before the provider answers, for example "is this prefix long
enough to be cached at all?". Its estimator is shaped like a real BPE tokenizer and needs no
dependencies. On text it was never tuned on, it's off by **6.0%**, against **30.6%** for the usual
"characters ÷ 4".

```
npm run tokens -- request.json
```

```
anthropic / claude-sonnet-5-5 — tokenizer: heuristic
  estimated input tokens: 3,398   (tools 59 · system 3,329 · messages 10)
  shared cacheable prefix: 3,388
  old chars÷4 estimate:   4,693
```

Reproduce the accuracy table with `npm run tokenizer:accuracy`. → [counting tokens](07-counting-tokens.md)

### Calibration and exact counts
Each provider tokenizes a little differently. Token-Saver learns a per-model correction from your own
cache reads, or from one free exact count:

```
npm run calibrate                                        # from your ledger (5+ cache reads per model)
npx tsx src/cli.ts tokens request.json --exact --save   # Anthropic or Gemini count endpoint
```

Both write `token-saver-calibration.json`, which Token-Saver loads automatically.

---

## Decide

### Experiments: pick the cheapest model that still works
The biggest saving is often a cheaper model or a lower effort setting, but only if quality holds.
Token-Saver tests that safely:
- **Session-level:** each whole session gets one model and effort level. Switching per request would
  break the cache.
- **Judged by real outcomes:** for example, how many review findings the author actually acted on in
  the next push.
- **Non-inferiority rule:** a cheaper arm is promoted only if its quality is provably within a margin
  you set.

**1. Describe the experiment** ([`examples/experiment/experiment.json`](../examples/experiment/experiment.json)):

```json
{
  "id": "review-effort-2026-10",
  "agent": "code-review",
  "control": "sonnet-high",
  "arms": [
    { "id": "sonnet-high", "model": "anthropic/claude-sonnet-5-5", "effort": "high" },
    { "id": "sonnet-medium", "model": "anthropic/claude-sonnet-5-5", "effort": "medium" }
  ],
  "qualityMetric": "actedOn",
  "nonInferiorityMargin": 0.1,
  "minSessionsPerArm": 50
}
```

| Field | Meaning |
| --- | --- |
| `control` | The arm you run today; others are compared against it |
| `arms[].effort` | Optional effort level; `weight` (optional) splits traffic unevenly |
| `qualityMetric` | Which outcome metric must not get worse (higher is better) |
| `nonInferiorityMargin` | `0.1` = a cheaper arm may be at most 10% worse |
| `minSessionsPerArm` | No decision before this many sessions per arm |

**2. Run it.** Your orchestrator assigns each session an arm with `assignArm(experiment, sessionKey)`
from the library, which is deterministic and sticky. Or the OpenCode plugin does it via its
`experiments` option.

**3. Score each session's outcome.** For code review, "acted on" means the author's next push
changed lines near a finding:

```
npx tsx src/cli.ts acted-on examples/experiment/findings.json examples/experiment/next-push.diff
```

```
{
  "findings": 3,
  "actedOn": 2,
  "rate": 0.6666666666666666,
  "baselineRate": 0,
  "lift": 0.6666666666666666
}
```

Two of the three findings had lines changed nearby in the next push. `baselineRate` is how often edits
land near a random line (here 0), so `lift` is the real signal.

Write one line per session to an outcomes file:
`{"sessionKey":"mr-1001","arm":"sonnet-medium","costUSD":0.25,"metrics":{"actedOn":2}}`.

**4. Analyze:**

```
npx tsx src/cli.ts experiment examples/experiment/experiment.json examples/experiment/outcomes.jsonl
```

```
Experiment review-effort-2026-10 on code-review (quality = actedOn, margin 10%)
  sonnet-high [control]: n=111, cost $0.421, actedOn 1.586, quality/$ 3.77
  sonnet-medium: n=129, cost $0.244, actedOn 1.434, quality/$ 5.87
      cost -41.9% [-44.4%, -39.2%] · quality -9.6% [-24.5%, +8.9%]
      → CONTINUE: intervals still overlap the margin
```

**Reading that result:** medium effort is clearly about 42% cheaper, but with this many sessions the
quality range (−24.5% to +8.9%) still overlaps the 10% margin. So Token-Saver won't promote it yet; that's
the rule protecting you. More sessions narrow the range until it says **PROMOTE** or **REJECT**.

### Live verify
Two real requests on your own key prove caching works on your account, for a few cents:

```
npm run verify -- --yes
```

It prints `PASS` with the cached-token count, or `FAIL` with the likely reason. The *Live verify*
GitHub workflow runs the same check weekly once you add your key as a repository secret.

---

## Runs as

| Form | How | Notes |
| --- | --- | --- |
| **Local proxy** | `npm run proxy` | Works with any tool that accepts a base URL; binds to `127.0.0.1` |
| **OpenCode plugin** | entry in `opencode.jsonc` | [config](../examples/harness-configs/opencode.jsonc) |
| **CLI** | `npx tsx src/cli.ts <command>`, or `token-saver <command>` once installed | `report`, `cache`, `dashboard`, `lint`, `tokens`, `calibrate`, `experiment`, `verify`, `proxy` |
| **Docker** | `docker run --rm -p 127.0.0.1:8787:8787 -v token-saver-data:/data token-saver` | No runtime dependencies; ledger in a volume |
| **Dev Container** | open the repo in VS Code / Codespaces | Installs everything, forwards 8787 |
| **npm package** | `npx token-saver verify --yes` | Zero runtime dependencies (once published) |

## Providers

| Provider | Endpoint Token-Saver understands | Note |
| --- | --- | --- |
| Anthropic | `/v1/messages` | Claude Code, API |
| OpenAI | `/v1/responses`, `/v1/chat/completions` | Codex with an API key, SDKs |
| Google Gemini | `…:generateContent`, `…:streamGenerateContent` | Implicit, best-effort cache |
| Amazon Bedrock | `/model/{id}/converse`, `/converse-stream` | **Bedrock API key only**; SigV4 can't be proxied |

→ [providers compared](05-provider-differences.md) · [limitations](../LIMITATIONS.md)

## Regenerating the overview image

```
npm run docs:overview      # rewrites docs/assets/token-saver-overview.html from the current release
```

The PNG is a full-page screenshot of that file at 1280 px wide (light theme); any headless browser
can produce it.
