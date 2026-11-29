// The recording format written by spikes/s2/pack.py ("brispulse-s2-recording/1").

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { StopInput, StopPrediction, VehicleReport } from "./estimator.ts";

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
  t: number;
  vp_ts?: number;
  tu_ts?: number;
  vp_error?: string;
  tu_error?: string;
  v?: RecordedVehicle;
  u?: RecordedStopUpdate[];
  u_ts?: number | null;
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
  label: string;
  trip_id: string;
  route_short_name: string;
  route_type: number;
  headsign: string;
  direction_id: number;
  service_date: string;
  shape_id: string;
  shape: [number, number][];
  stops: RecordedStop[];
  samples: RecordedSample[];
  /** File name, filled in by `loadRecordings`. */
  file?: string;
}

export function loadRecordings(dir: string): Recording[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => loadRecording(join(dir, name), name));
}

/** Reads one recording and expands the "unchanged" flags back into full samples. */
export function loadRecording(path: string, file?: string): Recording {
  const rec = JSON.parse(readFileSync(path, "utf8")) as Recording;
  let v: RecordedVehicle | undefined;
  let u: RecordedStopUpdate[] | undefined;
  let uTs: number | null | undefined;
  for (const sample of rec.samples) {
    if (sample.v) v = sample.v;
    else if (sample.v_same) sample.v = v;
    if (sample.u) {
      u = sample.u;
      uTs = sample.u_ts;
    } else if (sample.u_same) {
      sample.u = u;
      sample.u_ts = uTs;
    }
  }
  return { ...rec, file: file ?? path };
}

export function stopInputs(rec: Recording): StopInput[] {
  return rec.stops.map((s) => ({
    seq: s.seq,
    stopId: s.stop_id,
    lat: s.lat,
    lon: s.lon,
    schedArr: s.sched_arr,
    schedDep: s.sched_dep,
  }));
}

export function predictions(sample: RecordedSample): StopPrediction[] | null {
  if (!sample.u) return null;
  return sample.u
    .filter((row) => row[6] !== 1) // SKIPPED stops carry no time
    .map(([seq, , arr, dep, arrDelay, depDelay]) => ({ seq, arr, dep, arrDelay, depDelay }));
}

export function report(sample: RecordedSample): VehicleReport | null {
  const v = sample.v;
  if (!v || !v.ts) return null;
  return { lat: v.lat, lon: v.lon, t: v.ts };
}
