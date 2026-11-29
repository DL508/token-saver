/**
 * npm run docs:check — every relative link, image and #anchor in the repo's Markdown must resolve.
 *
 * Anchors use GitHub's heading slugs: lower-case, punctuation removed (hyphens and underscores kept),
 * each space becomes "-" (so "Part A — Setup" → "part-a--setup"), and repeated headings get "-1", "-2".
 * A link to a missing #anchor fails silently on GitHub (it just opens the top of the page), so this
 * check is what catches a section that was renamed or dropped.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SKIP = new Set(["node_modules", "dist", "coverage", ".git"]);

function mdFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...mdFiles(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

export function githubSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[`*_~]/g, (m) => (m === "_" ? "_" : ""))
    .replace(/[^\p{L}\p{N}\- _]/gu, "")
    .replace(/ /g, "-");
}

/** Anchors a Markdown file defines (headings outside code fences, with GitHub's -1/-2 dedupe). */
export function anchorsOf(md: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  let fence = false;
  for (const line of md.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const base = githubSlug(m[1]!);
    const n = seen.get(base) ?? 0;
    out.add(n ? `${base}-${n}` : base);
    seen.set(base, n + 1);
  }
  return out;
}

export function checkDocs(root = ROOT): string[] {
  const problems: string[] = [];
  const cache = new Map<string, Set<string>>();
  const anchorsFor = (file: string) => {
    if (!cache.has(file)) cache.set(file, anchorsOf(readFileSync(file, "utf8")));
    return cache.get(file)!;
  };
  for (const file of mdFiles(root)) {
    const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, ""); // ignore links inside code
    for (const m of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = m[1]!;
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [path, anchor] = target.split("#") as [string, string | undefined];
      const where = relative(root, file);
      const dest = path ? normalize(join(dirname(file), decodeURIComponent(path))) : file;
      if (path && !existsSync(dest)) {
        problems.push(`${where}: missing file ${target}`);
        continue;
      }
      if (anchor !== undefined && dest.endsWith(".md") && !anchorsFor(dest).has(anchor)) problems.push(`${where}: missing anchor ${target}`);
    }
  }
  return problems;
}

if (process.argv[1] && process.argv[1].endsWith("check-docs.ts")) {
  const problems = checkDocs();
  if (problems.length) {
    console.error(`docs:check found ${problems.length} broken link${problems.length === 1 ? "" : "s"}:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exitCode = 1;
  } else console.log("docs:check — every link, image and #anchor resolves.");
}
