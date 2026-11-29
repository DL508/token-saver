# 3. The wastes Token-Saver finds

Token-Saver classifies wasted spend into a handful of named leaks. Each appears in `token-saver report` or
`token-saver cache` with the dollars it cost and the action that fixes it. This article is the field guide.

## 1. Volatile content in the cached prefix

**What it is.** A date, folder path, working directory, git SHA, UUID, or run ID sits *before* your
cache breakpoint. Because the cache match is byte-exact, that one changing value makes every job's
prefix different, so every job pays a full cache write and never gets a read.

**How it shows up.** Lint rule `volatile-before-breakpoint` (Anthropic) or
`oa-volatile-in-shared-prefix` (OpenAI); a report where first-call cache reads are near 0% and
distinct first prefixes is high.

**The fix.** Move the changing lines *after* the stable part. Token-Saver's save mode does this
automatically; you can also mark the boundary yourself with `<!-- token-saver:stable-end -->`.

## 2. Fan-out collisions

**What it is.** Several sibling requests that share a prefix start at the same instant. A cache entry
is not readable until the request that wrote it begins streaming, so all the siblings write the same
prefix at once instead of one writing and the rest reading.

**How it shows up.** Report line `N parallel siblings each wrote the same prefix`.

**The fix.** Token-Saver's fan-out gate lets the first sibling through and holds the rest (up to 20s) until
it starts streaming. Turn it on with save mode.

## 3. TTL re-warms (and warm-misses)

**What it is.** A prefix reused after its cache entry has expired. The gap since its last use
exceeded the TTL, so the entry was dropped and the reuse pays a fresh write — "one of the few places
the bill visibly jumps."

**How it shows up.** `token-saver cache` classifies it as `ttl-rewarm` and reports the dollars.

**Don't confuse it with a warm-miss.** If the gap was *shorter* than the TTL, the entry should still
have been alive, so a longer TTL won't help. Token-Saver labels these `warm-miss`. The usual causes are a
different cache key, a different workspace or routing, or eviction.

**The fix.** Switch the prefix to a 1-hour TTL (Anthropic), or keep it warm with pre-warm pings. See
[strategies](04-strategies.md) for the break-even math.

## 4. Context growth

**What it is.** A session carries an ever-growing conversation. Even cached, reading more tokens
every turn costs more every turn.

**How it shows up.** `token-saver cache` flags the session with the dollars the growth cost in cache reads.

**The fix.** Checkpoint state to disk and rehydrate a smaller context, rather than carrying the whole
conversation forward.

## 5. Compaction churn

**What it is.** A session compacts (summarizes and replaces earlier context) so often that each
compaction resets the prefix and forces a re-warm, and the re-warms outweigh the saving.

**How it shows up.** `token-saver cache` reports the compaction count and re-warm cost.

**The fix.** Compact less often, and keep the reusable instructions stable so only the tail is
rebuilt.

## 6. Call hygiene

Smaller, per-call leaks the report surfaces:

- **Serial reads** — a call that read exactly one file; many of these mean the agent should read in
  parallel or be given shared context up front.
- **Rejected tools** — tool calls the harness refused; remove those tools from that agent.
- **Trailing calls** — calls made after the agent's final action (e.g. after posting a review);
  stop the session when the final tool returns.
- **Truncations** — responses that hit the output-token ceiling; raise the limit or the retry policy.

## Reading priority

Attack them in rough order of size: volatile-in-prefix and TTL re-warms are usually the biggest,
fan-out matters most in bursty fleets, context growth matters most in very long sessions, and call
hygiene is a steady trickle. Always confirm against your real provider bill — Token-Saver prices from list
rates and estimates token counts for its thresholds.
