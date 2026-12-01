/**
 * Token-Saver proxy for Anthropic AND OpenAI clients. Point a harness at it:
 *   Claude Code:  ANTHROPIC_BASE_URL=http://127.0.0.1:8787
 *   OpenAI SDKs:  OPENAI_BASE_URL=http://127.0.0.1:8787/v1
 *   Codex CLI:    [model_providers.token-saver] base_url = "http://127.0.0.1:8787/v1"
 *
 * Routing: /v1/messages → Anthropic. /v1/responses and /v1/chat/completions → OpenAI.
 * Any other path goes to Anthropic if the request carries x-api-key, otherwise to OpenAI.
 *
 * Per request it: optionally stabilizes the shared prompt prefix, lints cache structure, holds
 * parallel first calls that share a prefix until the writer streams, forwards everything else
 * unchanged, and appends usage + cost to a JSONL ledger. Prompts and responses are never written
 * to disk; only hashes, counts and rule ids.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { lintPair, lintRequest, type Finding } from "../../core/lint.ts";
import { cachedPrefix, stabilizeRequest, type MessagesRequest } from "../../core/prefix.ts";
import { PrefixGate } from "../../core/fanout.ts";
import { calibrationKey, getCalibration } from "../../core/tokenize.ts";
import { SSEUsageParser, summarizeJSON, type ResponseSummary } from "../../core/usage.ts";
import { formatReport, report, type CallRecord } from "../../core/ledger.ts";
import { buildDashboardData } from "../../core/dashboard.ts";
import { DASHBOARD_CSP_HEADER, renderDashboard } from "../../core/dashboard-html.ts";
import {
  geminiCachedPrefix,
  geminiLint,
  geminiLintPair,
  geminiRoute,
  geminiStabilize,
  GeminiSSEParser,
  geminiSummarizeJSON,
  type GRequest,
} from "../../core/gemini.ts";
import {
  bedrockCachedPrefix,
  bedrockLint,
  bedrockLintPair,
  bedrockRoute,
  bedrockStabilize,
  bedrockSummarizeJSON,
  EventStreamParser,
  isSigV4,
  type BRequest,
} from "../../core/bedrock.ts";
import {
  apiForPath,
  oaCachedPrefix,
  oaLint,
  oaLintPair,
  oaStabilize,
  OASSEParser,
  oaSummarizeJSON,
  type OARequest,
  type OpenAIApi,
} from "../../core/openai.ts";

export interface ProxyOptions {
  port?: number;
  upstream?: string;
  openaiUpstream?: string;
  geminiUpstream?: string;
  bedrockUpstream?: string;
  ledgerPath?: string;
  stabilize?: boolean;
  gate?: boolean;
  gateMaxWaitMs?: number;
  /** Interface to bind. Defaults to 127.0.0.1 (local only). Containers set 0.0.0.0 via TOKEN_SAVER_HOST. */
  host?: string;
  /** Ask OpenAI Chat Completions streams to include a usage chunk (adds one chunk with empty choices). */
  chatStreamUsage?: boolean;
  /** Add explicit breakpoints on Chat Completions too (Responses API always gets them in save mode). */
  chatBreakpoints?: boolean;
  log?: (line: string) => void;
}

interface SessionState {
  seq: number;
  last?: unknown;
}

type Provider =
  | { kind: "anthropic" }
  | { kind: "openai"; api: OpenAIApi }
  | { kind: "gemini"; model: string; stream: boolean }
  | { kind: "bedrock"; model: string; stream: boolean; sigv4: boolean };

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Read the JSONL ledger, skipping any malformed line (e.g. a write in progress) instead of failing. */
function readLedger(path: string): CallRecord[] {
  if (!existsSync(path)) return [];
  const out: CallRecord[] = [];
  for (const l of readFileSync(path, "utf8").split("\n")) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l) as CallRecord);
    } catch {
      /* partial or corrupt line: skip */
    }
  }
  return out;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * A stable fingerprint of the first user turn, used to key sessions when no x-token-saver-session header is
 * sent. Anthropic, OpenAI and Bedrock carry the turn in `content`; Gemini carries it in `parts`
 * (and its role may be omitted). JSON.stringify(undefined) returns undefined, so never assume a string.
 */
