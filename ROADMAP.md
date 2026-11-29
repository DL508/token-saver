# Roadmap

Token-Saver is pre-1.0. This is the planned path to 1.0 and the biggest opportunities for contributors.
Priorities reflect what most increases trust (verification), reach (providers, packaging), and
robustness (coverage). None of this is promised by a date; it is the order the maintainers would
work in.

## Toward 1.0 — "measured, not modeled"

The one thing standing between Token-Saver and full credibility is live-bill proof.

- [x] `token-saver verify` — a one-command live cache check against the user's own key (0.4.0).
- [x] An opt-in **live integration test** in CI, gated on a repository secret, that runs `verify`
      against a real low-cost model and asserts a cache read. Off by default; forks run offline (0.5.0).
- [ ] A published **benchmark** from real sessions (with the author's own spend), to replace the
      modeled demo figures in the README with measured ones.

## Reach

- [x] **Packaged for npm** so `npx token-saver verify` works with no clone (0.5.0); the
      maintainer still runs the actual `npm publish`.
- [x] A **devcontainer** and a **Docker image** for zero-setup trials (0.6.0).
- [x] Provider adapters beyond Anthropic and OpenAI: **Gemini**, **Bedrock** (0.7.0).
- [ ] Analyze Bedrock **InvokeModel** and Gemini's **Interactions API**.
- [ ] A **drop-in GitHub Action** that reports token/cache cost on a PR's agent runs (a workflow
      example ships today in `examples/harness-configs`; a composite action is the next step).

## Robustness and trust

- [x] Prettier + a `format:check` gate; `c8` coverage (0.4.0; core library ~93% lines).
- [x] Raise **branch coverage**: 79% → 94.6% across all source, CI-enforced per file (0.9.0).
- [ ] A **safe keep-warm runner** with a spend guard and an idle cutoff, so the scheduled pings in
      `ttl.ts` can be executed, not just planned.
- [x] **Better token counting**: BPE-shaped estimator (6% vs 31% held-out error), per-model
      calibration from the ledger, exact counts via provider endpoints (0.8.0).
- [ ] **Cache-key sharding** for busy OpenAI fleets above ~15 requests/min on one prefix.

## Product depth

- [x] A **dashboard** of the ledger: first-call cache reads over time, waste by cause, ranked next steps; static file and live proxy view (0.10.0).
- [ ] **Alerting** when first-call cache reads drop below a threshold (a regression caught early).
- [ ] Richer **experiment** outcomes: merge rate and revert rate alongside acted-on rate.

## How to help

Pick any unchecked box, open an issue to claim it, and see [CONTRIBUTING.md](CONTRIBUTING.md). The
highest-value items are the live integration test and the extra provider adapters.
