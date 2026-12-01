/**
 * Gemini support: the generateContent API
 *   POST /v1beta/models/{model}:generateContent
 *   POST /v1beta/models/{model}:streamGenerateContent[?alt=sse]
 *
 * Rules implemented from Google's context-caching and pricing pages (fetched 2026-10-19):
 *  - Implicit caching is on by default for Gemini 2.5 and newer; it is best-effort ("no cost saving
 *    guarantee"). There is no cache-write charge and no storage charge for implicit caching.
 *  - Minimum prefix: 4,096 tokens on Gemini 4 Argon and the 3.x models; 2,048 on 2.5 Pro and Flash.
 *  - Cached tokens are billed at the "context caching" rate (10% of input on current models).
 *  - Google's advice: put large, common content at the beginning, and send similar-prefix requests
 *    close together in time.
 *  - Explicit caching (`cachedContent`) works only on supported Gemini 3 and 2.5 models with
 *    generateContent; it is NOT supported on Gemini 4 Argon and onward.
 *  - usageMetadata.promptTokenCount INCLUDES cachedContentTokenCount (like OpenAI, unlike Anthropic).
 *    Thinking tokens (thoughtsTokenCount) are billed as output.
 */
import { createHash } from "node:crypto";
import { canonicalJSON, findVolatile, splitStable, DEFAULT_MARKER, type Position } from "./prefix.ts";
import type { Finding } from "./lint.ts";
import { blockTokens } from "./tokenize.ts";
import { emptyUsage, priceFor, type Usage } from "./pricing.ts";
import type { ResponseSummary } from "./usage.ts";

