// Position estimator for Ride Mode, BRISPULSE-RIDE-MODE-DESIGN.md §4.4. Built from the
// spike S2 prototype (draft PR #8) with the rules as corrected by S2: reports are
// projected from the previous report, the first leg after a report blends the observed
// speed in, and reports far from the route are ignored.
//
// The state is a distance along the route shape, `s`. A vehicle report anchors it at
// the report's own timestamp (reports lag 18-56 s). Between reports the position is
// dead-reckoned stop by stop toward each stop's predicted arrival, held through the
// predicted dwell, and never moved past the next stop before its predicted arrival by
// dead reckoning alone. `target(t)` is a pure function of the anchor and the latest
// predictions; `displayed(now)` adds the 2 s blend and never moves backwards.
//
// The live API lists only the stops still ahead, plus the stop just passed (which is
// null after a cold start of the backend). So the estimator keeps every stop it has
// seen during the ride, each with its last prediction, and works with what it knows.

import { type LatLon, Polyline } from "./geo";
import type { Mode, TripSnapshot, TripStop } from "./snapshot";

export type DataState = "live" | "estimated" | "stale";

export interface EstimatorOptions {
  /** A report up to this old is live (the 90 s limit already used in BrisPulse). */
  liveLimitS: number;
  /** With no report or prediction this recent, the data is stale. */
  staleLimitS: number;
  /** A report this far behind the previous one resets the state. */
  resetBackM: number;
  /** The display blends to a new report over this long. */
  blendS: number;
  /** How close before a stop the vehicle counts as "at the stop". */
  atStopM: number;
  maxSpeed: number;
  defaultSpeed: number;
  /** Rule 0: reports farther than this from the shape are ignored. */
  offRouteM: number;
}

export const LIMITS: Record<Mode, EstimatorOptions> = {
  bus: {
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
    liveLimitS: 90,
    staleLimitS: 600,
    resetBackM: 300,
    blendS: 2,
    // Terminal coordinates sit on the bank; the pontoon can be tens of metres away.
    atStopM: 60,
    maxSpeed: 14,
    defaultSpeed: 5,
    // Ferry shapes are coarse (209 points for 21.6 km of river), so allow more.
    offRouteM: 250,
  },
};

/** Past this distance beyond a stop, the vehicle has left it. */
export const PAST_STOP_M = 15;

export interface VehicleReport extends LatLon {
  /** The report's own timestamp (when the vehicle was there), Unix seconds. */
  t: number;
  /** The server's freshness verdict; a report it calls stale is never live. */
  fresh?: boolean;
}

export type ReportOutcome = "initial" | "forward" | "held" | "reset" | "duplicate" | "off_route";

export interface StopOnShape {
  seq: number;
  stopId: string;
  name: string | null;
  lat: number;
  lon: number;
  schedArr: number | null;
  schedDep: number | null;
  /** Distance of the stop along the shape, metres (projected once). */
  s: number;
}

interface StopTime {
  arr: number;
  dep: number;
  /** Predicted minus scheduled arrival, seconds; null when TransLink gave no delay. */
  delay: number | null;
  /**
   * The predicted times before a stop already left is clamped to the update that
   * dropped it. `s_ghost` shifts these back by the delay, so a stop left keeps its
   * true timetabled time on the on-time track.
   */
  rawArr: number;
  rawDep: number;
}

/** Everything the frame loop needs for one moment. */
export interface Estimate {
  /** What the screen shows: blended over 2 s, never backwards. Null when unknown. */
  s: number | null;
  /** The estimator's own position for this moment, without the display blend. */
  target: number | null;
  /** On-time position; null when it cannot be known without inventing a time. */
  sGhost: number | null;
  /** Metres per second along the route, from the estimate. */
  speed: number | null;
  state: DataState;
  /** Seconds since the last on-route vehicle report; null if there has been none. */
  reportAge: number | null;
  /** Seconds since the predictions were produced; null if there are none. */
  predictionAge: number | null;
  nextStop: StopOnShape | null;
  /** Predicted minus scheduled arrival at the next stop, seconds. */
  delay: number | null;
}

