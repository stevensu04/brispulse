// Phase 0 spike S2: replay the recordings through the estimator and measure it.
//
//   node --experimental-strip-types spikes/s2/src/replay.ts <recordings dir> [results.json]
//
// At each new vehicle report, the estimate made from the data of earlier polls only,
// for the report's own timestamp, is compared with the reported position (§1.6).

import { writeFileSync } from "node:fs";
import { DEFAULTS, Estimator, type EstimatorOptions, type Mode } from "./estimator.ts";
import { type LatLon, Polyline, haversine } from "./geo.ts";
import { loadRecordings, predictions, type Recording, report, stopInputs } from "./recording.ts";

// Landmarks, from OpenStreetMap (Overpass, 2026-11-29).
const WHEEL: LatLon = { lat: -27.4753229, lon: 153.0208953 }; // node 2512789117
// Story Bridge, way 507264554 (the cantilever over the river): its two ends.
const STORY_SPAN: [LatLon, LatLon] = [
  { lat: -27.4657069, lon: 153.0356603 },
  { lat: -27.4617055, lon: 153.0358297 },
];

/**
 * Polls further apart than this mean the recording computer itself paused (it slept
 * 17:28-17:35 and 17:36-17:54 on 2026-11-29). Those intervals are not feed gaps.
 */
const RECORDER_GAP_S = 60;

function recorderGaps(rec: Recording): [number, number][] {
  const gaps: [number, number][] = [];
  for (let i = 1; i < rec.samples.length; i++) {
    const a = rec.samples[i - 1].t;
    const b = rec.samples[i].t;
    if (b - a > RECORDER_GAP_S) gaps.push([a, b]);
  }
  return gaps;
}

const overlaps = (gaps: [number, number][], from: number, to: number) => gaps.some(([a, b]) => a < to && b > from);

interface ErrorRow {
  trip: string;
  at: string;
  sEst: number;
  /** What the estimator was doing: "held at stop" or "moving". */
  phase: string;
  mode: Mode;
  err: number;
  along: number;
  offset: number;
  horizon: number;
  moved: number;
  state: string;
}

interface Variant {
  name: string;
  floor: EstimatorOptions["floor"];
  speed: EstimatorOptions["speed"];
  /** Feed only every k-th report (longer horizons, as when reports go missing). */
  keepEvery: number;
}

const VARIANTS: Variant[] = [
  { name: "plan", floor: "estimate", speed: "predicted", keepEvery: 1 },
  { name: "floor=report", floor: "report", speed: "predicted", keepEvery: 1 },
  { name: "floor=report, blend speed", floor: "report", speed: "blend", keepEvery: 1 },
  { name: "floor=report, observed speed", floor: "report", speed: "observed", keepEvery: 1 },
  { name: "plan, every 2nd report", floor: "estimate", speed: "predicted", keepEvery: 2 },
  { name: "floor=report, blend speed, every 2nd report", floor: "report", speed: "blend", keepEvery: 2 },
  { name: "plan, every 4th report", floor: "estimate", speed: "predicted", keepEvery: 4 },
  { name: "floor=report, blend speed, every 4th report", floor: "report", speed: "blend", keepEvery: 4 },
];

function modeOf(rec: Recording): Mode {
  return rec.route_type === 4 ? "ferry" : "bus";
}

