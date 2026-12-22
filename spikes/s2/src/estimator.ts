// Position estimator for Ride mode, as specified in BRISPULSE-RIDE-MODE-DESIGN.md §4.4.
// Phase 0 spike S2 prototype; M6.2 is meant to build on it.
//
// The state is a distance along the route shape. A vehicle report anchors it (at the
// report's own timestamp, not when it arrived: reports lag 6-36 s). Between reports
// the position is dead-reckoned stop by stop toward each stop's predicted arrival,
// held through the predicted dwell, and never moved past the next stop before its
// predicted arrival by dead reckoning alone. Everything else follows from the anchor
// and the latest predictions, so `target(t)` is a pure function of them.

import { type LatLon, Polyline } from "./geo.ts";

export type Mode = "bus" | "ferry";
export type DataState = "live" | "estimated" | "stale";

export interface StopInput extends LatLon {
  seq: number;
  stopId: string;
  /** Scheduled arrival and departure, Unix seconds. */
  schedArr: number;
  schedDep: number;
}

export interface StopOnShape extends StopInput {
  /** Distance of the stop along the shape, metres (projected once per trip). */
  s: number;
}

/** One stop of a TripUpdate. Times are Unix seconds; any field may be missing. */
export interface StopPrediction {
  seq: number;
  arr: number | null;
  dep: number | null;
  arrDelay: number | null;
  depDelay: number | null;
}

export interface VehicleReport extends LatLon {
  /** The report's own timestamp (when the vehicle was there), Unix seconds. */
  t: number;
}

export interface EstimatorOptions {
  mode: Mode;
  /**
   * What "the current s" means when a report is projected (§4.4 step 1):
   * "estimate" = the dead-reckoned position at the report's time (the plan's wording);
   * "report" = the previous report's position.
   */
  floor: "estimate" | "report";
  /**
   * Speed toward the next stop. "predicted" = reach it at its predicted arrival (§4.4).
   * "blend" = on the first leg after a report, the mean of that and the speed observed
   * between the last two reports; still never past the stop before its predicted time.
   * "observed" = the observed speed alone on that first leg (same limits).
   */
  speed: "predicted" | "blend" | "observed";
  liveLimitS: number;
  staleLimitS: number;
  resetBackM: number;
  blendS: number;
  /** How close before a stop a report must be to count as "at the stop". */
  atStopM: number;
  maxSpeed: number;
  defaultSpeed: number;
  /**
   * Reports farther than this from the shape are ignored: TransLink assigns a vehicle
   * to its next trip while it is still driving there or parked at a layover.
   */
  offRouteM: number;
}

export const DEFAULTS: Record<Mode, EstimatorOptions> = {
  bus: {
    mode: "bus",
    floor: "estimate",
    speed: "predicted",
    liveLimitS: 90,
    staleLimitS: 600,
    resetBackM: 300,
    blendS: 2,
    atStopM: 30,
    maxSpeed: 25,
    defaultSpeed: 8,
    offRouteM: 150,
  },
  ferry: {
    mode: "ferry",
    floor: "estimate",
    speed: "predicted",
    liveLimitS: 90,
    staleLimitS: 600,
    resetBackM: 300,
    blendS: 2,
    // Terminal coordinates sit on the bank; the pontoon can be tens of metres away.
    atStopM: 60,
    maxSpeed: 14,
    defaultSpeed: 5,
    // Ferry shapes are coarse (209 points for 20 km of river), so allow more.
    offRouteM: 250,
  },
};

/** Past this distance beyond a stop, the vehicle has left it. */
const PAST_STOP_M = 15;

export type ReportOutcome = "initial" | "forward" | "held" | "reset" | "duplicate" | "off_route";

interface StopTime {
  arr: number;
  dep: number;
  /** Predicted minus scheduled arrival, seconds. */
  delay: number;
}

/** Projects stops onto the shape in order, each at or after the previous one. */
export function placeStops(shape: Polyline, stops: readonly StopInput[]): StopOnShape[] {
  const placed: StopOnShape[] = [];
  let prev = 0;
  for (const stop of stops) {
    let p = shape.project(stop, prev, prev + 3000);
    if (p.offset > 150) {
      const far = shape.project(stop, prev, shape.length);
      if (far.offset < p.offset) p = far;
    }
    placed.push({ ...stop, s: p.s });
    prev = p.s;
  }
  return placed;
}

export class Estimator {
  readonly shape: Polyline;
  readonly stops: StopOnShape[];
  readonly opts: EstimatorOptions;

  private times: StopTime[];
  private hasPredictions = false;
  private lastPredictionAt: number | null = null;
  private anchor: { s: number; t: number } | null = null;
  private lastReport: { s: number; t: number } | null = null;
  /** Reports projected forward from each other only, for the observed speed. */
  private lastRaw: { s: number; t: number } | null = null;
  private observedSpeed: number | null = null;
  private blend: { from: number; start: number } | null = null;

