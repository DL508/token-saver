/**
 * Token-Saver for OpenCode v2.
 *
 *   // opencode.jsonc
 *   { "plugins": [{ "package": "token-saver/opencode", "options": {
 *       "stabilize": true,
 *       "gateFanout": true,
 *       "removeTools": { "code-quality": ["post_review"] },
 *       "experiments": [ ...Experiment objects... ]
 *   } }] }
 *
 * What it does, per model call:
 *  - context hook: splits each system part at the token-saver marker (or moves volatile lines such as
 *    cwd/date to a trailing part) so the cached prefix ends on bytes every job shares; removes
 *    tools an agent must not call; optionally sorts tools for a stable order.
 *  - http.request hook (Anthropic only): applies the session's experiment arm (model, effort) to
 *    the wire body for every call in the session, so assignment is sticky and cache-safe; makes
 *    sure a breakpoint ends the stable system block; lints; holds parallel first calls that share
 *    a prefix until the first one starts streaming.
 *  - http.response hook: tees the stream, extracts usage, and stores one CallRecord per call in
 *    plugin storage. `/token-saver-report` prints the fleet report into the session.
 */
import { Plugin } from "@opencode/plugin";
import type { SessionContext, SessionHttpRequest, SessionHttpResponse } from "@opencode/plugin/promise/session";
import { DEFAULT_MARKER, cachedPrefix, splitStable, stabilizeRequest, staticPrefixHash, type MessagesRequest } from "../../core/prefix.ts";
import { lintPair, lintRequest } from "../../core/lint.ts";
import { PrefixGate } from "../../core/fanout.ts";
import { SSEUsageParser, summarizeJSON } from "../../core/usage.ts";
import { formatReport, report, type CallRecord } from "../../core/ledger.ts";
import { assignArm, type Experiment } from "../../core/experiment.ts";

export interface TokenSaverOptions {
  stabilize?: boolean;
  marker?: string;
  ensureBreakpoint?: boolean;
  sortTools?: boolean;
  removeTools?: Record<string, string[]>;
  gateFanout?: boolean;
  gateMaxWaitMs?: number;
  experiments?: Experiment[];
  /** Provider IDs whose wire format is the Anthropic Messages API. */
  anthropicProviders?: string[];
  finalTools?: string[];
}

type SystemPart = SessionContext["system"][number];

/** Pure transform used by the context hook; exported for tests. */
export function stabilizeSystemParts(parts: SystemPart[], marker = DEFAULT_MARKER): { parts: SystemPart[]; changed: boolean } {
  const stable: SystemPart[] = [];
  const volatile: string[] = [];
  let changed = false;
  for (const p of parts) {
    const s = splitStable(p.text, marker);
    if (s.method === "none") {
      stable.push(p);
      continue;
    }
    changed = true;
    if (s.stable) stable.push({ ...p, text: s.stable });
    if (s.volatile) volatile.push(s.volatile);
  }
  if (!changed) return { parts, changed };
  const out: SystemPart[] = [...stable];
  if (volatile.length) out.push({ type: "text", text: volatile.join("\n\n") });
  return { parts: out, changed };
}

export function applyToolHygiene(
  tools: SessionContext["tools"],
  agent: string,
  opts: Pick<TokenSaverOptions, "removeTools" | "sortTools">,
): SessionContext["tools"] {
  const remove = new Set(opts.removeTools?.[agent] ?? []);
  const names = Object.keys(tools).filter((n) => !remove.has(n));
  if (opts.sortTools) names.sort();
  const out: SessionContext["tools"] = {};
  for (const n of names) out[n] = tools[n]!;
  return out;
}

interface Pending {
  rec: CallRecord;
  gateKey?: string;
}

