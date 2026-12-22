// @vitest-environment node
// The window-side guide, design plan §4.7, including every test the plan lists.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Estimator } from "./estimator";
import { type LatLon, Polyline } from "./geo";
import {
  type CardPosition,
  type GuideCard,
  HEADS_UP,
  HeadsUp,
  LandmarkGuide,
  type LandmarkManifest,
  parseManifest,
  relativeBearing,
  SideLock,
  sideOf,
} from "./landmarks";
import { recordingSnapshots } from "./recording";
import { shapeOf } from "./test/measure";
import { loadFixture, loadReplay } from "./test/recordings";

const manifest = parseManifest(
  JSON.parse(new TextDecoder().decode(readFileSync(new URL("../../../landmarks/manifest.json", import.meta.url)))),
);
const WHEEL = "wheel-of-brisbane";
const STORY = "story-bridge";

/** Every card position for one landmark while driving the whole shape at `speed` m/s. */
function drive(shape: Polyline, id: string, step = 5, speed = 5): { s: number; position: CardPosition }[] {
  const guide = new LandmarkGuide(shape, manifest);
  const out: { s: number; position: CardPosition }[] = [];
  for (let s = 0; s <= shape.length; s += step) {
    const card = guide.update(s, s / speed).find((c) => c.landmarkId === id);
    if (card) out.push({ s, position: card.position });
  }
  return out;
}

/** A manifest with one landmark. */
const only = (landmark: LandmarkManifest["landmarks"][number]): LandmarkManifest => ({ ...manifest, landmarks: [landmark] });

/** A straight route through `origin` heading `bearingDeg`, 2 km each way. */
function straight(origin: LatLon, bearingDeg: number): Polyline {
  const base = new Polyline([origin, { lat: origin.lat + 0.001, lon: origin.lon }]);
  const [ox, oy] = base.toLocal(origin);
  const dx = Math.sin((bearingDeg * Math.PI) / 180);
  const dy = Math.cos((bearingDeg * Math.PI) / 180);
  return new Polyline([base.fromLocal(ox - 2000 * dx, oy - 2000 * dy), base.fromLocal(ox + 2000 * dx, oy + 2000 * dy)]);
}

describe("the landmark manifest", () => {
  it("seeds the two M6 landmarks from OpenStreetMap", () => {
    const wheel = manifest.landmarks.find((l) => l.id === WHEEL);
    const story = manifest.landmarks.find((l) => l.id === STORY);
    expect(wheel).toMatchObject({ kind: "point", osm: { type: "node", id: 2512789117 }, position: { lat: -27.4753229, lon: 153.0208953 } });
    expect(story).toMatchObject({ kind: "line", osm: { type: "way", id: 507264554 } });
    expect(story?.kind === "line" && story.span).toHaveLength(2);
  });

  it("refuses a manifest the guide could not use", () => {
    expect(() => parseManifest({ format: "nope", landmarks: [] })).toThrow();
    const base = { id: "x", name: "X", description: "d", osm: { type: "node", id: 1 }, models: [] };
    expect(() => parseManifest({ format: "brispulse-landmarks/1", attribution: "", landmarks: [{ ...base, kind: "point" }] })).toThrow();
    expect(() => parseManifest({ format: "brispulse-landmarks/1", attribution: "", landmarks: [{ ...base, kind: "line", span: [{ lat: 0, lon: 0 }] }] })).toThrow();
    expect(() =>
      parseManifest({ format: "brispulse-landmarks/1", attribution: "", landmarks: [{ ...base, kind: "point", position: { lat: 0, lon: 0 } }, { ...base, kind: "point", position: { lat: 0, lon: 0 } }] }),
    ).toThrow();
  });
});