  constructor(shape: Polyline, stops: readonly StopInput[], opts: EstimatorOptions) {
    this.shape = shape;
    this.stops = placeStops(shape, stops);
    this.opts = opts;
    this.times = this.stops.map((stop) => ({ arr: stop.schedArr, dep: stop.schedDep, delay: 0 }));
  }

  /** New TripUpdate for this trip. `at` is the update's timestamp (Unix seconds). */
  onPredictions(predictions: readonly StopPrediction[], at: number): void {
    const bySeq = new Map(predictions.map((p) => [p.seq, p]));
    const known: (StopTime | null)[] = this.stops.map((stop) => {
      const p = bySeq.get(stop.seq);
      if (!p) return null;
      const arr = p.arr ?? p.dep;
      const dep = p.dep ?? p.arr;
      if (arr == null || dep == null) return null;
      return { arr, dep: Math.max(arr, dep), delay: p.arrDelay ?? arr - stop.schedArr };
    });
    // Stops without a prediction take the delay of the nearest predicted stop before
    // them (GTFS-Realtime propagation), or after them for stops already passed.
    let carried: number | null = null;
    const firstKnown = known.find((k) => k !== null);
    this.times = this.stops.map((stop, i) => {
      const k = known[i];
      if (k) {
        carried = k.delay;
        return k;
      }
      const delay = carried ?? firstKnown?.delay ?? 0;
      return { arr: stop.schedArr + delay, dep: stop.schedDep + delay, delay };
    });
    // Keep the timeline monotonic.
    for (let i = 1; i < this.times.length; i++) {
      const t = this.times[i];
      t.arr = Math.max(t.arr, this.times[i - 1].dep);
      t.dep = Math.max(t.dep, t.arr);
    }
    this.hasPredictions = this.hasPredictions || firstKnown !== undefined;
    this.lastPredictionAt = Math.max(this.lastPredictionAt ?? at, at);
  }

  /**
   * New vehicle report. `receivedAt` is the wall-clock time it reached the client,
   * which starts the 2 s display blend.
   */
  onReport(report: VehicleReport, receivedAt: number): ReportOutcome {
    if (this.lastReport && report.t <= this.lastReport.t) return "duplicate";
    if (!this.isOnRoute(report)) return "off_route";
    const before = this.anchor ? this.displayed(receivedAt) : null;
    let s: number;
    let outcome: ReportOutcome;
    if (!this.anchor || !this.lastReport) {
      s = this.initialProjection(report);
      outcome = "initial";
    } else {
      const current =
        this.opts.floor === "estimate" ? (this.target(report.t) ?? this.lastReport.s) : this.lastReport.s;
      const elapsed = report.t - this.lastReport.t;
      const ahead = this.shape.project(report, current, current + this.opts.maxSpeed * elapsed + 300);
      const behind = this.shape.project(report, current - 3000, current);
      if (behind.offset + 25 < ahead.offset && current - behind.s > this.opts.resetBackM) {
        s = behind.s;
        outcome = "reset";
      } else {
        s = ahead.s;
        // A long gap can leave the vehicle beyond the forward window.
        if (ahead.offset > 200) {
          const far = this.shape.project(report, current, this.shape.length);
          if (far.offset + 50 < ahead.offset) s = far.s;
        }
        outcome = s > current + 0.5 ? "forward" : "held";
      }
    }
    this.trackObservedSpeed(report, outcome === "reset" || outcome === "initial" ? s : null);
    this.anchor = { s, t: report.t };
    this.lastReport = { s, t: report.t };
    this.blend = before !== null && outcome !== "reset" ? { from: before, start: receivedAt } : null;
    return outcome;
  }

  /** The estimator's position for time `t` (no display blend), or null if unknown. */
  target(t: number): number | null {
    const tEff = Math.min(t, this.staleAt() ?? t);
    if (this.anchor) return this.deadReckon(this.anchor.s, this.anchor.t, tEff, this.times);
    // A trip with no live vehicle (about one in ten) can still follow its predictions.
    if (this.hasPredictions) return this.timeline(tEff, this.times);
    return null;
  }

  /** What the screen shows at wall-clock time `now`: `target`, blended over 2 s after a report. */
  displayed(now: number): number | null {
    const target = this.target(now);
    if (target === null || !this.blend) return target;
    const f = (now - this.blend.start) / this.opts.blendS;
    if (f >= 1 || f < 0) return target;
    const smooth = f * f * (3 - 2 * f);
    return this.blend.from + (target - this.blend.from) * smooth;
  }

  state(now: number): DataState {
    const reportAge = this.lastReport ? now - this.lastReport.t : Infinity;
    const predictionAge = this.lastPredictionAt !== null ? now - this.lastPredictionAt : Infinity;
    if (reportAge <= this.opts.liveLimitS) return "live";
    if (Math.min(reportAge, predictionAge) < this.opts.staleLimitS) return "estimated";
    return "stale";
  }

  /** Index of the next stop not yet reached at time `t`. */
  nextStopIndex(t: number): number | null {
    const s = this.target(t);
    if (s === null) return null;
    const i = this.stops.findIndex((stop) => stop.s > s + PAST_STOP_M);
    return i === -1 ? null : i;
  }

