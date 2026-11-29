// Geometry for the S2 estimator: a route shape as a polyline in local metres, with the
// distance along it (`s`). TransLink's shapes carry no `shape_dist_traveled`, so `s` is
// measured here from the points themselves.

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Projection {
  /** Distance along the shape, metres. */
  s: number;
  /** Distance from the point to the shape, metres. */
  offset: number;
}

const EARTH_RADIUS_M = 6_371_008.8;
const DEG = Math.PI / 180;

/** Great-circle distance in metres. */
export function haversine(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG;
  const dLon = (b.lon - a.lon) * DEG;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A route shape in local east/north metres around its first point. An equirectangular
 * projection is accurate to about 0.1% over a 30 km route, far below GPS noise.
 */
export class Polyline {
  readonly length: number;
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  /** Cumulative distance at each point. */
  private readonly cum: Float64Array;
  private readonly lat0: number;
  private readonly lon0: number;
  private readonly cosLat0: number;

  constructor(points: readonly LatLon[]) {
    if (points.length < 2) throw new Error("a shape needs at least two points");
    this.lat0 = points[0].lat;
    this.lon0 = points[0].lon;
    this.cosLat0 = Math.cos(this.lat0 * DEG);
    const n = points.length;
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.cum = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const [x, y] = this.toLocal(points[i]);
      this.xs[i] = x;
      this.ys[i] = y;
      if (i > 0) this.cum[i] = this.cum[i - 1] + Math.hypot(x - this.xs[i - 1], y - this.ys[i - 1]);
    }
    this.length = this.cum[n - 1];
  }

  toLocal(p: LatLon): [number, number] {
    return [
      EARTH_RADIUS_M * this.cosLat0 * (p.lon - this.lon0) * DEG,
      EARTH_RADIUS_M * (p.lat - this.lat0) * DEG,
    ];
  }

  fromLocal(x: number, y: number): LatLon {
    return {
      lat: this.lat0 + y / EARTH_RADIUS_M / DEG,
      lon: this.lon0 + x / (EARTH_RADIUS_M * this.cosLat0) / DEG,
    };
  }

  /** The point at distance `s` along the shape (clamped to its ends). */
  pointAt(s: number): LatLon {
    const [x, y] = this.localAt(s);
    return this.fromLocal(x, y);
  }

  localAt(s: number): [number, number] {
    const clamped = Math.min(Math.max(s, 0), this.length);
    const i = this.segmentAt(clamped);
    const segLen = this.cum[i + 1] - this.cum[i];
    const f = segLen > 0 ? (clamped - this.cum[i]) / segLen : 0;
    return [
      this.xs[i] + f * (this.xs[i + 1] - this.xs[i]),
      this.ys[i] + f * (this.ys[i + 1] - this.ys[i]),
    ];
  }

  /** Unit direction of travel at `s`, as [east, north]. */
  tangentAt(s: number): [number, number] {
    const i = this.segmentAt(Math.min(Math.max(s, 0), this.length));
    const dx = this.xs[i + 1] - this.xs[i];
    const dy = this.ys[i + 1] - this.ys[i];
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  }

  /**
   * The nearest point of the shape to `p` whose distance along the shape lies in
   * [sMin, sMax]. Used both for "at or ahead of the current s" and for the backward
   * search that detects a reset.
   */
  project(p: LatLon, sMin = 0, sMax = this.length): Projection {
    const lo = Math.max(0, Math.min(sMin, this.length));
    const hi = Math.max(lo, Math.min(sMax, this.length));
    const [px, py] = this.toLocal(p);
    let best: Projection = { s: lo, offset: Infinity };
    const first = this.segmentAt(lo);
    const last = this.segmentAt(hi);
    for (let i = first; i <= last; i++) {
      const ax = this.xs[i];
      const ay = this.ys[i];
      const dx = this.xs[i + 1] - ax;
      const dy = this.ys[i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      let f = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      f = Math.min(1, Math.max(0, f));
      let s = this.cum[i] + f * Math.sqrt(len2);
      // Keep the answer inside the requested range.
      s = Math.min(hi, Math.max(lo, s));
      const [qx, qy] = this.localAt(s);
      const offset = Math.hypot(px - qx, py - qy);
      if (offset < best.offset) best = { s, offset };
    }
    return best;
  }

  /**
   * Distances along the shape where it crosses the segment a-b (for a bridge `span`).
   */
  crossings(a: LatLon, b: LatLon): number[] {
    const [ax, ay] = this.toLocal(a);
    const [bx, by] = this.toLocal(b);
    const out: number[] = [];
    for (let i = 0; i + 1 < this.xs.length; i++) {
      const px = this.xs[i];
      const py = this.ys[i];
      const rx = this.xs[i + 1] - px;
      const ry = this.ys[i + 1] - py;
      const sx = bx - ax;
      const sy = by - ay;
      const denom = rx * sy - ry * sx;
      if (denom === 0) continue;
      const t = ((ax - px) * sy - (ay - py) * sx) / denom;
      const u = ((ax - px) * ry - (ay - py) * rx) / denom;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        out.push(this.cum[i] + t * (this.cum[i + 1] - this.cum[i]));
      }
    }
    return out;
  }

  /** Index of the segment holding distance `s` (binary search over `cum`). */
  private segmentAt(s: number): number {
    let lo = 0;
    let hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}
