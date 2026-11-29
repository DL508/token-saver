# 1. Tokens, prices, and the prompt cache

*A plain-language primer. If you have never thought about tokens before, start here.*

## What a token is

Large language models read and write **tokens**, not characters or words. A token is a chunk of
text — very roughly four characters of English, or about three-quarters of a word. "Caching" is
two tokens; a paragraph is a few hundred. You are billed by the token, separately for what you send
and what you get back.

- **Input tokens** — everything you send the model on a request: your instructions, the tool
  definitions, the files you paste, and the whole conversation so far.
- **Output tokens** — what the model generates in reply. Output is several times more expensive than
  input on every major model.

The surprising part for newcomers: in a long agent session, you re-send the input on *every* turn.
Turn 50 resends the instructions, the tools, and the 49 turns before it. Without caching, you pay
full input price for all of it, every time.

## What prompt caching is

The provider can remember the beginning of a prompt it has already processed. If your next request
starts with the **exact same bytes**, it reuses that saved work instead of reprocessing it, and
charges you a fraction of the price for the reused part.

Three terms you will see throughout Token-Saver:

- **Prefix** — the unchanged beginning of a prompt. Caching is a prefix match: the provider walks
  from the start and reuses as far as the bytes are identical. The first byte that differs ends the
  reuse; everything after it is processed fresh.
- **Cache write** — the first time a prefix is stored. It costs *more* than normal input (1.25× on
  current Claude and OpenAI models), because storing it is extra work.
- **Cache read** — reusing a stored prefix on a later request. It costs a small fraction of normal
  input: about 10% on most models, 5% on the newest Claude and OpenAI tiers.

## The arithmetic that makes caching matter

Put rough numbers on it. Say a prefix is "1 unit" of normal input cost.

| | Cost |
| --- | --- |
| Process it fresh, twice | 2.0 units |
| Write once (1.25), read once (0.1) | 1.35 units |
| Write once, read nine times | 1.25 + 0.9 = 2.15 units — versus 10 units fresh |

Over hundreds of reuses, caching turns a cost that grows with every turn into a near-constant. This
is why, in a long agent run, the cache is not a nice-to-have — it is what makes the run affordable.

## The catch: it is exact, and it expires

Two facts cause almost every wasted dollar Token-Saver finds:

1. **The match is byte-exact.** Put a date, a folder path, or a run ID near the start of your prompt
   and it changes every job, so no two jobs share a prefix and every one pays a full write. Keep the
   changing parts *after* the stable parts. (See [article 3](03-the-wastes-token-saver-finds.md).)
2. **Cache entries expire.** A stored prefix stays warm for a time-to-live (TTL) — 5 minutes or
   1 hour on Claude, 30 minutes on recent OpenAI models — refreshed each time it is used. Reuse it
   after it expires and you pay a fresh write again. (See [article 4](04-strategies.md).)

## Where to go next

- [Why agent systems are "cache-shaped"](02-why-agents-are-cache-shaped.md) — why this matters far
  more for agents than for a single chat.
- [The wastes Token-Saver finds](03-the-wastes-token-saver-finds.md) — the specific leaks and how to read them.
- [Glossary](06-glossary.md) — every term in one place.