export default Plugin.define({
  id: "token-saver",
  async setup(ctx) {
    const o = ctx.options as TokenSaverOptions;
    const marker = o.marker ?? DEFAULT_MARKER;
    const anthropic = new Set(o.anthropicProviders ?? ["anthropic"]);
    const gate = new PrefixGate(o.gateMaxWaitMs ?? 20_000);
    const seq = new Map<string, number>();
    const last = new Map<string, MessagesRequest>();
    const pending = new Map<string, Pending[]>();
    const arms = new Map<string, { model: string; effort?: string; arm: string }>();

    const onContext = (event: SessionContext) => {
      if (o.stabilize !== false) {
        const r = stabilizeSystemParts(event.system, marker);
        if (r.changed) event.system = r.parts;
      }
      if (o.removeTools || o.sortTools) event.tools = applyToolHygiene(event.tools, event.agent, o);
    };
    await ctx.session.hook("context", onContext);
    await ctx.session.hook("generate", onContext);

    await ctx.session.hook("http.request", async (event: SessionHttpRequest) => {
      if (!anthropic.has(event.model.providerID) || event.request.method !== "POST") return;
      let body: MessagesRequest;
      try {
        body = JSON.parse(await event.request.clone().text()) as MessagesRequest;
      } catch {
        return;
      }
      if (!Array.isArray(body.messages)) return;
      let mutated = false;

      // Sticky, session-level experiment arm.
      const exp = o.experiments?.find((e) => e.agent === event.agent);
      if (exp && event.kind === "primary") {
        let a = arms.get(event.sessionID);
        if (!a) {
          const arm = assignArm(exp, event.sessionID);
          a = { model: arm.model.replace(/^.*\//, ""), effort: arm.effort, arm: arm.id };
          arms.set(event.sessionID, a);
        }
        if (body.model !== a.model) {
          body.model = a.model;
          mutated = true;
        }
        if (a.effort && body.output_config?.effort !== a.effort) {
          body.output_config = { ...(body.output_config ?? {}), effort: a.effort };
          mutated = true;
        }
      }

      if (o.ensureBreakpoint !== false && o.stabilize !== false) {
        const r = stabilizeRequest(body, marker);
        if (r.changed) mutated = true;
      }

      const n = seq.get(event.sessionID) ?? 0;
      seq.set(event.sessionID, n + 1);
      const prev = last.get(event.sessionID);
      const findings = [...lintRequest(body), ...(prev ? lintPair(prev, body) : [])];
      last.set(event.sessionID, body);
      const sp = staticPrefixHash(body);
      const rec: CallRecord = {
        ts: Date.now(),
        sessionId: event.sessionID,
        agent: event.agent,
        model: body.model,
        kind: event.kind,
        staticPrefixHash: sp,
        staticPrefixTokens: cachedPrefix(body).tokens,
        seq: n,
        usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        toolCalls: [],
        arm: arms.get(event.sessionID)?.arm,
        lint: findings.map((f) => f.rule),
      };
      let gateKey: string | undefined;
      if (o.gateFanout !== false && n === 0 && event.kind === "primary") {
        const key = `${body.model}|${sp}`;
        if ((await gate.acquire(key)) === "writer") gateKey = key;
        rec.ts = Date.now();
      }
      if (mutated) {
        event.request = new Request(event.request, { body: JSON.stringify(body) });
      }
      let q = pending.get(event.sessionID);
      if (!q) pending.set(event.sessionID, (q = []));
      q.push({ rec, gateKey });
    });

    await ctx.session.hook("http.response", async (event: SessionHttpResponse) => {
      const queue = pending.get(event.sessionID);
      const p = queue?.shift();
      if (!p || !event.response.body) {
        if (p?.gateKey) gate.started(p.gateKey);
        return;
      }
      const [mine, theirs] = event.response.body.tee();
      event.response = new Response(theirs, { status: event.response.status, statusText: event.response.statusText, headers: event.response.headers });
      const sse = (event.response.headers.get("content-type") ?? "").includes("text/event-stream");
      const ok = event.response.ok;
      void (async () => {
        const parser = new SSEUsageParser();
        const dec = new TextDecoder();
        let json = "";
        let first = true;
        try {
          for await (const chunk of mine as unknown as AsyncIterable<Uint8Array>) {
            if (first) {
              p.rec.ttfbMs = Date.now() - p.rec.ts;
              if (p.gateKey) gate.started(p.gateKey);
              first = false;
            }
            const t = dec.decode(chunk, { stream: true });
            if (sse) parser.push(t);
            else json += t;
          }
        } finally {
          if (p.gateKey) gate.started(p.gateKey);
        }
        if (!ok) return;
        const s = sse ? parser.end() : summarizeJSON(JSON.parse(json || "{}"));
        p.rec.usage = s.usage;
        p.rec.stopReason = s.stopReason;
        p.rec.toolCalls = s.toolCalls;
        p.rec.durationMs = Date.now() - p.rec.ts;
        await ctx.storage.set(`calls/${p.rec.ts}-${p.rec.sessionId}-${p.rec.seq}`, JSON.parse(JSON.stringify(p.rec)));
      })().catch(() => {});
    });

    await ctx.tool.hook("execute.after", (event) => {
      // Count rejected calls so the report can suggest removing tools from an agent.
      if (event.status !== "error") return;
      const msg = (event.error as { message?: string }).message ?? "";
      if (!/permission|denied|not allowed|unknown tool/i.test(msg)) return;
      const q = pending.get(event.sessionID);
      const rec = q?.[q.length - 1]?.rec;
      if (rec) rec.rejectedTools = [...(rec.rejectedTools ?? []), event.tool];
    });

    await ctx.command.transform((editor) => {
      editor.add({
        name: "token-saver-report",
        description: "Token and cache report for this project (first-call cache reads, avoidable writes, hygiene)",
        execute: async ({ sessionID }) => {
          const records: CallRecord[] = [];
          let after: string | undefined;
          for (;;) {
            const page = await ctx.storage.scan({ prefix: "calls/", after, limit: 500 });
            for (const e of page.entries) records.push(e.value as unknown as CallRecord);
            if (!page.next) break;
            after = page.next;
          }
          const text = records.length ? formatReport(report(records, { finalTools: o.finalTools })) : "token-saver: no calls recorded yet.";
          await ctx.session.synthetic({ sessionID, text });
        },
      });
      editor.add({
        name: "token-saver-reset",
        description: "Clear Token-Saver's recorded calls (use after noting your before numbers)",
        execute: async ({ sessionID }) => {
          let removed = 0;
          for (;;) {
            const page = await ctx.storage.scan({ prefix: "calls/", limit: 500 });
            if (!page.entries.length) break;
            for (const e of page.entries) {
              await ctx.storage.remove(e.key);
              removed += 1;
            }
          }
          await ctx.session.synthetic({ sessionID, text: `token-saver: cleared ${removed} recorded calls.` });
        },
      });
    });
  },
});
