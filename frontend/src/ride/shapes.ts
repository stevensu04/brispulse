// The route shape pack published on GitHub Pages (`shapes.json`, design plan §3.3),
// written by `python -m brispulse.tools.build_shape_pack` in M6.1.

import { type LatLon, Polyline } from "./geo";

/** `shapes.json`: every GTFS shape as a Google encoded polyline, latitude first. */
export interface ShapePack {
  /** Equals the backend's `static_version` when the pack matches the live schedule. */
  version: number;
  published_at: string | null;
  generated_at: string;
  /** Polyline precision: 5 means 1e-5 degrees, about 1 m. */
  precision: number;
  shape_count: number;
  point_count: number;
  attribution: string;
  shapes: Record<string, string>;
}

/**
 * Decodes a Google encoded polyline (latitude first, as `@mapbox/polyline` and the M6.1
 * packing script write it).
 */
export function decodePolyline(encoded: string, precision = 5): LatLon[] {
  const factor = 10 ** precision;
  const points: LatLon[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) throw new Error("truncated polyline");
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    points.push({ lat: lat / factor, lon: lon / factor });
  }
  return points;
}

/**
 * Whether the trip can be drawn snapped to its route (§3.3, version check):
 * - `ok`: the shape is in the pack and the pack's version equals the trip's `static_version`;
 * - `unverified`: the shape is in the pack, but the API sent no `static_version` to compare;
 * - `outdated`: the versions differ, so the shape may have changed: do not snap;
 * - `missing_shape`: the trip's `shape_id` is not in the pack: do not snap;
 * - `no_shape_id`: the API sent no `shape_id`;
 * - `no_pack`: the pack could not be loaded.
 * Without a shape the vehicle is shown at its reported positions and the overlay says
 * "route shapes outdated" (M6.4).
 */
export type ShapeCheck =
  | { status: "ok" | "unverified"; shape: Polyline }
  | { status: "outdated" | "missing_shape" | "no_shape_id" | "no_pack"; shape: null };

export function resolveShape(
  pack: ShapePack | null,
  shapeId: string | null,
  staticVersion: number | null,
): ShapeCheck {
  if (pack === null) return { status: "no_pack", shape: null };
  if (shapeId === null) return { status: "no_shape_id", shape: null };
  const encoded = pack.shapes[shapeId];
  if (encoded === undefined) return { status: "missing_shape", shape: null };
  if (staticVersion !== null && staticVersion !== pack.version) return { status: "outdated", shape: null };
  const points = decodePolyline(encoded, pack.precision);
  if (points.length < 2) return { status: "missing_shape", shape: null };
  return { status: staticVersion === null ? "unverified" : "ok", shape: new Polyline(points) };
}
