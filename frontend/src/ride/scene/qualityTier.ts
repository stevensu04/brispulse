// Quality tiers (design plan §5.4). M6 has two: High (everything on) and 2D (no three.js:
// the 2D map with the vehicle followed). The app measures the average frame time over
// 5 seconds and drops a tier when it is over budget; it never raises the tier during a
// ride, to avoid flicker. 2D is also where a ride lands when WebGL or the map tiles fail.

export type Tier = "high" | "2d";

export type TierReason =
  /** Frames averaged slower than the budget over 5 s. */
  | "slow"
  /** The three.js layer could not start. */
  | "three"
  /** OpenFreeMap's style or tiles failed: a plain background with the route instead. */
  | "tiles"
  /** Chosen with `?tier=2d` in development. */
  | "forced";

export interface TierOptions {
  /** Average frame time over the window above this is over budget (30 fps, §5.1). */
  budgetMs: number;
  windowMs: number;
  /** No decision in the first seconds: tiles and models are still arriving. */
  graceMs: number;
  /** Frames longer than this are pauses (a hidden tab, a debugger), not slowness. */
  pauseMs: number;
  /** A window needs at least this many frames to count. */
  minFrames: number;
}

export const DEFAULT_TIER: TierOptions = {
  budgetMs: 1000 / 30,
  windowMs: 5000,
  graceMs: 10_000,
  pauseMs: 1000,
  minFrames: 20,
};

/** Watches frame times and says once when the High tier is too slow. */
export class TierMonitor {
  readonly opts: TierOptions;
  private startedAt: number | null = null;
  private windowStart: number | null = null;
  private frames = 0;
  private total = 0;
  private dropped = false;

  constructor(options: Partial<TierOptions> = {}) {
    this.opts = { ...DEFAULT_TIER, ...options };
  }

  /**
   * One frame that took `dtMs`, ending at `nowMs`. Returns true exactly once: on the
   * first full window whose average frame time is over budget.
   */
  sample(nowMs: number, dtMs: number): boolean {
    if (this.dropped) return false;
    this.startedAt ??= nowMs;
    if (nowMs - this.startedAt < this.opts.graceMs) return false;
    if (dtMs <= 0 || dtMs > this.opts.pauseMs) {
      // A pause: start the window again rather than count it.
      this.windowStart = null;
      return false;
    }
    if (this.windowStart === null) {
      this.windowStart = nowMs;
      this.frames = 0;
      this.total = 0;
      return false;
    }
    this.frames++;
    this.total += dtMs;
    if (nowMs - this.windowStart < this.opts.windowMs) return false;
    const slow = this.frames >= this.opts.minFrames && this.total / this.frames > this.opts.budgetMs;
    this.windowStart = nowMs;
    this.frames = 0;
    this.total = 0;
    if (slow) this.dropped = true;
    return slow;
  }
}