function quantile(values: number[], q: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function summary(values: number[]) {
  return {
    n: values.length,
    median: round(quantile(values, 0.5)),
    p90: round(quantile(values, 0.9)),
    mean: round(values.reduce((a, b) => a + b, 0) / (values.length || 1)),
    max: round(Math.max(...values)),
  };
}

function round(x: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

function trackOf(rec: Recording) {
  const shape = new Polyline(rec.shape.map(([lat, lon]) => ({ lat, lon })));
  return shape;
}

/** Runs one variant over one recording; returns the error rows and the anchor track. */
function runVariant(rec: Recording, variant: Variant) {
  const mode = modeOf(rec);
  const shape = trackOf(rec);
  const est = new Estimator(shape, stopInputs(rec), { ...DEFAULTS[mode], floor: variant.floor, speed: variant.speed });
  const lastStop = est.stops[est.stops.length - 1];
  const rows: ErrorRow[] = [];
  const track: { t: number; s: number; outcome: string }[] = [];
  const ghost: { t: number; lead: number; delay: number }[] = [];
  const shownAt: { t: number; s: number }[] = [];
  // Every on-route report, projected forward from the previous one only: the reference
  // track that the rider-view error interpolates between.
  const raw: { t: number; s: number }[] = [];
  const states: Record<string, number> = { live: 0, estimated: 0, stale: 0 };
  let lastTs = -Infinity;
  let lastPoint: LatLon | null = null;
  let reportIndex = 0;
  let finished = false;
  let offRoute = 0;
  let skippedForRecorderGap = 0;
  const pauses = recorderGaps(rec);
  for (const sample of rec.samples) {
    const r = report(sample);
    const isNew = r !== null && r.t > lastTs;
    if (isNew) {
      lastTs = r.t;
      reportIndex++;
    }
    const fed = isNew && (reportIndex - 1) % variant.keepEvery === 0;
    // 1. Evaluate the estimate made before this poll's data.
    const onRoute = isNew && est.isOnRoute(r);
    if (isNew && !onRoute) offRoute++;
    if (isNew && onRoute && !finished) {
      const prior = est.target(r.t);
      const lastT = track.at(-1)?.t;
      if (prior !== null && lastPoint && lastT !== undefined && overlaps(pauses, lastT, r.t)) {
        skippedForRecorderGap++;
      } else if (prior !== null && lastPoint) {
        const p = est.pointAt(prior);
        const obs = shape.project(r, prior - 2000, prior + 2000);
        const next = est.nextStopIndex(r.t);
        const atStop = est.stops.some((st) => Math.abs(st.s - prior) < 1);
        rows.push({
          trip: rec.file ?? rec.trip_id,
          at: iso(r.t),
          sEst: Math.round(prior),
          phase: (atStop ? "held at stop " : "moving to ") + (next !== null ? est.stops[next].seq : "end"),
          mode,
          err: haversine(p, r),
          along: obs.s - prior,
          offset: obs.offset,
          horizon: r.t - (track.at(-1)?.t ?? r.t),
          moved: haversine(lastPoint, r),
          state: est.state(r.t),
        });
      }
    }
    // 2. Ingest this poll.
    const preds = predictions(sample);
    if (preds && preds.length > 0) est.onPredictions(preds, sample.u_ts ?? sample.t);
    if (isNew && onRoute && !finished) {
      const prev = raw.at(-1);
      if (!prev) raw.push({ t: r.t, s: -1 }); // filled from the first anchor below
      else {
        const p = shape.project(r, prev.s - 30, prev.s + DEFAULTS[mode].maxSpeed * (r.t - prev.t) + 300);
        raw.push({ t: r.t, s: p.s });
      }
    }
    if (fed && onRoute && !finished) {
      const outcome = est.onReport(r, sample.t);
      const s = est.target(r.t);
      if (s !== null) track.push({ t: r.t, s, outcome });
      if (raw.length === 1 && raw[0].s < 0 && s !== null) raw[0].s = s;
      lastPoint = { lat: r.lat, lon: r.lon };
      if (s !== null && lastStop.s - s < DEFAULTS[mode].atStopM) finished = true;
    }
    // On-time position and data state, as the screen would show them at poll time.
    if (!finished && variant.keepEvery === 1) {
      const shown = est.displayed(sample.t);
      const g = est.ghost(sample.t);
      const delay = est.delayAtNextStop(sample.t);
      if (shown !== null && g !== null && delay !== null) ghost.push({ t: sample.t, lead: g - shown, delay });
      if (shown !== null) states[est.state(sample.t)]++;
      if (shown !== null) shownAt.push({ t: sample.t, s: shown });
    }
  }
  // Rider view: the displayed position at each poll against the true position,
  // interpolated between the reports either side of that moment (along the route).
  const riderView: { mode: Mode; err: number; trip: string; at: string; shown: number; truth: number }[] = [];
  for (const shown of shownAt) {
    const i = raw.findIndex((p) => p.t >= shown.t);
    if (i <= 0) continue;
    const a = raw[i - 1];
    const b = raw[i];
    if (b.t - a.t > 90) continue; // too far apart to interpolate honestly
    const truth = a.s + ((shown.t - a.t) / (b.t - a.t || 1)) * (b.s - a.s);
    riderView.push({ mode, err: Math.abs(shown.s - truth), trip: rec.file ?? "", at: iso(shown.t), shown: Math.round(shown.s), truth: Math.round(truth) });
  }
  return { rows, track, raw, ghost, states, shape, est, offRoute, riderView, skippedForRecorderGap };
}

/** Delay at the next stop for every poll that has predictions, per trip. */
function delays(rec: Recording): number[] {
  const out: number[] = [];
  const sched = new Map(rec.stops.map((s) => [s.seq, s.sched_arr]));
  for (const sample of rec.samples) {
    if (!sample.u) continue;
    const next = sample.u.find((row) => (row[2] ?? row[3] ?? 0) >= sample.t);
    if (!next) continue;
    const [seq, , arr, dep, arrDelay, depDelay] = next;
    const d = arrDelay ?? depDelay ?? ((arr ?? dep ?? 0) - (sched.get(seq) ?? 0));
    out.push(d);
  }
  return out;
}

/** Report lag (fetch time - report time) and spacing between new reports. */
function cadence(rec: Recording) {
  const lag: number[] = [];
  const spacing: number[] = [];
  const gaps: { from: string; to: string; seconds: number }[] = [];
  const recorderPaused: { from: string; to: string; seconds: number }[] = [];
  const pauses = recorderGaps(rec);
  let last = -Infinity;
  for (const sample of rec.samples) {
    const ts = sample.v?.ts;
    if (!ts || ts <= last) continue;
    lag.push(sample.t - ts);
    if (Number.isFinite(last)) {
      spacing.push(ts - last);
      if (ts - last >= 120) {
        const gap = { from: iso(last), to: iso(ts), seconds: ts - last };
        (overlaps(pauses, last, ts) ? recorderPaused : gaps).push(gap);
      }
    }
    last = ts;
  }
  const missingPolls = rec.samples.filter((s) => !s.v).length;
  const feedErrors = rec.samples.filter((s) => s.vp_error || s.tu_error).length;
  return { lag, spacing, gaps, recorderPaused, missingPolls, feedErrors };
}

function iso(t: number): string {
  return new Date(t * 1000).toLocaleTimeString("en-AU", { timeZone: "Australia/Brisbane", hour12: false });
}

/** Speed over the report pair that brackets distance `target`. */
function speedAround(track: { t: number; s: number }[], target: number): number | null {
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    if (a.s < target && b.s >= target && b.t > a.t) return (b.s - a.s) / (b.t - a.t);
  }
  return null;
}

/** Time at which an anchor track first reaches distance `target`, interpolated. */
function timeAt(track: { t: number; s: number }[], target: number): number | null {
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1];
    const b = track[i];
    if (a.s < target && b.s >= target) {
      return a.t + ((target - a.s) / (b.s - a.s || 1)) * (b.t - a.t);
    }
  }
  return null;
}

