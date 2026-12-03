# 8. The dashboard, and how to read it

![Token-Saver dashboard](assets/dashboard.png)

*Sample week, synthetic data: 3 agents on Claude, OpenAI and Gemini, before and after save mode.
[Open the sample](https://DL508.github.io/token-saver/assets/sample-dashboard.html) · [dark theme](assets/dashboard-dark.png)*

## Getting one

```sh
npm run dashboard                    # writes token-saver-dashboard.html from token-saver-ledger.jsonl
npx token-saver dashboard ledger.jsonl --out week.html --final-tool post_review
# or, while the proxy runs, open the live view (refreshes every 15 s):
#   http://127.0.0.1:8787/token-saver/dashboard          (JSON: /token-saver/dashboard.json)
npm run demo:dashboard               # the sample above, no API key
```

The dashboard is **one self-contained HTML file**:
- **Works offline:** no external fonts, scripts or network.
- **No JavaScript:** the charts are drawn as inline SVG.
- **Locked down:** it ships with a Content-Security-Policy that forbids every script and every network
  request.
- **Safe to share:** the ledger holds hashes, token counts and timings, never prompts, code or keys.

## Reading it, top to bottom

**The five numbers.**
- **Spend** and **per session** are what you paid, at list prices.
- **Saved by cache reads** is what the tokens served from cache *would* have cost at the normal input
  price, minus what they did cost. It's the value of caching you already have.
- **Avoidable spend found** is the money the fixes below would recover.
- **Sessions start with a cache read** is the single best health signal. Aim for 80% or more.

**Spend over time.** Stacked by component: cache writes, cache reads, uncached input, and output.
A healthy fleet's bars are mostly *green and purple* (reads and output); *orange* (writes) dominates
when prefixes keep changing. In the sample, orange collapses on Oct 15, the day save mode was
switched on.

**Sessions starting with a cache read.** If this sits low, every session is paying to re-store a
prompt it should have read. The dashed line marks 80%.

**Avoidable spend by cause.** Every cache write is classified exactly **once**, so the bars never
double-count:

| Cause | What happened | What fixes it |
| --- | --- | --- |
| Parallel calls each wrote the same prefix | Siblings started together before any could read | Save mode's fan-out gate |
| Prefix expired between uses (TTL re-warm) | The gap exceeded the cache's lifetime | A 1-hour TTL, or keep-warm pings |
| Missed an entry that should have been warm | The gap was *within* the lifetime, yet it missed | Check cache keys, workspace/routing, eviction; **a longer TTL won't help** |
| Calls after the session's final tool | The agent kept going after finishing | Stop when the final tool returns (`--final-tool`) |
| Carrying an ever-growing context | Re-reading a ballooning conversation every turn | Checkpoint and start smaller |
| Frequent compactions | Each one re-warms the prefix | Compact less; keep instructions stable |

A call that *reads* the shared prefix and writes only the new conversation tail is normal caching;
it isn't counted as waste.

**What to do next.** Actions ranked by dollars at stake, with trivial items (under 5 cents) dropped.

**Spend by model / Cache problems seen / Agents.** Where the money goes, which lint rules fire most,
and per-agent health: first-call reads below 80% are flagged.

## Scale

The dashboard and `token-saver report` stay fast on large ledgers: 100,000 calls build and render in
under a second.
