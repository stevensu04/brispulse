// Trip progress (design plan §4.2): the next stop, stops remaining, the arrival time and
// its range, the delay and positions for the on-time track bar (§1.5), and the
// destination alerts, which fire once per threshold.

import { type DataState, type Estimate, type Estimator, PAST_STOP_M } from "./estimator";
import type { TripSnapshot, TripStop } from "./snapshot";

/** Half the ETA range while Live: about the typical report lag (median 26 s, S2). */
export const ETA_BASE_HALF_WIDTH_S = 30;
/** §4.4: when not Live, the range widens by 30 s for each minute since the last report. */
export const ETA_WIDEN_S_PER_MIN = 30;

export interface StopRef {
  seq: number | null;
  stopId: string;
  name: string | null;
}

export interface Arrival {
  stop: StopRef;
  /** TransLink's predicted arrival (Unix seconds); it is never estimated here. */
  at: number;
  earliest: number;
  latest: number;
  /** How much wider than the Live range it is, seconds. */
  widenedBy: number;
}

export interface TrackBar {
  /** Length of the route shape, metres. */
  length: number;
  /** The vehicle (solid dot), as shown. */
  s: number | null;
  /** Where it would be on time (hollow dot); null hides the dot. */
  sGhost: number | null;
  /** Why `sGhost` is null: no delay known, or a vehicle running early whose passed stop is unknown. */
  ghostMissing: "no_delay" | "before_known_stops" | null;
  /** One tick per known stop. */
  stops: number[];
}

export interface TripProgress {
  state: DataState;
  nextStop: StopRef | null;
  /** Where the next stop is along the route, metres; null without coordinates. */
  nextStopS: number | null;
  /** Stops to go up to and including the destination (or the end of the trip); 0 once there. */
  stopsRemaining: number | null;
  destination: StopRef | null;
  /** At the destination, or at the next stop when no destination is set. */
  arrival: Arrival | null;
  /** Predicted minus scheduled arrival at the next stop, seconds (`+2 min`). */
  delay: number | null;
  track: TrackBar;
}

export type AlertKind = "two_stops" | "next_stop";

export interface AlertEvent {
  kind: AlertKind;
  message: string;
  destination: StopRef;
  at: number;
}

/** Thresholds by stops to go, most urgent last. */
export const ALERTS: readonly { kind: AlertKind; stopsToGo: number; message: string }[] = [
  { kind: "two_stops", stopsToGo: 2, message: "2 stops to go" },
  { kind: "next_stop", stopsToGo: 1, message: "Your stop is next" },
];

function sameStop(a: StopRef, b: StopRef): boolean {
  if (a.seq !== null && b.seq !== null) return a.seq === b.seq;
  return a.stopId === b.stopId;
}

const refOf = (stop: TripStop | StopRef): StopRef => ({ seq: stop.seq, stopId: stop.stopId, name: stop.name });

export class TripProgressTracker {
  private readonly estimator: Estimator;
  private destination: StopRef | null = null;
  private fired = new Set<AlertKind>();

  constructor(estimator: Estimator) {
    this.estimator = estimator;
  }

  /** Sets (or clears) the rider's stop; its alerts can fire again. */
  setDestination(stop: StopRef | null): void {
    this.destination = stop ? refOf(stop) : null;
    this.fired = new Set();
  }

  /** The progress for one moment, and any alert that crossed its threshold. */
  update(snapshot: TripSnapshot | null, estimate: Estimate, now: number): { progress: TripProgress; events: AlertEvent[] } {
    const progress = this.progress(snapshot, estimate);
    const events: AlertEvent[] = [];
    const remaining = progress.stopsRemaining;
    if (this.destination && remaining !== null && remaining > 0) {
      // Fire only the most urgent threshold reached; a skipped one is marked as done,
      // so "2 stops to go" never appears after "Your stop is next".
      const reached = ALERTS.filter((a) => remaining <= a.stopsToGo && !this.fired.has(a.kind));
      const urgent = reached.at(-1);
      if (urgent) {
        for (const a of reached) this.fired.add(a.kind);
        events.push({ kind: urgent.kind, message: urgent.message, destination: this.destination, at: now });
      }
    }
    return { progress, events };
  }

  private progress(snapshot: TripSnapshot | null, estimate: Estimate): TripProgress {
    const upcoming = snapshot?.stops ?? [];
    const placedS = new Map(this.estimator.placedStops.map((st) => [st.seq, st.s]));
    const s = estimate.s;
    // The last listed stop the vehicle has reached on the shape ("reports win over
    // predictions"): every stop before it is reached too, even one without coordinates.
    let lastReached = -1;
    if (s !== null) {
      upcoming.forEach((stop, i) => {
        const at = stop.seq !== null ? placedS.get(stop.seq) : undefined;
        if (at !== undefined && at <= s + PAST_STOP_M) lastReached = i;
      });
    }
    const next = upcoming[lastReached + 1] ?? null;
    const destination = this.destination;
    let stopsRemaining: number | null;
    let target: TripStop | null = next;
    if (destination) {
      const index = upcoming.findIndex((stop) => sameStop(stop, destination));
      if (index !== -1) {
        stopsRemaining = Math.max(0, index - lastReached);
        if (stopsRemaining > 0) target = upcoming[index] ?? null;
      } else {
        // Not listed any more: passed if it comes before the first listed stop.
        const first = upcoming[0];
        const passed = first && destination.seq !== null && first.seq !== null && destination.seq < first.seq;
        stopsRemaining = passed ? 0 : null;
        target = passed ? null : next;
      }
    } else {
      stopsRemaining = snapshot && upcoming.length > 0 ? upcoming.length - (lastReached + 1) : null;
    }
    const delay = estimate.delay;
    return {
      state: estimate.state,
      nextStop: next ? refOf(next) : null,
      nextStopS: next && next.seq !== null ? (placedS.get(next.seq) ?? null) : null,
      stopsRemaining,
      destination,
      arrival: target ? arrivalOf(target, estimate) : null,
      delay,
      track: {
        length: this.estimator.shape.length,
        s,
        sGhost: estimate.sGhost,
        ghostMissing: estimate.sGhost !== null ? null : delay === null ? "no_delay" : "before_known_stops",
        stops: this.estimator.placedStops.map((st) => st.s),
      },
    };
  }
}

/**
 * The predicted arrival with its range: ±30 s while Live; otherwise widened by 30 s for
 * each minute since the last report (or, with no report at all, since the predictions).
 * Null when TransLink gave no time for the stop: no time is invented.
 */
export function arrivalOf(stop: TripStop, estimate: Pick<Estimate, "state" | "reportAge" | "predictionAge">): Arrival | null {
  const at = stop.arr ?? stop.dep;
  if (at === null) return null;
  const age = estimate.reportAge ?? estimate.predictionAge ?? 0;
  const widenedBy = estimate.state === "live" ? 0 : (ETA_WIDEN_S_PER_MIN * age) / 60;
  const half = ETA_BASE_HALF_WIDTH_S + widenedBy / 2;
  return { stop: refOf(stop), at, earliest: at - half, latest: at + half, widenedBy };
}
