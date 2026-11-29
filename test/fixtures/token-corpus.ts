/**
 * A corpus of the kinds of text Token-Saver counts, used to measure token-estimate accuracy against a real
 * BPE tokenizer (o200k_base). Each sample is realistic agent-prompt material, not lorem ipsum.
 */
export const CORPUS: { name: string; text: string }[] = [
  {
    name: "english-rules",
    text: `You are a careful senior code reviewer working inside a continuous-integration pipeline. Review only the lines that changed in this merge request. Report concrete, exploitable, or measurable problems: incorrect logic, missing error handling, security vulnerabilities such as injection or unsafe deserialization, race conditions, resource leaks, and performance regressions with a plausible cost. Do not comment on style, naming, or formatting unless it hides a bug. For every finding, cite the file and line, explain the impact in one or two sentences, and propose the smallest safe fix. If nothing is wrong, say so plainly and stop. Never invent APIs that are not present in the repository.`.repeat(
      2,
    ),
  },
  {
    name: "tool-json-schema",
    text: JSON.stringify({
      name: "search_repository",
      description: "Search the repository for files or symbols matching a query. Returns paths with line numbers.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Regular expression or literal text to search for" },
          path_glob: { type: "string", description: "Optional glob to restrict the search, e.g. src/**/*.ts" },
          max_results: { type: "integer", minimum: 1, maximum: 200, default: 50 },
          case_sensitive: { type: "boolean", default: false },
        },
        required: ["query"],
      },
    }).repeat(3),
  },
  {
    name: "typescript-code",
    text: `export async function retry<T>(fn: () => Promise<T>, attempts = 3, baseMs = 200): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const delay = baseMs * 2 ** i + Math.floor(Math.random() * 50);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

interface CacheEntry<V> { value: V; expiresAt: number }
export class TtlCache<K, V> {
  private readonly store = new Map<K, CacheEntry<V>>();
  constructor(private readonly ttlMs: number) {}
  get(key: K): V | undefined {
    const e = this.store.get(key);
    if (!e || e.expiresAt < Date.now()) { this.store.delete(key); return undefined; }
    return e.value;
  }
  set(key: K, value: V): void { this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs }); }
}`,
  },
  {
    name: "python-code",
    text: `def summarize_usage(records: list[dict]) -> dict[str, float]:
    """Aggregate token usage per model and return cost in USD."""
    totals: dict[str, float] = {}
    for r in records:
        model = r.get("model", "unknown")
        u = r.get("usage", {})
        cost = (u.get("input_tokens", 0) * PRICE[model]["input"]
                + u.get("cache_read_input_tokens", 0) * PRICE[model]["read"]
                + u.get("output_tokens", 0) * PRICE[model]["output"]) / 1_000_000
        totals[model] = totals.get(model, 0.0) + cost
    return dict(sorted(totals.items(), key=lambda kv: -kv[1]))
`.repeat(2),
  },
  {
    name: "raw-request-json",
    text: JSON.stringify({
      model: "claude-sonnet-5-5",
      max_tokens: 4096,
      system: [{ type: "text", text: "You are a reviewer.\nRules:\n- be concise\n- cite lines\n", cache_control: { type: "ephemeral" } }],
      messages: [
        { role: "user", content: [{ type: "text", text: "Review src/auth/session.ts lines 40-88 for token handling issues." }] },
        { role: "assistant", content: [{ type: "tool_use", id: "toolu_01A9", name: "read", input: { path: "src/auth/session.ts" } }] },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "toolu_01A9", content: "export function refresh(token: string) {\n  if (!token) return null;\n}" }],
        },
      ],
    }).repeat(2),
  },
  {
    name: "markdown-doc",
    text: `# Deployment checklist

## Before you merge
- [ ] All tests pass on \`main\` (\`npm test\`, \`npm run typecheck\`).
- [ ] The **CHANGELOG** has an entry under *Unreleased*.
- [ ] Database migrations are reversible; see [the runbook](docs/runbook.md#migrations).

## Rollout
1. Deploy to **staging** and watch error rates for 15 minutes.
2. Promote to 10% of production traffic; compare p95 latency against the baseline.
3. If p95 rises by more than 20%, roll back with \`./scripts/rollback.sh v2.14.3\`.

> Note: feature flags default to *off*. Turn them on per tenant after the canary is healthy.
`.repeat(2),
  },
  {
    name: "paths-ids-timestamps",
    text: Array.from(
      { length: 12 },
      (_, i) =>
        `2026-10-${String(10 + i).padStart(2, "0")}T14:${String(i * 4).padStart(2, "0")}:07Z /builds/team-${i}/payments-api/src/handlers/refund_${i}.ts run=7f3c9a1e-${String(1000 + i)}-4b2d-9e0f-a8c4d2e61b${String(30 + i)} sha=9fd2c8a1b7e4f60${i}d3c2b1a0e9f8d7c6b5a4f3e2`,
    ).join("\n"),
  },
  {
    name: "numbers-table",
    text: Array.from(
      { length: 20 },
      (_, i) => `| ${i + 1} | ${(12345.678 * (i + 1)).toFixed(3)} | ${(0.0425 * i).toFixed(4)} | ${1_000_000 + i * 7919} |`,
    ).join("\n"),
  },
  {
    name: "cjk-text",
    text: "提示缓存可以显著降低长时间运行的智能体的成本。保持提示前缀稳定，并将变化的内容放在最后。缓存写入的价格高于普通输入，而缓存读取只需要很小的一部分费用。".repeat(
      4,
    ),
  },
  {
    name: "unified-diff",
    text: `diff --git a/src/billing/invoice.ts b/src/billing/invoice.ts
index 3a1f2c9..8b7d4e1 100644
--- a/src/billing/invoice.ts
+++ b/src/billing/invoice.ts
@@ -40,9 +40,12 @@ export function totalFor(lines: Line[]): number {
-  let total = 0;
-  for (const l of lines) total += l.qty * l.unitPrice;
-  return total;
+  let totalCents = 0;
+  for (const l of lines) {
+    if (l.qty < 0) throw new RangeError(\`negative quantity on line \${l.id}\`);
+    totalCents += Math.round(l.qty * l.unitPrice * 100);
+  }
+  return totalCents / 100;
 }
`.repeat(2),
  },
];
