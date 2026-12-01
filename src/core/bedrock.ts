/**
 * Amazon Bedrock support: the Converse API
 *   POST /model/{modelId}/converse
 *   POST /model/{modelId}/converse-stream   (AWS binary event-stream)
 *
 * Rules implemented from the Bedrock prompt-caching guide (fetched 2026-10-19):
 *  - Explicit cache checkpoints are standalone `{ "cachePoint": { "type": "default", "ttl"?: "5m"|"1h" } }`
 *    blocks in `toolConfig.tools`, `system`, or message `content`. Order: tools → system → messages;
 *    changing an earlier section invalidates later ones.
 *  - Up to 4 checkpoints per request on Claude. The per-model minimum applies cumulatively to the
 *    prefix before each checkpoint; below it the request still succeeds but nothing is cached.
 *  - TTL defaults to 5 minutes; "1h" is supported on Claude Fable/Opus 5.x, Opus 4.5–4.8, Sonnet 5,
 *    Sonnet 4.5/4.6 and Haiku 4.5. Longer TTLs must appear before shorter ones.
 *  - usage.inputTokens EXCLUDES cached tokens: total = inputTokens + cacheReadInputTokens +
 *    cacheWriteInputTokens (like Anthropic, unlike OpenAI and Gemini).
 *
 * AUTHENTICATION — the deciding constraint. A SigV4 signature covers the request's host and body, so
 * a SigV4-signed request cannot be forwarded through any proxy (the client signs for the proxy's host)
 * and can never be rewritten. Token-Saver therefore supports Bedrock through Bedrock API keys
 * (`Authorization: Bearer …`, e.g. AWS_BEARER_TOKEN_BEDROCK). SigV4 requests are detected and the
 * operator is told why they fail, rather than failing silently.
 */
import { createHash } from "node:crypto";
import { canonicalJSON, findVolatile, splitStable, DEFAULT_MARKER, type Position } from "./prefix.ts";
import type { Finding } from "./lint.ts";
import { blockTokens } from "./tokenize.ts";
import { emptyUsage, normalizeModelId, priceFor, type Usage } from "./pricing.ts";
import type { ResponseSummary } from "./usage.ts";

