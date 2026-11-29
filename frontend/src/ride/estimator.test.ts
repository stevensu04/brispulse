// @vitest-environment node
// One test (or more) per rule of the position estimator, design plan §4.4.
import { describe, expect, it } from "vitest";
import { Estimator, LIMITS } from "./estimator";
import { at, estimator, predictions, shape, snapshot, stop, T0 } from "./test/synthetic";

const near = (actual: number | null, expected: number, tol = 2) => {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(tol);
};

/** A point `offset` metres north of the route at `s`. */
const beside = (s: number, offset: number) => {
  const [x, y] = shape.toLocal(at(s));
  return shape.fromLocal(x, y + offset);
};

describe("rule 0: reports far from the route are ignored", () => {
  it("a bus report more than 150 m from the shape is ignored, one within it is used", () => {
    const est = estimator("bus");
    expect(est.onReport({ ...beside(500, 160), t: T0 + 30 }, T0 + 40)).toBe("off_route");
    expect(est.lastReportAt).toBeNull();
    expect(est.onReport({ ...beside(500, 140), t: T0 + 31 }, T0 + 41)).toBe("initial");
  });

  it("a ferry is allowed 250 m", () => {
    const est = estimator("ferry");
    expect(est.onReport({ ...beside(500, 260), t: T0 + 30 }, T0 + 40)).toBe("off_route");
    expect(est.onReport({ ...beside(500, 240), t: T0 + 31 }, T0 + 41)).toBe("initial");
  });

  it("until a report lands on the route, the vehicle follows the predictions alone", () => {
    const est = estimator();
    est.onReport({ lat: -27.48, lon: 153.01, t: T0 + 30 }, T0 + 40);
    expect(est.state(T0 + 40)).toBe("estimated");
    // On the timeline between stop 1 (left by T0) and stop 2 (due T0+130).
    near(est.target(T0 + 80), (1000 * 80) / 130, 5);
  });
});

describe("rule 1: projection from the previous report", () => {
  it("projects at or ahead of the previous report, not of the estimate", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
    // The estimate has moved on to about 360 m; the vehicle has only reached 250 m.
    expect(est.target(T0 + 50)).toBeGreaterThan(300);
    expect(est.onReport({ ...at(250), t: T0 + 50 }, T0 + 60)).toBe("forward");
    near(est.target(T0 + 50), 250);
  });

  it("rejects a small jump backwards, and resets on one of more than 300 m", () => {
    const est = estimator();
    est.onReport({ ...at(500), t: T0 + 30 }, T0 + 40);
    expect(est.onReport({ ...at(480), t: T0 + 31 }, T0 + 41)).toBe("held");
    expect(est.target(T0 + 31)).toBeGreaterThanOrEqual(499.9);
    est.onReport({ ...at(1500), t: T0 + 200 }, T0 + 210);
    expect(est.onReport({ ...at(1100), t: T0 + 201 }, T0 + 211)).toBe("reset");
    near(est.target(T0 + 201), 1100);
  });

  it("ignores a report that is not newer than the last one", () => {
    const est = estimator();
    est.onReport({ ...at(500), t: T0 + 30 }, T0 + 40);
    expect(est.onReport({ ...at(900), t: T0 + 30 }, T0 + 55)).toBe("duplicate");
    near(est.target(T0 + 30), 500);
  });
});

describe("rule 2: the display blends and never moves backwards", () => {
  it("blends to a new report over 2 s", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
    const before = est.displayed(T0 + 60) as number;
    est.onReport({ ...at(900), t: T0 + 59 }, T0 + 60);
    const mid = est.displayed(T0 + 61) as number;
    expect(mid).toBeGreaterThan(before);
    expect(mid).toBeLessThan(est.target(T0 + 61) as number);
    near(est.displayed(T0 + 62), est.target(T0 + 62) as number);
  });

  it("holds the shown position when a report lands behind it, until the estimate catches up", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 31);
    const shown = est.displayed(T0 + 50) as number; // about 360 m
    est.onReport({ ...at(250), t: T0 + 49 }, T0 + 50);
    expect(est.target(T0 + 51)).toBeLessThan(shown);
    for (let t = T0 + 50; t <= T0 + 60; t += 0.5) expect(est.displayed(t)).toBeGreaterThanOrEqual(shown);
    // Once the estimate passes the held position, the display follows it again.
    const later = T0 + 100;
    expect(est.target(later)).toBeGreaterThan(shown);
    near(est.displayed(later), est.target(later) as number, 0.01);
  });

  it("does not move back when new predictions slow the estimate down", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 31);
    const shown = est.displayed(T0 + 80) as number;
    // Stop 2 is now due 2 minutes later: the dead-reckoned speed drops.
    est.onStops([stop(2, 1000, T0 + 250, T0 + 260, 150), stop(3, 2000, T0 + 400, T0 + 400, 200)], null, T0 + 81);
    expect(est.target(T0 + 81)).toBeLessThan(shown);
    expect(est.displayed(T0 + 81)).toBeGreaterThanOrEqual(shown);
  });

  it("a reset is the one jump back the screen makes", () => {
    const est = estimator();
    est.onReport({ ...at(1500), t: T0 + 200 }, T0 + 201);
    est.displayed(T0 + 205);
    est.onReport({ ...at(1100), t: T0 + 206 }, T0 + 207);
    near(est.displayed(T0 + 207), 1100, 20);
  });
});

