/**
 * Fan-out gate. A cache entry becomes readable only once the response that wrote it starts
 * streaming, so N siblings that start together all pay a write. The gate lets the first
 * request for a prefix through and holds the rest until it starts streaming (or maxWaitMs).
 */
export class PrefixGate {
  private pending = new Map<string, { started: Promise<void>; release: () => void; at: number }>();
  constructor(
    private maxWaitMs = 20_000,
    private ttlMs = 5 * 60_000,
  ) {}

  /** Returns "writer" for the first caller of a key, "reader" for the rest (after waiting). */
  async acquire(key: string): Promise<"writer" | "reader"> {
    const now = Date.now();
    const p = this.pending.get(key);
    if (!p || now - p.at > this.ttlMs) {
      let release!: () => void;
      const started = new Promise<void>((r) => (release = r));
      this.pending.set(key, { started, release, at: now });
      return "writer";
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([p.started, new Promise<void>((r) => (timer = setTimeout(r, this.maxWaitMs)))]);
    if (timer) clearTimeout(timer);
    return "reader";
  }

  /** Call when the writer's response starts streaming (or fails). */
  started(key: string): void {
    this.pending.get(key)?.release();
  }
}