/**
 * Projects stops onto the shape in order, each at or after the previous one. A stop
 * more than 150 m from the shape inside the next 3 km is looked for further on.
 */
export function placeStops(shape: Polyline, stops: readonly Omit<StopOnShape, "s">[]): StopOnShape[] {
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
  readonly opts: EstimatorOptions;

  /** Every stop seen during the ride, by stop sequence, with its latest prediction. */
  private readonly known = new Map<number, TripStop>();
  private placedKeys = "";
  private placed: StopOnShape[] = [];
  /** The stops the timeline uses: placed, and with a usable time. */
  private stopList: StopOnShape[] = [];
  private times: StopTime[] = [];
  private lastPredictionAt: number | null = null;
  /** The first stop sequence the latest update lists: the stops before it have been left. */
  private firstListedSeq: number | null = null;

  private anchor: { s: number; t: number } | null = null;
  private lastReport: { s: number; t: number; fresh: boolean } | null = null;
  /** Reports projected forward from each other only, for the observed speed. */
  private lastRaw: { s: number; t: number } | null = null;
  private observedSpeed: number | null = null;
  private blend: { from: number; start: number } | null = null;
  /** The furthest position shown so far: the screen never goes back past it. */
  private floor: number | null = null;

  constructor(shape: Polyline, modeOrOptions: Mode | EstimatorOptions) {
    this.shape = shape;
    this.opts = typeof modeOrOptions === "string" ? LIMITS[modeOrOptions] : modeOrOptions;
  }

  /** The stops the estimator places the vehicle between, in order. */
  get stops(): readonly StopOnShape[] {
    return this.stopList;
  }

  /** Every placed stop, including those without a usable time. */
  get placedStops(): readonly StopOnShape[] {
    return this.placed;
  }

  /** Feeds one snapshot from a data source: predictions first, then the report. */
  ingest(snapshot: TripSnapshot): ReportOutcome | null {
    if (snapshot.stops.length > 0 || snapshot.passedStop) {
      this.onStops(snapshot.stops, snapshot.passedStop, snapshot.predictionsAt);
    }
    const v = snapshot.vehicle;
    return v ? this.onReport({ lat: v.lat, lon: v.lon, t: v.reportedAt, fresh: v.fresh }, snapshot.receivedAt) : null;
  }

  /**
   * New predictions: the stops still ahead and the stop just passed (either may be
   * missing). `at` is when TransLink produced them; when it is unknown, they do not
   * count as recent (an unknown age is never presented as fresh).
   */
  onStops(stops: readonly TripStop[], passed: TripStop | null, at: number | null): void {
    // A stop without a sequence number cannot be ordered against the others, and one
    // without coordinates cannot be placed: neither can position the vehicle.
    for (const stop of passed ? [passed, ...stops] : stops) {
      if (stop.seq !== null) this.known.set(stop.seq, stop);
    }
    // TransLink drops a stop from the update once the vehicle has left it.
    const listed = stops.map((st) => st.seq).filter((seq): seq is number => seq !== null);
    if (listed.length > 0) this.firstListedSeq = Math.min(...listed);
    const ordered = [...this.known.values()]
      .filter((st): st is TripStop & { seq: number; lat: number; lon: number } => st.lat !== null && st.lon !== null)
      .sort((a, b) => a.seq - b.seq);
    const keys = ordered.map((st) => st.seq).join(",");
    if (keys !== this.placedKeys) {
      this.placedKeys = keys;
      this.placed = placeStops(
        this.shape,
        ordered.map((st) => ({
          seq: st.seq,
          stopId: st.stopId,
          name: st.name,
          lat: st.lat,
          lon: st.lon,
          schedArr: st.schedArr,
          schedDep: st.schedDep,
        })),
      );
    }
    if (at !== null) this.lastPredictionAt = Math.max(this.lastPredictionAt ?? at, at);
    this.rebuildTimes();
  }

  /**
   * New vehicle report (rules 0-3). `receivedAt` is when it reached the client, which
   * starts the 2 s display blend.
   */
  onReport(report: VehicleReport, receivedAt: number): ReportOutcome {
    if (this.lastReport && report.t <= this.lastReport.t) return "duplicate";
    // Rule 0: TransLink attaches a vehicle to its next trip while it is still driving
    // there or waiting at a layover; until a report lands on the route, ignore them.
    if (!this.isOnRoute(report)) return "off_route";
    const before = this.anchor ? this.shown(receivedAt) : null;
    let s: number;
    let outcome: ReportOutcome;
    if (!this.anchor || !this.lastReport) {
      s = this.initialProjection(report);
      outcome = "initial";
    } else {
      // Rule 1: the nearest point at or ahead of the previous report's s (not the
      // estimate, which would lock in any overshoot of the estimate).
      const current = this.lastReport.s;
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
    // Rule 3: anchored at the report's own timestamp.
    this.anchor = { s, t: report.t };
    this.lastReport = { s, t: report.t, fresh: report.fresh !== false };
    // Rule 2: blend forward over 2 s; when the report lands behind what is shown, hold
    // the shown position until the estimate catches up. A reset is the one jump back.
    if (outcome === "reset") {
      this.blend = null;
      this.floor = null;
    } else if (before !== null) {
      const next = this.target(receivedAt);
      if (next !== null && next >= before) {
        this.blend = { from: before, start: receivedAt };
      } else {
        this.blend = null;
        this.floor = Math.max(this.floor ?? before, before);
      }
    }
    return outcome;
  }

  /** The estimator's position for time `t` (no display blend), or null if unknown. */
  target(t: number): number | null {
    const staleAt = this.staleAt();
    const tEff = staleAt === null ? t : Math.min(t, staleAt);
    if (this.anchor) return this.deadReckon(this.anchor.s, this.anchor.t, tEff, this.times);
    // A trip with no usable report (no vehicle, or off the route) follows its predictions.
    return this.timeline(tEff, this.times);
  }

  /**
   * What the screen shows at `now`: `target`, blended over 2 s after a report, and never
   * behind anything shown before (call it with a clock that only moves forward).
   */
  displayed(now: number): number | null {
    const value = this.shown(now);
    if (value !== null) this.floor = Math.max(this.floor ?? value, value);
    return value;
  }

  state(now: number): DataState {
    const reportAge = this.lastReport ? now - this.lastReport.t : Infinity;
    const predictionAge = this.lastPredictionAt !== null ? now - this.lastPredictionAt : Infinity;
    if (reportAge <= this.opts.liveLimitS && this.lastReport?.fresh) return "live";
    if (Math.min(reportAge, predictionAge) < this.opts.staleLimitS) return "estimated";
    return "stale";
  }

  /** Index (into `stops`) of the next stop not yet reached at time `t`. */
  nextStopIndex(t: number): number | null {
    const s = this.target(t);
    if (s === null) return null;
    const i = this.stopList.findIndex((stop) => stop.s > s + PAST_STOP_M);
    return i === -1 ? null : i;
  }

  /** Predicted minus scheduled arrival at the next stop, seconds (null if unknown). */
  delayAtNextStop(t: number): number | null {
    const i = this.nextStopIndex(t);
    return i === null ? null : (this.times[i]?.delay ?? null);
  }

  /**
   * On-time position `s_ghost` (§4.4): the same timeline with every predicted time
   * shifted back by the current delay at the next stop. Null when the delay is unknown,
   * or when the on-time position falls before the first stop the estimator knows: a
   * vehicle running early whose passed stop is unknown (after a backend cold start)
   * has no honest on-time position, so the track bar hides its hollow dot.
   */
  ghost(t: number): number | null {
    const delay = this.delayAtNextStop(t);
    if (delay === null) return null;
    const shifted = this.times.map((st) => {
      const arr = st.rawArr - delay;
      const dep = st.rawDep - delay;
      return { arr, dep, delay: 0, rawArr: arr, rawDep: dep };
    });
    return this.timeline(t, shifted);
  }

  /** Everything for one frame. */
  at(now: number): Estimate {
    const s = this.displayed(now);
    const target = this.target(now);
    const next = this.nextStopIndex(now);
    const before = this.target(now - 1);
    return {
      s,
      target,
      sGhost: this.ghost(now),
      speed: target !== null && before !== null ? Math.max(0, target - before) : null,
      state: this.state(now),
      reportAge: this.lastReport ? Math.max(0, now - this.lastReport.t) : null,
      predictionAge: this.lastPredictionAt !== null ? Math.max(0, now - this.lastPredictionAt) : null,
      nextStop: next === null ? null : (this.stopList[next] ?? null),
      delay: this.delayAtNextStop(now),
    };
  }

  /** Whether a report is close enough to the shape to belong to this trip (rule 0). */
  isOnRoute(p: LatLon): boolean {
    return this.shape.project(p).offset <= this.opts.offRouteM;
  }

  /** Time of the last on-route report, or null. */
  get lastReportAt(): number | null {
    return this.lastReport?.t ?? null;
  }

  get lastPredictionsAt(): number | null {
    return this.lastPredictionAt;
  }

  pointAt(s: number): LatLon {
    return this.shape.pointAt(s);
  }

  /** The display value without updating the floor. */
  private shown(now: number): number | null {
    const target = this.target(now);
    if (target === null) return this.floor;
    let value = target;
    if (this.blend) {
      const f = (now - this.blend.start) / this.opts.blendS;
      if (f >= 0 && f < 1) {
        const smooth = f * f * (3 - 2 * f);
        value = this.blend.from + (target - this.blend.from) * smooth;
      }
    }
    return this.floor !== null && value < this.floor ? this.floor : value;
  }

  /**
   * Each placed stop's time from its latest prediction (GTFS-Realtime rules). A stop
   * the latest update no longer lists has been left: its old prediction may still say
   * the vehicle is there, so it takes its timetabled time plus the current delay
   * instead, as GTFS-Realtime propagation would (which is also what makes the on-time
   * position use its true timetabled time).
   */
  private rebuildTimes(): void {
    const left = (stop: StopOnShape) => this.firstListedSeq !== null && stop.seq < this.firstListedSeq;
    const known: (StopTime | null)[] = this.placed.map((stop) => {
      const p = this.known.get(stop.seq);
      if (!p || (left(stop) && stop.schedArr !== null)) return null;
      const arr = p.arr ?? p.dep;
      if (arr === null) return null;
      const rawDep = Math.max(arr, p.dep ?? arr);
      // Without a timetable, a stop already left keeps its prediction, but not past the
      // moment the update said it was left.
      const dep = left(stop) && this.lastPredictionAt !== null ? Math.min(rawDep, this.lastPredictionAt) : rawDep;
      const delay = p.arrDelay ?? p.depDelay ?? (stop.schedArr !== null ? arr - stop.schedArr : null);
      return { arr: Math.min(arr, dep), dep, delay, rawArr: arr, rawDep };
    });
    // A stop without a usable prediction takes the delay of the nearest predicted stop
    // before it, or after it, on top of its timetable. A stop with neither a prediction
    // nor a timetabled time is left out: no time is invented for it.
    const firstDelay = known.find((k) => k !== null && k.delay !== null)?.delay ?? null;
    let carried: number | null = null;
    const list: StopOnShape[] = [];
    const times: StopTime[] = [];
    this.placed.forEach((stop, i) => {
      const k = known[i] ?? null;
      if (k) {
        if (k.delay !== null) carried = k.delay;
        list.push(stop);
        times.push(k);
        return;
      }
      const delay = carried ?? firstDelay;
      if (delay === null || stop.schedArr === null) return;
      const rawArr = stop.schedArr + delay;
      const rawDep = Math.max(rawArr, (stop.schedDep ?? stop.schedArr) + delay);
      // A stop already left was left by the time of the update that dropped it.
      const dep = left(stop) && this.lastPredictionAt !== null ? Math.min(rawDep, this.lastPredictionAt) : rawDep;
      list.push(stop);
      times.push({ arr: Math.min(rawArr, dep), dep, delay, rawArr, rawDep });
    });
    // Keep the timeline monotonic.
    for (let i = 1; i < times.length; i++) {
      const t = times[i] as StopTime;
      const prev = times[i - 1] as StopTime;
      t.arr = Math.max(t.arr, prev.dep);
      t.dep = Math.max(t.dep, t.arr);
      t.rawArr = Math.max(t.rawArr, prev.rawDep);
      t.rawDep = Math.max(t.rawDep, t.rawArr);
    }
    this.stopList = list;
    this.times = times;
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
    const next = this.times.findIndex((st) => st.arr > report.t);
    const nextStop = this.stopList[next];
    if (next !== -1 && nextStop) {
      const prevStop = this.stopList[next - 1];
      const lo = prevStop ? prevStop.s - 300 : 0;
      const local = this.shape.project(report, lo, nextStop.s + 300);
      if (local.offset < 200) return local.s;
    }
    return this.shape.project(report).s;
  }

  /** Stop-by-stop dead reckoning from (s0, t0) to t (§4.4 "between reports"). */
  private deadReckon(s0: number, t0: number, t: number, times: readonly StopTime[]): number {
    let s = s0;
    let now = t0;
    let firstLeg = true;
    if (t <= now) return s;
    for (let j = 0; j < this.stopList.length; j++) {
      const stop = this.stopList[j] as StopOnShape;
      const time = times[j] as StopTime;
      if (stop.s <= s - PAST_STOP_M) continue; // already passed
      if (stop.s - s > this.opts.atStopM) {
        // Travelling to stop j: toward its predicted arrival, never before it.
        let v = time.arr > now + 1 ? (stop.s - s) / (time.arr - now) : this.fallbackSpeed(j);
        // First leg after a report: the mean of that speed and the observed one.
        if (firstLeg && this.observedSpeed !== null) {
          v = Math.max(0.5, (v + Math.max(0, this.observedSpeed)) / 2);
        }
        v = Math.min(v, this.opts.maxSpeed);
        const tArrive = Math.max(now + (stop.s - s) / v, time.arr);
        if (t <= tArrive) return Math.min(stop.s, s + v * (t - now));
        s = stop.s;
        now = tArrive;
      }
      // At stop j: hold through the predicted dwell.
      firstLeg = false;
      if (t <= time.dep) return s;
      now = Math.max(now, time.dep);
    }
    return s;
  }

  /**
   * Position on a stop timeline alone (no report): linear between stops, held at each.
   * Before the first known stop it is known only if that stop is where the trip starts.
   */
  private timeline(t: number, times: readonly StopTime[]): number | null {
    const stops = this.stopList;
    const first = stops[0];
    const firstTime = times[0];
    if (!first || !firstTime) return null;
    if (t < firstTime.arr) return this.isOrigin(first) ? first.s : null;
    if (t <= firstTime.dep) return first.s;
    for (let j = 1; j < stops.length; j++) {
      const prevDep = (times[j - 1] as StopTime).dep;
      const { arr, dep } = times[j] as StopTime;
      const a = (stops[j - 1] as StopOnShape).s;
      const b = (stops[j] as StopOnShape).s;
      if (t < arr) {
        const f = arr > prevDep ? (t - prevDep) / (arr - prevDep) : 1;
        return a + f * (b - a);
      }
      if (t <= dep) return b;
    }
    return (stops[stops.length - 1] as StopOnShape).s;
  }

  /** The first stop of the trip: sequence 1 (or 0), or at the start of the shape. */
  private isOrigin(stop: StopOnShape): boolean {
    return stop.seq <= 1 || stop.s <= this.opts.atStopM;
  }

  /** Speed when the predicted arrival has already passed: the scheduled segment speed. */
  private fallbackSpeed(j: number): number {
    const a = this.stopList[j - 1];
    const b = this.stopList[j];
    if (!a || !b || a.schedDep === null || b.schedArr === null) return this.opts.defaultSpeed;
    const dt = b.schedArr - a.schedDep;
    const v = dt >= 30 ? (b.s - a.s) / dt : this.opts.defaultSpeed;
    return Math.min(this.opts.maxSpeed, Math.max(1, v));
  }
}