/**
 * Size on screen of a vehicle `ahead` metres in front of the map centre, for a MapLibre
 * camera (vertical field of view 36.87°, so the camera sits 1.5 × the viewport height
 * from the centre). Returns the width and length in CSS pixels, and whether it is above
 * the top edge.
 */
export function ghostOnScreen(ahead: number, opts: { zoom: number; pitchDeg: number; heightPx: number; lat: number; lengthM: number; widthM: number }) {
  const pxPerM = (512 * 2 ** opts.zoom) / (40_075_016.7 * Math.cos((opts.lat * Math.PI) / 180));
  const D = 1.5 * opts.heightPx; // camera to centre, px
  const p = (opts.pitchDeg * Math.PI) / 180;
  const h = D * Math.cos(p);
  const back = D * Math.sin(p);
  // Screen y (px from centre, up positive) of a ground point g px ahead of the centre.
  const project = (g: number) => {
    const x = back + g; // horizontal distance from the camera
    const depth = x * Math.sin(p) + h * Math.cos(p);
    const up = x * Math.cos(p) - h * Math.sin(p);
    return { y: (D * up) / depth, scale: D / depth };
  };
  const g = ahead * pxPerM;
  const half = (opts.lengthM / 2) * pxPerM;
  const near = project(g - half);
  const far = project(g + half);
  const mid = project(g);
  return {
    widthPx: round(opts.widthM * pxPerM * mid.scale),
    lengthPx: round(far.y - near.y),
    yFromCentrePx: round(mid.y),
    offTop: mid.y > opts.heightPx / 2,
  };
}

