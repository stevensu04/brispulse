// The landmark manifest and the window-side guide (design plan §3.5, §4.7). The manifest
// lives in the repository's `landmarks/manifest.json`, published on GitHub Pages with
// the models (M6.3); this file defines its type and the rules that turn the vehicle's
// position into cards: left, right, ahead, overhead. The side is always computed from
// the route and the landmark, never scripted.

import { bearingOf, haversine, type LatLon, type Polyline } from "./geo";

export const MANIFEST_FORMAT = "brispulse-landmarks/1";

interface LandmarkBase {
  id: string;
  name: string;
  /** One line, shown on the card. */
  description: string;
  /** Where the position came from. */
  osm: { type: "node" | "way"; id: number };
  /** The 3D models drawn for this landmark (§3.5); empty until it is modelled. */
  models: LandmarkModel[];
}

/**
 * One model of a landmark and where it stands (§3.5). A landmark may have several: the
 * Wheel of Brisbane and the boarding pavilion that covers the footprints under it (§3.4).
 */
export interface LandmarkModel {
  id: string;
  /** The `.glb` file, relative to the manifest (both on GitHub Pages). */
  file: string;
  /** Where the model's origin (its ground anchor) stands. */
  anchor: LatLon;
  /** Ground height at the anchor, metres (0 in M6, which has no terrain). */
  elevation: number;
  /** Compass bearing the model's north (glTF -Z) faces, degrees clockwise from north. */
  rotation: number;
  /** 1 for a model made in metres. Never used to correct for web mercator (§3.7). */
  scale: number;
  /**
   * OpenFreeMap building feature IDs to hide under the model. Usually empty: only a
   * building that is a tile feature of its own can be hidden by ID, so models are made
   * to cover the footprints under them instead (§3.4, spike S5).
   */
  hideFootprints: number[];
  /**
   * Until the `.glb` exists: a box of this size (metres) is drawn in its place, centred
   * on the anchor, and the file is not requested. Remove it once the file is added.
   */
  placeholderBox?: { eastWest: number; northSouth: number; height: number };
}

/** A landmark seen from one side, such as the Wheel of Brisbane. */
export interface PointLandmark extends LandmarkBase {
  kind: "point";
  position: LatLon;
}

/** A landmark the route may pass under, such as Story Bridge: the two ends of its span. */
export interface LineLandmark extends LandmarkBase {
  kind: "line";
  span: [LatLon, LatLon];
}

export type Landmark = PointLandmark | LineLandmark;

export interface LandmarkManifest {
  format: typeof MANIFEST_FORMAT;
  attribution: string;
  landmarks: Landmark[];
}

function isLatLon(value: unknown): value is LatLon {
  const p = value as LatLon | null;
  return (
    !!p &&
    typeof p.lat === "number" &&
    typeof p.lon === "number" &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lon) <= 180
  );
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function checkModel(landmarkId: string, model: Partial<LandmarkModel>): void {
  const where = `${landmarkId}/${String(model.id)}`;
  if (typeof model.id !== "string" || typeof model.file !== "string" || !/^[\w.-]+\.glb$/.test(model.file)) {
    throw new Error(`${where}: a model needs an id and a .glb file name`);
  }
  if (!isLatLon(model.anchor)) throw new Error(`${where}: a model needs an anchor`);
  if (!isNumber(model.elevation) || !isNumber(model.rotation) || !isNumber(model.scale) || model.scale <= 0) {
    throw new Error(`${where}: elevation, rotation and a positive scale are required`);
  }
  if (!Array.isArray(model.hideFootprints) || !model.hideFootprints.every(isNumber)) {
    throw new Error(`${where}: hideFootprints must be a list of feature IDs`);
  }
  const box = model.placeholderBox;
  if (box !== undefined && !(isNumber(box.eastWest) && isNumber(box.northSouth) && isNumber(box.height))) {
    throw new Error(`${where}: placeholderBox needs eastWest, northSouth and height`);
  }
}