describe("landmark models in the manifest (§3.5)", () => {
  it("places the Wheel at its OSM node, turned to face the river, with its pavilion beside it", () => {
    const wheel = manifest.landmarks.find((l) => l.id === WHEEL);
    expect(wheel?.models.map((m) => m.id)).toEqual(["wheel", "wheel-pavilion"]);
    const [model, pavilion] = wheel!.models;
    expect(model).toMatchObject({ file: "wheel-of-brisbane.glb", anchor: { lat: -27.4753229, lon: 153.0208953 }, scale: 1 });
    expect(model!.rotation).toBeCloseTo(233.1); // face (+Z) at about 53°, as placed in spike S3
    expect(pavilion).toMatchObject({ file: "wheel-pavilion.glb", anchor: { lat: -27.4752704, lon: 153.0208902 }, rotation: 0 });
    // Every model covers its footprints: no IDs are hidden (§3.4, spike S5).
    expect(wheel!.models.every((m) => m.hideFootprints.length === 0)).toBe(true);
  });

  it("places Story Bridge's model at the middle of its OSM span, along the roadway", () => {
    const story = manifest.landmarks.find((l) => l.id === STORY);
    if (story?.kind !== "line") throw new Error("Story Bridge must be a line landmark");
    const [a, b] = story.span;
    const [model] = story.models;
    expect(story.models).toHaveLength(1);
    expect(model?.file).toBe("story-bridge.glb");
    expect(model!.anchor.lat).toBeCloseTo((a.lat + b.lat) / 2, 6);
    expect(model!.anchor.lon).toBeCloseTo((a.lon + b.lon) / 2, 6);
    // The model's north (-Z) follows the bridge's centre line: the middles of the deck
    // outline's two ends (OSM way 507264554). The span's two points are opposite corners of
    // that 27 m wide outline, so the span itself runs 3.5° askew of the bridge.
    const bearingOf = (from: LatLon, to: LatLon) => {
      const line = new Polyline([from, to]);
      const [dx, dy] = line.tangentAt(line.length / 2);
      return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    };
    const centreLine = bearingOf({ lat: -27.465704, lon: 153.0357975 }, { lat: -27.4617083, lon: 153.035693 });
    expect(Math.abs(model!.rotation - centreLine)).toBeLessThan(0.1);
    expect((bearingOf(a, b) - model!.rotation + 360) % 360).toBeCloseTo(3.5, 1);
  });

  it("refuses a model without a .glb file or an anchor", () => {
    const base = { id: "x", name: "X", description: "d", osm: { type: "node", id: 1 }, kind: "point", position: { lat: 0, lon: 0 } };
    const model = { id: "m", file: "m.glb", anchor: { lat: 0, lon: 0 }, elevation: 0, rotation: 0, scale: 1, hideFootprints: [] };
    const parse = (models: unknown) => parseManifest({ format: "brispulse-landmarks/1", attribution: "", landmarks: [{ ...base, models }] });
    expect(parse([model]).landmarks[0]?.models).toHaveLength(1);
    expect(() => parse(null)).toThrow();
    expect(() => parse([{ ...model, file: "../m.glb" }])).toThrow();
    expect(() => parse([{ ...model, anchor: undefined }])).toThrow();
    expect(() => parse([{ ...model, scale: 0 }])).toThrow();
    expect(() => parse([{ ...model, placeholderBox: { eastWest: 1 } }])).toThrow();
  });
});

describe("relative bearing and side", () => {
  it("measures clockwise from the direction of travel; the cross product picks the side", () => {
    const north: [number, number] = [0, 1];
    expect(relativeBearing(north, [1, 0])).toBeCloseTo(90);
    expect(sideOf(north, [1, 0])).toBe("right");
    expect(sideOf(north, [-1, 0])).toBe("left");
    expect(sideOf(north, [0.2, 1])).toBeNull(); // about 11°: ahead
    expect(sideOf(north, [0.2, -1])).toBeNull(); // about 169°: behind
  });
});

describe("the Wheel of Brisbane (point rule)", () => {
  it("is on the right downstream (citycat-1, toward Northshore Hamilton)", () => {
    const cards = drive(shapeOf(loadReplay("citycat-1.json")), WHEEL);
    expect(cards.length).toBeGreaterThan(10);
    expect(new Set(cards.map((c) => c.position))).toEqual(new Set(["right"]));
  });

  it("is on the left upstream (F1 39405864, toward UQ St Lucia)", () => {
    const cards = drive(shapeOf(loadFixture("F1_39405864")), WHEEL);
    expect(cards.length).toBeGreaterThan(10);
    expect(new Set(cards.map((c) => c.position))).toEqual(new Set(["left"]));
  });

  it("shows only within 400 m", () => {
    const wheel = manifest.landmarks.find((l) => l.id === WHEEL);
    if (wheel?.kind !== "point") throw new Error("fixture");
    // A route passing 450 m east of the Wheel, heading north.
    const base = new Polyline([wheel.position, { lat: wheel.position.lat + 0.01, lon: wheel.position.lon }]);
    const [x, y] = base.toLocal(wheel.position);
    const far = straight(base.fromLocal(x + 450, y), 0);
    expect(drive(far, WHEEL)).toEqual([]);
    const near = straight(base.fromLocal(x + 350, y), 0);
    expect(new Set(drive(near, WHEEL).map((c) => c.position))).toEqual(new Set(["left"]));
  });
});

