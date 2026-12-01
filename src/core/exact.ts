/**
 * Exact token counts from the providers' own counting endpoints — the ground truth for a model's
 * real tokenizer (Claude models from Opus 4.7 onward use a newer tokenizer than earlier ones; no
 * single offline tokenizer is right for every provider).
 *
 *  - Anthropic: POST /v1/messages/count_tokens → { input_tokens }. Free, separately rate-limited,
 *    counts under the tokenizer of the model passed. Accepts the Messages inputs (model, system,
 *    tools, messages, tool_choice, thinking); generation-only fields such as max_tokens are dropped.
 *  - Gemini:    POST /v1beta/models/{model}:countTokens → { totalTokens }. Wrapping the request in
 *    `generateContentRequest` makes the count include systemInstruction and tools.
 *
 * Body builders and response readers are pure (unit-tested against mocks); `exactCount` does the fetch.
 * OpenAI and Bedrock are not covered here: use calibration from the ledger for those.
 */
import type { MessagesRequest } from "./prefix.ts";
import type { GRequest } from "./gemini.ts";

export type ExactProvider = "anthropic" | "gemini";

const ANTHROPIC_COUNT_FIELDS = ["model", "system", "tools", "messages", "tool_choice", "thinking"] as const;

export function anthropicCountBody(req: MessagesRequest): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of ANTHROPIC_COUNT_FIELDS) if (req[k] !== undefined) out[k] = req[k];
  return out;
}

export function geminiCountBody(req: GRequest, model: string): Record<string, unknown> {
  const { contents, systemInstruction, tools, toolConfig } = req;
  return {
    generateContentRequest: {
      model: model.startsWith("models/") ? model : `models/${model}`,
      contents,
      ...(systemInstruction ? { systemInstruction } : {}),
      ...(tools ? { tools } : {}),
      ...(toolConfig ? { toolConfig } : {}),
    },
  };
}

export interface ExactOptions {
  provider: ExactProvider;
  model: string;
  key: string;
  /** Override the API base (tests, gateways). */
  base?: string;
  fetchImpl?: typeof fetch;
}

/** Ask the provider for the exact input-token count of a request. Throws with the provider's message on error. */
export async function exactCount(body: unknown, o: ExactOptions): Promise<number> {
  const f = o.fetchImpl ?? fetch;
  if (o.provider === "anthropic") {
    const base = (o.base ?? process.env.TOKEN_SAVER_UPSTREAM ?? "https://api.anthropic.com").replace(/\/$/, "");
    const res = await f(`${base}/v1/messages/count_tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": o.key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(anthropicCountBody({ ...(body as MessagesRequest), model: o.model })),
    });
    const j = (await res.json().catch(() => ({}))) as { input_tokens?: number; error?: { message?: string } };
    if (!res.ok || typeof j.input_tokens !== "number")
      throw new Error(`anthropic count_tokens ${res.status}: ${j.error?.message ?? "no input_tokens in response"}`);
    return j.input_tokens;
  }
  const base = (o.base ?? process.env.TOKEN_SAVER_GEMINI_UPSTREAM ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const id = o.model.replace(/^models\//, "");
  const res = await f(`${base}/v1beta/models/${encodeURIComponent(id)}:countTokens`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": o.key },
    body: JSON.stringify(geminiCountBody(body as GRequest, id)),
  });
  const j = (await res.json().catch(() => ({}))) as { totalTokens?: number; error?: { message?: string } };
  if (!res.ok || typeof j.totalTokens !== "number") throw new Error(`gemini countTokens ${res.status}: ${j.error?.message ?? "no totalTokens in response"}`);
  return j.totalTokens;
}
