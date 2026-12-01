/**
 * Whole-request token estimates for any of the four supported request shapes, with a per-section
 * breakdown (tools / system / messages) and the shared cacheable prefix. Used by `token-saver tokens`.
 */
import { cachedPrefix, positions, type MessagesRequest, type Position } from "./prefix.ts";
import { oaCachedPrefix, oaPositions, type OARequest } from "./openai.ts";
import { geminiCachedPrefix, geminiPositions, type GRequest } from "./gemini.ts";
import { bedrockCachedPrefix, bedrockPositions, type BRequest } from "./bedrock.ts";
import { chars4Tokens } from "./tokenize.ts";

export type RequestProvider = "anthropic" | "openai" | "openai-chat" | "gemini" | "bedrock";

export interface RequestEstimate {
  provider: RequestProvider;
  model: string;
  total: number;
  sections: { tools: number; system: number; messages: number };
  /** Tokens in the shared prefix Token-Saver treats as the cache key. */
  prefix: number;
  /** The old characters ÷ 4 estimate over the same blocks, for comparison. */
  chars4Total: number;
}

/** Guess the request shape from its body. Bedrock needs --provider (its model lives in the URL). */
export function detectProvider(body: Record<string, unknown>): RequestProvider {
  if (Array.isArray(body.contents)) return "gemini";
  if (typeof body.model === "string" && (body.input !== undefined || body.instructions !== undefined)) return "openai";
  if (Array.isArray(body.messages) && typeof body.model !== "string") return "bedrock";
  if (
    Array.isArray(body.messages) &&
    body.max_tokens === undefined &&
    (body.messages as { role?: string }[]).some((m) => m.role === "system" || m.role === "developer")
  )
    return "openai-chat";
  return "anthropic";
}

export function estimateRequest(body: Record<string, unknown>, provider: RequestProvider, model?: string): RequestEstimate {
  let ps: Position[];
  let prefix: number;
  let m: string;
  switch (provider) {
    case "gemini":
      m = model ?? "gemini-3.8-flash";
      ps = geminiPositions(body as unknown as GRequest, m);
      prefix = geminiCachedPrefix(body as unknown as GRequest, m).tokens;
      break;
    case "bedrock":
      m = model ?? "us.anthropic.claude-sonnet-5-5";
      ps = bedrockPositions(body as unknown as BRequest, m);
      prefix = bedrockCachedPrefix(body as unknown as BRequest, m).tokens;
      break;
    case "openai":
    case "openai-chat": {
      const api = provider === "openai" ? "responses" : "chat";
      const r = body as unknown as OARequest;
      m = model ?? r.model;
      ps = oaPositions({ ...r, model: m }, api);
      prefix = oaCachedPrefix({ ...r, model: m }, api).tokens;
      break;
    }
    default: {
      const r = body as unknown as MessagesRequest;
      m = model ?? r.model;
      ps = positions({ ...r, model: m });
      prefix = cachedPrefix({ ...r, model: m }).tokens;
    }
  }
  const sections = { tools: 0, system: 0, messages: 0 };
  let chars4Total = 0;
  for (const p of ps) {
    sections[p.section] += p.estTokens;
    chars4Total += chars4Tokens(p.text);
  }
  return { provider, model: m, total: sections.tools + sections.system + sections.messages, sections, prefix, chars4Total };
}
