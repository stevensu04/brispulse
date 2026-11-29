// @vitest-environment node
// Recordings replayed as the live API would have answered (§4.8), and the real feed
// gap the Replay page shows (§6 M6 "Done when": ESTIMATED in a replay gap).
import { describe, expect, it } from "vitest";
import { Estimator } from "./estimator";
import { parseRecording, recordingSnapshots } from "./recording";
import { shapeOf } from "./test/measure";
import { loadReplay } from "./test/recordings";

const brisbane = (time: string) => Date.parse(`2026-11-29T${time}+10:00`) / 1000;

describe("recordings", () => {
  it("refuses a file in another format", () => {
    expect(() => parseRecording({ format: "something-else", samples: [], shape: [] })).toThrow();
    expect(() => parseRecording(null)).toThrow();
  });

  it("the two Replay candidates are the downstream CityCats §4.8 names", () => {
    const a = loadReplay("citycat-1.json");
    const b = loadReplay("citycat-2.json");
    expect(a.trip_id.startsWith("39405762")).toBe(true);
    expect(b.trip_id.startsWith("39405788")).toBe(true);
    for (const r of [a, b]) {
      expect(r.route_type).toBe(4);
      expect(r.headsign).toBe("Northshore Hamilton");
      expect(r.shape.length).toBeGreaterThan(100);
    }
  });

  it("works out the stop just passed as the backend does: null at first, as after a cold start", () => {
    const snaps = recordingSnapshots(loadReplay("citycat-1.json"));
    expect(snaps[0]?.passedStop).toBeNull();
    const firstKnown = snaps.findIndex((s) => s.passedStop !== null);
    expect(firstKnown).toBeGreaterThan(0);
    const before = snaps[firstKnown - 1];
    const after = snaps[firstKnown];
    // The passed stop is the one that led the previous update and has now been dropped.
    expect(after?.passedStop?.seq).toBe(before?.stops[0]?.seq);
    expect(after?.stops[0]?.seq).toBeGreaterThan(after?.passedStop?.seq ?? Infinity);
    // Its timetabled time is the predicted time minus the delay, as the API gives it.
    const p = after?.passedStop;
    if (p?.arr != null && p.arrDelay != null) expect(p.schedArr).toBe(p.arr - p.arrDelay);
  });

  it("citycat-2's real 265 s feed gap turns LIVE into ESTIMATED, with the vehicle still moving", () => {
    const rec = loadReplay("citycat-2.json");
    const est = new Estimator(shapeOf(rec), "ferry");
    const gapStart = brisbane("17:19:37");
    const gapEnd = brisbane("17:24:02");
    const seen: { t: number; state: string; s: number | null }[] = [];
    for (const snap of recordingSnapshots(rec)) {
      est.ingest(snap);
      if (snap.receivedAt > gapStart && snap.receivedAt < gapEnd + 20) {
        seen.push({ t: snap.receivedAt, state: est.state(snap.receivedAt), s: est.displayed(snap.receivedAt) });
      }
    }
    const estimated = seen.filter((x) => x.state === "estimated");
    expect(seen.some((x) => x.state === "live")).toBe(true);
    expect(estimated.length).toBeGreaterThanOrEqual(8);
    const first = estimated[0];
    const last = estimated.at(-1);
    expect((last?.s ?? 0) - (first?.s ?? 0)).toBeGreaterThan(100);
    // The first estimated poll is more than 90 s after the last report before the gap.
    expect((first?.t ?? 0) - gapStart).toBeGreaterThan(90);
  });
});