  /** Predicted minus scheduled arrival at the next stop, seconds. */
  delayAtNextStop(t: number): number | null {
    const i = this.nextStopIndex(t);
    return i === null ? null : this.times[i].delay;
  }

  /**
   * On-time position `s_ghost` (§4.4): the same estimator with every predicted time
   * shifted back by the current delay at the next stop.
   */
  ghost(t: number): number | null {
    const delay = this.delayAtNextStop(t);
    if (delay === null) return null;
    const shifted = this.times.map((st) => ({ arr: st.arr - delay, dep: st.dep - delay, delay: 0 }));
    return this.timeline(t, shifted);
  }

  /** Whether a report is close enough to the shape to belong to this trip. */
  isOnRoute(p: LatLon): boolean {
    return this.shape.project(p).offset <= this.opts.offRouteM;
  }

  pointAt(s: number): LatLon {
    return this.shape.pointAt(s);
  }

  private trackObservedSpeed(report: VehicleReport, restartAt: number | null): void {
    if (restartAt !== null || !this.lastRaw) {
      this.lastRaw = { s: restartAt ?? 0, t: report.t };
      this.observedSpeed = null;
      return;
    }
    const elapsed = report.t - this.lastRaw.t;
    const s = this.shape.project(report, this.lastRaw.s, this.lastRaw.s + this.opts.maxSpeed * elapsed + 300).s;
    this.observedSpeed = elapsed > 0 ? (s - this.lastRaw.s) / elapsed : this.observedSpeed;
    this.lastRaw = { s, t: report.t };
  }

  private staleAt(): number | null {
    const last = Math.max(this.lastReport?.t ?? -Infinity, this.lastPredictionAt ?? -Infinity);
    return Number.isFinite(last) ? last + this.opts.staleLimitS : null;
  }

  private initialProjection(report: VehicleReport): number {
    // Use the predictions to pick the right part of a route that passes the same
    // place twice: the vehicle is between the previous stop and the next predicted one.
    if (this.hasPredictions) {
      const next = this.times.findIndex((st) => st.arr > report.t);
      if (next !== -1) {
        const lo = next > 0 ? this.stops[next - 1].s - 300 : 0;
        const hi = this.stops[next].s + 300;
        const local = this.shape.project(report, lo, hi);
        if (local.offset < 200) return local.s;
      }
    }
    return this.shape.project(report).s;
  }

  /** Stop-by-stop dead reckoning from (s0, t0) to t (§4.4 "between reports"). */
  private deadReckon(s0: number, t0: number, t: number, times: readonly StopTime[]): number {
    let s = s0;
    let now = t0;
    let firstLeg = true;
    if (t <= now) return s;
    for (let j = 0; j < this.stops.length; j++) {
      const stop = this.stops[j];
      if (stop.s <= s - PAST_STOP_M) continue; // already passed
      const { arr, dep } = times[j];
      if (stop.s - s > this.opts.atStopM) {
        // Travelling to stop j: arrive at its predicted arrival, never before.
        let v = arr > now + 1 ? (stop.s - s) / (arr - now) : this.fallbackSpeed(j);
        if (firstLeg && this.opts.speed !== "predicted" && this.observedSpeed !== null) {
          const observed = Math.max(0, this.observedSpeed);
          v = Math.max(0.5, this.opts.speed === "blend" ? (v + observed) / 2 : observed);
        }
        v = Math.min(v, this.opts.maxSpeed);
        const tArrive = Math.max(now + (stop.s - s) / v, arr);
        if (t <= tArrive) return Math.min(stop.s, s + v * (t - now));
        s = stop.s;
        now = tArrive;
      }
      // At stop j: hold through the predicted dwell.
      firstLeg = false;
      if (t <= dep) return s;
      now = Math.max(now, dep);
    }
    return s;
  }

  /** Position on a stop timeline alone (no report): linear between stops, held at each. */
  private timeline(t: number, times: readonly StopTime[]): number {
    const stops = this.stops;
    if (t <= times[0].dep) return stops[0].s;
    for (let j = 1; j < stops.length; j++) {
      const prevDep = times[j - 1].dep;
      const { arr, dep } = times[j];
      if (t < arr) {
        const f = arr > prevDep ? (t - prevDep) / (arr - prevDep) : 1;
        return stops[j - 1].s + f * (stops[j].s - stops[j - 1].s);
      }
      if (t <= dep) return stops[j].s;
    }
    return stops[stops.length - 1].s;
  }

  /** Speed when the predicted arrival has already passed: the scheduled segment speed. */
  private fallbackSpeed(j: number): number {
    if (j === 0) return this.opts.defaultSpeed;
    const a = this.stops[j - 1];
    const b = this.stops[j];
    const dt = b.schedArr - a.schedDep;
    const v = dt >= 30 ? (b.s - a.s) / dt : this.opts.defaultSpeed;
    return Math.min(this.opts.maxSpeed, Math.max(1, v));
  }
}
