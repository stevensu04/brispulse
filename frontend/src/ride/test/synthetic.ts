// A small synthetic trip for the rule tests: a straight east-west route about 2.96 km
// long, with stops 1, 2, 3 at 0, 1000 and 2000 m along it (as in spike S2's tests).

import { Estimator, type EstimatorOptions } from "../estimator";
import { Polyline } from "../geo";
import type { Mode, TripSnapshot, TripStop } from "../snapshot";

export const shape = new Polyline([
  { lat: -27.47, lon: 153.0 },
  { lat: -27.47, lon: 153.03 },
]);
export const at = (s: number) => shape.pointAt(s);
export const T0 = 1_000_000;

/** A stop at `s` metres with a prediction; scheduled times follow from the delays. */
export function stop(seq: number, s: number, arr: number | null, dep: number | null, delay: number | null): TripStop {
  const p = at(s);
  return {
    seq,
    stopId: `S${seq}`,
    name: `Stop ${seq}`,
    lat: p.lat,
    lon: p.lon,
    arr,
    dep,
    arrDelay: arr !== null ? delay : null,
    depDelay: dep !== null ? delay : null,
    schedArr: arr !== null && delay !== null ? arr - delay : null,
    schedDep: dep !== null && delay !== null ? dep - delay : null,
  };
}

/**
 * The S2 test trip at T0: stop 1 (s = 0) left on time at T0 (it is the passed stop);
 * stop 2 (1000 m) due T0+130 to T0+160, 30 s late; stop 3 (2000 m) due T0+280, 80 s late.
 */
export function predictions(): { stops: TripStop[]; passed: TripStop } {
  return {
    passed: stop(1, 0, T0, T0, 0),
    stops: [stop(2, 1000, T0 + 130, T0 + 160, 30), stop(3, 2000, T0 + 280, T0 + 280, 80)],
  };
}

export function estimator(mode: Mode | EstimatorOptions = "bus", withPassed = true): Estimator {
  const est = new Estimator(shape, mode);
  const p = predictions();
  est.onStops(p.stops, withPassed ? p.passed : null, T0);
  return est;
}

export function snapshot(partial: Partial<TripSnapshot> = {}): TripSnapshot {
  return {
    tripId: "T",
    receivedAt: T0,
    mode: "bus",
    routeShortName: "100",
    headsign: "Somewhere",
    vehicle: null,
    predictionsAt: T0,
    stops: [],
    passedStop: null,
    shapeId: "SH",
    staticVersion: 1,
    ...partial,
  };
}
