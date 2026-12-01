import { findVolatile, positions, type MessagesRequest, type Position } from "./prefix.ts";
import { priceFor } from "./pricing.ts";

export type Severity = "error" | "warn" | "info";

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
  path?: string;
  fix: string;
}

const LOOKBACK = 20;
const MAX_BREAKPOINTS = 4;

/** Lint one request for cache structure problems documented by Anthropic. */
export function lintRequest(req: MessagesRequest): Finding[] {
  const ps = positions(req);
  const out: Finding[] = [];
  const bps = ps.filter((p) => p.breakpoint);
  const auto = req.cache_control !== undefined;
  const totalSlots = bps.length + (auto ? 1 : 0);
  const tier = priceFor(req.model);

  if (totalSlots === 0) {
    const est = ps.reduce((s, p) => s + p.estTokens, 0);
    out.push({
      rule: "no-breakpoint",
      severity: est > (tier?.minCacheable ?? 1024) ? "error" : "info",
      message: `No cache_control anywhere; ~${est} input tokens are billed at full price on every call.`,
      fix: "Add a breakpoint on the last block that is identical across requests (usually the last tool or the end of the static system prompt).",
    });
  }

  if (totalSlots > MAX_BREAKPOINTS) {
    out.push({
      rule: "too-many-breakpoints",
      severity: "error",
      message: `${totalSlots} cache breakpoints (max ${MAX_BREAKPOINTS}, automatic caching uses one slot). The API returns 400.`,
      fix: "Keep at most 4: tools, static system, slow-changing context, conversation tail.",
    });
  }

  // Volatile bytes at or before the first breakpoint: every request writes a fresh entry.
  const first = bps[0];
  if (first) {
    for (const p of ps.slice(0, first.index + 1)) {
      const hits = findVolatile(p.text);
      if (hits.length) {
        out.push({
          rule: "volatile-before-breakpoint",
          severity: "error",
          path: p.path,
          message: `Per-job content (${hits.map((h) => `${h.rule}: "${h.sample}"`).join("; ")}) sits inside the cached prefix ending at ${first.path}. The prefix hash changes every job, so it is written and never read.`,
          fix: "Token-Saver save mode moves it after the reusable part automatically (`npm run proxy`). Developers: see stabilizeRequest or the token-saver marker.",
        });
      }
    }
    const prefixTokens = ps.slice(0, first.index + 1).reduce((s, p) => s + p.estTokens, 0);
    if (tier && prefixTokens < tier.minCacheable) {
      out.push({
        rule: "below-minimum",
        severity: "warn",
        path: first.path,
        message: `Prefix up to the first breakpoint is ~${prefixTokens} tokens; ${req.model} caches only ${tier.minCacheable}+. It silently will not cache.`,
        fix: "Move the breakpoint later or move more static content (reference index, rules) in front of it.",
      });
    }
  }

  // TTL ordering: 1h entries must precede 5m entries.
  let seen5m = false;
  for (const p of bps) {
    const ttl = p.breakpoint?.ttl ?? "5m";
    if (ttl === "5m") seen5m = true;
    else if (seen5m) {
      out.push({
        rule: "ttl-order",
        severity: "error",
        path: p.path,
        message: "A 1h breakpoint appears after a 5m breakpoint; longer TTLs must come first.",
        fix: "Put 1h breakpoints on the earliest, most stable blocks.",
      });
    }
  }

  // Lookback gap between consecutive breakpoints (counted in slots).
  for (let i = 1; i < bps.length; i++) {
    const gap = bps[i]!.slot - bps[i - 1]!.slot;
    if (gap >= LOOKBACK) {
      out.push({
        rule: "lookback-gap",
        severity: "warn",
        path: bps[i]!.path,
        message: `${gap} lookback slots between ${bps[i - 1]!.path} and ${bps[i]!.path}; the 20-slot window can miss the previous turn's write.`,
        fix: "Add an intermediate breakpoint or move the conversation breakpoint forward every turn.",
      });
    }
  }

  // Breakpoint on the very last block when that block is volatile (common with automatic caching).
  const last = ps[ps.length - 1];
  if (auto && last && last.section !== "messages" && findVolatile(last.text).length) {
    out.push({
      rule: "auto-cache-on-volatile",
      severity: "warn",
      path: last.path,
      message: "Automatic caching places its breakpoint on the last block, which contains per-request content.",
      fix: "Use an explicit breakpoint on the last stable block instead.",
    });
  }

  // Prewarm constraints.
  if (req.max_tokens === 0) {
    const bad = [
      req.stream ? "stream" : "",
      (req.thinking as { type?: string } | undefined)?.type === "enabled" ? "thinking" : "",
      req.output_config?.format ? "output_config.format" : "",
    ].filter(Boolean);
    if (bad.length) {
      out.push({
        rule: "prewarm-invalid",
        severity: "error",
        message: `max_tokens: 0 is rejected with ${bad.join(", ")}.`,
        fix: "Strip those fields from the pre-warm request (buildPrewarm does this).",
      });
    }
  }
  return out;
}

