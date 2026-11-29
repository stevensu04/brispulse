// @vitest-environment node
// The local-metre frame (design plan §3.7) and the one matrix to MapLibre's mercator units.
import { MercatorCoordinate } from "maplibre-gl";
import { Euler, Matrix4, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { haversine } from "../geo";
import {
  fromLocal,
  localBearing,
  localToMercatorMatrix,
  METRE,
  mercatorX,
  mercatorY,
  ORIGIN,
  rotationYForBearing,
  toLocal,
} from "./localFrame";

const WHEEL = { lat: -27.4753229, lon: 153.0208953 }; // OSM node 2512789117
const STORY_NORTH = { lat: -27.4617055, lon: 153.0358297 };

describe("local metres around (153.0275, -27.4725)", () => {
  it("puts the origin at zero, east at +x and north at -z", () => {
    expect(toLocal(ORIGIN)).toEqual({ x: 0, z: 0 });
    const east = toLocal({ lat: ORIGIN.lat, lon: ORIGIN.lon + 0.001 });
    const north = toLocal({ lat: ORIGIN.lat + 0.001, lon: ORIGIN.lon });
    expect(east.x).toBeGreaterThan(98);
    expect(Math.abs(east.z)).toBeLessThan(1e-9);
    expect(north.z).toBeLessThan(-110);
    expect(Math.abs(north.x)).toBeLessThan(1e-9);
  });

  it("measures true metres across the zone (within 0.1 %)", () => {
    for (const p of [WHEEL, STORY_NORTH]) {
      const l = toLocal(p);
      expect(Math.hypot(l.x, l.z) / haversine(ORIGIN, p)).toBeCloseTo(1, 3);
    }
    // The Wheel stands about 652 m west and 314 m south of the origin.
    const w = toLocal(WHEEL);
    expect(w.x).toBeCloseTo(-651.6, 0);
    expect(w.z).toBeCloseTo(313.9, 0);
  });

  it("goes back to the same longitude and latitude", () => {
    for (const p of [WHEEL, STORY_NORTH, ORIGIN]) {
      const q = fromLocal(toLocal(p));
      expect(q.lat).toBeCloseTo(p.lat, 10);
      expect(q.lon).toBeCloseTo(p.lon, 10);
    }
  });

  it("agrees with MapLibre's own mercator conversion", () => {
    const mc = MercatorCoordinate.fromLngLat([WHEEL.lon, WHEEL.lat], 0);
    expect(mercatorX(WHEEL.lon)).toBeCloseTo(mc.x, 14);
    expect(mercatorY(WHEEL.lat)).toBeCloseTo(mc.y, 14);
    const origin = MercatorCoordinate.fromLngLat([ORIGIN.lon, ORIGIN.lat], 0);
    expect(METRE).toBeCloseTo(origin.meterInMercatorCoordinateUnits(), 18);
  });

  it("measures bearings clockwise from north", () => {
    const o = { x: 0, z: 0 };
    expect(localBearing(o, { x: 0, z: -1 })).toBeCloseTo(0);
    expect(localBearing(o, { x: 1, z: 0 })).toBeCloseTo(90);
    expect(localBearing(o, { x: 0, z: 1 })).toBeCloseTo(180);
    expect(localBearing(o, { x: -1, z: 0 })).toBeCloseTo(270);
  });
});

describe("the matrix from local metres to mercator", () => {
  const matrix = new Matrix4().fromArray(localToMercatorMatrix());

  it("lands a model's anchor where MapLibre draws the same place", () => {
    const l = toLocal(WHEEL);
    const merc = new Vector3(l.x, 0, l.z).applyMatrix4(matrix);
    const mc = MercatorCoordinate.fromLngLat([WHEEL.lon, WHEEL.lat], 0);
    // 1e-9 mercator units is about 4 cm on the ground.
    expect(merc.x).toBeCloseTo(mc.x, 9);
    expect(merc.y).toBeCloseTo(mc.y, 9);
    expect(merc.z).toBe(0);
  });

  it("turns height (local +y) into MapLibre's altitude", () => {
    const top = new Vector3(0, 60, 0).applyMatrix4(matrix);
    const mc = MercatorCoordinate.fromLngLat([ORIGIN.lon, ORIGIN.lat], 60);
    expect(top.z).toBeCloseTo(mc.z, 12);
    expect(top.x).toBeCloseTo(mc.x, 12);
  });

  it("is a rotation plus one uniform scale (models are never stretched by hand)", () => {
    const m = matrix.elements;
    const columns = [0, 4, 8].map((i) => Math.hypot(m[i] as number, m[i + 1] as number, m[i + 2] as number));
    for (const c of columns) expect(c).toBeCloseTo(METRE, 15);
  });
});

describe("model rotation from a compass bearing", () => {
  const facing = (deg: number, local: Vector3) => {
    const v = local.clone().applyEuler(new Euler(0, rotationYForBearing(deg), 0));
    return localBearing({ x: 0, z: 0 }, { x: v.x, z: v.z });
  };

  it("turns the model's north (glTF -Z) to the bearing", () => {
    for (const deg of [0, 45, 90, 180, 270, 330]) expect(facing(deg, new Vector3(0, 0, -1))).toBeCloseTo(deg % 360, 6);
  });

  it("keeps the pavilion axis-aligned: +X east, north up the map", () => {
    expect(facing(0, new Vector3(1, 0, 0))).toBeCloseTo(90);
  });

  it("faces the Wheel of Brisbane towards the river, about 53° (spike S3)", () => {
    // The Wheel's face is its +Z; the manifest turns its north (-Z) to 233.1°.
    expect(facing(233.1, new Vector3(0, 0, 1))).toBeCloseTo(53.1, 6);
  });
});
