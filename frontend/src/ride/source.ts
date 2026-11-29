// The data-source interface (design plan §4.2): one trip's state every 10-15 s, from
// either the live API or a recorded file. Positioning, trip progress and the guide read
// only this, so a replay runs the same code as a live ride.

import type { TripSnapshot } from "./snapshot";

export type SourcePhase =
  /** Nothing received yet. */
  | "loading"
  /** The free server is waking up or loading its schedule; retrying with back-off. */
  | "waking"
  /** The last request succeeded. */
  | "ok"
  /** The API does not know the trip (finished, or not running); still asking. */
  | "unavailable"
  /** Any other failure; still asking. */
  | "error"
  /** A replay reached the end of its recording. */
  | "ended";

export interface SourceStatus {
  phase: SourcePhase;
  /** A sentence for the overlay, when there is something to say. */
  message: string | null;
  /** When the last good snapshot arrived (feed clock), or null. */
  lastGoodAt: number | null;
}

export type SourceEvent = { type: "snapshot"; snapshot: TripSnapshot } | { type: "status"; status: SourceStatus };

export type SourceListener = (event: SourceEvent) => void;

export interface TripDataSource {
  readonly kind: "live" | "replay";
  /** The current time on the feed's clock, Unix seconds (a replay's virtual time). */
  now(): number;
  /**
   * The last good snapshot, kept through failures. It is never live by itself: the
   * estimator judges Live / Estimated / Stale from the age of its data, so an old
   * snapshot shows as Estimated or Stale, never as Live.
   */
  latest(): TripSnapshot | null;
  status(): SourceStatus;
  /** Every snapshot is delivered in order; returns the unsubscribe function. */
  subscribe(listener: SourceListener): () => void;
  start(): void;
  stop(): void;
}

/** Timers and the wall clock, injectable so the sources can be tested without waiting. */
export interface Scheduler {
  /** Wall-clock milliseconds. */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const browserScheduler: Scheduler = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

/** Listener bookkeeping shared by both sources. */
export class Emitter {
  private readonly listeners = new Set<SourceListener>();

  subscribe(listener: SourceListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: SourceEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}
