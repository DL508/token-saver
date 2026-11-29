# 4. The strategies, and when each pays off

Token-Saver's job is to turn the wastes in [article 3](03-the-wastes-token-saver-finds.md) into actions with
honest break-even math. This article is the strategy reference.

Throughout: on current Claude and OpenAI models a **cache write costs 1.25× normal input**, a
**cache read costs 0.05–0.1×**, and a **1-hour Claude write costs 2×**. Output is unaffected by
caching.

## Stabilize the prefix

Keep the reusable part byte-identical across jobs by moving volatile content to the end. This is the
single highest-value move and has no quality cost — the model still sees the same information, just
in a different order. Always on in save mode.

## Gate the fan-out

When several siblings share a prefix, let one write it and have the rest read. Worth the most in
bursty fleets (CI review bots, multi-lane dispatch). The only cost is up to 20 seconds of added
latency on the siblings that wait; set `gateMaxWaitMs` lower if that matters.

## Choose the TTL deliberately

A longer TTL keeps a prefix warm across gaps, at the price of a more expensive first write.

> Switch a prefix to a **1-hour TTL** when `rewarms × (write5m − read) > (write1h − write5m)`.

In words: if a prefix is reused after more than 5 minutes but within an hour even once, the longer
TTL usually pays for itself, because each re-warm it removes (a 1.25× write) becomes a 0.05× read,
while the longer TTL only adds a one-time 0.75× to the first write. Anthropic only; OpenAI has a
single 30-minute TTL.

## Keep the prefix warm

When a 1-hour TTL is unavailable (OpenAI) or gaps exceed an hour, send a zero-output **pre-warm**
request each TTL to keep the entry alive: `buildPrewarm(request)` on Anthropic
(`max_tokens: 0`), or `prompt_cache_options.prewarm: true` on OpenAI. `keepWarmSchedule()` computes
the ping times. **Only do this for work you know is still coming** — a ping for a session that never
resumes is pure waste, which is why Token-Saver recommends the schedule but leaves the firing to you.

## Checkpoint and clear, instead of carrying context

Even cached, carrying `G` extra tokens of conversation costs `G × read` on every later turn. When
that overhead crosses a threshold and the context has grown several-fold, checkpoint the state to
disk and start a fresh, smaller context. Token-Saver flags the session; the clear itself is the agent's
job.

## Pick the cheapest model that still works (experiments)

The largest single saving in the Cloudflare case study came from model and effort choice, not code.
Token-Saver runs **session-level A/B tests**: it assigns one model/effort per whole session (never
per-request, which would break the cache), and judges each arm by whether authors acted on its
output, with a non-inferiority rule so a cheaper arm is only promoted if quality holds. See the
`experiment` module and `token-saver experiment`.

## What not to do

- **Do not route per request to the cheapest model.** The cache is pinned per model; switching
  models mid-session re-writes the whole prefix and usually costs more than it saves.
- **Do not compress earlier context by editing it.** Rewriting history changes the prefix and forces
  a fresh write of everything after the edit.
- **Do not trim a prefix below the minimum cacheable length** (512–4,096 tokens on Claude by model,
  1,024 on OpenAI GPT-5.6+); below it, caching silently does not happen.
