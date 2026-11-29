# 2. Why agent systems are "cache-shaped"

*Adapted from the architecture argument in "The Cache Is Load-Bearing" (Culliton, 2026).*

A single chat turn does not stress the cache. Agent systems do, and in a specific way that makes
caching structural rather than optional.

## The shape of the spend

In one documented multi-agent session — an orchestrator plus many short-lived subagents, about three
hours, around $68 — roughly **149 million input tokens were served from cache and fewer than 400
thousand were fresh**: about 390 cached tokens for every full-price one, 96% from cache. At list
prices, those cached reads cost about $31; billed as fresh input they would have been about $414.
The session would have been a ~$450 run, and would likely have hit a spend ceiling and stopped
mid-task long before finishing.

## Why agents produce that shape

Three properties, all common to agent architectures:

1. **A long-lived orchestrator resends a large, stable prefix every turn.** The rules, the operating
   contract, the tool definitions, the accumulated state — mostly unchanged from one request to the
   next. Written to cache once, read back on every later turn instead of re-billed as fresh input.
2. **Many subagents share a big, mostly-fixed preamble.** Each lane is dispatched with the same lane
   contract, the same project conventions, the same domain brief. Spawn dozens of lanes and that
   shared preamble is read dozens of times. Uncached, every spawn pays full price for context it
   shares with its siblings. Cached, the shared part is paid once.
3. **The work is long-horizon.** The same prefix is not paid twice or ten times but on the order of
   hundreds of times before the task completes. Caching turns that multiplier into a near-constant.

## What a system must do to earn the cache rate

A high cache rate is a property you actively protect, not a default you receive:

- **Keep the prefix stable.** Stable content first and byte-identical; anything volatile last.
- **Treat context as disposable, disk as the memory.** Even cached, a bloated context costs more
  every turn, so durable state lives in checkpoints a fresh session can reload, not in an
  ever-growing conversation.
- **Clear only after a checkpoint.** If context is disposable, clearing must never lose work: a
  clear is gated on a durable checkpoint already being written.
- **Pace work inside the TTL.** The cache stays warm on a timer; work that stalls past it re-pays to
  warm the prefix again — one of the few places the bill visibly jumps.

Token-Saver automates or measures the first, second, and fourth of these. The third — never clear without
a checkpoint — is the agent's own crash-safety and is out of Token-Saver's reach, because a proxy sees the
wire, not the agent's disk. See [strategies](04-strategies.md) for how Token-Saver acts on the rest.
