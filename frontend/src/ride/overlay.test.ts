// @vitest-environment node
// The Ride overlay's model (M6.4): the track bar window, the ETA range bar, the wording,
// and the whole overlay on the recorded rides, including citycat-2's real 265 s gap.
import { describe, expect, it } from "vitest";
import { Estimator } from "./estimator";
import {
  BANNER_MS,
  delayText,
  distanceText,
  ETA_SCALE_S,
  etaView,
  OverlayModel,
  type OverlayState,
  rangeText,
  sameOverlay,
  stopKey,
  stopMarks,
  stopNameParts,
  TRACK_VEHICLE_AT,
  TRACK_WINDOW_M,
  trackView,
} from "./overlay";
import { recordingSnapshots } from "./recording";
import { shapeOf } from "./test/measure";
import { loadReplay } from "./test/recordings";
import type { Arrival, TrackBar } from "./tripProgress";

const track = (patch: Partial<TrackBar>): TrackBar => ({
  length: 20_000,
  s: 5_000,
  sGhost: null,
  ghostMissing: "no_delay",
  stops: [],
  ...patch,
});

describe("the on-time track bar", () => {
  it("keeps the vehicle at 35 % of a 3 km window and slides the route under it", () => {
    const view = trackView(track({ sGhost: 5_600, stops: [3_000, 4_500, 6_000, 9_000] }))!;
    expect(view.vehicle).toBe(TRACK_VEHICLE_AT);
    // 600 m ahead of the vehicle = 0.2 of the window further along.
    expect(view.ghost).toBeCloseTo(TRACK_VEHICLE_AT + 600 / TRACK_WINDOW_M, 3);
    expect(view.ghostOff).toBeNull();
    // Stops outside the window (3,000 m and 9,000 m) are not drawn.
    expect(view.ticks).toHaveLength(2);
    expect(view.from).toBe(0);
    expect(view.to).toBe(1);
  });

  it("points to an on-time position off the bar instead of hiding it", () => {
    expect(trackView(track({ sGhost: 9_000 }))).toMatchObject({ ghost: null, ghostOff: "ahead" });
    expect(trackView(track({ sGhost: 1_000 }))).toMatchObject({ ghost: null, ghostOff: "behind" });
    expect(trackView(track({ sGhost: null }))).toMatchObject({ ghost: null, ghostOff: null });
  });

  it("stops the line at the ends of the route", () => {
    const view = trackView(track({ s: 200, length: 1_500 }))!;
    expect(view.from).toBeGreaterThan(0.25); // the route starts 200 m behind the vehicle
    expect(view.to).toBeLessThan(0.85);
  });

  it("is absent while the vehicle has no position", () => {
    expect(trackView(track({ s: null }))).toBeNull();
  });
});

describe("the ETA range bar", () => {
  const arrival = (half: number): Arrival => ({
    stop: { seq: 1, stopId: "1", name: "A" },
    at: 1000,
    earliest: 1000 - half,
    latest: 1000 + half,
    widenedBy: 2 * half - 60,
  });

  it("draws the ±30 s Live range as a band around the middle", () => {
    const view = etaView(arrival(30))!;
    expect(view.bandTo - view.bandFrom).toBeCloseTo(60 / (2 * ETA_SCALE_S), 2);
    expect((view.bandFrom + view.bandTo) / 2).toBeCloseTo(0.5, 2);
    expect(view.rangeText).toBe("±30 s");
  });

  it("is visibly wider after 2 minutes without a report (about 60 s wider)", () => {
    const live = etaView(arrival(30))!;
    const estimated = etaView(arrival(60))!;
    expect((estimated.bandTo - estimated.bandFrom) / (live.bandTo - live.bandFrom)).toBeCloseTo(2, 1);
    expect(estimated.rangeText).toBe("±1 min");
  });

  it("never draws past the ends of its scale", () => {
    const view = etaView(arrival(600))!;
    expect(view.bandFrom).toBe(0);
    expect(view.bandTo).toBe(1);
  });

  it("says the range plainly", () => {
    expect(rangeText(30)).toBe("±30 s");
    expect(rangeText(52)).toBe("±50 s");
    expect(rangeText(60)).toBe("±1 min");
    expect(rangeText(90)).toBe("±1½ min");
    expect(rangeText(120)).toBe("±2 min");
  });
});

