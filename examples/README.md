# Examples

All of these run with no API key. From the repository root:

| Command | What it shows |
| --- | --- |
| `npm run demo` | Prefix stabilization + fan-out gate on Anthropic: 87% off a 12-call workload. |
| `npm run demo:openai` | The same for OpenAI GPT-5.6+. |
| `npm run demo:ttl` | 1-hour vs 5-minute TTL on a reused prefix: 78% off. |
| `npm run simulate` | First-call strategy priced across traffic rates and models. |
| `npm run demo:dashboard` | A sample week rendered as the dashboard (`token-saver-sample-dashboard.html`). |
| `npm run cache` | TTL + context recommendations from `token-saver-ledger.jsonl` (run a demo or the proxy first). |

## Files

- `demo.ts`, `demo-openai.ts`, `demo-ttl.ts` — the priced, no-key demonstrations above.
- `simulate.ts` — the discrete-event cost model.
- `mock-anthropic.ts`, `mock-openai.ts` — local services that implement each provider's documented
  cache rules; used by both the demos and the end-to-end tests.
- `doctor.ts` — the setup checker behind `npm run doctor`.
- `dashboard-sample.ts` — the deterministic sample ledger behind the dashboard screenshot.
- `v1-request.json` — a sample "unstabilized" request for `npm run lint-example`.

These mocks are the heart of the proof: they encode the published rules, so the demos measure the
mechanism rather than asserting a number. See [../STUDY.md](../STUDY.md).