export interface CachePoint {
  type: "default";
  ttl?: "5m" | "1h";
}
export interface BBlock {
  text?: string;
  cachePoint?: CachePoint;
  toolUse?: { name?: string; [k: string]: unknown };
  toolResult?: unknown;
  toolSpec?: unknown;
  [k: string]: unknown;
}
export interface BMessage {
  role: "user" | "assistant";
  content: BBlock[];
}
export interface BRequest {
  messages: BMessage[];
  system?: BBlock[];
  toolConfig?: { tools?: BBlock[]; [k: string]: unknown };
  inferenceConfig?: unknown;
  additionalModelRequestFields?: unknown;
  [k: string]: unknown;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const PATH_RE = /\/model\/([^/]+)\/(converse|converse-stream)(?:\?|$)/;

export function bedrockRoute(path: string): { model: string; stream: boolean } | undefined {
  const m = PATH_RE.exec(path);
  if (!m) return undefined;
  return { model: decodeURIComponent(m[1]!), stream: m[2] === "converse-stream" };
}

/** True when the request carries an AWS SigV4 signature (which no proxy can forward or rewrite). */
export function isSigV4(headers: Record<string, string | string[] | undefined>): boolean {
  const a = headers["authorization"];
  const v = Array.isArray(a) ? a[0] : a;
  return typeof v === "string" && v.startsWith("AWS4-HMAC-SHA256");
}

/** Minimums from Bedrock's own table; note Opus 4.7 is 4,096 on Bedrock vs 2,048 on Anthropic's API. */
const BEDROCK_MIN: Record<string, number> = { "claude-opus-4-7": 4096 };
const NO_1H = /claude-3-[57]/; // Claude 3.5 Sonnet v2 and 3.7 Sonnet: 5-minute TTL only

/** Strip Bedrock region/vendor prefixes and version suffixes: "us.anthropic.claude-sonnet-5-5" → "claude-sonnet-5-5". */
export function bedrockBaseModel(model: string): string {
  return normalizeModelId(model);
}

export function bedrockMinTokens(model: string): number {
  const base = bedrockBaseModel(model);
  return BEDROCK_MIN[base] ?? priceFor(base)?.minCacheable ?? 1024;
}

const blockText = (b: BBlock) => (typeof b.text === "string" ? b.text : JSON.stringify(b));

export interface BPosition extends Position {
  cachePoint?: CachePoint;
}

/** Flatten in Bedrock's processing order: tools → system → messages. cachePoints mark the prior block. */
export function bedrockPositions(req: BRequest, model: string): BPosition[] {
  const out: BPosition[] = [];
  let chain = sha(`model:${bedrockBaseModel(model)}`);
  const visit = (section: Position["section"], path: string, b: BBlock) => {
    if (b.cachePoint) {
      const prev = out[out.length - 1];
      if (prev) prev.cachePoint = b.cachePoint;
      return;
    }
    const raw = JSON.stringify(b);
    chain = sha(chain + raw);
    out.push({
      index: out.length,
      section,
      path,
      blockType: section === "tools" ? "tool" : "text",
      blockHash: sha(raw),
      canonicalHash: sha(canonicalJSON(b)),
      prefixHash: chain,
      estTokens: blockTokens(raw, section !== "tools" && typeof b.text === "string" ? b.text : undefined, model),
      slot: out.length,
      text: blockText(b),
    });
  };
  (req.toolConfig?.tools ?? []).forEach((t, i) => visit("tools", `toolConfig.tools[${i}]`, t));
  (req.system ?? []).forEach((b, i) => visit("system", `system[${i}]`, b));
  req.messages.forEach((m, mi) => m.content.forEach((b, bi) => visit("messages", `messages[${mi}].content[${bi}]`, b)));
  return out;
}

export function countCachePoints(req: BRequest): number {
  const all = [...(req.toolConfig?.tools ?? []), ...(req.system ?? []), ...req.messages.flatMap((m) => m.content)];
  return all.filter((b) => b.cachePoint).length;
}

/** The shared cache key: through the last checkpoint in tools/system, else all of tools + system. */
export function bedrockCachedPrefix(req: BRequest, model: string): { hash: string; tokens: number; ttl?: "5m" | "1h" } {
  const ps = bedrockPositions(req, model);
  const head = ps.filter((p) => p.section !== "messages");
  const cps = head.filter((p) => p.cachePoint);
  const end = cps.length ? cps[cps.length - 1]! : head[head.length - 1];
  if (!end) return { hash: sha(`model:${bedrockBaseModel(model)}`), tokens: 0 };
  return {
    hash: end.prefixHash,
    tokens: ps.slice(0, end.index + 1).reduce((s, p) => s + p.estTokens, 0),
    ttl: end.cachePoint ? (end.cachePoint.ttl ?? "5m") : undefined,
  };
}

export interface BStabilizeReport {
  changed: boolean;
  movedLines: number;
  cachePointAdded: boolean;
}

/**
 * Rebuild `system` as [stable text…, cachePoint, volatile text], so the checkpoint ends on bytes every
 * job shares and per-job details still reach the model. Keeps an existing checkpoint's TTL. Never
 * exceeds 4 checkpoints. Only call this for Bearer-authenticated requests (SigV4 bodies are signed).
 */
export function bedrockStabilize(req: BRequest, model: string, opts: { marker?: string; ttl?: "5m" | "1h" } = {}): BStabilizeReport {
  const marker = opts.marker ?? DEFAULT_MARKER;
  // Only Claude models are documented to accept explicit cachePoints on every field; never add one
  // to a model that may reject it. Volatile text is still moved for every model (helps implicit caching).
  const canAddCp = bedrockBaseModel(model).startsWith("claude");
  const sys = req.system;
  if (!sys?.length) return { changed: false, movedLines: 0, cachePointAdded: false };
  const existingCp = sys.find((b) => b.cachePoint)?.cachePoint;
  const stable: BBlock[] = [];
  const volatile: string[] = [];
  let moved = 0;
  for (const b of sys) {
    if (b.cachePoint) continue;
    if (typeof b.text !== "string") {
      stable.push(b);
      continue;
    }
    const s = splitStable(b.text, marker);
    if (s.method === "none") stable.push(b);
    else {
      moved += s.movedLines || 1;
      if (s.stable) stable.push({ ...b, text: s.stable });
      if (s.volatile) volatile.push(s.volatile);
    }
  }
  const othersCps = countCachePoints(req) - sys.filter((b) => b.cachePoint).length;
  const needCp = canAddCp && !existingCp && othersCps < 4;
  if (!volatile.length && !needCp) return { changed: false, movedLines: 0, cachePointAdded: false };
  const cp: CachePoint = existingCp ?? (opts.ttl ? { type: "default", ttl: opts.ttl } : { type: "default" });
  const rebuilt: BBlock[] = [...stable];
  if (existingCp || needCp) rebuilt.push({ cachePoint: cp });
  if (volatile.length) rebuilt.push({ text: `Session context:\n${volatile.join("\n")}` });
  req.system = rebuilt;
  return { changed: true, movedLines: moved, cachePointAdded: needCp };
}

export function bedrockLint(req: BRequest, model: string, opts: { sigv4?: boolean } = {}): Finding[] {
  const out: Finding[] = [];
  if (opts.sigv4) {
    out.push({
      rule: "br-sigv4-through-proxy",
      severity: "error",
      message: "This request is SigV4-signed. The signature covers the host and body, so it cannot pass through any proxy and will be rejected by AWS.",
      fix: "Use a Bedrock API key instead (AWS_BEARER_TOKEN_BEDROCK → Authorization: Bearer …); or call Bedrock directly without Token-Saver.",
    });
  }
  const ps = bedrockPositions(req, model);
  const base = bedrockBaseModel(model);
  const isClaude = base.startsWith("claude");
  const n = countCachePoints(req);
  if (n > 4) {
    out.push({
      rule: "br-too-many-cachepoints",
      severity: "error",
      message: `${n} cachePoints; Bedrock allows at most 4 per request.`,
      fix: "Keep at most 4: tools, system, slow-changing context, conversation tail.",
    });
  }
  const cps = ps.filter((p) => p.cachePoint);
  const firstCp = cps[0];
  if (firstCp) {
    for (const p of ps.slice(0, firstCp.index + 1)) {
      const hits = findVolatile(p.text);
      if (hits.length) {
        out.push({
          rule: "br-volatile-before-cachepoint",
          severity: "error",
          path: p.path,
          message: `Per-job content (${hits.map((h) => `${h.rule}: "${h.sample}"`).join("; ")}) sits before the first cachePoint, so the checkpoint changes every job and is written but never read.`,
          fix: "Token-Saver save mode moves it after the checkpoint (`npm run proxy`, Bearer auth only).",
        });
      }
    }
    const min = bedrockMinTokens(model);
    const tokens = ps.slice(0, firstCp.index + 1).reduce((s, p) => s + p.estTokens, 0);
    if (tokens < min) {
      out.push({
        rule: "br-below-minimum",
        severity: "warn",
        path: firstCp.path,
        message: `Prefix before the first cachePoint is ~${tokens} tokens; ${base} needs ${min}+. The request succeeds but nothing is cached.`,
        fix: "Move the checkpoint later or put more stable content before it.",
      });
    }
  } else if (isClaude) {
    const headTokens = ps.filter((p) => p.section !== "messages").reduce((s, p) => s + p.estTokens, 0);
    if (headTokens >= bedrockMinTokens(model)) {
      out.push({
        rule: "br-no-cachepoint",
        severity: "warn",
        message: `No cachePoint on a ${base} request with a ~${headTokens}-token stable head; Claude on Bedrock caches explicitly, so this head is billed at full price on every call.`,
        fix: 'Add {"cachePoint":{"type":"default"}} after the stable system text (save mode does this).',
      });
    }
  }
  let seen5m = false;
  for (const p of cps) {
    const ttl = p.cachePoint?.ttl ?? "5m";
    if (ttl === "1h" && NO_1H.test(base)) {
      out.push({
        rule: "br-ttl-unsupported",
        severity: "warn",
        path: p.path,
        message: `${base} supports only the 5-minute TTL on Bedrock.`,
        fix: "Drop ttl or switch to a newer Claude model.",
      });
    }
    if (ttl === "5m") seen5m = true;
    else if (seen5m)
      out.push({
        rule: "ttl-order",
        severity: "error",
        path: p.path,
        message: "A 1h cachePoint appears after a 5m one; longer TTLs must come first.",
        fix: "Put 1h checkpoints on the earliest, most stable blocks.",
      });
  }
  return out;
}

export function bedrockLintPair(prev: BRequest, next: BRequest, prevModel: string, nextModel: string): Finding[] {
  const out: Finding[] = [];
  if (bedrockBaseModel(prevModel) !== bedrockBaseModel(nextModel)) {
    out.push({
      rule: "model-switch",
      severity: "error",
      message: `Model changed ${prevModel} → ${nextModel} mid-session; caches are per model.`,
      fix: "Assign models per session.",
    });
  }
  const a = bedrockPositions(prev, prevModel);
  const b = bedrockPositions(next, nextModel);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i]!.prefixHash === b[i]!.prefixHash) continue;
    const keyOrderOnly = a[i]!.canonicalHash === b[i]!.canonicalHash;
    out.push({
      rule: keyOrderOnly ? "key-order-instability" : a[i]!.section === "tools" ? "tools-changed" : "prefix-diverged",
      severity: a[i]!.section === "messages" && !keyOrderOnly ? "warn" : "error",
      path: a[i]!.path,
      message: keyOrderOnly ? `${a[i]!.path}: same content, different JSON key order.` : `Prefix diverges at ${a[i]!.path}.`,
      fix: "Changing tools invalidates system and messages caches; keep earlier sections byte-identical.",
    });
    break;
  }
  return out;
}