/** Checks a manifest read from JSON; throws on anything the guide could not use. */
export function parseManifest(json: unknown): LandmarkManifest {
  const m = json as Partial<LandmarkManifest> | null;
  if (!m || m.format !== MANIFEST_FORMAT || !Array.isArray(m.landmarks)) {
    throw new Error(`not a ${MANIFEST_FORMAT} manifest`);
  }
  const ids = new Set<string>();
  for (const lm of m.landmarks as Partial<Landmark>[]) {
    if (typeof lm.id !== "string" || ids.has(lm.id)) throw new Error(`landmark id missing or repeated: ${String(lm.id)}`);
    ids.add(lm.id);
    if (typeof lm.name !== "string" || typeof lm.description !== "string") throw new Error(`${lm.id}: name and description are required`);
    if (lm.kind === "point" && !isLatLon(lm.position)) throw new Error(`${lm.id}: a point landmark needs a position`);
    if (lm.kind === "line" && !(Array.isArray(lm.span) && lm.span.length === 2 && lm.span.every(isLatLon))) {
      throw new Error(`${lm.id}: a line landmark needs a span of two points`);
    }
    if (lm.kind !== "point" && lm.kind !== "line") throw new Error(`${lm.id}: unknown kind`);
    if (!Array.isArray(lm.models)) throw new Error(`${lm.id}: models must be a list`);
    for (const model of lm.models) checkModel(lm.id, model);
  }
  return m as LandmarkManifest;
}

/** The §4.7 numbers. */
export const GUIDE_RULES = {
  /** The direction of travel is the shape's tangent this far ahead (as the camera uses). */
  lookAheadM: 40,
  /** A point landmark shows within this distance. */
  pointRangeM: 400,
  /** Relative bearings for the right side; the left side mirrors them (210°-330°). */
  rightFromDeg: 30,
  rightToDeg: 150,
  /** A card's side stays locked this long. */
  sideLockS: 8,
  /** Under a span: |s - s_cross| within this. */
  overheadM: 60,
  /** Ahead of a span: s_cross - s up to this. */
  aheadM: 400,
} as const;

export type CardPosition = "left" | "right" | "ahead" | "overhead";

export interface GuideCard {
  landmarkId: string;
  name: string;
  /** The manifest's one-line description. */
  description: string;
  position: CardPosition;
  /** For the card's heading, e.g. "Wheel of Brisbane · on your right". */
  label: string;
}

const POSITION_TEXT: Record<CardPosition, string> = {
  left: "on your left",
  right: "on your right",
  ahead: "ahead",
  overhead: "overhead",
};

/**
 * The bearing of a landmark relative to the direction of travel, degrees clockwise in
 * [0, 360): 90 is straight out of the right-hand windows.
 */
export function relativeBearing(tangent: readonly [number, number], toLandmark: readonly [number, number]): number {
  return (bearingOf(toLandmark) - bearingOf(tangent) + 360) % 360;
}

/**
 * Which side a landmark is on, or null when it is ahead or behind. The sign of the
 * cross product (direction of travel × direction to the landmark) picks the side; the
 * relative bearing must also lie in 30°-150° (right) or 210°-330° (left).
 */
export function sideOf(tangent: readonly [number, number], toLandmark: readonly [number, number]): "left" | "right" | null {
  const cross = tangent[0] * toLandmark[1] - tangent[1] * toLandmark[0];
  const rel = relativeBearing(tangent, toLandmark);
  const { rightFromDeg: lo, rightToDeg: hi } = GUIDE_RULES;
  if (cross < 0 && rel >= lo && rel <= hi) return "right";
  if (cross > 0 && rel >= 360 - hi && rel <= 360 - lo) return "left";
  return null;
}

/**
 * A card is a heads-up, like a guide on the boat saying "coming up on your right, the
 * Wheel" (the owner's rule, 2026-12-21): once the landmark is in the picture the card
 * has done its job and would only cover it. Each card shows for at least this long, so
 * it can be read, then goes as soon as its landmark is on screen, and stays gone until
 * the guide drops the card.
 */
export const HEADS_UP = { minShownS: 3 } as const;

export class HeadsUp {
  private readonly shown = new Map<string, { since: number; done: boolean }>();

  /**
   * The cards to show now. `now` is in seconds of real time (a reader's time, whatever
   * the replay speed); `inView` says whether a card's landmark is on screen.
   */
  update(cards: readonly GuideCard[], now: number, inView: (card: GuideCard) => boolean): GuideCard[] {
    const live = new Set(cards.map((c) => c.landmarkId));
    for (const id of [...this.shown.keys()]) if (!live.has(id)) this.shown.delete(id);
    return cards.filter((card) => {
      let entry = this.shown.get(card.landmarkId);
      if (!entry) {
        entry = { since: now, done: false };
        this.shown.set(card.landmarkId, entry);
      }
      if (!entry.done && now - entry.since >= HEADS_UP.minShownS && inView(card)) entry.done = true;
      return !entry.done;
    });
  }
}

