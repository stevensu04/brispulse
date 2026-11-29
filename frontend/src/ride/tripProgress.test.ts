// @vitest-environment node
// Trip progress: stops remaining, the arrival range, the track bar and the alerts.
import { describe, expect, it } from "vitest";
import { Estimator } from "./estimator";
import type { TripStop } from "./snapshot";
import { at, shape, snapshot, stop, T0 } from "./test/synthetic";
import { arrivalOf, ETA_BASE_HALF_WIDTH_S, TripProgressTracker } from "./tripProgress";

// Five stops 500 m apart (s 0 ... 2000), one every 100 s, on time.
const ROUTE = [0, 500, 1000, 1500, 2000].map((s, i) => stop(i + 1, s, T0 + i * 100, T0 + i * 100, 0));
const upcoming = (from: number) => ROUTE.filter((st) => (st.seq ?? 0) >= from);
const ref = (st: TripStop) => ({ seq: st.seq, stopId: st.stopId, name: st.name });

function setup() {
  const est = new Estimator(shape, "bus");
  const tracker = new TripProgressTracker(est);
  /** Feeds a snapshot with the vehicle at `s` at time `t`, and the stops from `from` on. */
  const step = (s: number, t: number, from: number) => {
    const snap = snapshot({
      receivedAt: t + 5,
      predictionsAt: t,
      stops: upcoming(from),
      passedStop: ROUTE[from - 2] ?? null,
      vehicle: { ...at(s), reportedAt: t, fresh: true },
    });
    est.ingest(snap);
    return tracker.update(snap, est.at(t + 5), t + 5);
  };
  return { est, tracker, step };
}

describe("stops remaining and the next stop", () => {
  it("counts to the end of the trip, and to the destination once one is set", () => {
    const { tracker, step } = setup();
    let r = step(250, T0 + 50, 2);
    expect(r.progress.nextStop?.seq).toBe(2);
    expect(r.progress.stopsRemaining).toBe(4);
    tracker.setDestination(ref(ROUTE[3] as TripStop));
    r = step(300, T0 + 60, 2);
    expect(r.progress.destination?.seq).toBe(4);
    expect(r.progress.stopsRemaining).toBe(3);
  });

  it("a report past a stop TransLink still lists counts it as passed", () => {
    const { tracker, step } = setup();
    tracker.setDestination(ref(ROUTE[4] as TripStop));
    const r = step(1100, T0 + 210, 2); // still lists stops 2 and 3
    expect(r.progress.nextStop?.seq).toBe(4);
    expect(r.progress.stopsRemaining).toBe(2);
  });

  it("is zero once the destination has been passed and dropped from the update", () => {
    const { tracker, step } = setup();
    tracker.setDestination(ref(ROUTE[1] as TripStop));
    const r = step(800, T0 + 160, 3);
    expect(r.progress.stopsRemaining).toBe(0);
    expect(r.progress.arrival).toBeNull();
  });

  it("with no snapshot or no real-time stops, nothing is counted", () => {
    const est = new Estimator(shape, "bus");
    const tracker = new TripProgressTracker(est);
    const r = tracker.update(null, est.at(T0), T0);
    expect(r.progress).toMatchObject({ nextStop: null, stopsRemaining: null, arrival: null, delay: null, state: "stale" });
    const r2 = tracker.update(snapshot({ stops: [] }), est.at(T0), T0);
    expect(r2.progress.stopsRemaining).toBeNull();
  });
});

describe("arrival time and range", () => {
  const destination = stop(5, 2000, T0 + 400, T0 + 400, 0);

  it("is ±30 s around TransLink's prediction while Live", () => {
    const a = arrivalOf(destination, { state: "live", reportAge: 40, predictionAge: 10 });
    expect(a).toMatchObject({ at: T0 + 400, earliest: T0 + 370, latest: T0 + 430, widenedBy: 0 });
  });

  it("widens by 30 s for each minute since the last report once not Live", () => {
    const after2min = arrivalOf(destination, { state: "estimated", reportAge: 120, predictionAge: 10 });
    expect(after2min?.widenedBy).toBe(60);
    expect((after2min?.latest ?? 0) - (after2min?.earliest ?? 0)).toBe(2 * ETA_BASE_HALF_WIDTH_S + 60);
    const after5min = arrivalOf(destination, { state: "estimated", reportAge: 300, predictionAge: 10 });
    expect(after5min?.widenedBy).toBe(150);
  });

  it("with no report at all, widens from the age of the predictions", () => {
    expect(arrivalOf(destination, { state: "estimated", reportAge: null, predictionAge: 60 })?.widenedBy).toBe(30);
  });

  it("is null when TransLink gave the stop no time: no time is invented", () => {
    expect(arrivalOf(stop(5, 2000, null, null, null), { state: "live", reportAge: 1, predictionAge: 1 })).toBeNull();
  });

  it("uses the departure time when only that is given", () => {
    expect(arrivalOf(stop(5, 2000, null, T0 + 410, 0), { state: "live", reportAge: 1, predictionAge: 1 })?.at).toBe(T0 + 410);
  });
});

