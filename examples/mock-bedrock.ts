/**
 * A local imitation of the Bedrock Converse API with explicit cachePoint caching, following the
 * Bedrock prompt-caching guide: checkpoints are processed tools → system → messages; a checkpoint is
 * cached only if the cumulative prefix before it meets the model minimum; usage.inputTokens excludes
 * cached tokens. converse-stream answers in the AWS binary event-stream format with valid CRCs.
 * SigV4-signed requests are rejected with 403, as AWS would reject a signature made for the proxy's
 * host. Assumes (like the other mocks) an entry is readable once its writer starts streaming.
 */
import { createServer } from "node:http";
import { crc32 } from "node:zlib";
import { bedrockMinTokens, bedrockPositions, bedrockRoute, encodeEventStreamMessage, isSigV4, type BRequest } from "../src/core/bedrock.ts";

export async function mockBedrock(delayMs = 120) {
  const store = new Map<string, number>(); // checkpoint prefixHash -> readable-from time
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const route = bedrockRoute(req.url ?? "");
      if (!route) {
        res.writeHead(404).end();
        return;
      }
      if (isSigV4(req.headers)) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ message: "The request signature we calculated does not match the signature you provided." }));
        return;
      }
      if (!String(req.headers["authorization"] ?? "").startsWith("Bearer ")) {
        res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ message: "Missing Authentication Token" }));
        return;
      }
      let body: BRequest;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString()) as BRequest;
      } catch {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ message: "Malformed input request" }));
        return;
      }
      const ps = bedrockPositions(body, route.model);
      const cum: number[] = [];
      ps.reduce((s, p, i) => (cum[i] = s + p.estTokens), 0);
      const total = cum[cum.length - 1] ?? 0;
      const min = bedrockMinTokens(route.model);
      const cps = ps.filter((p) => p.cachePoint && (cum[p.index] ?? 0) >= min);
      const now = Date.now();
      const hit = [...cps].reverse().find((p) => (store.get(p.prefixHash) ?? Infinity) <= now);
      const read = hit ? cum[hit.index]! : 0;
      const last = cps[cps.length - 1];
      const write = last && cum[last.index]! > read ? cum[last.index]! - read : 0;
      const usage = { inputTokens: total - read - write, outputTokens: 25, cacheReadInputTokens: read, cacheWriteInputTokens: write };
      setTimeout(() => {
        for (const p of cps) if (!store.has(p.prefixHash)) store.set(p.prefixHash, Date.now());
        if (route.stream) {
          res.writeHead(200, { "content-type": "application/vnd.amazon.eventstream" });
          const send = (type: string, payload: unknown) => res.write(encodeEventStreamMessage(type, payload, crc32));
          send("messageStart", { role: "assistant" });
          send("contentBlockStart", { start: { toolUse: { name: "read", toolUseId: "t1" } }, contentBlockIndex: 0 });
          send("contentBlockDelta", { delta: { text: "ok" }, contentBlockIndex: 0 });
          setTimeout(() => {
            send("messageStop", { stopReason: "end_turn" });
            res.end(encodeEventStreamMessage("metadata", { usage, metrics: { latencyMs: 100 } }, crc32));
          }, 30);
        } else {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ output: { message: { role: "assistant", content: [{ text: "ok" }] } }, stopReason: "end_turn", usage }));
        }
      }, delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
