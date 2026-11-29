import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anchorsOf, checkDocs, githubSlug } from "../examples/check-docs.ts";

test("docs: GitHub heading slugs", () => {
  assert.equal(githubSlug("Part A — Get it running (free)"), "part-a--get-it-running-free", "em dash leaves a double hyphen");
  assert.equal(githubSlug("Step 7 — Switch on saving and compare"), "step-7--switch-on-saving-and-compare");
  assert.equal(githubSlug("Option: run with Docker"), "option-run-with-docker");
  assert.equal(githubSlug("Pick the cheapest model that still works (experiments)"), "pick-the-cheapest-model-that-still-works-experiments");
  assert.equal(githubSlug("`token-saver tokens` and **calibration**"), "token-saver-tokens-and-calibration");
  assert.equal(githubSlug("snake_case stays"), "snake_case-stays");
});

test("docs: anchors dedupe like GitHub and ignore headings inside code fences", () => {
  const a = anchorsOf("# Setup\n## Setup\n```\n# not a heading\n```\n### Setup\n");
  assert.deepEqual([...a], ["setup", "setup-1", "setup-2"]);
});

test("docs: the checker flags missing files and missing anchors, and accepts valid ones", () => {
  const root = mkdtempSync(join(tmpdir(), "token-saver-docs-"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs", "a.md"), "# Alpha — one\n## Beta\n");
  writeFileSync(
    join(root, "README.md"),
    [
      "[ok](docs/a.md#alpha--one)",
      "[ok2](docs/a.md#beta)",
      "[bad-anchor](docs/a.md#gamma)",
      "[bad-file](docs/missing.md)",
      "![img](docs/none.png)",
      "[web](https://example.com/x#y)",
      "```\n[in code](nope.md)\n```",
    ].join("\n"),
  );
  const problems = checkDocs(root);
  assert.deepEqual(
    problems.sort(),
    ["README.md: missing anchor docs/a.md#gamma", "README.md: missing file docs/missing.md", "README.md: missing file docs/none.png"].sort(),
  );
});
