/**
 * OpenAI support: Responses API (/v1/responses) and Chat Completions (/v1/chat/completions).
 *
 * Rules implemented from OpenAI's prompt-caching guide (fetched 2026-10-19):
 *  - GPT-5.6 and later: writes cost 1.25x input, reads 0.1x (0.05x on gpt-6.1-sol); minimum 1,024
 *    visible tokens; implicit breakpoint at the end of the latest eligible message; explicit
 *    `prompt_cache_breakpoint` on an input_text block inside a message; top-level `instructions`
 *    cannot hold a breakpoint. Caching only the full first request does NOT make the shorter shared
 *    prefix reusable: an explicit breakpoint after the static content is needed.
 *  - Earlier models: automatic caching, no write charge, reject `prompt_cache_options` and
 *    `prompt_cache_breakpoint`; a stable `prompt_cache_key` helps routing.
 *  - usage.input_tokens INCLUDES cached and written tokens (unlike Anthropic).
 */
import { createHash } from "node:crypto";
import { canonicalJSON, findVolatile, splitStable, DEFAULT_MARKER, type Position } from "./prefix.ts";
import type { Finding } from "./lint.ts";
import { blockTokens } from "./tokenize.ts";
import { emptyUsage, type Usage } from "./pricing.ts";
import type { ResponseSummary } from "./usage.ts";

export type OpenAIApi = "responses" | "chat";

export interface OAContentPart {
  type: string;
  text?: string;
  prompt_cache_breakpoint?: { mode: "explicit" };
  [k: string]: unknown;
}
export interface OAItem {
  type?: string;
  role?: "system" | "developer" | "user" | "assistant" | "tool";
  content?: string | OAContentPart[] | null;
  [k: string]: unknown;
}
export interface OARequest {
  model: string;
  instructions?: string;
  input?: string | OAItem[];
  messages?: OAItem[];
  tools?: unknown[];
  prompt_cache_key?: string;
  prompt_cache_options?: { mode?: "implicit" | "explicit"; ttl?: string; prewarm?: boolean };
  prompt_cache_retention?: string;
  previous_response_id?: string;
  reasoning?: { effort?: string; [k: string]: unknown };
  reasoning_effort?: string;
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
  [k: string]: unknown;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

export function apiForPath(path: string): OpenAIApi | undefined {
  const p = path.split("?")[0]!;
  if (p.endsWith("/responses")) return "responses";
  if (p.endsWith("/chat/completions")) return "chat";
  return undefined;
}

/** GPT-5.6 and later families bill cache writes and accept explicit breakpoints. */
export function isWriteBilledModel(model: string): boolean {
  const m = /gpt-(\d+)(?:[.-](\d+))?/i.exec(model);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? 0);
  return major > 5 || (major === 5 && minor >= 6);
}

function itemsOf(req: OARequest, api: OpenAIApi): OAItem[] {
  if (api === "chat") return req.messages ?? [];
  if (typeof req.input === "string") return [{ role: "user", content: req.input }];
  return req.input ?? [];
}

const isHeadRole = (i: OAItem) => (i.role === "developer" || i.role === "system") && (i.type === undefined || i.type === "message");

function partsOf(item: OAItem): OAContentPart[] {
  if (typeof item.content === "string") return [{ type: "input_text", text: item.content }];
  if (Array.isArray(item.content)) return item.content;
  return [{ type: item.type ?? "item", ...item } as OAContentPart];
}

const textOf = (p: OAContentPart) => (typeof p.text === "string" ? p.text : JSON.stringify(p));

/**
 * Flatten into prefix order: tools, then the "head" (instructions + the initial consecutive
 * developer/system messages), then the rest. Section "system" = the head.
 */
