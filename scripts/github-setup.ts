/**
 * npm run github:setup -- <owner> [repo] [--dry-run]
 *
 * Replaces every `your-org` placeholder (README badge, package.json links, CODEOWNERS, FUNDING,
 * issue-template link, CHANGELOG release links, setup-guide clone URL) with your GitHub owner and,
 * if you give one, a different repository name. Validates both against GitHub's naming rules,
 * prints what it changes, and confirms none remain afterwards. Safe to run with --dry-run first.
 *
 *   npm run github:setup -- octocat              → github.com/octocat/token-saver
 *   npm run github:setup -- my-org token-saver-cache   → github.com/my-org/token-saver-cache
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const PLACEHOLDER = "your-org";
const SKIP_DIRS = new Set(["node_modules", "dist", "coverage", ".git"]);
const TEXT = /\.(md|json|ya?ml|ts|html|txt)$|^(CODEOWNERS|LICENSE)$/;
/**
/**
 * Files that hold the placeholder on purpose, not as a link to rewrite: this script and its test, the
 * site and demo-page generators and their tests (which keep `your-org` as the generic fallback), and
 * the publishing guide, which documents the placeholder by name. The generated site/index.html is NOT
 * here — its links are rewritten like any other published file.
 */
const SELF = new Set([
  "scripts/github-setup.ts",
  "test/github-setup.test.ts",
  "examples/site.ts",
  "test/site.test.ts",
  "examples/demo-page.ts",
  "test/demo-page.test.ts",
  "docs/publishing-guide.md",
]);

/** GitHub: 1–39 chars, letters/digits/single hyphens, no leading or trailing hyphen. */
export const OWNER_RE = /^(?!.*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
/** GitHub repo names: letters, digits, '.', '-', '_' (not "." or ".."), up to 100 chars. */
export const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

export interface Change {
  file: string;
  count: number;
}

function* walk(dir: string, root: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p, root);
    else if (TEXT.test(name)) yield p;
  }
}

/** Apply the replacements to one file's text. Exported for tests. */
export function rewrite(text: string, owner: string, repo: string): { text: string; count: number } {
  let count = 0;
  const sub = (re: RegExp, to: string) => {
    text = text.replace(re, () => {
      count += 1;
      return to;
    });
  };
  sub(/github\.com\/your-org\/token-saver(?![A-Za-z0-9_-])/g, `github.com/${owner}/${repo}`); // repo URLs, incl. "token-saver.git"
  sub(/@your-org\b/g, `@${owner}`); // CODEOWNERS
  sub(/\byour-org\b/g, owner); // anything left (FUNDING, prose)
  return { text, count };
}

export function githubSetup(root: string, owner: string, repo = "token-saver", dryRun = false): { changes: Change[]; remaining: string[] } {
  if (!OWNER_RE.test(owner)) throw new Error(`"${owner}" is not a valid GitHub user or organization name.`);
  if (!REPO_RE.test(repo)) throw new Error(`"${repo}" is not a valid GitHub repository name.`);
  const changes: Change[] = [];
  for (const file of walk(root, root)) {
    const rel = relative(root, file).split("\\").join("/");
    if (SELF.has(rel)) continue;
    const before = readFileSync(file, "utf8");
    if (!before.includes(PLACEHOLDER)) continue;
    const { text, count } = rewrite(before, owner, repo);
    if (count && !dryRun) writeFileSync(file, text);
    if (count) changes.push({ file: rel, count });
  }
  const remaining: string[] = [];
  if (!dryRun) {
    for (const file of walk(root, root)) {
      const rel = relative(root, file).split("\\").join("/");
      if (!SELF.has(rel) && readFileSync(file, "utf8").includes(PLACEHOLDER)) remaining.push(rel);
    }
  }
  return { changes, remaining };
}

if (process.argv[1] && process.argv[1].endsWith("github-setup.ts")) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const [owner, repo = "token-saver"] = args.filter((a) => !a.startsWith("--"));
  if (!owner) {
    console.error("usage: npm run github:setup -- <github-owner> [repo-name] [--dry-run]");
    process.exitCode = 1;
  } else {
    try {
      const root = new URL("..", import.meta.url).pathname;
      const { changes, remaining } = githubSetup(root, owner, repo, dryRun);
      if (!changes.length) console.log(`No "${PLACEHOLDER}" placeholders found — this copy is already set up.`);
      else {
        console.log(`${dryRun ? "Would set" : "Set"} https://github.com/${owner}/${repo} in ${changes.length} files:`);
        for (const c of changes) console.log(`  ${c.file}  (${c.count})`);
      }
      if (remaining.length) {
        console.error(`Placeholders still present in: ${remaining.join(", ")}`);
        process.exitCode = 1;
      } else if (!dryRun && changes.length) console.log("Done. No placeholders remain.");
    } catch (e) {
      console.error((e as Error).message);
      process.exitCode = 1;
    }
  }
}