describe("Story Bridge (span rule)", () => {
  const story = manifest.landmarks.find((l) => l.id === STORY);
  if (story?.kind !== "line") throw new Error("fixture");
  const [a, b] = story.span;
  const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };

  it("a route crossing the span at right angles: ahead at s_cross − 200 m, overhead within ±60 m, nothing at s_cross + 100 m", () => {
    // The span runs roughly north-south, so an east-west route crosses it squarely.
    const route = straight(mid, 90);
    const guide = new LandmarkGuide(route, only(story));
    const [sCross] = guide.crossingsOf(STORY);
    expect(sCross).toBeCloseTo(2000, -1);
    const at = (s: number, t: number) => guide.update(s, t)[0]?.position ?? null;
    const c = sCross as number;
    expect(at(c - 450, 0)).toBeNull();
    expect(at(c - 200, 1)).toBe("ahead");
    expect(at(c - 61, 2)).toBe("ahead");
    expect(at(c - 59.9, 3)).toBe("overhead");
    expect(at(c, 4)).toBe("overhead");
    expect(at(c + 59.9, 5)).toBe("overhead");
    expect(at(c + 61, 6)).toBeNull();
    expect(at(c + 100, 7)).toBeNull();
  });

  it("a route parallel to the span never shows it overhead", () => {
    const span = new Polyline([a, b]);
    const [ax, ay] = span.toLocal(a);
    const [bx, by] = span.toLocal(b);
    const len = Math.hypot(bx - ax, by - ay);
    // 40 m to the east of the span, running alongside it.
    const nx = (by - ay) / len;
    const ny = -(bx - ax) / len;
    const route = new Polyline([span.fromLocal(ax + 40 * nx - (bx - ax), ay + 40 * ny - (by - ay)), span.fromLocal(bx + 40 * nx + (bx - ax), by + 40 * ny + (by - ay))]);
    const guide = new LandmarkGuide(route, only(story));
    expect(guide.crossingsOf(STORY)).toEqual([]);
    const positions = new Set(drive(route, STORY).map((c) => c.position));
    expect(positions.has("overhead")).toBe(false);
    expect(positions.has("ahead")).toBe(false);
  });

  it("downstream (citycat-1): ahead, then overhead, then gone", () => {
    const sequence: CardPosition[] = [];
    for (const c of drive(shapeOf(loadReplay("citycat-1.json")), STORY, 2)) {
      if (sequence.at(-1) !== c.position) sequence.push(c.position);
    }
    expect(sequence).toEqual(["ahead", "overhead"]);
  });
});

describe("the side lock (8 s)", () => {
  const north: [number, number] = [0, 1];
  /** The direction to a landmark at relative bearing `deg` while heading north. */
  const toward = (deg: number): [number, number] => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];

  /** Feeds the side each relative bearing gives, every half second, through one lock. */
  function run(bearings: number[], dt = 0.5) {
    const lock = new SideLock();
    return bearings.map((deg, i) => lock.update(sideOf(north, toward(deg)), i * dt));
  }

  it("does not flip or flicker within 8 s on a bend where the bearing jitters around 30°", () => {
    // 32° (right) and 28° (ahead: no side) alternating every half second for 8 s.
    const bearings = Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? 32 : 28));
    expect(bearings.map((d) => sideOf(north, toward(d)))).toContain(null);
    expect(run(bearings)).toEqual(Array(16).fill("right"));
  });

  it("keeps its side for 8 s when a bend swings the landmark across behind", () => {
    // 140° (right), then 220° (left): still right until 8 s after it appeared.
    const out = run([140, ...Array.from({ length: 16 }, () => 220)]);
    expect(out.slice(0, 16)).toEqual(Array(16).fill("right"));
    expect(out[16]).toBe("left");
  });

  it("disappears 8 s after the landmark stops qualifying", () => {
    const out = run([90, ...Array.from({ length: 20 }, () => 10)]);
    expect(out.slice(0, 16)).toEqual(Array(16).fill("right"));
    expect(out[16]).toBeNull();
  });

  it("works the same inside the guide on a real bend", () => {
    // Downstream past the Wheel at 5 m/s, with the position jittering ±15 m every frame.
    const shape = shapeOf(loadReplay("citycat-1.json"));
    const guide = new LandmarkGuide(shape, manifest);
    const sides = new Set<string>();
    for (let k = 0; k < 4000; k++) {
      const s = k * 2.5 + (k % 2 === 0 ? 15 : -15);
      const card = guide.update(s, k * 0.5).find((c) => c.landmarkId === WHEEL);
      if (card) sides.add(card.position);
    }
    expect([...sides]).toEqual(["right"]);
  });
});

