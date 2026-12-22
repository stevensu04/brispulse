// Unit tests for the §4.4 rules.  node --experimental-strip-types --test spikes/s2/test/
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, Estimator, type StopInput } from "../src/estimator.ts";
import { Polyline } from "../src/geo.ts";

// A straight east-west route about 2.96 km long, with stops at 0, 1000 and 2000 m.
const shape = new Polyline([
  { lat: -27.47, lon: 153.0 },
  { lat: -27.47, lon: 153.03 },
]);
const at = (s: number) => shape.pointAt(s);
const T0 = 1_000_000;

function stops(): StopInput[] {
  return [0, 1000, 2000].map((s, i) => ({
    ...at(s),
    seq: i + 1,
    stopId: `S${i + 1}`,
    schedArr: T0 + i * 100,
    schedDep: T0 + i * 100,
  }));
}

function estimator(floor: "estimate" | "report" = "estimate") {
  const est = new Estimator(shape, stops(), { ...DEFAULTS.bus, floor });
  // Stop 2: arrive at T0+100, leave at T0+130. Stop 3: T0+250. Delay +30 s at stop 2.
  est.onPredictions(
    [
      { seq: 2, arr: T0 + 130, dep: T0 + 160, arrDelay: 30, depDelay: 60 },
      { seq: 3, arr: T0 + 280, dep: T0 + 280, arrDelay: 80, depDelay: 80 },
    ],
    T0,
  );
  return est;
}

const near = (actual: number | null, expected: number, tol = 2) => {
  assert.ok(actual !== null && Math.abs(actual - expected) <= tol, `${actual} != ${expected} ± ${tol}`);
};

test("dead reckoning reaches the next stop at its predicted arrival, never before", () => {
  const est = estimator();
  assert.equal(est.onReport({ ...at(200), t: T0 + 30 }, T0 + 50), "initial");
  // 800 m to go in 100 s: 8 m/s.
  near(est.target(T0 + 80), 600);
  assert.ok(est.target(T0 + 129)! < 1000);
  near(est.target(T0 + 130), 1000);
});

test("the position is held through the predicted dwell", () => {
  const est = estimator();
  est.onReport({ ...at(200), t: T0 + 30 }, T0 + 50);
  near(est.target(T0 + 150), 1000);
  near(est.target(T0 + 160), 1000);
  assert.ok(est.target(T0 + 170)! > 1000);
});

test("a report beyond the next stop wins over its predicted time", () => {
  const est = estimator();
  est.onReport({ ...at(200), t: T0 + 30 }, T0 + 50);
  assert.equal(est.onReport({ ...at(1100), t: T0 + 60 }, T0 + 70), "forward");
  near(est.target(T0 + 60), 1100);
  assert.equal(est.stops[est.nextStopIndex(T0 + 60)!].seq, 3);
});

test("a small jump backwards is rejected, a jump over 300 m resets", () => {
  const est = estimator();
  est.onReport({ ...at(500), t: T0 + 30 }, T0 + 40);
  assert.equal(est.onReport({ ...at(480), t: T0 + 31 }, T0 + 41), "held");
  assert.ok(est.target(T0 + 31)! >= 500);
  est.onReport({ ...at(1500), t: T0 + 200 }, T0 + 210);
  assert.equal(est.onReport({ ...at(1100), t: T0 + 201 }, T0 + 211), "reset");
  near(est.target(T0 + 201), 1100);
});

test("floor=report projects from the previous report, not the estimate", () => {
  const est = estimator("report");
  est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
  // The estimate has moved on to about 360 m; the vehicle has only reached 250 m.
  assert.equal(est.onReport({ ...at(250), t: T0 + 50 }, T0 + 60), "forward");
  near(est.target(T0 + 50), 250);
});

test("data states follow the 90 s and 10 min limits, and a stale vehicle stops", () => {
  const est = estimator();
  est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
  assert.equal(est.state(T0 + 120), "live");
  assert.equal(est.state(T0 + 121), "estimated");
  assert.equal(est.state(T0 + 629), "estimated");
  assert.equal(est.state(T0 + 631), "stale");
  assert.equal(est.target(T0 + 2000), est.target(T0 + 630));
});

test("an off-route report is ignored", () => {
  const est = estimator();
  const far = { lat: -27.48, lon: 153.01, t: T0 + 30 };
  assert.equal(est.onReport(far, T0 + 40), "off_route");
  assert.equal(est.state(T0 + 40), "estimated"); // predictions only
});

test("the on-time position runs ahead of a late vehicle by its delay", () => {
  const est = estimator();
  est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
  // 30 s late at stop 2, so the ghost is where the predicted timeline puts the vehicle
  // 30 s from now: between stop 1 (left at T0) and stop 2 (due T0+100 on time).
  near(est.ghost(T0 + 50), 500, 5);
  assert.ok(est.ghost(T0 + 50)! > est.target(T0 + 50)!);
});

test("the display blends to a new report over 2 s", () => {
  const est = estimator("report");
  est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
  const before = est.displayed(T0 + 60)!;
  est.onReport({ ...at(900), t: T0 + 59 }, T0 + 60);
  const mid = est.displayed(T0 + 61)!;
  assert.ok(mid > before && mid < est.target(T0 + 61)!);
  near(est.displayed(T0 + 62), est.target(T0 + 62)!);
});

test("stops are placed on the shape in order", () => {
  const est = estimator();
  near(est.stops[1].s, 1000);
  near(est.stops[2].s, 2000);
});

test("blend speed averages predicted and observed speed, still never early at the stop", () => {
  const est = new Estimator(shape, stops(), { ...DEFAULTS.bus, floor: "report", speed: "blend" });
  est.onPredictions([{ seq: 2, arr: T0 + 200, dep: T0 + 200, arrDelay: 100, depDelay: 100 }], T0);
  est.onReport({ ...at(0), t: T0 }, T0 + 1);
  est.onReport({ ...at(200), t: T0 + 20 }, T0 + 21); // observed 10 m/s
  // Predicted: 800 m in 180 s = 4.44 m/s; blended: 7.22 m/s.
  near(est.target(T0 + 50), 200 + 7.22 * 30, 3);
  // 800 m at 7.22 m/s would arrive at T0+131, before the predicted T0+200: it waits.
  near(est.target(T0 + 150), 1000);
  near(est.target(T0 + 199), 1000);
});
