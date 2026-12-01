import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { githubSetup, OWNER_RE, REPO_RE, rewrite } from "../scripts/github-setup.ts";

test("github:setup validates owner and repo names against GitHub's rules", () => {
  for (const ok of ["octocat", "my-org", "a", "A1-b2", "x".repeat(39)]) assert.ok(OWNER_RE.test(ok), ok);
  for (const bad of ["", "-x", "x-", "a--b", "x_y", "a b", "x".repeat(40), "org/name"]) assert.ok(!OWNER_RE.test(bad), bad);
  for (const ok of ["token-saver", "token-saver-cache", "my.repo", "a_b"]) assert.ok(REPO_RE.test(ok), ok);
  for (const bad of [".", "..", "a b", "a/b", ""]) assert.ok(!REPO_RE.test(bad), bad);
  assert.throws(() => githubSetup(tmpdir(), "-bad"), /not a valid GitHub user/);
  assert.throws(() => githubSetup(tmpdir(), "ok", ".."), /not a valid GitHub repository/);
});

test("github:setup rewrites every placeholder form, including .git URLs with a custom repo name", () => {
  const src = [
    "[![CI](https://github.com/your-org/token-saver/actions/workflows/ci.yml/badge.svg)](https://github.com/your-org/token-saver/actions)",
    '"url": "https://github.com/your-org/token-saver.git"',
    '"homepage": "https://github.com/your-org/token-saver#readme"',
    "*       @your-org",
    "# github: [your-org]",
    "[0.1.0]: https://github.com/your-org/token-saver/releases/tag/v0.1.0",
  ].join("\n");
  const { text, count } = rewrite(src, "acme", "token-saver-cache");
  assert.equal(count, 7, "2 in the badge line + .git + #readme + @owner + [owner] + release link");
  assert.ok(!text.includes("your-org"));
  assert.ok(text.includes("https://github.com/acme/token-saver-cache.git"), "custom repo applied to the clone URL");
  assert.ok(text.includes("https://github.com/acme/token-saver-cache#readme"));
  assert.ok(text.includes("@acme") && text.includes("[acme]"));
  assert.ok(!text.includes("github.com/acme/token-saver/"), "no URL left on the default repo name");
});

test("github:setup on a full copy of the real repo: dry-run writes nothing, real run leaves no placeholder, rerun is a no-op", () => {
  // Must pass both BEFORE a user runs github:setup (placeholders present) and AFTER (none left),
  // so the expected numbers are counted in the copy rather than pinned to the shipped state.
  const root = mkdtempSync(join(tmpdir(), "token-saver-gh-"));
  cpSync(process.cwd(), root, { recursive: true, filter: (p) => !/[\\/](node_modules|dist|coverage|\.git)([\\/]|$)/.test(p) });
  const self = new Set([
    "scripts/github-setup.ts",
    "test/github-setup.test.ts",
    "examples/site.ts",
    "test/site.test.ts",
    "examples/demo-page.ts",
    "test/demo-page.test.ts",
    "docs/publishing-guide.md",
  ]);
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (!self.has(relative(root, p).split("\\").join("/"))) files.push(p);
    }
  };
  walk(root);
  const withPlaceholder = files.filter((f) => readFileSync(f, "utf8").includes("your-org"));
  const occurrences = withPlaceholder.reduce((n, f) => n + (readFileSync(f, "utf8").match(/your-org/g) ?? []).length, 0);
  const before = readFileSync(join(root, "README.md"), "utf8");
  const dry = githubSetup(root, "acme", "token-saver", true);
  assert.equal(dry.changes.length, withPlaceholder.length, "dry-run finds every file with a placeholder");
  assert.equal(
    dry.changes.reduce((n, c) => n + c.count, 0),
    occurrences,
    "and every occurrence",
  );
  assert.equal(readFileSync(join(root, "README.md"), "utf8"), before, "dry-run changed nothing");
  const real = githubSetup(root, "acme");
  assert.deepEqual(real.remaining, [], "no placeholder left anywhere");
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")); // still valid JSON
  if (withPlaceholder.length) {
    assert.match(readFileSync(join(root, "package.json"), "utf8"), /github\.com\/acme\/token-saver\.git/);
    assert.match(readFileSync(join(root, "README.md"), "utf8"), /github\.com\/acme\/token-saver\/actions\/workflows\/ci\.yml\/badge\.svg/);
  }
  assert.equal(githubSetup(root, "acme").changes.length, 0, "second run finds nothing to do");
});

test("github:setup: the shipped package's placeholders are exactly in the 10 documented files (skipped once set up)", (t) => {
  // Pins the file list shown in START-HERE.md. Counts are not pinned: every release adds a CHANGELOG
  // link. After a user runs github:setup there is nothing to check, and the test says so.
  const dry = githubSetup(process.cwd(), "acme", "token-saver", true);
  if (!dry.changes.length) return t.skip("already set up: no placeholders to count");
  assert.deepEqual(dry.changes.map((c) => c.file).sort(), [
    ".github/CODEOWNERS",
    ".github/FUNDING.yml",
    ".github/ISSUE_TEMPLATE/config.yml",
    "CHANGELOG.md",
    "README.md",
    "docs/index.html",
    "docs/setup-guide.md",
    "index.html",
    "package.json",
    "site/index.html",
  ]);
});

test("github:setup leaves the placeholder inside its own source and tests alone", () => {
  const root = mkdtempSync(join(tmpdir(), "token-saver-gh-self-"));
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "scripts", "github-setup.ts"), 'const PLACEHOLDER = "your-org";');
  writeFileSync(join(root, "README.md"), "see https://github.com/your-org/token-saver");
  const r = githubSetup(root, "acme");
  assert.deepEqual(
    r.changes.map((c) => c.file),
    ["README.md"],
  );
  assert.match(readFileSync(join(root, "scripts", "github-setup.ts"), "utf8"), /your-org/);
});
