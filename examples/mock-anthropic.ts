import { createServer } from "node:http";
import { positions, type MessagesRequest } from "../src/core/prefix.ts";

/**
 * Mock Anthropic upstream. Simulates the documented cache rule: a prefix ending at a breakpoint
 * becomes readable only once the response that wrote it starts streaming.
 */
export async function mockUpstream(delayMs = 250) {
  const readable = new Set<string>();
  const received: MessagesRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body: MessagesRequest;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString()) as MessagesRequest;
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "could not parse body" } }));
        return;
      }
      received.push(body);
      const bp = [...positions(body)].reverse().find((p) => p.breakpoint && p.section !== "messages");
      const key = bp ? `${body.model}|${bp.prefixHash}` : undefined;
      const hit = key !== undefined && readable.has(key);
      const tokens = bp
        ? positions(body)
            .slice(0, bp.index + 1)
            .reduce((s, p) => s + p.estTokens, 0)
        : 0;
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        if (key) readable.add(key);
        const usage = { input_tokens: 20, cache_creation_input_tokens: hit ? 0 : tokens, cache_read_input_tokens: hit ? tokens : 0, output_tokens: 1 };
        res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: "m", model: body.model, usage } })}\n\n`);
        setTimeout(() => {
          res.write(
            `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 40 } })}\n\n`,
          );
          res.end(`event: message_stop\ndata: {"type":"message_stop"}\n\n`);
        }, 50);
      }, delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, received, close: () => new Promise<void>((r) => server.close(() => r())) };
}