export interface GPart {
  text?: string;
  functionCall?: { name?: string; [k: string]: unknown };
  functionResponse?: unknown;
  [k: string]: unknown;
}
export interface GContent {
  role?: "user" | "model" | string;
  parts: GPart[];
}
export interface GRequest {
  contents: GContent[];
  systemInstruction?: { role?: string; parts: GPart[] };
  tools?: unknown[];
  toolConfig?: unknown;
  generationConfig?: { thinkingConfig?: unknown; [k: string]: unknown };
  cachedContent?: string;
  [k: string]: unknown;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

const PATH_RE = /\/v1(?:beta|alpha)?\/models\/([^/:?]+):(generateContent|streamGenerateContent)/;

/** Parse a Gemini request path. Returns the model and whether it is a streaming call. */
export function geminiRoute(path: string): { model: string; stream: boolean } | undefined {
  const m = PATH_RE.exec(path);
  if (!m) return undefined;
  return { model: decodeURIComponent(m[1]!), stream: m[2] === "streamGenerateContent" };
}

/** Gemini 4 and later do not support explicit caching (cachedContent). */
export function explicitCacheSupported(model: string): boolean {
  const m = /gemini-(\d+)/i.exec(model);
  return m ? Number(m[1]) < 4 : true;
}

/** Minimum implicit-cache prefix for a model (Google's table; 4,096 for unlisted newer models). */
export function geminiMinTokens(model: string): number {
  return priceFor(model)?.minCacheable ?? (/gemini-2[.-]5/i.test(model) ? 2048 : 4096);
}

const partText = (p: GPart) => (typeof p.text === "string" ? p.text : JSON.stringify(p));

/**
 * Prefix order used for hashing: tools, then systemInstruction, then contents. Google does not
 * document the rendered order of tools vs system; both are expected to be stable, so the order only
 * affects where a divergence is reported, not whether the shared head matches.
 */
export function geminiPositions(req: GRequest, model: string): Position[] {
  const out: Position[] = [];
  let chain = sha(`model:${model}`);
  const push = (section: Position["section"], path: string, value: unknown, text: string) => {
    const raw = JSON.stringify(value);
    chain = sha(chain + raw);
    const v = value as { text?: unknown; part?: { text?: unknown } };
    const isText = section !== "tools" && (typeof v?.text === "string" || typeof v?.part?.text === "string");
    out.push({
      index: out.length,
      section,
      path,
      blockType: section === "tools" ? "tool" : "text",
      blockHash: sha(raw),
      canonicalHash: sha(canonicalJSON(value)),
      prefixHash: chain,
      estTokens: blockTokens(raw, isText ? text : undefined, model),
      slot: out.length,
      text,
    });
  };
  (req.tools ?? []).forEach((t, i) => push("tools", `tools[${i}]`, t, JSON.stringify(t)));
  (req.systemInstruction?.parts ?? []).forEach((p, i) => push("system", `systemInstruction.parts[${i}]`, p, partText(p)));
  (req.contents ?? []).forEach((c, ci) =>
    (c.parts ?? []).forEach((p, pi) => push("messages", `contents[${ci}].parts[${pi}]`, { role: c.role, part: p }, partText(p))),
  );
  return out;
}

/** The prefix sessions can share: tools + systemInstruction (Gemini caching is implicit). */
export function geminiCachedPrefix(req: GRequest, model: string): { hash: string; tokens: number } {
  const head = geminiPositions(req, model).filter((p) => p.section !== "messages");
  const end = head[head.length - 1];
  if (!end) return { hash: sha(`model:${model}`), tokens: 0 };
  return { hash: end.prefixHash, tokens: head.reduce((s, p) => s + p.estTokens, 0) };
}

export interface GStabilizeReport {
  changed: boolean;
  movedLines: number;
}

/**
 * Keep systemInstruction byte-identical across jobs: volatile lines (dates, folders, run IDs) move
 * into a "Session context" text part at the start of the first user turn. Gemini has no breakpoint
 * to place — its cache is implicit — so a stable head is the whole fix.
 */
export function geminiStabilize(req: GRequest, opts: { marker?: string } = {}): GStabilizeReport {
  const marker = opts.marker ?? DEFAULT_MARKER;
  const parts = req.systemInstruction?.parts;
  if (!parts?.length) return { changed: false, movedLines: 0 };
  const volatile: string[] = [];
  let moved = 0;
  const kept: GPart[] = [];
  for (const p of parts) {
    if (typeof p.text !== "string") {
      kept.push(p);
      continue;
    }
    const s = splitStable(p.text, marker);
    if (s.method === "none") {
      kept.push(p);
      continue;
    }
    moved += s.movedLines || 1;
    if (s.stable) kept.push({ ...p, text: s.stable });
    if (s.volatile) volatile.push(s.volatile);
  }
  if (!volatile.length) return { changed: false, movedLines: 0 };
  req.systemInstruction = { ...req.systemInstruction!, parts: kept };
  const ctx: GPart = { text: `Session context:\n${volatile.join("\n")}` };
  const firstUser = req.contents.findIndex((c) => (c.role ?? "user") === "user");
  if (firstUser >= 0) {
    const c = req.contents[firstUser]!;
    req.contents[firstUser] = { ...c, parts: [ctx, ...c.parts] };
  } else {
    req.contents.unshift({ role: "user", parts: [ctx] });
  }
  return { changed: true, movedLines: moved };
}

export function geminiLint(req: GRequest, model: string): Finding[] {
  const out: Finding[] = [];
  if (req.cachedContent && !explicitCacheSupported(model)) {
    out.push({
      rule: "gm-explicit-cache-unsupported",
      severity: "error",
      message: `${model} does not support explicit caching (cachedContent); Google supports only implicit caching from Gemini 4 Argon onward.`,
      fix: "Remove cachedContent and rely on implicit caching with a stable, front-loaded prefix.",
    });
  }
  const ps = geminiPositions(req, model);
  const head = ps.filter((p) => p.section !== "messages");
  for (const p of head) {
    const hits = findVolatile(p.text);
    if (hits.length) {
      out.push({
        rule: "gm-volatile-in-system",
        severity: "error",
        path: p.path,
        message: `Per-job content (${hits.map((h) => `${h.rule}: "${h.sample}"`).join("; ")}) sits in the system instruction, so no two jobs share a prefix and implicit caching can never hit.`,
        fix: "Token-Saver save mode moves it into the first user turn automatically (`npm run proxy`).",
      });
    }
  }
  const headTokens = head.reduce((s, p) => s + p.estTokens, 0);
  const min = geminiMinTokens(model);
  if (headTokens > 0 && headTokens < min) {
    out.push({
      rule: "gm-below-minimum",
      severity: "warn",
      message: `Shared head is ~${headTokens} tokens; ${model} only caches prefixes of ${min}+ tokens, so the stable instructions never hit the cache on their own.`,
      fix: "Move more stable content (rules, tool docs, reference material) to the front, ahead of the conversation.",
    });
  }
  return out;
}

export function geminiLintPair(prev: GRequest, next: GRequest, prevModel: string, nextModel: string): Finding[] {
  const out: Finding[] = [];
  if (prevModel !== nextModel) {
    out.push({
      rule: "model-switch",
      severity: "error",
      message: `Model changed ${prevModel} → ${nextModel} mid-session; implicit caches are per model.`,
      fix: "Assign models per session.",
    });
  }
  if (JSON.stringify(prev.generationConfig?.thinkingConfig ?? null) !== JSON.stringify(next.generationConfig?.thinkingConfig ?? null)) {
    out.push({ rule: "thinking-switch", severity: "warn", message: "thinkingConfig changed mid-session.", fix: "Keep thinking settings fixed for a session." });
  }
  const a = geminiPositions(prev, prevModel);
  const b = geminiPositions(next, nextModel);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i]!.prefixHash === b[i]!.prefixHash) continue;
    const keyOrderOnly = a[i]!.canonicalHash === b[i]!.canonicalHash;
    out.push({
      rule: keyOrderOnly ? "key-order-instability" : a[i]!.section === "tools" ? "tools-changed" : "prefix-diverged",
      severity: a[i]!.section === "messages" && !keyOrderOnly ? "warn" : "error",
      path: a[i]!.path,
      message: keyOrderOnly ? `${a[i]!.path}: same content, different JSON key order.` : `Prefix diverges at ${a[i]!.path}.`,
      fix:
        a[i]!.section === "messages"
          ? "Append new turns instead of rewriting earlier ones."
          : "Keep tools and system instruction byte-identical across requests.",
    });
    break;
  }
  return out;
}