/** inputTokens already excludes cached tokens, so the mapping is direct. */
export function bedrockUsage(u: Record<string, any> | undefined): Usage {
  if (!u) return emptyUsage();
  return {
    input_tokens: Number(u.inputTokens ?? 0),
    cache_read_input_tokens: Number(u.cacheReadInputTokens ?? 0),
    cache_creation_input_tokens: Number(u.cacheWriteInputTokens ?? 0),
    output_tokens: Number(u.outputTokens ?? 0),
  };
}

export function bedrockSummarizeJSON(body: any, model?: string): ResponseSummary {
  const content: BBlock[] = body?.output?.message?.content ?? [];
  return {
    model,
    usage: bedrockUsage(body?.usage),
    stopReason: body?.stopReason,
    toolCalls: content.map((b) => b.toolUse?.name).filter((n): n is string => typeof n === "string"),
  };
}

/**
 * Incremental parser for the AWS event-stream binary format used by ConverseStream. Each message is
 *   [total length u32][headers length u32][prelude CRC u32][headers][payload][message CRC u32]
 * Headers carry `:event-type` (e.g. "metadata", "contentBlockStart", "messageStop"); the payload is
 * JSON. Token-Saver only reads the stream (it is forwarded unchanged), so CRCs are not re-verified here.
 */
