import { createServer } from "node:http";
import { positions, type MessagesRequest } from "../src/core/prefix.ts";

/** Minimal Anthropic mock that caches the prefix at the last system breakpoint, JSON (non-stream). */
export async function mockAnthropicVerify() {
  const warm = new Set<string>();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as MessagesRequest;
      const bp = positions(body)
        .filter((p) => p.breakpoint && p.section !== "messages")
        .pop();
      const tokens = bp
        ? positions(body)
            .slice(0, bp.index + 1)
            .reduce((s, p) => s + p.estTokens, 0)
        : 0;
      const hit = bp ? warm.has(bp.prefixHash) : false;
      if (bp) warm.add(bp.prefixHash);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "msg_1",
          model: body.model,
          stop_reason: "end_turn",
          content: [{ type: "text", text: "ok" }],
          usage: { input_tokens: 20, output_tokens: 4, cache_creation_input_tokens: hit ? 0 : tokens, cache_read_input_tokens: hit ? tokens : 0 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
