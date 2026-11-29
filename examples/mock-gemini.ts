/**
 * A local imitation of the Gemini generateContent API with implicit caching, following Google's
 * context-caching page: the shared head (tools + systemInstruction) is cached implicitly once it is
 * at least the model's minimum (4,096 on Gemini 4 / 3.x), with no write charge; usage reports
 * promptTokenCount (including cached) and cachedContentTokenCount.
 * Real Gemini implicit caching is best-effort; this mock is deterministic so tests are repeatable,
 * and (as for OpenAI) assumes an entry is readable once its writer starts streaming — Google does not
 * document this. Token counts use Token-Saver's chars/4 estimate.
 */
import { createServer } from "node:http";
import { geminiMinTokens, geminiPositions, geminiRoute, type GRequest } from "../src/core/gemini.ts";

export async function mockGemini(delayMs = 120) {
  const store = new Map<string, number>(); // head prefixHash -> readable-from time
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const route = geminiRoute(req.url ?? "");
      let body: GRequest;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString()) as GRequest;
      } catch {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 400, message: "invalid JSON" } }));
        return;
      }
      if (!route) {
        res.writeHead(404).end();
        return;
      }
      const ps = geminiPositions(body, route.model);
      const total = ps.reduce((s, p) => s + p.estTokens, 0);
      const head = ps.filter((p) => p.section !== "messages");
      const headTokens = head.reduce((s, p) => s + p.estTokens, 0);
      const headHash = head[head.length - 1]?.prefixHash;
      const eligible = headHash !== undefined && headTokens >= geminiMinTokens(route.model);
      const now = Date.now();
      const hit = eligible && (store.get(headHash!) ?? Infinity) <= now;
      const usageMetadata = { promptTokenCount: total, cachedContentTokenCount: hit ? headTokens : 0, candidatesTokenCount: 30, thoughtsTokenCount: 10 };
      const chunk = (final: boolean) => ({
        candidates: [{ content: { role: "model", parts: [{ text: final ? "done" : "ok" }] }, ...(final ? { finishReason: "STOP" } : {}) }],
        ...(final ? { usageMetadata } : {}),
        modelVersion: route.model,
      });
      setTimeout(() => {
        if (eligible && !store.has(headHash!)) store.set(headHash!, Date.now());
        const sse = (req.url ?? "").includes("alt=sse");
        if (route.stream && sse) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(`data: ${JSON.stringify(chunk(false))}\r\n\r\n`);
          setTimeout(() => res.end(`data: ${JSON.stringify(chunk(true))}\r\n\r\n`), 30);
        } else if (route.stream) {
          res.writeHead(200, { "content-type": "application/json" });
          res.write(`[${JSON.stringify(chunk(false))}`);
          setTimeout(() => res.end(`,${JSON.stringify(chunk(true))}]`), 30);
        } else {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(chunk(true)));
        }
      }, delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