export class EventStreamParser {
  private buf = Buffer.alloc(0);
  summary: ResponseSummary = { usage: emptyUsage(), toolCalls: [] };
  sawUsage = false;
  constructor(model?: string) {
    this.summary.model = model;
  }

  push(chunk: Uint8Array): void {
    this.buf = Buffer.concat([this.buf, Buffer.from(chunk)]);
    while (this.buf.length >= 12) {
      const total = this.buf.readUInt32BE(0);
      if (total < 16 || total > 16 * 1024 * 1024) {
        this.buf = Buffer.alloc(0); // corrupt framing: stop parsing rather than spin
        return;
      }
      if (this.buf.length < total) return;
      const headersLen = this.buf.readUInt32BE(4);
      const headers = parseHeaders(this.buf.subarray(12, 12 + headersLen));
      const payload = this.buf.subarray(12 + headersLen, total - 4);
      this.buf = this.buf.subarray(total);
      this.onMessage(headers, payload);
    }
  }

  end(): ResponseSummary {
    return this.summary;
  }

  private onMessage(headers: Record<string, string>, payload: Buffer) {
    if (headers[":message-type"] && headers[":message-type"] !== "event") return;
    let body: any;
    try {
      body = JSON.parse(payload.toString("utf8"));
    } catch {
      return;
    }
    switch (headers[":event-type"]) {
      case "metadata":
        if (body.usage) {
          this.summary.usage = bedrockUsage(body.usage);
          this.sawUsage = true;
        }
        break;
      case "contentBlockStart":
        if (body.start?.toolUse?.name) this.summary.toolCalls.push(body.start.toolUse.name);
        break;
      case "messageStop":
        if (body.stopReason) this.summary.stopReason = body.stopReason;
        break;
    }
  }
}

