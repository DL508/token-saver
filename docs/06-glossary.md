# 6. Glossary

**Token** — the unit models bill by, ~4 characters of English. You pay separately for input and
output tokens.

**Prefix** — the unchanged beginning of a prompt. Caching reuses a prefix only while the bytes match
exactly from the start.

**Cache write** — storing a prefix the first time. Costs 1.25× normal input (2× for a 1-hour Claude
entry).

**Cache read** — reusing a stored prefix. Costs 0.05–0.1× normal input.

**Breakpoint** — the marker that says "cache up to here." Set with `cache_control` on Claude, or
`prompt_cache_breakpoint` / an implicit boundary on OpenAI.

**TTL (time-to-live)** — how long a cache entry stays warm, refreshed on each use. 5m or 1h on
Claude; 30m on recent OpenAI models.

**Re-warm** — re-writing a prefix because its entry expired between uses. A cost Token-Saver labels
`ttl-rewarm`.

**Warm-miss** — re-writing a prefix whose entry should still have been alive (the gap was within the
TTL). A longer TTL cannot fix it; look at cache keys, routing, or eviction.

**Fan-out** — dispatching several sibling requests at once (e.g. multiple reviewers). They can
collide on the cache if they all start before any has written the shared prefix.

**Stabilize** — move volatile content (dates, paths, IDs) after the stable content so the prefix is
byte-identical across jobs.

**Keep-warm / pre-warm** — a zero-output request that stores or refreshes a prefix before (or
between) real requests.

**Compaction** — summarizing and replacing earlier conversation to shrink the context. Resets the
prefix, so the next request re-warms.

**Session** — one run of one agent. Token-Saver assigns a model/effort per session, never per request, so
the cache survives.

**Ledger** — Token-Saver's record file (`token-saver-ledger.jsonl`). Holds hashes, token counts, model names,
timings, and rule IDs — never prompts, code, or keys.

**Watch mode / save mode** — watch measures and changes nothing; save stabilizes prompts and gates
fan-out. Always measure a "before" in watch mode first.

**Acted-on rate** — Token-Saver's outcome-quality signal: a review finding counts as acted on if the
author's next push changed nearby lines, measured against a coincidence baseline.