export function oaPositions(req: OARequest, api: OpenAIApi): (Position & { oaBreakpoint: boolean; messageEnd: boolean })[] {
  const out: (Position & { oaBreakpoint: boolean; messageEnd: boolean })[] = [];
  let chain = sha(`model:${req.model}`);
  const push = (section: Position["section"], path: string, value: unknown, text: string, bp: boolean, end: boolean) => {
    const raw = JSON.stringify(value);
    chain = sha(chain + raw);
    const isText = section !== "tools" && (typeof value === "string" || typeof (value as { part?: { text?: unknown } })?.part?.text === "string");
    out.push({
      index: out.length,
      section,
      path,
      blockType: section === "tools" ? "tool" : "text",
      blockHash: sha(raw),
      canonicalHash: sha(canonicalJSON(value)),
      prefixHash: chain,
      estTokens: blockTokens(raw, isText ? text : undefined, req.model),
      slot: out.length,
      text,
      oaBreakpoint: bp,
      messageEnd: end,
    });
  };
  (req.tools ?? []).forEach((t, i) => push("tools", `tools[${i}]`, t, JSON.stringify(t), false, false));
  if (req.instructions) push("system", "instructions", req.instructions, req.instructions, false, true);
  const items = itemsOf(req, api);
  let inHead = true;
  items.forEach((item, ii) => {
    if (!isHeadRole(item)) inHead = false;
    const section = inHead ? "system" : "messages";
    const parts = partsOf(item);
    const base = api === "chat" ? `messages[${ii}]` : `input[${ii}]`;
    parts.forEach((p, pi) =>
      push(
        section,
        `${base}.content[${pi}]`,
        { role: item.role, type: item.type, part: p },
        textOf(p),
        Boolean(p.prompt_cache_breakpoint),
        pi === parts.length - 1,
      ),
    );
  });
  return out;
}

/** The prefix sessions can share: through the last explicit breakpoint, else tools + head. */
export function oaCachedPrefix(req: OARequest, api: OpenAIApi): { hash: string; tokens: number } {
  const ps = oaPositions(req, api);
  const bps = ps.filter((p) => p.oaBreakpoint);
  const head = ps.filter((p) => p.section !== "messages");
  const end = bps.length ? bps[bps.length - 1]! : head[head.length - 1];
  if (!end) return { hash: sha(`model:${req.model}`), tokens: 0 };
  return { hash: end.prefixHash, tokens: ps.slice(0, end.index + 1).reduce((s, p) => s + p.estTokens, 0) };
}

export interface OAStabilizeReport {
  changed: boolean;
  movedLines: number;
  breakpointAdded: boolean;
  instructionsMoved: boolean;
  cacheKeyAdded: boolean;
}

/**
 * Make the shared head identical across jobs:
 *  1. Volatile lines (dates, folders, run IDs) in instructions/head move to a "Session context"
 *     text part at the start of the first non-head message, so the head stays byte-identical and
 *     the per-job details still reach the model before the task.
 *  2. GPT-5.6+ (Responses API): stable instructions move into a developer message and an explicit
 *     breakpoint is placed after the head, because implicit caching alone writes through the
 *     varying user message and never makes the shared head reusable.
 *  3. Earlier models: add a stable prompt_cache_key derived from the head if none is set.
 */
