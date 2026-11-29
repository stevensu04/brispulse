// @vitest-environment node
// The trip endpoint's answer turned into a snapshot, with every nullable field null.
import { describe, expect, it } from "vitest";
import { modeOf, snapshotFromTrip, unixSeconds } from "./snapshot";
import { stopOut, tripEnvelope } from "./test/trip";

const at = (iso: string) => Date.parse(iso) / 1000;

describe("snapshotFromTrip", () => {
  it("reads the extended trip endpoint", () => {
    const snap = snapshotFromTrip(tripEnvelope(), 123);
    expect(snap).not.toBeNull();
    if (!snap) return;
    expect(snap.receivedAt).toBe(123);
    expect(snap.mode).toBe("ferry");
    expect(snap.vehicle).toEqual({ lat: -27.479999542, lon: 153.019001007, reportedAt: at("2026-11-29T16:49:50+10:00"), fresh: true });
    expect(snap.predictionsAt).toBe(at("2026-11-29T16:50:00+10:00"));
    expect(snap.stops[0]).toMatchObject({
      seq: 9,
      stopId: "317584",
      arr: at("2026-11-29T16:52:40+10:00"),
      arrDelay: 40,
      schedArr: at("2026-11-29T16:52:00+10:00"),
    });
    expect(snap.passedStop?.seq).toBe(8);
    expect(snap.shapeId).toBe("F10287");
    expect(snap.staticVersion).toBe(1795881433);
  });

  it("returns null when the envelope carries no data", () => {
    expect(snapshotFromTrip(tripEnvelope(null), 1)).toBeNull();
  });

  it("keeps null as null: vehicle, realtime, route, shape_id, static_version, headsign", () => {
    const snap = snapshotFromTrip(
      tripEnvelope({ vehicle: null, realtime: null, route: null, shape_id: null, static_version: null, headsign: null }),
      1,
    );
    expect(snap).toMatchObject({
      vehicle: null,
      predictionsAt: null,
      stops: [],
      passedStop: null,
      shapeId: null,
      staticVersion: null,
      headsign: null,
      routeShortName: null,
      mode: "bus",
    });
  });

  it("keeps a null passed stop (backend cold start) and null stop fields", () => {
    const env = tripEnvelope();
    const realtime = env.data?.realtime;
    if (!realtime) throw new Error("fixture");
    realtime.passed_stop = null;
    realtime.updated_at = null;
    realtime.stops = [
      stopOut({
        stop: { stop_id: "X", name: null },
        stop_sequence: null,
        arrival_time: null,
        arrival_delay_s: null,
        departure_time: null,
        departure_delay_s: null,
        lat: null,
        lon: null,
        scheduled_arrival_time: null,
        scheduled_departure_time: null,
      }),
    ];
    const snap = snapshotFromTrip(env, 1);
    expect(snap?.passedStop).toBeNull();
    // With no trip timestamp, the feed's own timestamp dates the predictions.
    expect(snap?.predictionsAt).toBe(at("2026-11-29T16:50:05+10:00"));
    expect(snap?.stops[0]).toEqual({
      seq: null,
      stopId: "X",
      name: null,
      lat: null,
      lon: null,
      arr: null,
      dep: null,
      arrDelay: null,
      depDelay: null,
      schedArr: null,
      schedDep: null,
    });
  });

  it("has no prediction time when neither the trip nor the feed gives one", () => {
    const env = tripEnvelope();
    if (env.data?.realtime) env.data.realtime.updated_at = null;
    env.meta.feeds = {};
    expect(snapshotFromTrip(env, 1)?.predictionsAt).toBeNull();
  });
});

describe("helpers", () => {
  it("unixSeconds keeps null and unreadable values null", () => {
    expect(unixSeconds(null)).toBeNull();
    expect(unixSeconds(undefined)).toBeNull();
    expect(unixSeconds("not a date")).toBeNull();
    expect(unixSeconds("1970-01-01T00:00:10Z")).toBe(10);
  });

  it("modeOf gives ferries their own limits and everything else the bus ones", () => {
    expect(modeOf("ferry")).toBe("ferry");
    expect(modeOf("bus")).toBe("bus");
    expect(modeOf("rail")).toBe("bus");
    expect(modeOf(null)).toBe("bus");
  });
});