describe("overlay wording", () => {
  it("reads +2 min late, early or on time", () => {
    expect(delayText(125)).toBe("+2 min late");
    expect(delayText(-70)).toBe("1 min early");
    expect(delayText(20)).toBe("On time");
    expect(delayText(-29)).toBe("On time");
    expect(delayText(40)).toBe("+1 min late"); // late by more than 30 s is never "+0 min"
    expect(delayText(null)).toBeNull();
  });

  it("splits a stop's name from its platform or stop number, and drops \"ferry terminal\"", () => {
    const parts = (name: string) => Object.values(stopNameParts(name));
    expect(parts("Mater Hill station, platform 1")).toEqual(["Mater Hill station", "platform 1"]);
    expect(parts("Milton Rd at Croydon Street, stop 9")).toEqual(["Milton Rd at Croydon Street", "stop 9"]);
    expect(parts("King George Square, 1c")).toEqual(["King George Square", "1c"]);
    expect(parts("QUT Gardens Point ferry terminal")).toEqual(["QUT Gardens Point", null]);
    // Not a ferry stop, though the name has the word in it.
    expect(parts("Sir Fred Schonell Dr at St Lucia Ferry, stop 21")).toEqual(["Sir Fred Schonell Dr at St Lucia Ferry", "stop 21"]);
    expect(parts("Beams Rd near Tintara St")).toEqual(["Beams Rd near Tintara St", null]);
  });

  it("reads the distance to the next stop in metres, then in kilometres", () => {
    expect([0, 50, 950, 1000, 2650].map(distanceText)).toEqual(["under 50 m", "50 m", "950 m", "1.0 km", "2.6 km"]);
  });

  it("keys a stop by its sequence, or by its ID without one", () => {
    expect(stopKey({ seq: 7, stopId: "x", name: null })).toBe("seq:7");
    expect(stopKey({ seq: null, stopId: "x", name: null })).toBe("id:x");
  });
});

/** Plays a recording through the estimator and the overlay model, one step per second. */
function ride(
  file: string,
  options: { destinationAhead?: number; from?: number; to?: number } = {},
): { t: number; overlay: OverlayState }[] {
  const rec = loadReplay(file);
  const est = new Estimator(shapeOf(rec), "ferry");
  const model = new OverlayModel(est);
  const snaps = recordingSnapshots(rec);
  const start = snaps[0]!.receivedAt;
  const out: { t: number; overlay: OverlayState }[] = [];
  let i = 0;
  let chosen = options.destinationAhead === undefined;
  for (let t = start + (options.from ?? 0); t <= start + (options.to ?? Infinity) && t <= snaps.at(-1)!.receivedAt; t += 1) {
    let latest = null;
    while (i < snaps.length && snaps[i]!.receivedAt <= t) {
      est.ingest(snaps[i]!);
      model.ingest(snaps[i]!);
      i++;
    }
    latest = snaps[i - 1] ?? null;
    if (!chosen && latest && latest.stops.length > options.destinationAhead!) {
      model.setDestination(latest.stops[options.destinationAhead!]!);
      chosen = true;
    }
    const estimate = est.at(t);
    if (estimate.s === null) continue;
    out.push({ t: t - start, overlay: model.update(latest, estimate, estimate.s, [], t, (t - start) * 1000) });
  }
  return out;
}

describe("the stops on the map", () => {
  const placed = [1, 2, 3, 4].map((seq) => ({ seq, s: seq * 500, name: `Stop ${seq}` }));
  const kinds = (seq: number | null, stopsRemaining: number | null) =>
    stopMarks(placed, { nextStop: seq === null ? null : { seq, stopId: "x", name: null }, stopsRemaining }).map((m) => m.kind);

  it("marks every stop, and which one is next", () => {
    expect(kinds(3, 2)).toEqual(["passed", "passed", "next", "ahead"]);
    expect(stopMarks(placed, { nextStop: null, stopsRemaining: null })[0]).toEqual({ s: 500, name: "Stop 1", kind: "ahead" });
  });

  it("marks them all as passed at the end, and none while the next stop is unknown", () => {
    expect(kinds(null, 0)).toEqual(["passed", "passed", "passed", "passed"]);
    expect(kinds(null, null)).toEqual(["ahead", "ahead", "ahead", "ahead"]);
  });
});

