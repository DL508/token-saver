import { createHash } from "node:crypto";

export interface Arm {
  id: string;
  /** provider/model, e.g. "anthropic/claude-sonnet-5-5". */
  model: string;
  /** Provider effort setting, e.g. "medium" | "high". */
  effort?: string;
  weight?: number;
}

export interface Experiment {
  id: string;
  /** Agent role this applies to, e.g. "code-quality-reviewer". */
  agent: string;
  control: string;
  arms: Arm[];
  /** Name of the outcome metric that must not get worse (e.g. "actedOn"). */
  qualityMetric: string;
  /** Allowed relative drop in quality, e.g. 0.1 = treatment may be at most 10% worse. */
  nonInferiorityMargin: number;
  /** Minimum sessions per arm before any decision. */
  minSessionsPerArm: number;
}

/**
 * Deterministic, sticky assignment: the whole session (or CI job) gets one arm.
 * Never route per request: the prompt cache is pinned per model and effort changes
 * invalidate it, so per-request switching pays a full cache write every time.
 */
export function assignArm(exp: Experiment, sessionKey: string): Arm {
  const h = createHash("sha256").update(`${exp.id}:${sessionKey}`).digest();
  const u = h.readUInt32BE(0) / 0x1_0000_0000;
  const total = exp.arms.reduce((s, a) => s + (a.weight ?? 1), 0);
  let acc = 0;
  for (const a of exp.arms) {
    acc += (a.weight ?? 1) / total;
    if (u < acc) return a;
  }
  return exp.arms[exp.arms.length - 1]!;
}

export interface SessionOutcome {
  sessionKey: string;
  arm: string;
  costUSD: number;
  durationMs?: number;
  /** Outcome metrics, e.g. { actedOn: 2, findings: 3, important: 1 }. Higher is better. */
  metrics: Record<string, number>;
}

/** Small seeded PRNG so reports are reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

/** Bootstrap CI of (mean(b) / mean(a) - 1). */
function bootstrapRelDiff(a: number[], b: number[], iters: number, rnd: () => number): [number, number, number] {
  const point = mean(a) === 0 ? 0 : mean(b) / mean(a) - 1;
  const stats: number[] = [];
  for (let i = 0; i < iters; i++) {
    let sa = 0;
    let sb = 0;
    for (let j = 0; j < a.length; j++) sa += a[Math.floor(rnd() * a.length)]!;
    for (let j = 0; j < b.length; j++) sb += b[Math.floor(rnd() * b.length)]!;
    const ma = sa / a.length;
    const mb = sb / b.length;
    stats.push(ma === 0 ? 0 : mb / ma - 1);
  }
  stats.sort((x, y) => x - y);
  return [point, stats[Math.floor(0.025 * iters)]!, stats[Math.floor(0.975 * iters)]!];
}

export type Decision = "promote" | "reject" | "continue";

export interface ArmResult {
  arm: string;
  n: number;
  meanCostUSD: number;
  meanQuality: number;
  /** Relative to control: point, low, high (95%). */
  costDelta?: [number, number, number];
  qualityDelta?: [number, number, number];
  qualityPerDollar: number;
  decision?: Decision;
  reason?: string;
}

export function analyze(exp: Experiment, outcomes: SessionOutcome[], iters = 2000, seed = 7): ArmResult[] {
  const rnd = mulberry32(seed);
  const by = (id: string) => outcomes.filter((o) => o.arm === id);
  const ctl = by(exp.control);
  const ctlCost = ctl.map((o) => o.costUSD);
  const ctlQ = ctl.map((o) => o.metrics[exp.qualityMetric] ?? 0);
  return exp.arms.map((arm) => {
    const os = by(arm.id);
    const cost = os.map((o) => o.costUSD);
    const q = os.map((o) => o.metrics[exp.qualityMetric] ?? 0);
    const r: ArmResult = {
      arm: arm.id,
      n: os.length,
      meanCostUSD: mean(cost),
      meanQuality: mean(q),
      qualityPerDollar: mean(cost) ? mean(q) / mean(cost) : 0,
    };
    if (arm.id === exp.control) return r;
    if (os.length < exp.minSessionsPerArm || ctl.length < exp.minSessionsPerArm) {
      return { ...r, decision: "continue", reason: `need ${exp.minSessionsPerArm} sessions per arm (have ${os.length} vs control ${ctl.length})` };
    }
    r.costDelta = bootstrapRelDiff(ctlCost, cost, iters, rnd);
    r.qualityDelta = bootstrapRelDiff(ctlQ, q, iters, rnd);
    const cheaper = r.costDelta[2] < 0;
    const notWorse = r.qualityDelta[1] > -exp.nonInferiorityMargin;
    const clearlyWorse = r.qualityDelta[2] < -exp.nonInferiorityMargin;
    const better = r.qualityDelta[1] > 0;
    if (clearlyWorse) return { ...r, decision: "reject", reason: "quality is worse than the non-inferiority margin" };
    if (cheaper && notWorse) return { ...r, decision: "promote", reason: "cheaper with quality within margin" };
    if (better && r.costDelta[0] > 0) {
      // Costs more but finds more: worth it only if quality per dollar holds up.
      const ctlQpd = mean(ctlCost) ? mean(ctlQ) / mean(ctlCost) : 0;
      if (r.qualityPerDollar >= ctlQpd) return { ...r, decision: "promote", reason: "better quality at equal or better quality per dollar" };
      return { ...r, decision: "continue", reason: "better quality but lower quality per dollar; a judgment call" };
    }
    return { ...r, decision: "continue", reason: "intervals still overlap the margin" };
  });
}

const p = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;

export function formatAnalysis(exp: Experiment, rs: ArmResult[]): string {
  const lines = [`Experiment ${exp.id} on ${exp.agent} (quality = ${exp.qualityMetric}, margin ${(exp.nonInferiorityMargin * 100).toFixed(0)}%)`];
  for (const r of rs) {
    const ctl = r.arm === exp.control ? " [control]" : "";
    lines.push(
      `  ${r.arm}${ctl}: n=${r.n}, cost $${r.meanCostUSD.toFixed(3)}, ${exp.qualityMetric} ${r.meanQuality.toFixed(3)}, quality/$ ${r.qualityPerDollar.toFixed(2)}`,
    );
    if (r.costDelta && r.qualityDelta)
      lines.push(
        `      cost ${p(r.costDelta[0])} [${p(r.costDelta[1])}, ${p(r.costDelta[2])}] · quality ${p(r.qualityDelta[0])} [${p(r.qualityDelta[1])}, ${p(r.qualityDelta[2])}]`,
      );
    if (r.decision) lines.push(`      → ${r.decision.toUpperCase()}: ${r.reason}`);
  }
  return lines.join("\n");
}