function parseHeaders(b: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < b.length) {
    const nameLen = b.readUInt8(i);
    i += 1;
    const name = b.subarray(i, i + nameLen).toString("utf8");
    i += nameLen;
    const type = b.readUInt8(i);
    i += 1;
    switch (type) {
      case 0:
      case 1:
        out[name] = String(type === 0);
        break;
      case 2:
        out[name] = String(b.readInt8(i));
        i += 1;
        break;
      case 3:
        out[name] = String(b.readInt16BE(i));
        i += 2;
        break;
      case 4:
        out[name] = String(b.readInt32BE(i));
        i += 4;
        break;
      case 5:
      case 8:
        out[name] = b.readBigInt64BE(i).toString();
        i += 8;
        break;
      case 6:
      case 7: {
        const len = b.readUInt16BE(i);
        i += 2;
        out[name] = type === 7 ? b.subarray(i, i + len).toString("utf8") : b.subarray(i, i + len).toString("base64");
        i += len;
        break;
      }
      case 9:
        out[name] = b.subarray(i, i + 16).toString("hex");
        i += 16;
        break;
      default:
        return out; // unknown header type: stop rather than misread
    }
  }
  return out;
}

/** Encode one event-stream message (with valid CRCs). Used by the mock service and tests. */
export function encodeEventStreamMessage(eventType: string, payload: unknown, crc32: (b: Uint8Array) => number): Buffer {
  const hdr = (name: string, value: string) => {
    const n = Buffer.from(name, "utf8");
    const v = Buffer.from(value, "utf8");
    const h = Buffer.alloc(1 + n.length + 1 + 2 + v.length);
    let o = 0;
    h.writeUInt8(n.length, o);
    o += 1;
    n.copy(h, o);
    o += n.length;
    h.writeUInt8(7, o);
    o += 1;
    h.writeUInt16BE(v.length, o);
    o += 2;
    v.copy(h, o);
    return h;
  };
  const headers = Buffer.concat([hdr(":event-type", eventType), hdr(":content-type", "application/json"), hdr(":message-type", "event")]);
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const total = 12 + headers.length + body.length + 4;
  const prelude = Buffer.alloc(8);
  prelude.writeUInt32BE(total, 0);
  prelude.writeUInt32BE(headers.length, 4);
  const preludeCrc = Buffer.alloc(4);
  preludeCrc.writeUInt32BE(crc32(prelude) >>> 0, 0);
  const withoutCrc = Buffer.concat([prelude, preludeCrc, headers, body]);
  const msgCrc = Buffer.alloc(4);
  msgCrc.writeUInt32BE(crc32(withoutCrc) >>> 0, 0);
  return Buffer.concat([withoutCrc, msgCrc]);
}