export function oaStabilize(req: OARequest, api: OpenAIApi, opts: { marker?: string; chatBreakpoints?: boolean; agent?: string } = {}): OAStabilizeReport {
  const marker = opts.marker ?? DEFAULT_MARKER;
  const rep: OAStabilizeReport = { changed: false, movedLines: 0, breakpointAdded: false, instructionsMoved: false, cacheKeyAdded: false };
  if (req.previous_response_id) return rep; // server holds the history; the head is not in this request
  const newGen = isWriteBilledModel(req.model);
  const items = itemsOf(req, api).map((i) => ({ ...i }));
  const volatile: string[] = [];
  const split = (text: string) => {
    const s = splitStable(text, marker);
    if (s.method !== "none") {
      rep.movedLines += s.movedLines || 1;
      if (s.volatile) volatile.push(s.volatile);
      return s.stable;
    }
    return text;
  };

  let instructions = req.instructions;
  if (instructions !== undefined) instructions = split(instructions);
  let headEnd = 0;
  while (headEnd < items.length && isHeadRole(items[headEnd]!)) headEnd++;
  for (let i = 0; i < headEnd; i++) {
    const it = items[i]!;
    if (typeof it.content === "string") it.content = split(it.content);
    else if (Array.isArray(it.content)) it.content = it.content.map((p) => (typeof p.text === "string" ? { ...p, text: split(p.text) } : p));
  }

  const wantBreakpoint = newGen && (api === "responses" || opts.chatBreakpoints === true);
  const textType = api === "responses" ? "input_text" : "text";
  if (wantBreakpoint) {
    const hasExplicit = items.some((it) => Array.isArray(it.content) && it.content.some((p) => p.prompt_cache_breakpoint));
    if (!hasExplicit) {
      if (api === "responses" && instructions) {
        items.splice(0, 0, { type: "message", role: "developer", content: [{ type: textType, text: instructions }] });
        instructions = undefined;
        headEnd += 1;
        rep.instructionsMoved = true;
      }
      const last = headEnd > 0 ? items[headEnd - 1] : undefined;
      if (last) {
        const parts = typeof last.content === "string" ? [{ type: textType, text: last.content }] : [...(last.content ?? [])];
        const lp = parts[parts.length - 1];
        if (lp) {
          parts[parts.length - 1] = { ...lp, prompt_cache_breakpoint: { mode: "explicit" } };
          last.content = parts;
          rep.breakpointAdded = true;
        }
      }
    }
  }

  if (volatile.length) {
    const ctx = `Session context:\n${volatile.join("\n")}`;
    const target = items[headEnd];
    if (target && target.role === "user") {
      const parts = typeof target.content === "string" ? [{ type: textType, text: target.content }] : [...(target.content ?? [])];
      target.content = [{ type: textType, text: ctx }, ...parts];
    } else {
      items.splice(headEnd, 0, { ...(api === "responses" ? { type: "message" } : {}), role: "user", content: [{ type: textType, text: ctx }] });
    }
  }

  if (!newGen && !req.prompt_cache_key) {
    const probe: OARequest = { ...req, instructions, ...(api === "chat" ? { messages: items } : { input: items }) };
    req.prompt_cache_key = `token-saver:${opts.agent ?? "default"}:${oaCachedPrefix(probe, api).hash.slice(0, 12)}`;
    rep.cacheKeyAdded = true;
  }

  rep.changed = volatile.length > 0 || rep.breakpointAdded || rep.instructionsMoved || rep.cacheKeyAdded;
  if (!rep.changed) return rep;
  if (instructions === undefined || instructions === "") delete req.instructions;
  else req.instructions = instructions;
  if (api === "chat") req.messages = items;
  else req.input = items;
  return rep;
}

