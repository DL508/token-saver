import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderSite, repoBase } from "../examples/site.ts";

const ROOT = join(import.meta.dirname, "..");
const html = renderSite();

test("site: is one self-contained page — no external scripts, styles, or network origins", () => {
  assert.match(html, /^<!doctype html>/i);
  assert.equal((html.match(/<script/gi) ?? []).length, 0, "no JavaScript at all");
  assert.ok(!/<link\b/i.test(html), "no external stylesheet links");
  assert.ok(!/https?:\/\/(?!github\.com)/i.test(html), "the only external URLs are github.com links");
  assert.match(html, /Content-Security-Policy/, "ships a CSP");
});

test("site: shows the current version and the honest 'modeled savings' caveat", () => {
  const version = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version as string;
  assert.ok(html.includes(`v${version}`), `page shows v${version}`);
  assert.match(html, /modeled at list prices/, "does not claim the demo number as a real bill");
  assert.match(html, /verify/, "points to live verification");
});

test("site: has the hero animation with a reduced-motion fallback", () => {
  assert.match(html, /@keyframes bar\b/);
  assert.match(html, /prefers-reduced-motion: reduce/, "respects reduced motion");
  // the animated chart carries an aria-label so it is not an opaque blob to a screen reader
  assert.match(html, /role="img" aria-label="[^"]{40,}"/);
});

test("site: tells the origin story and the benefit-to-others purpose", () => {
  assert.match(html, /Why Token-Saver exists/);
  assert.match(html, /platform team/, "names the gap it closes");
  assert.match(html, /for free/, "states the free/benefit intent");
});

test("site: the demo and asset files it links exist in site/ once generated", () => {
  for (const rel of ["demo-dashboard.html", "overview.html", "assets/dashboard.png", "assets/token-saver-overview.png"]) {
    assert.match(html, new RegExp(rel.replace(/[.]/g, "\\$&")), `page links ${rel}`);
    assert.ok(existsSync(join(ROOT, "site", rel)), `site/${rel} exists (run npm run docs:site)`);
  }
  assert.ok(existsSync(join(ROOT, "site", ".nojekyll")), "site/.nojekyll exists");
});

test("site: GitHub links come from package.json, so github:setup fixes them too", () => {
  assert.equal(
    repoBase({ version: "x", repository: { url: "git+https://github.com/acme/token-saver-cache.git" } }),
    "https://github.com/acme/token-saver-cache",
  );
  assert.equal(repoBase({ version: "x", homepage: "https://github.com/octo/p#readme" }), "https://github.com/octo/p");
  assert.equal(repoBase({ version: "x" }), "https://github.com/your-org/token-saver", "falls back to the placeholder");
  const base = repoBase();
  for (const m of renderSite().matchAll(/href="(https:\/\/github\.com\/[^"]+)"/g)) {
    assert.ok(m[1]!.startsWith(base), `${m[1]} is under ${base}`);
  }
});
