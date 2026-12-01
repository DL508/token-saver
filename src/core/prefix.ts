import { createHash } from "node:crypto";
import { blockTokens } from "./tokenize.ts";

/** Minimal shape of an Anthropic Messages API request body. */
export interface CacheControl {
  type: "ephemeral";
  ttl?: "5m" | "1h";
}
export interface ContentBlock {
  type: string;
  text?: string;
  cache_control?: CacheControl;
  [k: string]: unknown;
}
export interface ToolDef {
  name: string;
  description?: string;
  input_schema?: unknown;
  cache_control?: CacheControl;
  [k: string]: unknown;
}
export interface MessageParam {
  role: "user" | "assistant" | "system";
  content: string | ContentBlock[];
}
export interface MessagesRequest {
  model: string;
  max_tokens?: number;
  system?: string | ContentBlock[];
  tools?: ToolDef[];
  messages: MessageParam[];
  cache_control?: CacheControl;
  thinking?: unknown;
  output_config?: { effort?: string; format?: unknown; [k: string]: unknown };
  tool_choice?: unknown;
  stream?: boolean;
  [k: string]: unknown;
}

export type Section = "tools" | "system" | "messages";

/** One cacheable position in prefix order (tools → system → messages). */
export interface Position {
  index: number;
  section: Section;
  /** Human-readable locator, e.g. `system[1]` or `messages[3].content[0]`. */
  path: string;
  blockType: string;
  breakpoint?: CacheControl;
  /** Hash of this block alone (raw serialization). */
  blockHash: string;
  /** Hash of the block with sorted object keys. Differs from blockHash only in key order. */
  canonicalHash: string;
  /** Cumulative hash of every block up to and including this one. */
  prefixHash: string;
  /** Rough token estimate (chars / 4). Use API usage numbers when you have them. */
  estTokens: number;
  /** Lookback slot: runs of consecutive tool_use (or tool_result) blocks share one slot. */
  slot: number;
  text: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

export function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJSON(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function stripCache<T extends { cache_control?: unknown }>(b: T): Omit<T, "cache_control"> {
  const { cache_control: _ignored, ...rest } = b;
  return rest;
}

function textOf(b: unknown): string {
  if (typeof b === "string") return b;
  if (b && typeof b === "object") {
    const o = b as Record<string, unknown>;
    if (typeof o.text === "string") return o.text;
    if (typeof o.description === "string") return `${String(o.name ?? "")} ${o.description}`;
    return JSON.stringify(o);
  }
  return String(b);
}

/** Flatten a request into ordered cache positions with chained prefix hashes. */
export function positions(req: MessagesRequest): Position[] {
  const out: Position[] = [];
  let chain = sha(`model:${req.model}`);
  let slot = -1;
  let lastRun: string | undefined;
  const push = (section: Section, path: string, block: Record<string, unknown>, blockType: string) => {
    const bare = stripCache(block as { cache_control?: unknown });
    const raw = JSON.stringify(bare);
    chain = sha(chain + raw);
    const run = blockType === "tool_use" || blockType === "tool_result" ? blockType : undefined;
    if (!(run && run === lastRun)) slot += 1;
    lastRun = run;
    const text = textOf(block);
    out.push({
      index: out.length,
      section,
      path,
      blockType,
      breakpoint: (block as { cache_control?: CacheControl }).cache_control,
      blockHash: sha(raw),
      canonicalHash: sha(canonicalJSON(bare)),
      prefixHash: chain,
      estTokens: blockTokens(raw, typeof (block as { text?: unknown }).text === "string" ? (block as { text: string }).text : undefined, req.model),
      slot,
      text,
    });
  };
  (req.tools ?? []).forEach((t, i) => push("tools", `tools[${i}]`, t as Record<string, unknown>, "tool"));
  const sys = typeof req.system === "string" ? [{ type: "text", text: req.system }] : (req.system ?? []);
  sys.forEach((b, i) => push("system", `system[${i}]`, b, b.type));
  req.messages.forEach((m, mi) => {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    blocks.forEach((b, bi) => push("messages", `messages[${mi}].content[${bi}]`, { ...b, _role: m.role }, b.type));
  });
  return out;
}

/**
 * The cache key sessions can share: the prefix hash at the last breakpoint inside tools + system
 * (what the API actually stores), falling back to all of tools + system when there is none.
 * Volatile content after that breakpoint does not change it.
 */
export function cachedPrefix(req: MessagesRequest): { hash: string; tokens: number } {
  const ps = positions(req).filter((p) => p.section !== "messages");
  const bps = ps.filter((p) => p.breakpoint);
  const end = bps.length ? bps[bps.length - 1]! : ps[ps.length - 1];
  if (!end) return { hash: sha(`model:${req.model}`), tokens: 0 };
  return { hash: end.prefixHash, tokens: ps.slice(0, end.index + 1).reduce((s, p) => s + p.estTokens, 0) };
}

export function staticPrefixHash(req: MessagesRequest): string {
  return cachedPrefix(req).hash;
}

export interface VolatileMatch {
  rule: string;
  sample: string;
}

/** Content that typically changes per job/repo/day and silently busts a prefix cache. */
export const VOLATILE_RULES: { rule: string; re: RegExp }[] = [
  { rule: "iso-timestamp", re: /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/ },
  { rule: "date", re: /\b(today(?:'s date)? is|current date|date:)\s*[^\n]{4,40}/i },
  { rule: "iso-date", re: /\b20\d{2}-[01]\d-[0-3]\d\b/ },
  { rule: "uuid", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i },
  { rule: "git-sha", re: /\b[0-9a-f]{40}\b/ },
  { rule: "working-directory", re: /\b(working directory|cwd|current directory)\s*[:=]\s*\S+/i },
  { rule: "home-path", re: /(?:\/home\/|\/Users\/|C:\\Users\\)[^\s/\\]+/ },
  { rule: "temp-path", re: /(?:\/tmp\/|\/var\/folders\/|\/builds\/)[^\s]+/ },
  { rule: "epoch-ms", re: /\b1[6-9]\d{11}\b/ },
  { rule: "ci-job-id", re: /\b(CI_JOB_ID|GITHUB_RUN_ID|BUILD_ID|merge request !?\d+|MR !\d+|PR #\d+)\b/i },
];

export function findVolatile(text: string): VolatileMatch[] {
  const hits: VolatileMatch[] = [];
  for (const { rule, re } of VOLATILE_RULES) {
    const m = re.exec(text);
    if (m) hits.push({ rule, sample: m[0].slice(0, 60) });
  }
  return hits;
}

export const DEFAULT_MARKER = "<!-- token-saver:stable-end -->";

export interface SplitResult {
  stable: string;
  volatile: string;
  /** How the split point was found. */
  method: "marker" | "volatile-lines" | "none";
  movedLines: number;
}

/**
 * Split one system text into a stable head and a volatile tail.
 *  1. If `marker` is present, everything before it is stable (Cloudflare's approach).
 *  2. Otherwise, lines matching a volatile rule are moved, in order, to the tail.
 * The stable part keeps its original order, so it hashes identically across jobs.
 */
export function splitStable(text: string, marker = DEFAULT_MARKER): SplitResult {
  const at = text.indexOf(marker);
  if (at >= 0) {
    return {
      stable: text.slice(0, at).trimEnd(),
      volatile: text.slice(at + marker.length).trim(),
      method: "marker",
      movedLines: 0,
    };
  }
  const lines = text.split("\n");
  const keep: string[] = [];
  const moved: string[] = [];
  for (const line of lines) (findVolatile(line).length ? moved : keep).push(line);
  if (!moved.length) return { stable: text, volatile: "", method: "none", movedLines: 0 };
  return { stable: keep.join("\n").trimEnd(), volatile: moved.join("\n").trim(), method: "volatile-lines", movedLines: moved.length };
}

export interface StabilizeReport {
  changed: boolean;
  method: SplitResult["method"];
  movedLines: number;
  stableIndex: number;
}

/**
 * Rewrite an Anthropic request's system blocks so a breakpoint ends on bytes that every
 * job shares: [...stable blocks (breakpoint on the last), volatile tail block].
 * Leaves the request untouched when nothing volatile is found.
 */
export function stabilizeRequest(req: MessagesRequest, marker = DEFAULT_MARKER, ttl?: "5m" | "1h"): StabilizeReport {
  if (req.system === undefined) return { changed: false, method: "none", movedLines: 0, stableIndex: -1 };
  const blocks: ContentBlock[] = typeof req.system === "string" ? [{ type: "text", text: req.system }] : req.system.map((b) => ({ ...b }));
  const stableOut: ContentBlock[] = [];
  const volatileTexts: string[] = [];
  let method: SplitResult["method"] = "none";
  let moved = 0;
  for (const b of blocks) {
    if (b.type !== "text" || typeof b.text !== "string") {
      stableOut.push(b);
      continue;
    }
    const s = splitStable(b.text, marker);
    if (s.method !== "none") {
      method = method === "marker" ? method : s.method;
      moved += s.movedLines;
      if (s.stable) stableOut.push({ ...b, text: s.stable, cache_control: undefined });
      if (s.volatile) volatileTexts.push(s.volatile);
    } else {
      stableOut.push(b);
    }
  }
  if (method === "none") return { changed: false, method, movedLines: 0, stableIndex: -1 };
  // Keep the caller's TTL choice. Rebuilding the breakpoint must never silently downgrade a 1-hour
  // TTL to the 5-minute default: that turns cheap reads back into re-warms (see ttl.ts). An explicit
  // `ttl` argument wins; otherwise carry forward the longest TTL already present on the system blocks.
  const existingTtl = blocks.some((b) => b.cache_control?.ttl === "1h") ? "1h" : undefined;
  const keepTtl = ttl ?? existingTtl;
  for (const b of stableOut) delete b.cache_control;
  const last = stableOut[stableOut.length - 1];
  if (last) last.cache_control = keepTtl ? { type: "ephemeral", ttl: keepTtl } : { type: "ephemeral" };
  const out = [...stableOut];
  if (volatileTexts.length) out.push({ type: "text", text: volatileTexts.join("\n\n") });
  req.system = out;
  return { changed: true, method, movedLines: moved, stableIndex: stableOut.length - 1 };
}