function firstUserText(items: unknown[] | undefined): string {
  const u = (items ?? []).find((i: any) => i && (i.role === "user" || (i.role === undefined && Array.isArray(i.parts)))) as any;
  if (!u) return "";
  const payload = u.content ?? u.parts ?? "";
  return (JSON.stringify(payload) ?? "").slice(0, 2000);
}

export function startProxy(opts: ProxyOptions = {}) {
  const upstream = (opts.upstream ?? process.env.TOKEN_SAVER_UPSTREAM ?? "https://api.anthropic.com").replace(/\/$/, "");
  const oaUpstream = (opts.openaiUpstream ?? process.env.TOKEN_SAVER_OPENAI_UPSTREAM ?? "https://api.openai.com").replace(/\/$/, "");
  const gmUpstream = (opts.geminiUpstream ?? process.env.TOKEN_SAVER_GEMINI_UPSTREAM ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const brRegion = process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "us-east-1";
  const brUpstream = (opts.bedrockUpstream ?? process.env.TOKEN_SAVER_BEDROCK_UPSTREAM ?? `https://bedrock-runtime.${brRegion}.amazonaws.com`).replace(
    /\/$/,
    "",
  );
  const ledgerPath = opts.ledgerPath ?? process.env.TOKEN_SAVER_LEDGER ?? "token-saver-ledger.jsonl";
  const stabilize = opts.stabilize ?? process.env.TOKEN_SAVER_STABILIZE === "1";
  const gateOn = opts.gate ?? process.env.TOKEN_SAVER_GATE !== "0";
  const chatStreamUsage = opts.chatStreamUsage ?? (stabilize || process.env.TOKEN_SAVER_CHAT_STREAM_USAGE === "1");
  const chatBreakpoints = opts.chatBreakpoints ?? process.env.TOKEN_SAVER_OPENAI_CHAT_BREAKPOINTS === "1";
  const log = opts.log ?? ((l: string) => process.stderr.write(`[token-saver] ${l}\n`));
  const gate = new PrefixGate(opts.gateMaxWaitMs ?? 20_000);
  const sessions = new Map<string, SessionState>();
  const logged = new Set<string>();

  const logFindings = (fs: Finding[]) => {
    for (const f of fs) {
      const once = `${f.rule}|${f.path ?? ""}`;
      if (f.severity === "info" || logged.has(once)) continue;
      logged.add(once);
      log(`${f.severity} ${f.rule}${f.path ? ` @ ${f.path}` : ""}: ${f.message}\n         fix: ${f.fix}`);
    }
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let gateKey: string | undefined;
    try {
      const url = req.url ?? "/";
      if (req.method === "GET" && url.startsWith("/token-saver/dashboard")) {
        const finalTools = (process.env.TOKEN_SAVER_FINAL_TOOLS ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
        const data = buildDashboardData(readLedger(ledgerPath), { source: ledgerPath, report: { finalTools } });
        if (url.startsWith("/token-saver/dashboard.json")) res.writeHead(200, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(data));
        else
          res
            .writeHead(200, {
              "content-type": "text/html; charset=utf-8",
              "cache-control": "no-store",
              "content-security-policy": DASHBOARD_CSP_HEADER,
              "x-content-type-options": "nosniff",
            })
            .end(renderDashboard(data, { live: true }));
        return;
      }
      if (req.method === "GET" && url.startsWith("/token-saver/report")) {
        const recs = readLedger(ledgerPath);
        const text = recs.length
          ? formatReport(report(recs))
          : "No calls recorded yet. Use your coding tool (with its base URL pointing here), then reload this page.";
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(text + "\n");
        return;
      }
      const raw = await readBody(req);
      const path = url.split("?")[0]!;
      const oaApi = apiForPath(path);
      const gm = geminiRoute(path);
      const br = bedrockRoute(path);
      const provider: Provider = gm
        ? { kind: "gemini", model: gm.model, stream: gm.stream }
        : br
          ? { kind: "bedrock", model: br.model, stream: br.stream, sigv4: isSigV4(req.headers) }
          : path.endsWith("/v1/messages")
            ? { kind: "anthropic" }
            : oaApi
              ? { kind: "openai", api: oaApi }
              : req.headers["x-api-key"]
                ? { kind: "anthropic" }
                : { kind: "openai", api: "responses" };
      const metered = req.method === "POST" && (path.endsWith("/v1/messages") || oaApi !== undefined || gm !== undefined || br !== undefined);

      let body: any;
      if (metered) {
        try {
          body = JSON.parse(raw.toString("utf8"));
        } catch {
          body = undefined;
        }
      }

      let outBody: Buffer = raw;
      let rec: CallRecord | undefined;
      const agent = String(req.headers["x-token-saver-agent"] ?? "default");
      if (body && provider.kind === "anthropic" && Array.isArray(body.messages)) {
        const b = body as MessagesRequest;
        if (stabilize && stabilizeRequest(b).changed) outBody = Buffer.from(JSON.stringify(b));
        const hdr = req.headers["x-token-saver-session"] ?? req.headers["x-claude-code-session-id"];
        const key =
          typeof hdr === "string" && hdr
            ? hdr
            : sha(`${(b.metadata as { user_id?: string } | undefined)?.user_id ?? ""}|${cachedPrefix(b).hash}|${firstUserText(b.messages)}`);
        const st = sessions.get(key) ?? { seq: 0 };
        const findings = [...lintRequest(b), ...(st.last ? lintPair(st.last as MessagesRequest, b) : [])];
        logFindings(findings);
        const cp = cachedPrefix(b);
        rec = newRecord(key, agent, b.model, b.max_tokens === 0 ? "prewarm" : "primary", cp, st.seq, req, findings);
        rec.ttl = anthropicTtl(b);
        st.seq += 1;
        st.last = b;
        sessions.set(key, st);
      } else if (body && provider.kind === "openai" && typeof body.model === "string") {
        const b = body as OARequest;
        const api = provider.api;
        let changed = false;
        if (stabilize) {
          const r = oaStabilize(b, api, { chatBreakpoints, agent });
          changed = r.changed;
        }
        if (api === "chat" && b.stream && chatStreamUsage && !b.stream_options?.include_usage) {
          b.stream_options = { ...(b.stream_options ?? {}), include_usage: true };
          changed = true;
        }
        if (changed) outBody = Buffer.from(JSON.stringify(b));
        const hdr = req.headers["x-token-saver-session"];
        const items = (api === "chat" ? b.messages : Array.isArray(b.input) ? b.input : []) as unknown[];
        const key =
          typeof hdr === "string" && hdr ? hdr : sha(`${oaCachedPrefix(b, api).hash}|${firstUserText(items)}|${b.previous_response_id ? "stateful" : ""}`);
        const st = sessions.get(key) ?? { seq: 0 };
        const findings = [...oaLint(b, api), ...(st.last ? oaLintPair(st.last as OARequest, b, api) : [])];
        logFindings(findings);
        rec = newRecord(key, agent, b.model, b.prompt_cache_options?.prewarm ? "prewarm" : "primary", oaCachedPrefix(b, api), st.seq, req, findings);
        rec.ttl = /gpt-(6|5-6|5\.6)/.test(b.model.replace(/\./g, "-")) ? "30m" : undefined;
        st.seq += 1;
        st.last = b;
        sessions.set(key, st);
      } else if (body && provider.kind === "gemini" && Array.isArray(body.contents)) {
        const b = body as GRequest;
        const model = provider.model;
        if (stabilize && geminiStabilize(b).changed) outBody = Buffer.from(JSON.stringify(b));
        const hdr = req.headers["x-token-saver-session"];
        const key = typeof hdr === "string" && hdr ? hdr : sha(`gemini|${geminiCachedPrefix(b, model).hash}|${firstUserText(b.contents as unknown[])}`);
        const st = sessions.get(key) ?? { seq: 0 };
        const prev = st.last as { b: GRequest; model: string } | undefined;
        const findings = [...geminiLint(b, model), ...(prev ? geminiLintPair(prev.b, b, prev.model, model) : [])];
        logFindings(findings);
        rec = newRecord(key, agent, model, "primary", geminiCachedPrefix(b, model), st.seq, req, findings);
        st.seq += 1;
        st.last = { b, model };
        sessions.set(key, st);
      } else if (body && provider.kind === "bedrock" && Array.isArray(body.messages)) {
        const b = body as BRequest;
        const model = provider.model;
        // A SigV4 body is signed: never rewrite it (and it cannot be forwarded anyway; lint explains).
        if (stabilize && !provider.sigv4 && bedrockStabilize(b, model).changed) outBody = Buffer.from(JSON.stringify(b));
        const hdr = req.headers["x-token-saver-session"];
        const key = typeof hdr === "string" && hdr ? hdr : sha(`bedrock|${bedrockCachedPrefix(b, model).hash}|${firstUserText(b.messages as unknown[])}`);
        const st = sessions.get(key) ?? { seq: 0 };
        const prev = st.last as { b: BRequest; model: string } | undefined;
        const findings = [...bedrockLint(b, model, { sigv4: provider.sigv4 }), ...(prev ? bedrockLintPair(prev.b, b, prev.model, model) : [])];
        logFindings(findings);
        const cp = bedrockCachedPrefix(b, model);
        rec = newRecord(key, agent, model, "primary", cp, st.seq, req, findings);
        rec.ttl = cp.ttl;
        st.seq += 1;
        st.last = { b, model };
        sessions.set(key, st);
      }

      if (rec && gateOn && rec.seq === 0) {
        gateKey = `${rec.model}|${rec.staticPrefixHash}`;
        if ((await gate.acquire(gateKey)) === "reader") gateKey = undefined;
        rec.ts = Date.now();
      }

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined || ["host", "content-length", "connection", "accept-encoding"].includes(k) || k.startsWith("x-token-saver-")) continue;
        headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      }
      const base = provider.kind === "anthropic" ? upstream : provider.kind === "gemini" ? gmUpstream : provider.kind === "bedrock" ? brUpstream : oaUpstream;
      const upstreamRes = await fetch(base + url, {
        method: req.method,
        headers,
        body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : new Uint8Array(outBody),
      });
      const resHeaders: Record<string, string> = {};
      upstreamRes.headers.forEach((v, k) => {
        if (!["content-length", "content-encoding", "transfer-encoding", "connection"].includes(k)) resHeaders[k] = v;
      });
      res.writeHead(upstreamRes.status, resHeaders);
      const ctype = upstreamRes.headers.get("content-type") ?? "";
      const sse = ctype.includes("text/event-stream");
      const eventStream = ctype.includes("application/vnd.amazon.eventstream");
      const aParser = new SSEUsageParser();
      const oParser = provider.kind === "openai" ? new OASSEParser(provider.api) : undefined;
      const gParser = provider.kind === "gemini" ? new GeminiSSEParser(provider.model) : undefined;
      const bParser = provider.kind === "bedrock" ? new EventStreamParser(provider.model) : undefined;
      const decoder = new TextDecoder();
      const jsonChunks: string[] = [];
      let first = true;
      if (upstreamRes.body) {
        for await (const chunk of upstreamRes.body as unknown as AsyncIterable<Uint8Array>) {
          if (first && rec) {
            rec.ttfbMs = Date.now() - rec.ts;
            if (gateKey) gate.started(gateKey);
            first = false;
          }
          res.write(chunk);
          if (eventStream && bParser) {
            bParser.push(chunk); // binary framing: never decode as text
            continue;
          }
          const text = decoder.decode(chunk, { stream: true });
          if (sse) (gParser ?? oParser ?? aParser).push(text);
          else jsonChunks.push(text);
        }
      }
      res.end();
      if (gateKey) gate.started(gateKey);
      if (rec && upstreamRes.ok) {
        // The response has already been streamed to the client. Summarizing must never throw from here,
        // or the error path would try to write to a finished response.
        let s: ResponseSummary | undefined;
        try {
          const json = () => JSON.parse(jsonChunks.join("") || "{}");
          if (provider.kind === "openai") s = sse ? oParser!.end() : oaSummarizeJSON(json(), provider.api);
          else if (provider.kind === "gemini") s = sse ? gParser!.end() : geminiSummarizeJSON(json(), provider.model);
          else if (provider.kind === "bedrock") s = eventStream ? bParser!.end() : bedrockSummarizeJSON(json(), provider.model);
          else s = sse ? aParser.end() : summarizeJSON(json());
        } catch {
          s = undefined;
        }
        if (s) {
          rec.usage = s.usage;
          rec.stopReason = s.stopReason;
          rec.toolCalls = s.toolCalls;
        } else rec.lint = [...(rec.lint ?? []), "usage-unparseable"];
        rec.durationMs = Date.now() - rec.ts;
        const sawUsage = (oParser && sse && oParser.sawUsage) || (gParser && sse && gParser.sawUsage) || (bParser && eventStream && bParser.sawUsage);
        if ((sse || eventStream) && provider.kind !== "anthropic" && !sawUsage) rec.lint = [...(rec.lint ?? []), "usage-missing"];
        appendFileSync(ledgerPath, JSON.stringify(rec) + "\n");
      }
    } catch (err) {
      if (gateKey) gate.started(gateKey);
      log(`proxy error: ${(err as Error).message}`);
      if (res.writableEnded) return;
      if (res.headersSent) {
        // The upstream died mid-stream after we forwarded its status and headers. Appending a JSON
        // error would corrupt the stream (e.g. inject non-SSE bytes into an event stream) and let the
        // client mistake a truncated answer for a complete one. Abort the connection instead.
        res.destroy(err as Error);
        return;
      }
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ type: "error", error: { type: "token-saver_proxy_error", message: (err as Error).message } }));
    }
  });

  function anthropicTtl(b: MessagesRequest): "5m" | "1h" | undefined {
    const blocks = typeof b.system === "string" ? [] : (b.system ?? []);
    for (let i = blocks.length - 1; i >= 0; i--) {
      const cc = (blocks[i] as { cache_control?: { ttl?: string } }).cache_control;
      if (cc) return cc.ttl === "1h" ? "1h" : "5m";
    }
    return b.cache_control ? ((b.cache_control as { ttl?: string }).ttl === "1h" ? "1h" : "5m") : undefined;
  }

  function newRecord(
    sessionId: string,
    agent: string,
    model: string,
    kind: string,
    cp: { hash: string; tokens: number },
    seq: number,
    req: IncomingMessage,
    findings: Finding[],
  ): CallRecord {
    return {
      ts: Date.now(),
      sessionId,
      agent,
      model,
      kind: String(req.headers["x-token-saver-kind"] ?? kind),
      staticPrefixHash: cp.hash,
      staticPrefixTokens: cp.tokens,
      seq,
      usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      toolCalls: [],
      arm: typeof req.headers["x-token-saver-arm"] === "string" ? req.headers["x-token-saver-arm"] : undefined,
      lint: findings.map((f) => f.rule),
      calib: getCalibration()[calibrationKey(model)],
    };
  }

  const port = opts.port ?? Number(process.env.TOKEN_SAVER_PORT ?? 8787);
  const host = opts.host ?? process.env.TOKEN_SAVER_HOST ?? "127.0.0.1";
  return new Promise<{ server: typeof server; port: number; host: string; close: () => Promise<void> }>((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      const actual = typeof addr === "object" && addr ? addr.port : port;
      resolve({ server, port: actual, host, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}