/** Map usageMetadata onto Token-Saver's Usage. promptTokenCount includes cached tokens; thinking is output. */
export function geminiUsage(u: Record<string, any> | undefined): Usage {
  if (!u) return emptyUsage();
  const prompt = Number(u.promptTokenCount ?? 0);
  const cached = Number(u.cachedContentTokenCount ?? 0);
  return {
    input_tokens: Math.max(0, prompt - cached),
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: 0,
    output_tokens: Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0),
  };
}

function toolCallsOf(body: any): string[] {
  const parts: GPart[] = body?.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.functionCall?.name).filter((n): n is string => typeof n === "string");
}

export function geminiSummarizeJSON(body: any, model?: string): ResponseSummary {
  // A non-SSE stream returns a JSON array of chunks; a plain call returns one object.
  const chunks: any[] = Array.isArray(body) ? body : [body];
  const s: ResponseSummary = { usage: emptyUsage(), toolCalls: [], model };
  for (const c of chunks) {
    if (c?.usageMetadata) s.usage = geminiUsage(c.usageMetadata);
    s.toolCalls.push(...toolCallsOf(c));
    const fr = c?.candidates?.[0]?.finishReason;
    if (fr) s.stopReason = fr;
    if (c?.modelVersion) s.model = c.modelVersion;
    if (c?.responseId) s.id = c.responseId;
  }
  return s;
}

/** Parser for `streamGenerateContent?alt=sse`: each event's data is one response chunk. */
export class GeminiSSEParser {
  private buf = "";
  summary: ResponseSummary = { usage: emptyUsage(), toolCalls: [] };
  sawUsage = false;
  constructor(model?: string) {
    this.summary.model = model;
  }
  push(chunk: string): void {
    this.buf += chunk.replace(/\r\n/g, "\n");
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
    if (!data) return;
    let ev: any;
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    if (ev.usageMetadata) {
      this.summary.usage = geminiUsage(ev.usageMetadata);
      this.sawUsage = true;
    }
    this.summary.toolCalls.push(...toolCallsOf(ev));
    const fr = ev?.candidates?.[0]?.finishReason;
    if (fr) this.summary.stopReason = fr;
    if (ev.modelVersion) this.summary.model = ev.modelVersion;
  }
}
