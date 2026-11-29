// The replay data source (§4.2, §4.8): plays a recorded trip at 1× or 4× on a virtual
// clock, delivering each recorded poll as the live API would have answered it.

import { type Recording, recorderPauses, recordingSnapshots } from "./recording";
import type { TripSnapshot } from "./snapshot";
import {
  browserScheduler,
  Emitter,
  type Scheduler,
  type SourceListener,
  type SourceStatus,
  type TripDataSource,
} from "./source";

export type ReplaySpeed = 1 | 4;

export interface ReplayOptions {
  speed?: ReplaySpeed;
  /** Virtual time to start from; defaults to the first poll. Earlier polls arrive at once. */
  startAt?: number;
  scheduler?: Scheduler;
  /** How often the virtual clock is checked for due polls, wall-clock ms. */
  tickMs?: number;
}

export class ReplayTripSource implements TripDataSource {
  readonly kind = "replay";
  readonly recording: Recording;
  /** "REPLAY · recorded <date>", shown at all times while a replay plays (§4.2). */
  readonly label: string;
  /** Spans where the recorder itself was paused: not feed gaps, never shown as one. */
  readonly pauses: [number, number][];

  private readonly snapshots: TripSnapshot[];
  private readonly scheduler: Scheduler;
  private readonly tickMs: number;
  private speedValue: ReplaySpeed;
  private virtualStart: number;
  private wallStart: number | null = null;
  private index = 0;
  private timer: unknown = null;
  private last: TripSnapshot | null = null;
  private current: SourceStatus = { phase: "loading", message: null, lastGoodAt: null };
  private readonly emitter = new Emitter();

  constructor(recording: Recording, options: ReplayOptions = {}) {
    this.recording = recording;
    this.label = recording.label;
    this.pauses = recorderPauses(recording);
    this.snapshots = recordingSnapshots(recording);
    this.scheduler = options.scheduler ?? browserScheduler;
    this.tickMs = options.tickMs ?? 250;
    this.speedValue = options.speed ?? 1;
    // Polls before a later start are all delivered on the first tick, in order, so the
    // estimator still sees the history it needs.
    this.virtualStart = options.startAt ?? this.snapshots[0]?.receivedAt ?? 0;
  }

  get speed(): ReplaySpeed {
    return this.speedValue;
  }

  /** Changes speed without a jump in virtual time. */
  setSpeed(speed: ReplaySpeed): void {
    if (this.wallStart !== null) {
      this.virtualStart = this.now();
      this.wallStart = this.scheduler.now();
    }
    this.speedValue = speed;
  }

  now(): number {
    if (this.wallStart === null) return this.virtualStart;
    return this.virtualStart + ((this.scheduler.now() - this.wallStart) / 1000) * this.speedValue;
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
    if (this.wallStart !== null) return;
    this.wallStart = this.scheduler.now();
    this.tick();
  }

  stop(): void {
    if (this.wallStart !== null) {
      this.virtualStart = this.now();
      this.wallStart = null;
    }
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }

  private tick(): void {
    this.timer = null;
    const now = this.now();
    while (this.index < this.snapshots.length) {
      const snapshot = this.snapshots[this.index] as TripSnapshot;
      if (snapshot.receivedAt > now) break;
      this.index++;
      this.last = snapshot;
      if (this.current.phase !== "ok") this.setStatus({ phase: "ok", message: null, lastGoodAt: snapshot.receivedAt });
      else this.current = { ...this.current, lastGoodAt: snapshot.receivedAt };
      this.emitter.emit({ type: "snapshot", snapshot });
      if (this.wallStart === null) return; // stopped by a listener
    }
    if (this.index >= this.snapshots.length) {
      this.setStatus({ phase: "ended", message: "End of the recording.", lastGoodAt: this.last?.receivedAt ?? null });
      return;
    }
    this.timer = this.scheduler.setTimeout(() => this.tick(), this.tickMs);
  }

  private setStatus(status: SourceStatus): void {
    this.current = status;
    this.emitter.emit({ type: "status", status });
  }
}
