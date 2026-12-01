import { test } from "node:test";
import assert from "node:assert/strict";
import plugin, { applyToolHygiene, stabilizeSystemParts } from "../src/adapters/opencode/plugin.ts";
import { assignArm, type Experiment } from "../src/core/experiment.ts";
import type { MessagesRequest } from "../src/core/prefix.ts";
import type { CallRecord } from "../src/core/ledger.ts";
import { AGENT_PROMPT, v1Request } from "./fixtures.ts";

const exp: Experiment = {
  id: "cq",
  agent: "code-quality",
  control: "high",
  arms: [
    { id: "high", model: "anthropic/claude-sonnet-5-5", effort: "high" },
    { id: "medium", model: "anthropic/claude-opus-5-5", effort: "medium" },
  ],
  qualityMetric: "actedOn",
  nonInferiorityMargin: 0.1,
  minSessionsPerArm: 50,
};

/** Minimal stand-in for the OpenCode v2 plugin context: only the members Token-Saver uses. */
function mockCtx(options: Record<string, unknown>) {
  const hooks = new Map<string, ((e: any) => unknown)[]>();
  const store = new Map<string, unknown>();
  const commands: { name: string; execute: (i: any) => Promise<void> }[] = [];
  const synthetic: string[] = [];
  const reg = { dispose: async () => {} };
  const ctx = {
    options,
    session: {
      hook: async (name: string, cb: (e: any) => unknown) => (hooks.set(name, [...(hooks.get(name) ?? []), cb]), reg),
      synthetic: async ({ text }: { text: string }) => void synthetic.push(text),
    },
    tool: { hook: async (name: string, cb: (e: any) => unknown) => (hooks.set(`tool.${name}`, [...(hooks.get(`tool.${name}`) ?? []), cb]), reg) },
    command: { transform: async (cb: (e: any) => void) => (cb({ add: (d: any) => commands.push(d) }), reg) },
    storage: {
      set: async (k: string, v: unknown) => void store.set(k, v),
      get: async (k: string) => store.get(k),
      remove: async (k: string) => void store.delete(k),
      scan: async ({ prefix }: { prefix: string }) => ({ entries: [...store].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) }),
    },
  };
  const fire = async (name: string, e: any) => {
    for (const cb of hooks.get(name) ?? []) await cb(e);
    return e;
  };
  return { ctx, fire, store, commands, synthetic };
}

const sse = (usage: object) =>
  new Response(
    `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: "m", usage } })}\n\n` +
      `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 42 } })}\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );

test("opencode: pure helpers split system parts and prune tools", () => {
  const r = stabilizeSystemParts([{ type: "text", text: `${AGENT_PROMPT}\n<!-- token-saver:stable-end -->\ncwd: /builds/x` }]);
  assert.equal(r.parts.length, 2);
  assert.equal(r.parts[1]!.text, "cwd: /builds/x");
  const t = applyToolHygiene({ read: { description: "", input: {} }, post_review: { description: "", input: {} } } as any, "code-quality", {
    removeTools: { "code-quality": ["post_review"] },
  });
  assert.deepEqual(Object.keys(t), ["read"]);
});

test("opencode: hooks rewrite, gate, meter and report through the v2 plugin API", async () => {
  const { ctx, fire, store, commands, synthetic } = mockCtx({ removeTools: { "code-quality": ["post_review"] }, experiments: [exp] });
  assert.equal(plugin.id, "token-saver");
  await plugin.setup(ctx as any);

  const context = await fire("context", {
    sessionID: "s1",
    agent: "code-quality",
    model: { providerID: "anthropic", id: "claude-sonnet-5-5" },
    system: [{ type: "text", text: `${AGENT_PROMPT}\n<!-- token-saver:stable-end -->\nWorking directory: /builds/a` }],
    messages: [],
    options: {},
    tools: { read: { description: "r", input: {} }, post_review: { description: "p", input: {} } },
  });
  assert.equal(context.system.length, 2);
  assert.deepEqual(Object.keys(context.tools), ["read"]);

  const arm = assignArm(exp, "s1");
  const sendCall = async (sessionID: string, body: MessagesRequest, usage: object) => {
    const req = await fire("http.request", {
      sessionID,
      agent: "code-quality",
      model: { providerID: "anthropic", id: body.model },
      kind: "primary",
      request: new Request("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify(body) }),
    });
    const sent = JSON.parse(await req.request.text()) as MessagesRequest;
    const res = await fire("http.response", {
      sessionID,
      agent: "code-quality",
      model: { providerID: "anthropic", id: body.model },
      kind: "primary",
      request: req.request,
      response: sse(usage),
    });
    assert.match(await res.response.text(), /message_delta/, "harness still receives the full stream");
    await new Promise((r) => setTimeout(r, 20));
    return sent;
  };

  const first = await sendCall("s1", v1Request("team-a/api", "2026-10-19"), {
    input_tokens: 10,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 9000,
    output_tokens: 1,
  });
  assert.equal(first.model, arm.model.replace(/^.*\//, ""));
  assert.equal(first.output_config?.effort, arm.effort);
  const sys = first.system as { cache_control?: unknown; text: string }[];
  assert.ok(sys[0]!.cache_control && !sys[1]!.cache_control, "breakpoint ends on the shared block");
  const second = await sendCall("s1", v1Request("team-a/api", "2026-10-19"), {
    input_tokens: 10,
    cache_creation_input_tokens: 200,
    cache_read_input_tokens: 9000,
    output_tokens: 1,
  });
  assert.equal(second.model, first.model, "arm is sticky for the whole session");

  const recs = [...store.values()] as CallRecord[];
  assert.equal(recs.length, 2);
  assert.equal(recs[0]!.usage.output_tokens, 42);
  assert.equal(recs[0]!.arm, arm.id);

  await commands.find((c) => c.name === "token-saver-report")!.execute({ sessionID: "s1" });
  assert.match(synthetic[0]!, /code-quality: 1 sessions, 2 calls/);
  await commands.find((c) => c.name === "token-saver-reset")!.execute({ sessionID: "s1" });
  assert.equal(store.size, 0);
  assert.match(synthetic[1]!, /cleared 2 recorded calls/);
});
