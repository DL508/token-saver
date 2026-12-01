import type { ContentBlock, MessagesRequest } from "./prefix.ts";

/**
 * Build a max_tokens: 0 pre-warm request from a real request: same model, tools, system and
 * effort (they are rendered into the prompt), breakpoint on the last system block, a placeholder
 * user turn, and none of the fields that a zero-token budget rejects.
 * Unlike a keep-alive that asks the model to reply "OK", this bills zero output tokens.
 */
export function buildPrewarm(req: MessagesRequest, ttl?: "5m" | "1h"): MessagesRequest {
  const system: ContentBlock[] = typeof req.system === "string" ? [{ type: "text", text: req.system }] : (req.system ?? []).map((b) => ({ ...b }));
  const tools = (req.tools ?? []).map((t) => ({ ...t }));
  const hasBreakpoint = system.some((b) => b.cache_control) || tools.some((t) => t.cache_control);
  if (!hasBreakpoint) {
    const target = system[system.length - 1] ?? tools[tools.length - 1];
    if (target) target.cache_control = ttl ? { type: "ephemeral", ttl } : { type: "ephemeral" };
  }
  const out: MessagesRequest = {
    model: req.model,
    max_tokens: 0,
    system,
    messages: [{ role: "user", content: "warmup" }],
  };
  if (tools.length) out.tools = tools;
  if (req.output_config?.effort) out.output_config = { effort: req.output_config.effort };
  if (req.thinking && (req.thinking as { type?: string }).type !== "enabled") out.thinking = req.thinking;
  return out;
}