function sameSession(a: MessagesRequest, b: MessagesRequest): boolean {
  // b should extend a's messages; we only need a rough check.
  return b.messages.length >= a.messages.length;
}

/** Compare two consecutive requests of one session and explain what will miss. */
export function lintPair(prev: MessagesRequest, next: MessagesRequest): Finding[] {
  const out: Finding[] = [];
  if (prev.model !== next.model) {
    out.push({
      rule: "model-switch",
      severity: "error",
      message: `Model changed ${prev.model} → ${next.model} mid-session; the cache is pinned per model, so the whole prefix is rewritten.`,
      fix: "Assign models per session, not per request (token-saver experiments do this).",
    });
  }
  if ((prev.output_config?.effort ?? null) !== (next.output_config?.effort ?? null)) {
    out.push({
      rule: "effort-switch",
      severity: "warn",
      message: `Effort changed ${prev.output_config?.effort ?? "default"} → ${next.output_config?.effort ?? "default"}; message caches are invalidated.`,
      fix: "Keep effort fixed for a session, or carry per-message effort in a role:system message where supported.",
    });
  }
  if (JSON.stringify(prev.thinking ?? null) !== JSON.stringify(next.thinking ?? null)) {
    out.push({
      rule: "thinking-switch",
      severity: "warn",
      message: "Thinking configuration changed; message caches are invalidated.",
      fix: "Fix the thinking config per session.",
    });
  }
  const a = positions(prev);
  const b = positions(next);
  const firstDiff = firstDivergence(a, b);
  if (firstDiff && sameSession(prev, next)) {
    const pa = a[firstDiff.index];
    const pb = b[firstDiff.index];
    if (pa && pb) {
      const keyOrderOnly = pa.canonicalHash === pb.canonicalHash;
      out.push({
        rule: keyOrderOnly ? "key-order-instability" : pa.section === "tools" ? "tools-changed" : "prefix-diverged",
        severity: pa.section === "messages" && !keyOrderOnly ? "warn" : "error",
        path: pa.path,
        message: keyOrderOnly
          ? `${pa.path} has the same content but different JSON key order; the bytes differ, so the cache misses from here on.`
          : `Prefix diverges at ${pa.path} (${pa.section}). Everything after it is re-written to cache.`,
        fix: keyOrderOnly
          ? "Serialize tool inputs and schemas with stable key order."
          : pa.section === "tools"
            ? "Freeze tool definitions per agent; add tools mid-conversation with the inline-tools beta instead of editing the array."
            : "Never edit earlier blocks; append new instructions as a mid-conversation system message.",
      });
    }
  }
  return out;
}

export function firstDivergence(a: Position[], b: Position[]): { index: number } | undefined {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i]!.prefixHash !== b[i]!.prefixHash) return { index: i };
  return undefined;
}

export function formatFindings(fs: Finding[]): string {
  if (!fs.length) return "No cache-structure problems found.";
  return fs.map((f) => `${f.severity.toUpperCase().padEnd(5)} ${f.rule}${f.path ? ` @ ${f.path}` : ""}\n      ${f.message}\n      fix: ${f.fix}`).join("\n");
}
