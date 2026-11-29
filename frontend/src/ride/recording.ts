// Recorded trips for the replay data source (design plan §4.8). The format is the one
// spike S2's recorder wrote ("brispulse-s2-recording/1"): one self-contained JSON file
// per trip with its shape, its stops and every 15 s poll of the two real-time feeds.
// The Replay candidates live in the repository's `replays/` folder, which M6.5's Pages
// build publishes.
//
// `recordingSnapshots` turns the polls into the same `TripSnapshot`s the live API
// produces, including how the backend works out the stop just passed, so a replay runs
// exactly the code a live ride does.

import type { Mode, TripSnapshot, TripStop } from "./snapshot";

export const RECORDING_FORMAT = "brispulse-s2-recording/1";

export interface RecordedVehicle {
  lat: number;
  lon: number;
  ts: number | null;
  seq: number | null;
  status: number | null;
  id: string | null;
}

/** [stop_sequence, stop_id, arrival, departure, arrival_delay, departure_delay, schedule_relationship] */
export type RecordedStopUpdate = [
  number,
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  number,
];

export interface RecordedSample {
  /** When the poll was made (Unix seconds). */
  t: number;
  /** Feed header timestamps. */
  vp_ts?: number;
  tu_ts?: number;
  vp_error?: string;
  tu_error?: string;
  v?: RecordedVehicle;
  u?: RecordedStopUpdate[];
  /** The TripUpdate's own timestamp. */
  u_ts?: number | null;
  /** 1 when `v` / `u` is unchanged since the previous poll (expanded on load). */
  v_same?: 1;
  u_same?: 1;
}

export interface RecordedStop {
  seq: number;
  stop_id: string;
  name: string;
  lat: number;
  lon: number;
  sched_arr: number;
  sched_dep: number;
}

export interface Recording {
  format: string;
  /** Shown on the Replay page at all times, e.g. "REPLAY · recorded 2026-11-29". */
  label: string;
  trip_id: string;
  route_short_name: string;
  /** GTFS route_type: 4 is a ferry. */
  route_type: number;
  headsign: string;
  direction_id: number;
  service_date: string;
  shape_id: string;
  /** The trip's own shape as [lat, lon] pairs, so a replay never depends on the pack. */
  shape: [number, number][];
  stops: RecordedStop[];
  samples: RecordedSample[];
}

/** Checks the format and expands the "unchanged" flags back into full samples. */
export function parseRecording(json: unknown): Recording {
  const rec = json as Partial<Recording> | null;
  if (!rec || rec.format !== RECORDING_FORMAT || !Array.isArray(rec.samples) || !Array.isArray(rec.shape)) {
    throw new Error(`not a ${RECORDING_FORMAT} file`);
  }
  let v: RecordedVehicle | undefined;
  let u: RecordedStopUpdate[] | undefined;
  let uTs: number | null | undefined;
  const samples = rec.samples.map((raw) => {
    const sample = { ...raw };
    if (sample.v) v = sample.v;
    else if (sample.v_same) sample.v = v;
    if (sample.u) {
      u = sample.u;
      uTs = sample.u_ts;
    } else if (sample.u_same) {
      sample.u = u;
      sample.u_ts = uTs;
    }
    return sample;
  });
  return { ...(rec as Recording), samples };
}

export function recordingMode(rec: Recording): Mode {
  return rec.route_type === 4 ? "ferry" : "bus";
}

/**
 * Polls further apart than this mean the recording computer itself paused (the S2
 * laptop slept 17:28-17:35 on 2026-11-29). They are not feed gaps, and the Replay page
 * must not present them as one (§4.8: a gap is never faked).
 */
export const RECORDER_PAUSE_S = 60;

export function recorderPauses(rec: Recording): [number, number][] {
  const pauses: [number, number][] = [];
  for (let i = 1; i < rec.samples.length; i++) {
    const a = (rec.samples[i - 1] as RecordedSample).t;
    const b = (rec.samples[i] as RecordedSample).t;
    if (b - a > RECORDER_PAUSE_S) pauses.push([a, b]);
  }
  return pauses;
}

/** The server's 90 s vehicle freshness limit (`vehicle_fresh_s` in the backend). */
const VEHICLE_FRESH_S = 90;

function sameStop(a: TripStop, b: TripStop): boolean {
  if (a.seq !== null && b.seq !== null) return a.seq === b.seq;
  return a.stopId === b.stopId;
}

/** Port of `backend/brispulse/realtime/passed.py`: how many leading stops were dropped. */
function droppedCount(old: readonly TripStop[], next: readonly TripStop[]): number {
  const first = next[0];
  if (old.length === 0 || !first) return 0;
  const index = old.findIndex((p) => sameStop(p, first));
  if (index !== -1) return index;
  const seq = first.seq;
  if (seq === null || old.some((p) => p.seq === null)) return 0;
  let passed = 0;
  for (const p of old) {
    if (p.seq === null || p.seq >= seq) break;
    passed++;
  }
  return passed;
}

function passedStop(old: readonly TripStop[] | null, oldPassed: TripStop | null, next: readonly TripStop[]): TripStop | null {
  if (old === null) return null;
  const dropped = droppedCount(old, next);
  const stop = dropped ? (old[dropped - 1] ?? null) : oldPassed;
  const first = next[0];
  if (stop === null) return null;
  const behind = !first || stop.seq === null || first.seq === null || stop.seq < first.seq;
  return behind ? stop : null;
}

/**
 * One snapshot per poll, shaped like the live API's answer: the stops still ahead with
 * the timetabled time worked out as predicted minus delay, and the stop just passed
 * found the way the backend finds it (so it is null until the first stop drops, as
 * after a cold start).
 */
export function recordingSnapshots(rec: Recording): TripSnapshot[] {
  const stopInfo = new Map(rec.stops.map((s) => [s.seq, s]));
  const mode = recordingMode(rec);
  const out: TripSnapshot[] = [];
  let prevStops: TripStop[] | null = null;
  let prevPassed: TripStop | null = null;
  for (const sample of rec.samples) {
    const v = sample.v;
    const stops: TripStop[] = (sample.u ?? []).map(([seq, stopId, arr, dep, arrDelay, depDelay]) => {
      const info = stopInfo.get(seq);
      return {
        seq,
        stopId,
        name: info?.name ?? null,
        lat: info?.lat ?? null,
        lon: info?.lon ?? null,
        arr,
        dep,
        arrDelay,
        depDelay,
        schedArr: arr !== null && arrDelay !== null ? arr - arrDelay : null,
        schedDep: dep !== null && depDelay !== null ? dep - depDelay : null,
      };
    });
    const passed: TripStop | null = sample.u ? passedStop(prevStops, prevPassed, stops) : null;
    if (sample.u) {
      prevStops = stops;
      prevPassed = passed;
    }
    out.push({
      tripId: rec.trip_id,
      receivedAt: sample.t,
      mode,
      routeShortName: rec.route_short_name,
      headsign: rec.headsign,
      vehicle:
        v && v.ts
          ? { lat: v.lat, lon: v.lon, reportedAt: v.ts, fresh: (sample.vp_ts ?? sample.t) - v.ts <= VEHICLE_FRESH_S }
          : null,
      predictionsAt: sample.u ? (sample.u_ts ?? sample.tu_ts ?? null) : null,
      stops,
      passedStop: passed,
      shapeId: rec.shape_id,
      staticVersion: null,
    });
  }
  return out;
}
