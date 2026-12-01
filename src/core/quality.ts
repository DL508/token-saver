/**
 * Outcome quality from version control, after Cloudflare's method: a finding counts as
 * "acted on" if the author's next push changed lines near it. Lines 30–40 away give a
 * coincidence baseline, so the lift over baseline is the signal, not the raw rate.
 */
export interface Finding {
  file: string;
  /** 1-based line in the reviewed revision. */
  line: number;
  severity?: string;
}

/** Old-side (reviewed revision) line numbers touched per file, parsed from a unified diff. */
export function changedLines(unifiedDiff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let file: string | undefined;
  let oldLine = 0;
  for (const raw of unifiedDiff.split("\n")) {
    if (raw.startsWith("--- ")) {
      const p = raw.slice(4).trim();
      file = p === "/dev/null" ? undefined : p.replace(/^a\//, "");
      continue;
    }
    if (raw.startsWith("+++ ")) {
      if (!file) {
        const p = raw.slice(4).trim();
        file = p.replace(/^b\//, "");
      }
      if (file && !out.has(file)) out.set(file, new Set());
      continue;
    }
    const h = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(raw);
    if (h) {
      oldLine = Number(h[1]);
      continue;
    }
    if (!file) continue;
    const set = out.get(file)!;
    if (raw.startsWith("-")) {
      set.add(oldLine);
      oldLine += 1;
    } else if (raw.startsWith("+")) {
      // Insertion between old lines: mark both neighbours as touched.
      set.add(Math.max(1, oldLine - 1));
      set.add(oldLine);
    } else if (raw.startsWith(" ") || raw === "") {
      oldLine += 1;
    }
  }
  return out;
}

function touched(lines: Set<number> | undefined, line: number, window: number): boolean {
  if (!lines) return false;
  for (let l = line - window; l <= line + window; l++) if (lines.has(l)) return true;
  return false;
}

export interface ActedOnResult {
  findings: number;
  actedOn: number;
  rate: number;
  /** Same test at +30..+40 lines: how often edits land near a random line. */
  baselineRate: number;
  /** rate - baselineRate */
  lift: number;
}

export function actedOn(findings: Finding[], nextPushDiff: string, window = 3): ActedOnResult {
  const changed = changedLines(nextPushDiff);
  let hit = 0;
  let base = 0;
  for (const f of findings) {
    const lines = changed.get(f.file);
    if (touched(lines, f.line, window)) hit += 1;
    if (touched(lines, f.line + 35, 5)) base += 1;
  }
  const n = findings.length || 1;
  return { findings: findings.length, actedOn: hit, rate: hit / n, baselineRate: base / n, lift: hit / n - base / n };
}