function main() {
  const dir = process.argv[2] ?? "spikes/s2/recordings";
  const out = process.argv[3];
  const recordings = loadRecordings(dir);
  const results: Record<string, unknown> = { generated: new Date().toISOString(), dir };

  // Position error, per variant.
  const perVariant: Record<string, unknown> = {};
  const planRuns = new Map<string, ReturnType<typeof runVariant>>();
  for (const variant of VARIANTS) {
    const rows: ErrorRow[] = [];
    const rider: ReturnType<typeof runVariant>["riderView"] = [];
    for (const rec of recordings) {
      const run = runVariant(rec, variant);
      rows.push(...run.rows);
      rider.push(...run.riderView);
      if (variant.name === "plan") planRuns.set(rec.file!, run);
    }
    const byTrip: Record<string, unknown> = {};
    for (const rec of recordings) {
      const tripRows = rows.filter((r) => r.trip === rec.file);
      if (tripRows.length) byTrip[rec.file!] = { ...summary(tripRows.map((r) => r.err)), horizonMedian: round(quantile(tripRows.map((r) => r.horizon), 0.5)) };
    }
    const block = (filter: (r: ErrorRow) => boolean) => {
      const sel = rows.filter(filter);
      return {
        error: summary(sel.map((r) => r.err)),
        alongAbs: summary(sel.map((r) => Math.abs(r.along))),
        alongSigned: { median: round(quantile(sel.map((r) => r.along), 0.5)) },
        offsetFromShape: summary(sel.map((r) => r.offset)),
        horizon: summary(sel.map((r) => r.horizon)),
        movingOnly: summary(sel.filter((r) => r.moved > 20).map((r) => r.err)),
        whileEstimated: summary(sel.filter((r) => r.state !== "live").map((r) => r.err)),
        heldAtStop: summary(sel.filter((r) => r.phase.startsWith("held")).map((r) => r.err)),
        moving: summary(sel.filter((r) => r.phase.startsWith("moving")).map((r) => r.err)),
        worst: [...sel].sort((a, b) => b.err - a.err).slice(0, 8).map((r) => ({ ...r, err: round(r.err), along: round(r.along) })),
      };
    };
    perVariant[variant.name] = {
      overall: block(() => true),
      bus: block((r) => r.mode === "bus"),
      ferry: block((r) => r.mode === "ferry"),
      riderViewAlongTrack:
        variant.keepEvery === 1
          ? {
              bus: summary(rider.filter((r) => r.mode === "bus").map((r) => r.err)),
              ferry: summary(rider.filter((r) => r.mode === "ferry").map((r) => r.err)),
              worst: [...rider].sort((a, b) => b.err - a.err).slice(0, 6).map((r) => ({ ...r, err: round(r.err) })),
            }
          : null,
      byTrip,
    };
  }
  results.position = perVariant;
  results.riderViewNote =
    "riderViewAlongTrack: the displayed position at each poll against the true position interpolated between the reports either side (along the route)";

  // Baseline: no dead reckoning, the vehicle drawn at its last report.
  const hold: { mode: Mode; err: number }[] = [];
  for (const rec of recordings) {
    let prev: LatLon | null = null;
    let last = -Infinity;
    const run = planRuns.get(rec.file!)!;
    const end = run.track.at(-1)?.t ?? Infinity;
    for (const sample of rec.samples) {
      const r = report(sample);
      const start = run.track[0]?.t ?? Infinity;
      if (!r || r.t <= last || r.t < start || r.t > end || !run.est.isOnRoute(r)) continue;
      if (prev) hold.push({ mode: modeOf(rec), err: haversine(prev, r) });
      prev = r;
      last = r.t;
    }
  }
  results.baselineHoldLastReport = {
    overall: summary(hold.map((h) => h.err)),
    bus: summary(hold.filter((h) => h.mode === "bus").map((h) => h.err)),
    ferry: summary(hold.filter((h) => h.mode === "ferry").map((h) => h.err)),
  };

  // Trips, delays, cadence, gaps, speeds, landmarks, ghost.
  const trips: unknown[] = [];
  const allDelays: Record<Mode, number[]> = { bus: [], ferry: [] };
  const allLag: number[] = [];
  const allSpacing: number[] = [];
  const ferryMoving: { ds: number; dt: number }[] = [];
  const ferryGhost: { lead: number; delay: number }[] = [];
  const landmarkTimes: unknown[] = [];
  for (const rec of recordings) {
    const mode = modeOf(rec);
    const run = planRuns.get(rec.file!)!;
    const d = delays(rec);
    allDelays[mode].push(...d);
    const c = cadence(rec);
    allLag.push(...c.lag);
    allSpacing.push(...c.spacing);
    const outcomes: Record<string, number> = {};
    for (const p of run.track) outcomes[p.outcome] = (outcomes[p.outcome] ?? 0) + 1;
    let total = { ds: 0, dt: 0 };
    for (let i = 1; i < run.raw.length; i++) {
      const ds = run.raw[i].s - run.raw[i - 1].s;
      const dt = run.raw[i].t - run.raw[i - 1].t;
      total = { ds: total.ds + ds, dt: total.dt + dt };
      if (mode === "ferry" && dt > 0 && ds / dt > 1.5) ferryMoving.push({ ds, dt });
    }
    if (mode === "ferry") ferryGhost.push(...run.ghost);
    const first = run.track[0];
    const last = run.track.at(-1);
    trips.push({
      file: rec.file,
      route: rec.route_short_name,
      headsign: rec.headsign,
      direction: rec.direction_id,
      mode,
      firstReport: first ? iso(first.t) : null,
      lastReport: last ? iso(last.t) : null,
      newReports: c.lag.length,
      reportsOffRoute: run.offRoute,
      pollsWithoutVehicle: c.missingPolls,
      feedErrors: c.feedErrors,
      gapsOver2Min: c.gaps,
      gapsFromRecorderPause: c.recorderPaused,
      errorRowsSkippedForRecorderPause: run.skippedForRecorderGap,
      lagMedian: round(quantile(c.lag, 0.5)),
      spacingMedian: round(quantile(c.spacing, 0.5)),
      delay: d.length ? { median: round(quantile(d, 0.5)), min: Math.min(...d), max: Math.max(...d) } : null,
      reportOutcomes: outcomes,
      dataStatesAtPolls: run.states,
      avgSpeedInclDwell: total.dt > 0 ? round(total.ds / total.dt, 2) : null,
      shapeLengthM: round(run.shape.length, 0),
      shapePoints: rec.shape.length,
    });
    // Downstream CityCat: Wheel of Brisbane abeam to under Story Bridge.
    if (mode === "ferry") {
      const wheel = run.shape.project(WHEEL);
      const cross = run.shape.crossings(STORY_SPAN[0], STORY_SPAN[1]);
      const tWheel = wheel.offset < 400 ? timeAt(run.raw, wheel.s) : null;
      const tCross = cross.length ? timeAt(run.raw, cross[0]) : null;
      landmarkTimes.push({
        file: rec.file,
        direction: rec.direction_id,
        sWheel: round(wheel.s, 0),
        wheelOffsetM: round(wheel.offset, 0),
        sStoryCross: cross.map((x) => round(x, 0)),
        passWheel: tWheel ? iso(tWheel) : null,
        passStoryBridge: tCross ? iso(tCross) : null,
        minutes: tWheel && tCross ? round((tCross - tWheel) / 60, 1) : null,
        spansRecorderPause: tWheel && tCross ? overlaps(recorderGaps(rec), Math.min(tWheel, tCross), Math.max(tWheel, tCross)) : null,
        stopNearestBridge: cross.length
          ? (() => {
              const i = run.est.stops.reduce(
                (best, st, k) => (Math.abs(st.s - cross[0]) < Math.abs(run.est.stops[best].s - cross[0]) ? k : best),
                0,
              );
              return { name: rec.stops[i].name, alongFromCrossingM: round(run.est.stops[i].s - cross[0], 0) };
            })()
          : null,
        speedUnderBridge: cross.length ? round(speedAround(run.raw, cross[0]) ?? NaN, 2) : null,
        // §4.7: "overhead" shows while |s - s_cross| <= 60 m (dwell at a nearby stop included).
        overheadCardSeconds: (() => {
          if (!cross.length) return null;
          const a = timeAt(run.raw, cross[0] - 60);
          const b = timeAt(run.raw, cross[0] + 60);
          return a !== null && b !== null ? round(b - a, 0) : null;
        })(),
        distanceM: cross.length ? round(Math.abs(cross[0] - wheel.s), 0) : null,
      });
    }
  }
  results.trips = trips;
  results.delays = {
    bus: summary(allDelays.bus),
    ferry: summary(allDelays.ferry),
    busP10: quantile(allDelays.bus, 0.1),
    ferryP10: quantile(allDelays.ferry, 0.1),
    ferryHistogramMin: histogram(allDelays.ferry.map((x) => x / 60)),
    busHistogramMin: histogram(allDelays.bus.map((x) => x / 60)),
  };
  results.reportLag = summary(allLag);
  results.reportLagP10 = quantile(allLag, 0.1);
  results.reportSpacing = summary(allSpacing);
  const movingDs = ferryMoving.reduce((a, b) => a + b.ds, 0);
  const movingDt = ferryMoving.reduce((a, b) => a + b.dt, 0);
  results.ferrySpeed = {
    movingAverage: round(movingDs / movingDt, 2),
    movingMedian: round(quantile(ferryMoving.map((m) => m.ds / m.dt), 0.5), 2),
    movingP90: round(quantile(ferryMoving.map((m) => m.ds / m.dt), 0.9), 2),
  };
  results.landmarks = landmarkTimes;

  // 3D ghost: how far ahead (or behind) the on-time position sits, and its size.
  const leads = ferryGhost.map((g) => g.lead);
  const screen = (heightPx: number) =>
    [quantile(leads, 0.1), quantile(leads, 0.5), quantile(leads, 0.9), 200, 500, 1000, 1500].map((ahead) => ({
      ahead: round(ahead, 0),
      ...ghostOnScreen(ahead, { zoom: 16.5, pitchDeg: 60, heightPx, lat: -27.47, lengthM: 25, widthM: 6 }),
    }));
  results.ferryGhost = {
    lead: summary(leads),
    leadP10: round(quantile(leads, 0.1)),
    shareMoreThan1000mAhead: round(leads.filter((l) => l > 1000).length / (leads.length || 1), 3),
    shareBehind: round(leads.filter((l) => l < -5).length / (leads.length || 1), 3),
    shareWithin150m: round(leads.filter((l) => Math.abs(l) <= 150).length / (leads.length || 1), 3),
    shareMoreThan600mAhead: round(leads.filter((l) => l > 600).length / (leads.length || 1), 3),
    absLeadMedian: round(quantile(leads.map(Math.abs), 0.5)),
    screenSafariTab664: screen(664),
    screenFull844: screen(844),
  };

  const json = JSON.stringify(results, null, 2);
  if (out) writeFileSync(out, json + "\n");
  console.log(json);
}

function histogram(minutes: number[]) {
  const bins: Record<string, number> = {};
  for (const m of minutes) {
    const b = Math.floor(m);
    const key = b < -2 ? "< -2" : b >= 6 ? ">= 6" : `${b}..${b + 1}`;
    bins[key] = (bins[key] ?? 0) + 1;
  }
  return bins;
}

main();