/** Lint one OpenAI request. */
export function oaLint(req: OARequest, api: OpenAIApi): Finding[] {
  const out: Finding[] = [];
  const newGen = isWriteBilledModel(req.model);
  if (!newGen && (req.prompt_cache_options || JSON.stringify(req.input ?? req.messages ?? []).includes("prompt_cache_breakpoint"))) {
    out.push({
      rule: "oa-new-params-on-old-model",
      severity: "error",
      message: `${req.model} predates GPT-5.6 and rejects prompt_cache_options / prompt_cache_breakpoint.`,
      fix: "Remove them for this model, or move to GPT-5.6 or later.",
    });
  }
  if (newGen && req.prompt_cache_retention) {
    out.push({
      rule: "oa-retention-on-new-model",
      severity: "warn",
      message: "prompt_cache_retention is the pre-GPT-5.6 setting.",
      fix: 'Use prompt_cache_options.ttl ("30m") instead.',
    });
  }
  if (req.previous_response_id) {
    out.push({
      rule: "oa-stateful-request",
      severity: "info",
      message: "previous_response_id is set, so the full prompt is held by OpenAI; Token-Saver can meter usage but cannot inspect the prefix.",
      fix: "None needed.",
    });
    return out;
  }
  const ps = oaPositions(req, api);
  const head = ps.filter((p) => p.section !== "messages");
  for (const p of head) {
    const hits = findVolatile(p.text);
    if (hits.length) {
      out.push({
        rule: "oa-volatile-in-shared-prefix",
        severity: "error",
        path: p.path,
        message: `Per-job content (${hits.map((h) => `${h.rule}: "${h.sample}"`).join("; ")}) sits in the instructions or opening developer messages, so no two jobs share a cacheable prefix.`,
        fix: "Token-Saver save mode moves it into the first user message automatically (`npm run proxy`).",
      });
    }
  }
  const headTokens = head.reduce((s, p) => s + p.estTokens, 0);
  if (newGen) {
    const hasExplicit = ps.some((p) => p.oaBreakpoint);
    const hasTail = ps.some((p) => p.section === "messages");
    if (!hasExplicit && hasTail && headTokens >= 1024 && req.prompt_cache_options?.mode !== "explicit") {
      out.push({
        rule: "oa-no-breakpoint-after-head",
        severity: "warn",
        message:
          "GPT-5.6+ implicit caching writes through the latest user message. Without an explicit breakpoint after the shared instructions, other sessions can never reuse them.",
        fix: "Add prompt_cache_breakpoint to the last stable developer text block (Token-Saver save mode does this on the Responses API).",
      });
    }
    if (req.prompt_cache_options?.mode === "explicit" && !ps.some((p) => p.oaBreakpoint)) {
      out.push({
        rule: "oa-explicit-without-breakpoints",
        severity: "error",
        message: "Explicit-only mode with no breakpoints disables caching for this request.",
        fix: "Add a breakpoint or use implicit mode.",
      });
    }
    if (headTokens > 0 && headTokens < 1024) {
      out.push({
        rule: "oa-below-minimum",
        severity: "warn",
        message: `Shared head is ~${headTokens} tokens; GPT-5.6+ caches 1,024+ visible tokens only.`,
        fix: "Add stable, useful instructions or examples, or accept no caching for the head.",
      });
    }
  } else if (!req.prompt_cache_key && headTokens >= 1024) {
    out.push({
      rule: "oa-no-cache-key",
      severity: "warn",
      message: "No prompt_cache_key: on models before GPT-5.6 a stable key is OpenAI's recommended way to route related requests to the same cache.",
      fix: "Set one stable key per shared prefix (Token-Saver save mode adds one), keeping each key under ~15 requests/min.",
    });
  }
  return out;
}

/** Compare consecutive requests of one session. */
export function oaLintPair(prev: OARequest, next: OARequest, api: OpenAIApi): Finding[] {
  const out: Finding[] = [];
  if (prev.model !== next.model) {
    out.push({
      rule: "model-switch",
      severity: "error",
      message: `Model changed ${prev.model} → ${next.model} mid-session; cached state is per model.`,
      fix: "Assign models per session.",
    });
  }
  const ea = prev.reasoning?.effort ?? prev.reasoning_effort ?? null;
  const eb = next.reasoning?.effort ?? next.reasoning_effort ?? null;
  if (ea !== eb) {
    out.push({
      rule: "effort-switch",
      severity: "warn",
      message: `Reasoning effort changed ${ea ?? "default"} → ${eb ?? "default"}; this can rewrite hidden instructions and miss the cache.`,
      fix: "On GPT-6, keep reasoning.effort fixed and append a configuration_update input item instead.",
    });
  }
  if ((prev.prompt_cache_key ?? null) !== (next.prompt_cache_key ?? null)) {
    out.push({
      rule: "oa-cache-key-changed",
      severity: "warn",
      message: "prompt_cache_key changed within a session.",
      fix: "Keep the key stable for related requests.",
    });
  }
  if (prev.previous_response_id || next.previous_response_id) return out;
  const a = oaPositions(prev, api);
  const b = oaPositions(next, api);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i]!.prefixHash === b[i]!.prefixHash) continue;
    const keyOrderOnly = a[i]!.canonicalHash === b[i]!.canonicalHash;
    out.push({
      rule: keyOrderOnly ? "key-order-instability" : a[i]!.section === "tools" ? "tools-changed" : "prefix-diverged",
      severity: a[i]!.section === "messages" && !keyOrderOnly ? "warn" : "error",
      path: a[i]!.path,
      message: keyOrderOnly ? `${a[i]!.path}: same content, different JSON key order.` : `Prefix diverges at ${a[i]!.path}.`,
      fix:
        a[i]!.section === "tools"
          ? "Keep tool definitions stable; disable tools with tool_choice or allowed_tools instead of removing them."
          : "Append new messages instead of rewriting earlier ones.",
    });
    break;
  }
  return out;
}

