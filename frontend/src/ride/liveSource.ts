// The live data source (§4.2): polls the extended trip endpoint every 15 s through the
// existing API client, keeps the last good snapshot through failures, and backs off
// while the free server wakes up.

import { ApiError, getEnvelope, type Envelope, type TripDetail } from "../api/client";
import { snapshotFromTrip, unixSeconds, type TripSnapshot } from "./snapshot";
import {
  browserScheduler,
  Emitter,
  type Scheduler,
  type SourceListener,
  type SourceStatus,
  type TripDataSource,
} from "./source";

/** The same 15 s as the rest of the app (`LIVE_MS` in `api/hooks.ts`). */
export const LIVE_POLL_MS = 15_000;
/** While the server wakes: 2 s, then doubling up to 15 s. */
const WAKE_FIRST_MS = 2_000;
/** How many clock samples the offset is taken over. */
const CLOCK_SAMPLES = 8;

export type FetchTrip = (path: string, signal: AbortSignal) => Promise<Envelope<TripDetail>>;

export interface LiveOptions {
  fetchTrip?: FetchTrip;
  scheduler?: Scheduler;
  pollMs?: number;
}

export class LiveTripSource implements TripDataSource {
  readonly kind = "live";
  readonly tripId: string;

  private readonly fetchTrip: FetchTrip;
  private readonly scheduler: Scheduler;
  private readonly pollMs: number;
  private readonly emitter = new Emitter();
  private readonly offsets: number[] = [];
  private last: TripSnapshot | null = null;
  private current: SourceStatus = { phase: "loading", message: null, lastGoodAt: null };
  private timer: unknown = null;
  private controller: AbortController | null = null;
  private running = false;
  private wakeFailures = 0;

  constructor(tripId: string, options: LiveOptions = {}) {
    this.tripId = tripId;
    this.fetchTrip = options.fetchTrip ?? ((path, signal) => getEnvelope<TripDetail>(path, signal));
    this.scheduler = options.scheduler ?? browserScheduler;
    this.pollMs = options.pollMs ?? LIVE_POLL_MS;
  }

  /**
   * The browser's clock corrected to the server's. Report ages are judged on this
   * clock, and a browser clock running slow would otherwise make old data look fresh.
   * The offset is the largest of the recent samples: a response the browser cached
   * (the API allows 10 s) or a slow network can only make a sample smaller.
   */
  now(): number {
    const offset = this.offsets.length > 0 ? Math.max(...this.offsets) : 0;
    return this.scheduler.now() / 1000 + offset;
  }

  latest(): TripSnapshot | null {
    return this.last;
  }

  status(): SourceStatus {
    return this.current;
  }

  subscribe(listener: SourceListener): () => void {
    return this.emitter.subscribe(listener);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.poll();
  }

  stop(): void {
    this.running = false;
    this.controller?.abort();
    this.controller = null;
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }

  private async poll(): Promise<void> {
    this.timer = null;
    const controller = new AbortController();
    this.controller = controller;
    let envelope: Envelope<TripDetail>;
    try {
      envelope = await this.fetchTrip(`/trips/${encodeURIComponent(this.tripId)}`, controller.signal);
    } catch (error) {
      if (!this.running || controller.signal.aborted) return;
      this.onFailure(error);
      return;
    }
    if (!this.running || controller.signal.aborted) return;
    this.wakeFailures = 0;
    this.sampleClock(envelope);
    const snapshot = snapshotFromTrip(envelope, this.now());
    if (snapshot === null) {
      this.setStatus("unavailable", "No data for this trip right now.");
    } else {
      this.last = snapshot;
      this.setStatus("ok", null);
      this.emitter.emit({ type: "snapshot", snapshot });
    }
    this.schedule(this.pollMs);
  }

  private onFailure(error: unknown): void {
    if (error instanceof ApiError && error.isStarting) {
      this.wakeFailures++;
      this.setStatus("waking", "The server is waking up. This can take about half a minute.");
      this.schedule(Math.min(WAKE_FIRST_MS * 2 ** (this.wakeFailures - 1), this.pollMs));
      return;
    }
    this.wakeFailures = 0;
    if (error instanceof ApiError && error.status === 404) {
      this.setStatus("unavailable", "This trip is not in the live data any more.");
    } else {
      this.setStatus("error", error instanceof Error ? error.message : "The trip could not be loaded.");
    }
    this.schedule(this.pollMs);
  }

  private sampleClock(envelope: Envelope<TripDetail>): void {
    const serverNow = unixSeconds(envelope.meta?.generated_at);
    if (serverNow === null) return;
    this.offsets.push(serverNow - this.scheduler.now() / 1000);
    if (this.offsets.length > CLOCK_SAMPLES) this.offsets.shift();
  }

  private schedule(ms: number): void {
    if (!this.running) return;
    this.timer = this.scheduler.setTimeout(() => void this.poll(), ms);
  }

  private setStatus(phase: SourceStatus["phase"], message: string | null): void {
    const lastGoodAt = this.last?.receivedAt ?? null;
    const changed = phase !== this.current.phase || message !== this.current.message || lastGoodAt !== this.current.lastGoodAt;
    this.current = { phase, message, lastGoodAt };
    if (changed) this.emitter.emit({ type: "status", status: this.current });
  }
}
