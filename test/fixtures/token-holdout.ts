/** Held-out corpus: styles NOT used to tune the heuristic, so accuracy here is an honest estimate. */
export const HOLDOUT: { name: string; text: string }[] = [
  {
    name: "go-code",
    text: `package ledger

import (
	"encoding/json"
	"fmt"
	"os"
)

type Record struct {
	Model  string \`json:"model"\`
	Tokens int    \`json:"tokens"\`
}

func Load(path string) ([]Record, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", path, err)
	}
	defer f.Close()
	var out []Record
	dec := json.NewDecoder(f)
	for dec.More() {
		var r Record
		if err := dec.Decode(&r); err != nil {
			return out, err
		}
		out = append(out, r)
	}
	return out, nil
}
`,
  },
  {
    name: "yaml-config",
    text: `name: CI
on:
  push:
    branches: [main, "release/**"]
  pull_request:
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    strategy:
      matrix:
        node: [20, 22, 24]
        os: [ubuntu-latest, macos-latest]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - run: npm ci && npm test -- --reporter=dot
`.repeat(2),
  },
  {
    name: "sql",
    text: `SELECT o.customer_id, COUNT(*) AS orders, SUM(o.total_cents) / 100.0 AS revenue
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.created_at >= DATE '2026-01-01' AND c.region IN ('EU', 'APAC')
GROUP BY o.customer_id
HAVING SUM(o.total_cents) > 500000
ORDER BY revenue DESC
LIMIT 50;
`.repeat(3),
  },
  {
    name: "log-lines",
    text: Array.from(
      { length: 15 },
      (_, i) =>
        `[2026-10-19 08:${String(10 + i).padStart(2, "0")}:44.${100 + i * 37}] WARN  pool-${i % 4} request_id=req_8Hd${i}Kq2 latency_ms=${180 + i * 23} upstream=10.0.${i}.17:8443 status=503 retry=${i % 3}`,
    ).join("\n"),
  },
  {
    name: "german-prose",
    text: "Die Zwischenspeicherung von Eingabeaufforderungen senkt die Kosten langlaufender Agenten erheblich, sofern der wiederverwendbare Anfang der Anfrage bei jedem Aufruf byteweise identisch bleibt. Veränderliche Angaben wie Datum, Verzeichnis oder Auftragsnummer gehören deshalb ans Ende.".repeat(
      2,
    ),
  },
  {
    name: "html",
    text: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cache report</title><link rel="stylesheet" href="/static/app.css"></head><body><main class="report"><h1>First-call cache reads</h1><table id="agents"><thead><tr><th>Agent</th><th>Sessions</th><th>Read rate</th></tr></thead><tbody><tr><td>code-quality</td><td>128</td><td>94.5%</td></tr><tr><td>security</td><td>96</td><td>12.0%</td></tr></tbody></table></main><script src="/static/app.js" defer></script></body></html>`.repeat(
      2,
    ),
  },
  {
    name: "shell-script",
    text: `#!/usr/bin/env bash
set -euo pipefail
REGION="\${AWS_REGION:-us-east-1}"
for svc in api worker scheduler; do
  echo "deploying $svc to $REGION"
  docker build -t "registry.example.com/$svc:\${GIT_SHA:0:12}" -f "services/$svc/Dockerfile" .
  docker push "registry.example.com/$svc:\${GIT_SHA:0:12}" >/dev/null 2>&1 || { echo "push failed for $svc" >&2; exit 1; }
done
kubectl -n prod rollout status deploy/api --timeout=300s
`.repeat(2),
  },
  {
    name: "csv",
    text: [
      "date,model,sessions,input_tokens,cached_tokens,output_tokens,cost_usd",
      ...Array.from(
        { length: 18 },
        (_, i) =>
          `2026-10-${String(1 + i).padStart(2, "0")},claude-sonnet-5-5,${40 + i * 3},${1_200_000 + i * 31_337},${980_000 + i * 29_000},${45_000 + i * 1_200},${(3.2 + i * 0.17).toFixed(2)}`,
      ),
    ].join("\n"),
  },
  {
    name: "japanese-text",
    text: "プロンプトキャッシュは、長時間実行されるエージェントのコストを大幅に削減します。変化する内容は末尾に置き、先頭部分を毎回まったく同じに保ってください。".repeat(
      4,
    ),
  },
  {
    name: "tool-result-search",
    text: JSON.stringify({
      results: Array.from({ length: 8 }, (_, i) => ({
        path: `src/modules/billing/handlers/h${i}.ts`,
        line: 40 + i * 13,
        preview: `const total = lines.reduce((s, l) => s + l.qty * l.price, 0); // item ${i}`,
      })),
      truncated: false,
      took_ms: 41,
    }),
  },
];
