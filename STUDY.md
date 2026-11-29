# Study and proof of concept

This document records what Token-Saver was measured to do, how, and with what caveats. Every number here
is reproducible with the commands shown — none requires an API key, because all of it runs against
local imitations of the providers' documented cache rules, priced at published list rates.

**Read this honestly.** These are *modeled* results, not live invoices. They demonstrate the
mechanism and bound the opportunity; your real saving depends on how your tools already build their
prompts, which the setup guide helps you measure on your own traffic.

## 1. Prefix stabilization + fan-out gate (Anthropic)

`npm run demo` — 4 code reviews × 3 reviewers, Claude Sonnet 5.5, through a local service that
enforces Anthropic's cache rule (an entry is readable only once its writer starts streaming).

```
Without Token-Saver:  12 calls · 12 full-price cache writes ·  0 cheap cache reads · $0.4570
With Token-Saver:     12 calls ·  1 full-price cache writes · 11 cheap cache reads · $0.0594
→ 87% lower on these calls
```

The folder name and date sat inside the reusable prompt, so every job paid a fresh write. Token-Saver
moved them after the stable part and let one reviewer store the shared prefix first.

## 2. The same, for OpenAI GPT-5.6+

`npm run demo:openai` — the same workload on gpt-6.1-sol, against a local imitation of OpenAI's
GPT-5.6+ cache rules.

```
Without Token-Saver:  12 calls ·  0 calls read the cache ·  181k tokens written at 1.25× · $0.4570
With Token-Saver:     12 calls · 11 calls read the cache ·   15k tokens written at 1.25× · $0.0601
→ 87% lower on these calls
```

OpenAI's implicit caching writes through the user message, so no two jobs shared anything. Token-Saver
moved the per-job lines into the first user message and added an explicit breakpoint after the
shared instructions.

## 3. TTL: 1-hour vs 5-minute (Anthropic)

`npm run demo:ttl` — one 40k-token prefix reused every ~12 minutes for an hour.

```
5-minute TTL (default):  6 writes · 0 reads · $0.6121
1-hour TTL:              1 write  · 5 reads · $0.1321
→ 78% lower on this prefix

Token-Saver saw 5 TTL re-warms and recommends: use-1h-ttl (est. saving $0.4200)
```

Token-Saver's recommender, shown only the 5-minute ledger, independently reached the right call.

## 4. First-call strategy, priced across traffic rates

`npm run simulate` — a discrete-event model of 3 sibling reviewers sharing a 20k-token prefix,
priced from the list table. First-call prefix cost only.

| Model | Traffic | As-is | Stabilized | Stabilized + gate |
| --- | --- | --- | --- | --- |
| Sonnet 5.5 | a job/min | $150.00 | $6.99 | $6.30 |
| Sonnet 5.5 | a job/10 min | $150.00 | $93.11 | $34.84 |
| Opus 5.5 | a job/min | $300.00 | $13.99 | $12.60 |

Per 1,000 jobs. Stabilizing does the work in busy fleets; the gate does it in sparse ones.

## 5. Token-count accuracy

`npm run tokenizer:accuracy` — Token-Saver's estimator against a real BPE tokenizer (o200k_base), tuned on
one corpus and judged on a held-out corpus of styles it never saw.

| | chars ÷ 4 | Token-Saver heuristic |
| --- | --- | --- |
| Mean error, held-out | 30.6% | 6.0% |
| Worst sample, held-out | −66% (Japanese) | −13% (German) |

Since 0.8.0 the demo mocks count with this estimator, so the absolute dollars in sections 1–2 fell
by about 27% versus earlier releases. The demo prompts are English-heavy, which characters ÷ 4
overcounted. The savings percentages are unchanged.

## 6. Scale

After the 0.10.0 performance fix, `token-saver report` scales near-linearly on large ledgers. It was
quadratic before.

| Ledger size | report (0.9.0) | report (0.10.0) | full dashboard (0.10.0) |
| --- | --- | --- | --- |
| 5,000 calls | 85 ms | 34 ms | 135 ms |
| 20,000 calls | 1,144 ms | 76 ms | 282 ms |
| 100,000 calls | did not finish (killed after 61 s) | 225 ms | 858 ms |

Equivalence with the old logic is proven on 200 randomized ledgers in `test/report-equivalence.test.ts`.

## 7. Real-world anchor

The modeled demos echo a real session reported in *The Cache Is Load-Bearing*: an orchestrator plus
subagents served ~149M input tokens from cache versus <400k fresh (96% from cache), turning a run
that would have cost ~$450 at fresh-input prices into ~$68 — and, more importantly, one that could
finish instead of hitting a spend ceiling mid-task.

## How the proof is checked

- **169 automated tests**, with branch coverage of 94.6% across *all* source (proxy, plugin and CLI
  included) enforced in CI per file and per project, (`npm test`) cover pricing, prefix hashing and splitting, the linter, usage
  parsing, the fleet report, experiments, outcome quality, the fan-out gate, pre-warm, TTL
  classification and recommendation, context/compaction accounting, and the OpenAI adapter.
- The **proxy is tested end to end** against mock Anthropic and OpenAI services that implement the
  documented cache behaviour, including the readable-after-streaming rule.
- The **OpenCode plugin** is loaded through its real `Plugin.define` export and driven by a mocked
  v2 context.

## What has not been proven

A live run against a real Anthropic or OpenAI bill. This environment blocks outbound calls to the
providers, so every figure above is modeled. The setup guide's Step 7 is how you confirm the saving
on your own invoice. See [LIMITATIONS.md](LIMITATIONS.md) for the full list.
