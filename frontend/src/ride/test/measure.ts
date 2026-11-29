// The §1.6 position measure, run through the replay data source: at each new on-route
// vehicle report, the estimate for that report's own timestamp, made from the data of
// earlier polls only, against the reported position (great-circle distance). Ported
// from spike S2's replay harness.

import { Estimator } from "../estimator";
import { haversine, Polyline } from "../geo";
import { type Recording, recordingMode } from "../recording";
import { ReplayTripSource } from "../replaySource";
import { FakeScheduler } from "./fakeScheduler";

export interface Measured {
  errors: number[];
  /** Reports more than 150 m (bus) / 250 m (ferry) from the route, ignored by rule 0. */
  offRoute: number;
  /** Report pairs skipped because the recorder itself paused between them. */
  skippedForPause: number;
}

const overlaps = (gaps: [number, number][], from: number, to: number) => gaps.some(([a, b]) => a < to && b > from);

export function shapeOf(rec: Recording): Polyline {
  return new Polyline(rec.shape.map(([lat, lon]) => ({ lat, lon })));
}

export function measure(rec: Recording): Measured {
  const shape = shapeOf(rec);
  const est = new Estimator(shape, recordingMode(rec));
  const scheduler = new FakeScheduler(0);
  const source = new ReplayTripSource(rec, { scheduler, speed: 4 });
  const out: Measured = { errors: [], offRoute: 0, skippedForPause: 0 };
  let lastTs = -Infinity;
  let lastFedAt: number | null = null;
  let finished = false;
  source.subscribe((event) => {
    if (event.type !== "snapshot") return;
    const snap = event.snapshot;
    const v = snap.vehicle;
    const isNew = v !== null && v.reportedAt > lastTs;
    if (v && isNew) lastTs = v.reportedAt;
    const onRoute = v !== null && isNew && est.isOnRoute(v);
    if (isNew && !onRoute) out.offRoute++;
    // 1. Score the estimate made before this poll's data.
    if (v && onRoute && !finished && lastFedAt !== null) {
      const prior = est.target(v.reportedAt);
      if (prior !== null) {
        if (overlaps(source.pauses, lastFedAt, v.reportedAt)) out.skippedForPause++;
        else out.errors.push(haversine(est.pointAt(prior), v));
      }
    }
    // 2. Feed this poll (once the vehicle reaches its last stop, only predictions).
    if (finished) {
      est.onStops(snap.stops, snap.passedStop, snap.predictionsAt);
      return;
    }
    est.ingest(snap);
    if (v && onRoute) {
      const s = est.target(v.reportedAt);
      if (s !== null) lastFedAt = v.reportedAt;
      const last = est.placedStops.at(-1);
      if (s !== null && last && last.s - s < est.opts.atStopM) finished = true;
    }
  });
  source.start();
  scheduler.runAll();
  return out;
}

/** Linear-interpolated quantile, as S2 computed it. */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (pos - lo);
}

export function summary(values: readonly number[]) {
  const r = (x: number) => Math.round(x * 10) / 10;
  return { n: values.length, median: r(quantile(values, 0.5)), p90: r(quantile(values, 0.9)) };
}
