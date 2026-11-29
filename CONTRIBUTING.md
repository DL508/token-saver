# Contributing to Token-Saver

Thanks for considering a contribution. Token-Saver is small, typed, and test-first; the bar is "it is
measured, not asserted."

## Setup

```sh
npm install
npm run doctor     # checks your environment
npm test           # 169 tests, no API key needed
npm run typecheck  # strict TypeScript, must be clean
npm run coverage   # coverage gate: ≥85% branch per file, ≥90% branch / 100% functions overall
npm run docs:check # every Markdown link, image and #anchor resolves
```

Requires Node.js 22+.

## Ground rules

- **No network in tests.** Everything is tested against the local mocks in `examples/`, which encode
  the providers' documented cache rules. If you add a provider, add its mock.
- **Prices and token counts are data, not magic numbers.** Pricing lives in `src/core/pricing.ts`
  with a dated source comment; override via the `TOKEN_SAVER_PRICES` env var. Cost comes from API usage
  fields, never from estimates.
- **Privacy is non-negotiable.** The ledger stores hashes, counts, timings, and rule IDs — never
  prompts, code, or keys. A change that would log prompt text will be rejected.
- **New behaviour needs a test and, where it saves money, a priced demo** that a reader can run
  without an account.
- **Keep it honest.** If something is modeled rather than measured live, say so in the docs.

## Where help is most wanted

See the "Wanted contributions" section of [LIMITATIONS.md](LIMITATIONS.md):

- a live-API integration harness (behind an opt-in flag and a real key);
- provider adapters beyond Anthropic and OpenAI (Gemini, Bedrock);
- a safe keep-warm runner with a spend guard;
- exact token counting for OpenAI and Bedrock.

## Pull requests

1. Branch from `main`.
2. `npm test`, `npm run typecheck` and `npm run coverage` must pass. A new branch without a test will
   usually trip the coverage gate; that is intentional.
3. Update `CHANGELOG.md` under a new "Unreleased" heading. If behaviour or numbers change for users,
   add a line to `docs/10-upgrading.md`. If a figure on the overview changes, update
   `examples/overview.ts` and run `npm run docs:overview`.
4. Describe what you measured, not just what you changed.

## Reporting issues

Use the issue templates. For anything cost-related, include the relevant `token-saver report` or
`token-saver cache` output (it contains no sensitive data) and your model and provider.