/** Map OpenAI usage onto Token-Saver's Anthropic-shaped Usage (uncached input kept separate). */
export function oaUsage(u: Record<string, any> | undefined): Usage {
  if (!u) return emptyUsage();
  const details = u.input_tokens_details ?? u.prompt_tokens_details ?? {};
  const total = Number(u.input_tokens ?? u.prompt_tokens ?? 0);
  const cached = Number(details.cached_tokens ?? 0);
  const written = Number(details.cache_write_tokens ?? 0);
  return {
    input_tokens: Math.max(0, total - cached - written),
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: written,
    output_tokens: Number(u.output_tokens ?? u.completion_tokens ?? 0),
  };
}

export function oaSummarizeJSON(body: any, api: OpenAIApi): ResponseSummary {
  const tools: string[] =
    api === "responses"
      ? (body?.output ?? []).filter((o: any) => o?.type === "function_call" && o.name).map((o: any) => o.name)
      : (body?.choices?.[0]?.message?.tool_calls ?? []).map((t: any) => t?.function?.name).filter(Boolean);
  return {
    id: body?.id,
    model: body?.model,
    usage: oaUsage(body?.usage),
    stopReason: api === "responses" ? body?.status : body?.choices?.[0]?.finish_reason,
    toolCalls: tools,
  };
}

/** Streaming parser for both Responses (`response.completed`) and Chat Completions (usage chunk). */
export class OASSEParser {
  private buf = "";
  summary: ResponseSummary = { usage: emptyUsage(), toolCalls: [] };
  sawUsage = false;
  constructor(private api: OpenAIApi) {}

  push(chunk: string): void {
    this.buf += chunk;
    let cut: number;
    while ((cut = this.buf.indexOf("\n\n")) >= 0) {
      this.frame(this.buf.slice(0, cut));
      this.buf = this.buf.slice(cut + 2);
    }
  }

  end(): ResponseSummary {
    if (this.buf.trim()) this.frame(this.buf);
    this.buf = "";
    return this.summary;
  }

  private frame(frame: string) {
    const data = frame
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("");
    if (!data || data === "[DONE]") return;
    let ev: any;
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (this.api === "responses") {
      if (ev.type === "response.output_item.added" && ev.item?.type === "function_call" && ev.item.name) this.summary.toolCalls.push(ev.item.name);
      if (ev.type === "response.completed" || ev.type === "response.incomplete") {
        this.summary.id = ev.response?.id;
        this.summary.model = ev.response?.model;
        this.summary.stopReason = ev.response?.status;
        if (ev.response?.usage) {
          this.summary.usage = oaUsage(ev.response.usage);
          this.sawUsage = true;
        }
      }
    } else {
      for (const tc of ev.choices?.[0]?.delta?.tool_calls ?? []) if (tc?.function?.name) this.summary.toolCalls.push(tc.function.name);
      if (ev.choices?.[0]?.finish_reason) this.summary.stopReason = ev.choices[0].finish_reason;
      if (ev.usage) {
        this.summary.usage = oaUsage(ev.usage);
        this.sawUsage = true;
      }
      if (ev.model) this.summary.model = ev.model;
    }
  }
}
