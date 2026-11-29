# 5. Anthropic vs OpenAI caching

Token-Saver supports both providers, but their caches work differently. This table is the reference; the
rows that bite are marked.

| Behaviour | Anthropic (Claude 5.5 family) | OpenAI GPT-5.6+ | OpenAI pre-5.6 |
| --- | --- | --- | --- |
| Cache write price | 1.25× input (5m), 2× (1h) | 1.25× input | no write charge |
| Cache read price | 0.05× on Opus/Sonnet 5.5 | 0.1× (0.05× on gpt-6.1-sol) | model-dependent |
| ⚠ How the breakpoint is set | `cache_control` on any block, up to 4 | implicit at the latest message, or explicit `prompt_cache_breakpoint` on a text block; `instructions` cannot hold one | implicit only |
| ⚠ Minimum cacheable prefix | 512–4,096 tokens by model | 1,024 visible tokens | varies |
| ⚠ TTL | 5m or 1h, your choice | single 30m | ~5–10m, or 24h extended |
| Where the cache lives | per workspace | per machine, routed by prefix hash; >~15 req/min can overflow | same, `prompt_cache_key` aids routing |
| ⚠ Usage fields | `input_tokens` excludes cached; separate write/read fields | `input_tokens` **includes** cached + written tokens | `cached_tokens` only |
| Changing effort mid-session | invalidates message caches | can rewrite hidden instructions; `configuration_update` avoids it on GPT-6 | — |
| Zero-output pre-warm | `max_tokens: 0` | `prompt_cache_options.prewarm: true` | — |

## Gemini and Amazon Bedrock

| Behaviour | Google Gemini (generateContent) | Amazon Bedrock (Converse) |
| --- | --- | --- |
| Cache type | Implicit only on current models; best-effort, no guarantee | Explicit `cachePoint` blocks (Claude); implicit on some models (Nova) |
| Write price | none | 1.25× input (5m), 2× (1h) on Claude |
| Read price | 10% of input ("context caching" rate) | Claude: same multipliers as Anthropic's API |
| ⚠ Minimum prefix | 4,096 tokens (Gemini 4 Argon, 3.x); 2,048 (2.5) | Per model, cumulative; **Opus 4.7 is 4,096 on Bedrock** vs 2,048 on Anthropic's API |
| TTL | not exposed | 5m default, `"ttl": "1h"` on newer Claude |
| Checkpoints | none to place | max 4; longer TTLs first; order tools → system → messages |
| ⚠ Usage fields | `promptTokenCount` **includes** `cachedContentTokenCount`; thinking billed as output | `inputTokens` **excludes** cache; total = input + read + write |
| Explicit cache objects | `cachedContent` on 3.x / 2.5 only — **not on Gemini 4 Argon onward** | n/a |
| ⚠ Auth through a proxy | API key passes through | **Only Bedrock API keys (Bearer).** SigV4 signs host + body, so it cannot be proxied |

What Token-Saver does on each:

- **Gemini.** It keeps `systemInstruction` byte-identical by moving per-job lines into the first user
  turn, and flags heads below the 4,096-token minimum. There is no breakpoint to place, because
  caching is implicit.
- **Bedrock.** On Claude it inserts the missing `cachePoint` after the stable system text. It moves
  per-job text after the checkpoint, keeps any existing TTL, and never exceeds 4 checkpoints. It never
  adds a checkpoint on a non-Claude model, and never touches a SigV4-signed body.

## The two traps for a cross-provider tool

1. **"Input tokens" means opposite things.** Anthropic's and Bedrock's exclude cached tokens; OpenAI's
   and Gemini's include them. A single cost formula used for all four would double-count half of
   them. Token-Saver normalizes every provider to the same internal shape.
2. **Removing a tool for some requests breaks the cache.** OpenAI's guidance is to keep the tool list
   stable and disable tools with `tool_choice` or `allowed_tools`, not by removing them. Token-Saver's lint
   treats a changed tool array as a prefix break.

## What this means in practice

- The **1-hour TTL recommendation is Anthropic-only.** On OpenAI, the equivalent is keep-warm.
- The **explicit-breakpoint-after-the-head** fix matters more on OpenAI GPT-5.6+, because implicit
  caching alone writes through the latest user message and never makes the shared head reusable.
- **ChatGPT subscriptions** (the chat app, and Codex signed in with ChatGPT) are flat-fee and cannot
  be routed through Token-Saver; only pay-per-token API usage benefits.

Sources: the [Claude](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) and
[OpenAI](https://developers.openai.com/api/docs/guides/prompt-caching) prompt-caching guides.