/**
 * The side lock for one point landmark (§4.7): a card keeps its side for 8 s after it
 * appears, and stays up until the landmark has not qualified on that side for 8 s, so
 * jitter on a bend neither flips nor flickers it.
 */
export class SideLock {
  private side: "left" | "right" | null = null;
  /** When the current side was locked. */
  private since = 0;
  /** The last moment the landmark qualified on that side. */
  private lastSeen = 0;

  /** `qualifies`: the side the landmark is on this frame, or null. Returns the card's side. */
  update(qualifies: "left" | "right" | null, now: number): "left" | "right" | null {
    const hold = GUIDE_RULES.sideLockS;
    if (this.side !== null && qualifies === this.side) {
      this.lastSeen = now;
    } else if (this.side !== null && qualifies !== null && now - this.since >= hold) {
      this.lock(qualifies, now);
    } else if (this.side !== null && now - this.lastSeen >= hold) {
      this.side = null;
    }
    if (this.side === null && qualifies !== null) this.lock(qualifies, now);
    return this.side;
  }

  private lock(side: "left" | "right", now: number): void {
    this.side = side;
    this.since = now;
    this.lastSeen = now;
  }
}

/** How each landmark is judged on this trip's shape, worked out once per trip. */
type Plan =
  | { landmark: Landmark; rule: "point"; position: LatLon }
  | { landmark: LineLandmark; rule: "span"; crossings: number[] };

export class LandmarkGuide {
  readonly shape: Polyline;
  private readonly plans: Plan[];
  private readonly locks = new Map<string, SideLock>();

  constructor(shape: Polyline, manifest: LandmarkManifest) {
    this.shape = shape;
    this.plans = manifest.landmarks.map((landmark): Plan => {
      if (landmark.kind === "point") return { landmark, rule: "point", position: landmark.position };
      // Once per trip: where the route crosses the span (`s_cross`).
      const crossings = shape.crossings(landmark.span[0], landmark.span[1]).sort((a, b) => a - b);
      if (crossings.length > 0) return { landmark, rule: "span", crossings };
      // A route that never crosses the span sees its nearest point as a point landmark.
      return { landmark, rule: "point", position: shape.nearestPointOfSegment(landmark.span[0], landmark.span[1]) };
    });
  }

  /** `s_cross` for each line landmark the route crosses, by landmark id. */
  crossingsOf(id: string): number[] {
    const plan = this.plans.find((p) => p.landmark.id === id);
    return plan?.rule === "span" ? plan.crossings : [];
  }

  /** The cards to show with the vehicle at `s` at time `now` (seconds; call it every frame). */
  update(s: number, now: number): GuideCard[] {
    const cards: GuideCard[] = [];
    for (const plan of this.plans) {
      const position = plan.rule === "span" ? this.spanPosition(plan.crossings, s) : this.pointPosition(plan, s, now);
      if (position) cards.push(card(plan.landmark, position));
    }
    return cards;
  }

  /** The bridge rule: plain number comparisons against `s_cross`. */
  private spanPosition(crossings: readonly number[], s: number): CardPosition | null {
    // The first crossing not yet left behind.
    const sCross = crossings.find((c) => s - c <= GUIDE_RULES.overheadM);
    if (sCross === undefined) return null;
    const d = sCross - s;
    if (Math.abs(d) <= GUIDE_RULES.overheadM) return "overhead";
    if (d > GUIDE_RULES.overheadM && d <= GUIDE_RULES.aheadM) return "ahead";
    return null;
  }

  /** The point rule: within 400 m, at a relative bearing of 30°-150° or 210°-330°. */
  private pointPosition(plan: Extract<Plan, { rule: "point" }>, s: number, now: number): CardPosition | null {
    const here = this.shape.pointAt(s);
    let side: "left" | "right" | null = null;
    if (haversine(here, plan.position) <= GUIDE_RULES.pointRangeM) {
      const tangent = this.shape.tangentAt(s + GUIDE_RULES.lookAheadM);
      const [hx, hy] = this.shape.toLocal(here);
      const [lx, ly] = this.shape.toLocal(plan.position);
      side = sideOf(tangent, [lx - hx, ly - hy]);
    }
    let lock = this.locks.get(plan.landmark.id);
    if (!lock) {
      lock = new SideLock();
      this.locks.set(plan.landmark.id, lock);
    }
    return lock.update(side, now);
  }
}

function card(landmark: Landmark, position: CardPosition): GuideCard {
  return {
    landmarkId: landmark.id,
    name: landmark.name,
    description: landmark.description,
    position,
    label: `${landmark.name} · ${POSITION_TEXT[position]}`,
  };
}