describe("the overlay on a replayed ride", () => {
  it("counts the distance down to each stop, then starts again for the one after", () => {
    const frames = ride("citycat-1.json", { from: 10 * 60, to: 40 * 60 }).filter((f) => f.overlay.state === "live");
    let stopsReached = 0;
    for (let k = 1; k < frames.length; k++) {
      const [before, now] = [frames[k - 1]!.overlay, frames[k]!.overlay];
      expect(now.nextStopM! % 50).toBe(0);
      if (now.nextStop!.seq === before.nextStop!.seq) expect(now.nextStopM!).toBeLessThanOrEqual(before.nextStopM!);
      else {
        stopsReached += 1;
        expect(before.nextStopM!).toBeLessThanOrEqual(100);
      }
    }
    expect(stopsReached).toBeGreaterThan(2);
  });

  it("gives no distance once the position is Stale", () => {
    const rec = loadReplay("citycat-1.json");
    const est = new Estimator(shapeOf(rec), "ferry");
    const model = new OverlayModel(est);
    const first = recordingSnapshots(rec)[0]!;
    est.ingest(first);
    model.ingest(first);
    const at = (t: number) => {
      const estimate = est.at(t);
      return model.update(first, estimate, estimate.s, [], t, 0);
    };
    expect(at(first.receivedAt + 5).nextStopM).not.toBeNull();
    const later = at(first.receivedAt + 3600);
    expect(later.state).toBe("stale");
    expect(later.nextStopM).toBeNull();
  });

  it("citycat-2's real 265 s gap: LIVE turns ESTIMATED, the next stop stays and the ETA range widens", () => {
    // The gap starts 43.6 min into the recording (17:19:37).
    const frames = ride("citycat-2.json", { from: 40 * 60, to: 50 * 60 });
    const live = frames.filter((f) => f.overlay.state === "live");
    const estimated = frames.filter((f) => f.overlay.state === "estimated");
    expect(live.length).toBeGreaterThan(0);
    expect(estimated.length).toBeGreaterThan(60);
    // Throughout the gap the rider still sees a next stop and an arrival time.
    for (const f of estimated) {
      expect(f.overlay.nextStop).not.toBeNull();
      expect(f.overlay.eta).not.toBeNull();
      expect(f.overlay.reportAge).toBeGreaterThanOrEqual(90); // shown rounded to 5 s
    }
    const width = (f: (typeof frames)[number]) => f.overlay.eta!.latest - f.overlay.eta!.earliest;
    const liveWidth = width(live[0]!);
    expect(liveWidth).toBe(60);
    // About 2 minutes without a report: about 60 s wider (§6 demo script).
    const twoMinutes = estimated.find((f) => f.overlay.reportAge! >= 120)!;
    expect(width(twoMinutes) - liveWidth).toBeGreaterThanOrEqual(55);
    expect(width(twoMinutes) - liveWidth).toBeLessThanOrEqual(70);
    // ...and it keeps widening while the gap lasts.
    expect(width(estimated.at(-1)!)).toBeGreaterThan(width(twoMinutes));
  });

  it("citycat-1 with the stop two ahead chosen: '2 stops to go', then 'Your stop is next', each once", () => {
    const frames = ride("citycat-1.json", { destinationAhead: 2 });
    const banners = new Map<number, string>();
    for (const f of frames) if (f.overlay.banner) banners.set(f.overlay.banner.id, f.overlay.banner.message);
    expect([...banners.values()]).toEqual(["2 stops to go", "Your stop is next"]);
    // A banner stays for 10 s, then goes.
    const first = frames.findIndex((f) => f.overlay.banner?.message === "2 stops to go");
    const shown = frames.slice(first).findIndex((f) => f.overlay.banner === null);
    expect(shown).toBeGreaterThanOrEqual(BANNER_MS / 1000 - 1);
    expect(shown).toBeLessThanOrEqual(BANNER_MS / 1000 + 1);
    // The chosen stop stays in the list after it is passed, so the picker keeps showing it.
    const last = frames.at(-1)!.overlay;
    expect(last.destination).not.toBeNull();
    expect(last.choices.some((c) => stopKey(c) === stopKey(last.destination!))).toBe(true);
    expect(last.stopsRemaining).toBe(0);
  });

  it("does not re-render when nothing visible changed", () => {
    const frames = ride("citycat-1.json", { from: 600, to: 660 });
    const changes = frames.filter((f, k) => k > 0 && !sameOverlay(f.overlay, frames[k - 1]!.overlay)).length;
    // One frame a second for a minute; the rounding keeps most of them identical to the last.
    expect(changes).toBeLessThan(frames.length);
  });
});
