import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDemoPage, repoBase } from "../examples/demo-page.ts";

const html = renderDemoPage();

test("demo page: one self-contained file — no scripts, no network, images inlined", () => {
  assert.match(html, /^<!doctype html>/i);
  assert.equal((html.match(/<script/gi) ?? []).length, 0, "no JavaScript");
  assert.ok(!/<link\b/i.test(html) && !/src="https?:/i.test(html), "no external assets");
  assert.ok(!/https?:\/\/(?!github\.com)/i.test(html.replace(/data:[^"]+/g, "")), "only github.com links");
  assert.match(html, /src="data:image\/png;base64,/, "dashboard screenshot is inlined");
});

test("demo page: the interactive toggle is pure CSS (a checkbox + :checked), with a reduced-motion fallback", () => {
  assert.match(html, /id="savemode"[^>]*type="checkbox"|type="checkbox"[^>]*id="savemode"/);
  assert.match(html, /#savemode:checked ~ \.demo \.bar/, "checked state recolours and resizes the bars");
  assert.match(html, /prefers-reduced-motion: reduce/);
  assert.match(html, /\$0\.63/);
  assert.match(html, /\$0\.08/);
});

test("demo page: shows the version, the honest caveat, and the story; github links follow package.json", () => {
  assert.match(html, /modeled at list prices/);
  assert.match(html, /Why it exists/);
  const base = repoBase();
  for (const m of html.matchAll(/href="(https:\/\/github\.com\/[^"]+)"/g)) assert.ok(m[1]!.startsWith(base), m[1]);
  assert.equal(repoBase({ version: "x" }), "https://github.com/your-org/token-saver");
});
