import type { Scheduler } from "../source";

/** A manual clock with timers, so the data sources can be tested without waiting. */
export class FakeScheduler implements Scheduler {
  private time: number;
  private nextId = 1;
  private readonly timers = new Map<number, { due: number; fn: () => void }>();

  constructor(startMs = 0) {
    this.time = startMs;
  }

  now(): number {
    return this.time;
  }

  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { due: this.time + ms, fn });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }

  get pending(): number {
    return this.timers.size;
  }

  /** The delay of the earliest timer, or null. */
  get nextDelay(): number | null {
    const next = this.earliest();
    return next ? next[1].due - this.time : null;
  }

  /** Moves the clock forward, running every timer that falls due on the way. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (let next = this.earliest(); next && next[1].due <= end; next = this.earliest()) {
      this.timers.delete(next[0]);
      this.time = next[1].due;
      next[1].fn();
    }
    this.time = end;
  }

  /** Runs timers until none are left (or the limit is hit). */
  runAll(limit = 1_000_000): void {
    for (let i = 0, next = this.earliest(); next && i < limit; i++, next = this.earliest()) {
      this.timers.delete(next[0]);
      this.time = Math.max(this.time, next[1].due);
      next[1].fn();
    }
  }

  private earliest(): [number, { due: number; fn: () => void }] | undefined {
    let best: [number, { due: number; fn: () => void }] | undefined;
    for (const entry of this.timers) if (!best || entry[1].due < best[1].due) best = entry;
    return best;
  }
}
