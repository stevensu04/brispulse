// The three.js coordinate frame (design plan §3.7): local metres around one origin, the
// centre of the MVP zone, so every model's numbers stay small enough for 32-bit floats.
// x is east, y is up, z is south, the frame MapLibre's three.js example and spike S3 use.
//
// The conversions follow MapLibre's own web-mercator maths (MercatorCoordinate), so a
// point placed here lands exactly where MapLibre draws the same longitude/latitude.
// One scale (metres to mercator units at the origin) is used for the whole frame: at
// Brisbane's latitude the true scale drifts by about 0.01 % across the 3 km zone, far
// below what a low-poly city can show. Models are never scaled by hand for mercator.

import type { LatLon } from "../geo";

/** (153.0275, -27.4725): the centre of the MVP zone. */
export const ORIGIN: Readonly<LatLon> = { lat: -27.4725, lon: 153.0275 };

/** MapLibre's earth radius, metres. */
const EARTH_RADIUS_M = 6_371_008.8;
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;
const DEG = Math.PI / 180;

export function mercatorX(lon: number): number {
  return (180 + lon) / 360;
}

export function mercatorY(lat: number): number {
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * DEG) / 2))) / 360;
}

function lonFromMercatorX(x: number): number {
  return x * 360 - 180;
}

function latFromMercatorY(y: number): number {
  const y2 = 180 - y * 360;
  return (360 / Math.PI) * Math.atan(Math.exp(y2 * DEG)) - 90;
}

/** One metre at latitude `lat`, in mercator units (MapLibre's meterInMercatorCoordinateUnits). */
export function metreInMercator(lat: number): number {
  return 1 / EARTH_CIRCUMFERENCE_M / Math.cos(lat * DEG);
}

const ORIGIN_X = mercatorX(ORIGIN.lon);
const ORIGIN_Y = mercatorY(ORIGIN.lat);
export const METRE = metreInMercator(ORIGIN.lat);

/** A point in the local frame, metres: x east, z south (y, up, is a model's own height). */
export interface LocalPoint {
  x: number;
  z: number;
}

export function toLocal(p: LatLon): LocalPoint {
  return { x: (mercatorX(p.lon) - ORIGIN_X) / METRE, z: (mercatorY(p.lat) - ORIGIN_Y) / METRE };
}

export function fromLocal({ x, z }: LocalPoint): LatLon {
  return { lon: lonFromMercatorX(ORIGIN_X + x * METRE), lat: latFromMercatorY(ORIGIN_Y + z * METRE) };
}

/** Compass bearing from local point a to b, degrees clockwise from north, in [0, 360). */
export function localBearing(a: LocalPoint, b: LocalPoint): number {
  return ((Math.atan2(b.x - a.x, -(b.z - a.z)) / DEG) % 360 + 360) % 360;
}

/**
 * The rotation about +y (radians, three.js convention) that turns a model's north,
 * glTF -Z, to face compass bearing `deg`. Bearings run clockwise seen from above, and a
 * positive rotation about +y runs anticlockwise, hence the sign.
 */
export function rotationYForBearing(deg: number): number {
  return -deg * DEG;
}

/**
 * The one matrix from local metres to MapLibre's mercator units (column-major, as
 * three.js `Matrix4.fromArray` and WebGL expect):
 * translate(origin) · scale(m, -m, m) · rotateX(90°), so local (x, y, z) maps to mercator
 * (ox + m·x, oy + m·z, m·y). Multiplied by MapLibre's projection matrix each frame in
 * 64-bit JavaScript numbers, so the large mercator offsets never reach a 32-bit float.
 */
export function localToMercatorMatrix(): number[] {
  const m = METRE;
  // prettier-ignore
  return [
    m, 0, 0, 0,   // column 0: local x -> mercator x
    0, 0, m, 0,   // column 1: local y (up) -> mercator z (up)
    0, m, 0, 0,   // column 2: local z (south) -> mercator y (south)
    ORIGIN_X, ORIGIN_Y, 0, 1,
  ];
}
