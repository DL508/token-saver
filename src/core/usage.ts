import { emptyUsage, type Usage } from "./pricing.ts";

export interface ResponseSummary {
  id?: string;
  model?: string;
  usage: Usage;
  stopReason?: string;
  toolCalls: string[];
}

function mergeUsage(base: Usage, add: Partial<Usage> | undefined): Usage {
  if (!add) return base;
  return {
    input_tokens: add.input_tokens ?? base.input_tokens,
    output_tokens: add.output_tokens ?? base.output_tokens,
    cache_creation_input_tokens: add.cache_creation_input_tokens ?? base.cache_creation_input_tokens,
    cache_read_input_tokens: add.cache_read_input_tokens ?? base.cache_read_input_tokens,
    cache_creation: add.cache_creation ?? base.cache_creation,
  };
}

/** Summarize a non-streaming Messages API JSON response. */
export function summarizeJSON(body: unknown): ResponseSummary {
  const b = (body ?? {}) as { id?: string; model?: string; usage?: Partial<Usage>; stop_reason?: string; content?: { type: string; name?: string }[] };
  return {
    id: b.id,
    model: b.model,
    usage: mergeUsage(emptyUsage(), b.usage),
    stopReason: b.stop_reason,
    toolCalls: (b.content ?? []).filter((c) => c.type === "tool_use" && c.name).map((c) => c.name!),
  };
}

/** Incremental parser for Anthropic server-sent events. Feed chunks; read `summary` at the end. */
export class SSEUsageParser {
  private buf = "";
  summary: ResponseSummary = { usage: emptyUsage(), toolCalls: [] };
  /** True once the first event arrived: the cache entry written by this request is now readable. */
  started = false;

  push(chunk: string): void {
    this.buf += chunk;
    let cut: number;
    while ((cut = this.buf.indexOf("\n\n")) >= 0) {
      const frame = this.buf.slice(0, cut);
      this.buf = this.buf.slice(cut + 2);
      this.frame(frame);
    }
  }

  end(): ResponseSummary {
    if (this.buf.trim()) this.frame(this.buf);
    this.buf = "";
    return this.summary;
  }

  private frame(frame: string): void {
    const data = frame
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("");
    if (!data || data === "[DONE]") return;
    let ev: Record<string, any>;
    try {
      ev = JSON.parse(data);
    } catch {
      return;
    }
    this.started = true;
    switch (ev.type) {
      case "message_start":
        this.summary.id = ev.message?.id;
        this.summary.model = ev.message?.model;
        this.summary.usage = mergeUsage(this.summary.usage, ev.message?.usage);
        break;
      case "content_block_start":
        if (ev.content_block?.type === "tool_use" && ev.content_block.name) this.summary.toolCalls.push(ev.content_block.name);
        break;
      case "message_delta":
        this.summary.usage = mergeUsage(this.summary.usage, ev.usage);
        if (ev.delta?.stop_reason) this.summary.stopReason = ev.delta.stop_reason;
        break;
    }
  }
}

export function summarizeSSE(text: string): ResponseSummary {
  const p = new SSEUsageParser();
  p.push(text);
  return p.end();
}
