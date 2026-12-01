import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { buildVerifyPlan, formatVerify, interpretVerify } from "../src/core/verify.ts";
import { positions, type MessagesRequest } from "../src/core/prefix.ts";
import { mockAnthropicVerify } from "./verify-helpers.ts";

test("verify: Anthropic plan shares one breakpointed prefix across the two requests", () => {
  const plan = buildVerifyPlan("anthropic", "claude-sonnet-5-5");
  const a = plan.first as unknown as MessagesRequest;
  const b = plan.second as unknown as MessagesRequest;
  assert.ok(plan.prefixTokens > 1024, "prefix clears the minimum cacheable length");
  const bpA = positions(a)
    .filter((p) => p.breakpoint)
    .pop()!;
  const bpB = positions(b)
    .filter((p) => p.breakpoint)
    .pop()!;
  assert.equal(bpA.section, "system");
  assert.equal(bpA.prefixHash, bpB.prefixHash, "the cached prefix is identical; only the user turn differs");
});

test("verify: OpenAI plan moves instructions behind an explicit breakpoint", () => {
  const plan = buildVerifyPlan("openai", "gpt-6.1-sol");
  const first = plan.first as any;
  assert.equal(first.instructions, undefined, "instructions moved into a developer message");
  assert.ok(JSON.stringify(first.input).includes("prompt_cache_breakpoint"));
});

test("verify: interpret PASS when the second request reports cached tokens", () => {
  const plan = buildVerifyPlan("anthropic", "claude-sonnet-5-5");
  const write = { usage: { input_tokens: 20, output_tokens: 4, cache_creation_input_tokens: 2400, cache_read_input_tokens: 0 } };
  const read = { usage: { input_tokens: 20, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 2400 } };
  const r = interpretVerify(plan, write, read);
  assert.equal(r.pass, true);
  assert.equal(r.cachedTokens, 2400);
  assert.ok(r.priced && r.savedPct > 0);
  assert.match(formatVerify(r), /PASS/);
});

test("verify: interpret FAIL and advise when no cached tokens come back", () => {
  const plan = buildVerifyPlan("openai", "gpt-6.1-sol");
  const write = { usage: { input_tokens: 2400, output_tokens: 4, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 2400 } } };
  const noRead = { usage: { input_tokens: 2400, output_tokens: 4, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 2400 } } };
  const r = interpretVerify(plan, write, noRead);
  assert.equal(r.pass, false);
  assert.match(formatVerify(r), /FAIL/);
  assert.ok(r.notes.some((n) => /retry/i.test(n)));
});

test("verify: end to end against a mock Anthropic that caches by prefix", async () => {
  const mock = await mockAnthropicVerify();
  const plan = buildVerifyPlan("anthropic", "claude-sonnet-5-5");
  const post = async (body: unknown) =>
    (
      await fetch(`${mock.url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": "t" }, body: JSON.stringify(body) })
    ).json();
  const first = await post(plan.first);
  const second = await post(plan.second);
  await mock.close();
  const r = interpretVerify(plan, first, second);
  assert.equal(r.pass, true, "second request read the prefix the first one wrote");
  assert.ok(r.cachedTokens > 1000);
});