describe("rule 3: a report is anchored at its own timestamp", () => {
  it("places the vehicle at the reported point at the report's time, whenever it arrives", () => {
    const early = estimator();
    const late = estimator();
    early.onReport({ ...at(200), t: T0 + 30 }, T0 + 31);
    late.onReport({ ...at(200), t: T0 + 30 }, T0 + 75); // fetched 45 s later
    near(early.target(T0 + 30), 200);
    // Both have already moved on by T0+75: the report says where it was at T0+30.
    near(late.target(T0 + 75), early.target(T0 + 75) as number, 0.01);
    expect(late.target(T0 + 75)).toBeGreaterThan(500);
  });
});

describe("dead reckoning between reports", () => {
  it("reaches the next stop at its predicted arrival, never before", () => {
    const est = estimator();
    expect(est.onReport({ ...at(200), t: T0 + 30 }, T0 + 50)).toBe("initial");
    // 800 m to go in 100 s: 8 m/s.
    near(est.target(T0 + 80), 600);
    expect(est.target(T0 + 129)).toBeLessThan(1000);
    near(est.target(T0 + 130), 1000);
  });

  it("holds the position through the predicted dwell", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 50);
    near(est.target(T0 + 150), 1000);
    near(est.target(T0 + 160), 1000);
    expect(est.target(T0 + 170)).toBeGreaterThan(1000);
  });

  it("a report beyond the next stop wins over its predicted time", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 50);
    expect(est.onReport({ ...at(1100), t: T0 + 60 }, T0 + 70)).toBe("forward");
    near(est.target(T0 + 60), 1100);
    expect(est.stops[est.nextStopIndex(T0 + 60) as number]?.seq).toBe(3);
  });

  it("blends the observed speed into the first leg, still never early at the stop", () => {
    const est = new Estimator(shape, "bus");
    est.onStops([stop(2, 1000, T0 + 200, T0 + 200, 100), stop(3, 2000, T0 + 300, T0 + 300, 100)], stop(1, 0, T0, T0, 0), T0);
    est.onReport({ ...at(0), t: T0 }, T0 + 1);
    est.onReport({ ...at(200), t: T0 + 20 }, T0 + 21); // observed 10 m/s
    // Predicted: 800 m in 180 s = 4.44 m/s; blended: 7.22 m/s.
    near(est.target(T0 + 50), 200 + 7.22 * 30, 3);
    // 800 m at 7.22 m/s would arrive at T0+131, before the predicted T0+200: it waits.
    near(est.target(T0 + 150), 1000);
    near(est.target(T0 + 199), 1000);
  });

  it("uses the scheduled segment speed once the predicted arrival has passed", () => {
    const est = new Estimator(shape, "bus");
    // Stop 2 was predicted for T0+60 (scheduled T0+100: 1000 m in 100 s = 10 m/s).
    est.onStops([stop(2, 1000, T0 + 60, T0 + 60, -40), stop(3, 2000, T0 + 200, T0 + 200, 0)], stop(1, 0, T0, T0, 0), T0);
    est.onReport({ ...at(0), t: T0 }, T0 + 1);
    // At T0+65 the vehicle is only half way, after stop 2's predicted arrival.
    est.onReport({ ...at(500), t: T0 + 65 }, T0 + 66);
    // First leg: the mean of the scheduled 10 m/s and the observed 500 m / 65 s.
    const v = (10 + 500 / 65) / 2;
    near(est.target(T0 + 85), 500 + v * 20, 3);
  });

  it("re-times a stop the update no longer lists, so the vehicle is not held at a stop it has left", () => {
    const est = estimator();
    est.onReport({ ...at(990), t: T0 + 120 }, T0 + 121);
    // The next update drops stop 2 (the vehicle has left it) before its predicted departure.
    est.onStops([stop(3, 2000, T0 + 260, T0 + 260, 60)], null, T0 + 135);
    expect(est.target(T0 + 150)).toBeGreaterThan(1050);
  });
});

describe("data states", () => {
  it("follow the 90 s and 10 min limits, and a stale vehicle stops", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
    expect(est.state(T0 + 120)).toBe("live");
    expect(est.state(T0 + 121)).toBe("estimated");
    expect(est.state(T0 + 629)).toBe("estimated");
    expect(est.state(T0 + 631)).toBe("stale");
    expect(est.target(T0 + 2000)).toBe(est.target(T0 + 630));
  });

  it("keeps moving while Estimated (no new data: the network is down)", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
    expect(est.state(T0 + 200)).toBe("estimated");
    expect(est.target(T0 + 200)).toBeGreaterThan(est.target(T0 + 125) as number);
  });

  it("a report the server calls stale is never Live", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30, fresh: false }, T0 + 40);
    expect(est.state(T0 + 40)).toBe("estimated");
  });

  it("with no data at all the state is Stale and there is no position", () => {
    const est = new Estimator(shape, "bus");
    expect(est.state(T0)).toBe("stale");
    expect(est.target(T0)).toBeNull();
    expect(est.at(T0).s).toBeNull();
  });

  it("predictions with no known time do not count as recent", () => {
    const est = new Estimator(shape, "bus");
    est.onStops(predictions().stops, null, null);
    expect(est.state(T0)).toBe("stale");
  });
});