describe("the guide on a replayed ride", () => {
  it("citycat-1 through the replay pipeline: the Wheel on the right, then Story Bridge ahead → overhead for about 20 s", () => {
    const rec = loadReplay("citycat-1.json");
    const shape = shapeOf(rec);
    const est = new Estimator(shape, "ferry");
    const guide = new LandmarkGuide(shape, manifest);
    const snaps = recordingSnapshots(rec);
    const seen: Record<string, Set<CardPosition>> = { [WHEEL]: new Set(), [STORY]: new Set() };
    let overheadSeconds = 0;
    let i = 0;
    const start = snaps[0]?.receivedAt ?? 0;
    const end = snaps.at(-1)?.receivedAt ?? 0;
    for (let t = start; t <= end; t += 1) {
      while (i < snaps.length && (snaps[i]?.receivedAt ?? Infinity) <= t) est.ingest(snaps[i++] as (typeof snaps)[number]);
      const s = est.displayed(t);
      if (s === null) continue;
      for (const card of guide.update(s, t)) {
        seen[card.landmarkId]?.add(card.position);
        if (card.landmarkId === STORY && card.position === "overhead") overheadSeconds++;
      }
    }
    expect([...(seen[WHEEL] ?? [])]).toEqual(["right"]);
    expect(seen[STORY]).toEqual(new Set(["ahead", "overhead"]));
    // S2 measured 19-27 s "overhead" from the reports; the estimate gives a similar span.
    expect(overheadSeconds).toBeGreaterThanOrEqual(12);
    expect(overheadSeconds).toBeLessThanOrEqual(45);
  });
});

describe("a card is a heads-up: it goes once its landmark is on screen (HeadsUp)", () => {
  const wheel: GuideCard = { landmarkId: "wheel", name: "Wheel", description: "", position: "right", label: "Wheel · on your right" };
  const bridge: GuideCard = { landmarkId: "bridge", name: "Bridge", description: "", position: "ahead", label: "Bridge · ahead" };
  const ids = (cards: GuideCard[]) => cards.map((c) => c.landmarkId);

  it("shows a card for the minimum time even with its landmark already on screen", () => {
    const h = new HeadsUp();
    expect(ids(h.update([wheel], 0, () => true))).toEqual(["wheel"]);
    expect(ids(h.update([wheel], HEADS_UP.minShownS - 0.01, () => true))).toEqual(["wheel"]);
    expect(ids(h.update([wheel], HEADS_UP.minShownS, () => true))).toEqual([]);
  });

  it("keeps a card up while its landmark is off screen, then lets it go", () => {
    const h = new HeadsUp();
    for (let t = 0; t <= 20; t++) expect(ids(h.update([wheel], t, () => false))).toEqual(["wheel"]);
    expect(ids(h.update([wheel], 21, () => true))).toEqual([]);
  });

  it("stays gone for the rest of that card, even if the landmark leaves the picture", () => {
    const h = new HeadsUp();
    h.update([wheel], 0, () => true);
    h.update([wheel], 5, () => true);
    expect(ids(h.update([wheel], 6, () => false))).toEqual([]);
    expect(ids(h.update([wheel], 30, () => false))).toEqual([]);
  });

  it("starts again when the guide shows the card anew, and treats each landmark apart", () => {
    const h = new HeadsUp();
    h.update([wheel, bridge], 0, (c) => c.landmarkId === "wheel");
    expect(ids(h.update([wheel, bridge], 4, (c) => c.landmarkId === "wheel"))).toEqual(["bridge"]);
    expect(ids(h.update([bridge], 5, () => false))).toEqual(["bridge"]); // the guide dropped the Wheel
    expect(ids(h.update([wheel, bridge], 6, () => true))).toEqual(["wheel"]); // a new Wheel card; the bridge's time is up
  });
});