describe("track bar", () => {
  it("has the vehicle, the on-time position, the delay and a tick per stop", () => {
    const est = new Estimator(shape, "bus");
    const tracker = new TripProgressTracker(est);
    // 60 s late at stop 3.
    const late = [stop(3, 1000, T0 + 260, T0 + 260, 60), stop(4, 1500, T0 + 360, T0 + 360, 60)];
    const snap = snapshot({ stops: late, passedStop: stop(2, 500, T0 + 160, T0 + 160, 60), predictionsAt: T0 + 170, vehicle: { ...at(600), reportedAt: T0 + 170, fresh: true } });
    est.ingest(snap);
    const { progress } = tracker.update(snap, est.at(T0 + 175), T0 + 175);
    expect(progress.delay).toBe(60);
    expect(progress.track.stops).toHaveLength(3);
    expect(progress.track.length).toBeCloseTo(shape.length, 3);
    expect(progress.track.sGhost).toBeGreaterThan(progress.track.s ?? Infinity);
    expect(progress.track.ghostMissing).toBeNull();
  });

  it("hides the on-time dot for an early vehicle when the passed stop is unknown", () => {
    const est = new Estimator(shape, "bus");
    const tracker = new TripProgressTracker(est);
    const early = [stop(3, 1000, T0 + 140, T0 + 140, -60), stop(4, 1500, T0 + 240, T0 + 240, -60)];
    const snap = snapshot({ stops: early, passedStop: null, predictionsAt: T0 + 110, vehicle: { ...at(800), reportedAt: T0 + 110, fresh: true } });
    est.ingest(snap);
    const { progress } = tracker.update(snap, est.at(T0 + 115), T0 + 115);
    expect(progress.delay).toBe(-60);
    expect(progress.track.s).not.toBeNull();
    expect(progress.track.sGhost).toBeNull();
    expect(progress.track.ghostMissing).toBe("before_known_stops");
  });

  it("says so when the delay itself is unknown", () => {
    const est = new Estimator(shape, "bus");
    const tracker = new TripProgressTracker(est);
    const snap = snapshot({ stops: [stop(3, 1000, T0 + 140, T0 + 140, null)], vehicle: { ...at(800), reportedAt: T0 + 110, fresh: true } });
    est.ingest(snap);
    expect(tracker.update(snap, est.at(T0 + 115), T0 + 115).progress.track.ghostMissing).toBe("no_delay");
  });
});

describe("destination alerts fire once per threshold", () => {
  it("fires '2 stops to go', then 'Your stop is next', each once", () => {
    const { tracker, step } = setup();
    tracker.setDestination(ref(ROUTE[4] as TripStop)); // stop 5
    const fired: string[] = [];
    const run = (s: number, t: number, from: number) => fired.push(...step(s, t, from).events.map((e) => e.message));
    run(250, T0 + 50, 2); // 4 to go
    run(700, T0 + 140, 3); // 3 to go
    expect(fired).toEqual([]);
    run(1100, T0 + 220, 4); // 2 to go
    run(1200, T0 + 235, 4); // still 2
    expect(fired).toEqual(["2 stops to go"]);
    run(1600, T0 + 320, 5); // next
    run(1700, T0 + 335, 5);
    run(1800, T0 + 350, 5);
    expect(fired).toEqual(["2 stops to go", "Your stop is next"]);
  });

  it("skips straight to 'Your stop is next' when two stops pass between updates", () => {
    const { tracker, step } = setup();
    tracker.setDestination(ref(ROUTE[4] as TripStop));
    expect(step(700, T0 + 140, 3).events).toEqual([]);
    const events = step(1600, T0 + 320, 5).events;
    expect(events.map((e) => e.kind)).toEqual(["next_stop"]);
    // ...and never says "2 stops to go" afterwards, even if the count goes back up.
    expect(step(1600, T0 + 330, 4).events).toEqual([]);
  });

  it("fires 'Your stop is next' at once if the destination is already next, and again after it is set anew", () => {
    const { tracker, step } = setup();
    tracker.setDestination(ref(ROUTE[2] as TripStop));
    expect(step(700, T0 + 140, 3).events.map((e) => e.message)).toEqual(["Your stop is next"]);
    expect(step(750, T0 + 150, 3).events).toEqual([]);
    tracker.setDestination(ref(ROUTE[2] as TripStop));
    expect(step(760, T0 + 155, 3).events.map((e) => e.message)).toEqual(["Your stop is next"]);
  });

  it("fires nothing without a destination", () => {
    const { step } = setup();
    expect(step(1600, T0 + 320, 5).events).toEqual([]);
  });
});