describe("on-time position s_ghost", () => {
  it("runs ahead of a late vehicle by its delay", () => {
    const est = estimator();
    est.onReport({ ...at(200), t: T0 + 30 }, T0 + 40);
    // 30 s late at stop 2: on time, it left stop 1 at T0 and reaches stop 2 at T0+100.
    near(est.ghost(T0 + 50), 500, 5);
    expect(est.ghost(T0 + 50)).toBeGreaterThan(est.target(T0 + 50) as number);
  });

  it("falls behind an early vehicle, using the timetable of the stop just passed", () => {
    const est = new Estimator(shape, "bus");
    // Stop 1 (s 0) timetabled T0; stop 2 due T0+40, 60 s early (timetabled T0+100).
    est.onStops([stop(2, 1000, T0 + 40, T0 + 40, -60), stop(3, 2000, T0 + 140, T0 + 140, -60)], stop(1, 0, T0, T0, 0), T0);
    est.onReport({ ...at(500), t: T0 + 20 }, T0 + 21);
    // On time it would be 1000 m × 20/100 = 200 m along.
    near(est.ghost(T0 + 20), 200, 5);
  });

  it("is unknown for an early vehicle when the stop just passed is unknown (backend cold start)", () => {
    const est = new Estimator(shape, "bus");
    est.onStops([stop(2, 1000, T0 + 40, T0 + 40, -60), stop(3, 2000, T0 + 140, T0 + 140, -60)], null, T0);
    est.onReport({ ...at(500), t: T0 + 20 }, T0 + 21);
    expect(est.delayAtNextStop(T0 + 20)).toBe(-60);
    // The vehicle itself is still placed; only the on-time position is unknown.
    near(est.target(T0 + 20), 500);
    expect(est.ghost(T0 + 20)).toBeNull();
  });

  it("is unknown when the delay at the next stop is unknown", () => {
    const est = new Estimator(shape, "bus");
    est.onStops([{ ...stop(2, 1000, T0 + 40, T0 + 40, null) }], null, T0);
    est.onReport({ ...at(500), t: T0 + 20 }, T0 + 21);
    expect(est.delayAtNextStop(T0 + 20)).toBeNull();
    expect(est.ghost(T0 + 20)).toBeNull();
  });
});

describe("stops and null fields", () => {
  it("places stops on the shape in order", () => {
    const est = estimator();
    near(est.stops[0]?.s ?? null, 0);
    near(est.stops[1]?.s ?? null, 1000);
    near(est.stops[2]?.s ?? null, 2000);
  });

  it("keeps stops seen earlier in the ride after TransLink drops them", () => {
    const est = estimator();
    est.onStops([stop(3, 2000, T0 + 280, T0 + 280, 80)], stop(2, 1000, T0 + 130, T0 + 160, 30), T0 + 170);
    expect(est.stops.map((s) => s.seq)).toEqual([1, 2, 3]);
  });

  it("leaves out a stop without a sequence number or coordinates, and one with no time at all", () => {
    const est = new Estimator(shape, "bus");
    est.onStops(
      [
        { ...stop(2, 1000, T0 + 100, T0 + 100, 0), seq: null },
        { ...stop(3, 1500, T0 + 150, T0 + 150, 0), lat: null, lon: null },
        stop(4, 2000, null, null, null),
        stop(5, 2500, T0 + 250, T0 + 250, 0),
      ],
      null,
      T0,
    );
    expect(est.placedStops.map((s) => s.seq)).toEqual([4, 5]);
    expect(est.stops.map((s) => s.seq)).toEqual([5]);
  });

  it("takes the stop's arrival when the departure is missing, and the reverse", () => {
    const est = new Estimator(shape, "bus");
    est.onStops([stop(2, 1000, T0 + 100, null, 0), stop(3, 2000, null, T0 + 200, 0)], stop(1, 0, T0, T0, 0), T0);
    est.onReport({ ...at(0), t: T0 }, T0 + 1);
    near(est.target(T0 + 100), 1000);
    near(est.target(T0 + 200), 2000);
  });

  it("ingests a whole snapshot with a null vehicle, null passed stop and null times", () => {
    const est = new Estimator(shape, LIMITS.bus);
    expect(est.ingest(snapshot({ vehicle: null, predictionsAt: null, stops: [], passedStop: null }))).toBeNull();
    expect(est.target(T0)).toBeNull();
    const p = predictions();
    expect(
      est.ingest(snapshot({ stops: p.stops, passedStop: null, vehicle: { ...at(200), reportedAt: T0 + 30, fresh: true } })),
    ).toBe("initial");
    near(est.target(T0 + 30), 200);
  });
});
