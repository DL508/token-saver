/**
 * A local imitation of OpenAI's GPT-5.6+ prompt cache, following the rules in OpenAI's
 * prompt-caching guide:
 *  - Writes happen at explicit `prompt_cache_breakpoint`s and (unless mode is "explicit") at an
 *    implicit breakpoint at the end of the latest message.
 *  - Reads look at lookup boundaries: explicit breakpoints, the implicit breakpoint, the end of the
 *    initial developer block, and up to 20 earlier message endings.
 *  - Only prefixes of at least 1,024 tokens are cached. Usage reports input_tokens (all),
 *    cached_tokens and cache_write_tokens.
 * One assumption is NOT documented by OpenAI and is labelled as such: an entry becomes readable
 * once the response that wrote it starts streaming (Anthropic documents this; OpenAI does not).
 * Token counts use Token-Saver's chars/4 estimate, so numbers are illustrative.
 */
import { createServer } from "node:http";
import { apiForPath, oaPositions, type OARequest } from "../src/core/openai.ts";

export async function mockOpenAI(delayMs = 150) {
  const store = new Map<string, number>(); // prefixHash -> readable-from time
  const received: OARequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const api = apiForPath(req.url ?? "") ?? "responses";
      const body = JSON.parse(Buffer.concat(chunks).toString()) as OARequest;
      received.push(body);
      const ps = oaPositions(body, api);
      const cum: number[] = [];
      ps.reduce((s, p, i) => (cum[i] = s + p.estTokens), 0);
      const total = cum[cum.length - 1] ?? 0;
      const mode = body.prompt_cache_options?.mode ?? "implicit";
      const explicit = ps.filter((p) => p.oaBreakpoint).map((p) => p.index);
      const ends = ps.filter((p) => p.messageEnd).map((p) => p.index);
      const implicit = mode === "explicit" ? [] : ends.slice(-1);
      const headEnd = ps
        .filter((p) => p.section !== "messages")
        .map((p) => p.index)
        .slice(-1);
      const lookups = [...new Set([...explicit, ...implicit, ...headEnd, ...ends.slice(-21, -1)])].sort((a, b) => b - a);
      const now = Date.now();
      const eligible = (i: number) => (cum[i] ?? 0) >= 1024;
      const hit = lookups.find((i) => eligible(i) && (store.get(ps[i]!.prefixHash) ?? Infinity) <= now);
      const cached = hit !== undefined ? cum[hit]! : 0;
      const writes = [...explicit, ...implicit].filter((i) => eligible(i) && (cum[i] ?? 0) > cached);
      const furthest = writes.length ? Math.max(...writes.map((i) => cum[i]!)) : cached;
      const usage = {
        input_tokens: total,
        input_tokens_details: { cached_tokens: cached, cache_write_tokens: Math.max(0, furthest - cached) },
        output_tokens: 40,
      };
      setTimeout(() => {
        const started = Date.now();
        for (const i of writes) if (!store.has(ps[i]!.prefixHash)) store.set(ps[i]!.prefixHash, started);
        if (api === "chat") {
          const chatUsage = { prompt_tokens: total, prompt_tokens_details: usage.input_tokens_details, completion_tokens: 40 };
          if (body.stream) {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: "ok" } }] })}\n\n`);
            setTimeout(() => {
              res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`);
              if (body.stream_options?.include_usage) res.write(`data: ${JSON.stringify({ model: body.model, choices: [], usage: chatUsage })}\n\n`);
              res.end("data: [DONE]\n\n");
            }, 40);
          } else {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({ id: "chatcmpl-1", model: body.model, choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: chatUsage }),
            );
          }
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`event: response.created\ndata: ${JSON.stringify({ type: "response.created", response: { id: "resp_1", model: body.model } })}\n\n`);
        setTimeout(() => {
          res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}\n\n`);
          res.end(
            `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { id: "resp_1", model: body.model, status: "completed", usage } })}\n\n`,
          );
        }, 40);
      }, delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, received, close: () => new Promise<void>((r) => server.close(() => r())) };
}
