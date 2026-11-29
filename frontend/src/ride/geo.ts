// Geometry for Ride Mode: a route shape as a polyline in local metres, with the
// distance along it (`s`). TransLink's shapes carry no `shape_dist_traveled`, so `s` is
// measured here from the points themselves (design plan §3.3). Built from spike S2.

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

/** Compass bearing of an [east, north] vector, degrees clockwise from north, in [0, 360). */
export function bearingOf([east, north]: readonly [number, number]): number {
  const deg = Math.atan2(east, north) / DEG;
  return (deg + 360) % 360;
}

/**
 * A route shape in local east/north metres around its first point. An equirectangular
 * projection is accurate to about 0.1 % over a 30 km route, far below GPS noise.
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
    const first = points[0] as LatLon;
    this.lat0 = first.lat;
    this.lon0 = first.lon;
    this.cosLat0 = Math.cos(this.lat0 * DEG);
    const n = points.length;
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.cum = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const [x, y] = this.toLocal(points[i] as LatLon);
      this.xs[i] = x;
      this.ys[i] = y;
      if (i > 0) {
        const step = Math.hypot(x - this.at(this.xs, i - 1), y - this.at(this.ys, i - 1));
        this.cum[i] = this.at(this.cum, i - 1) + step;
      }
    }
    this.length = this.at(this.cum, n - 1);
  }

  toLocal(p: LatLon): [number, number] {
    return [EARTH_RADIUS_M * this.cosLat0 * (p.lon - this.lon0) * DEG, EARTH_RADIUS_M * (p.lat - this.lat0) * DEG];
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
    const clamped = this.clamp(s);
    const i = this.segmentAt(clamped);
    const c0 = this.at(this.cum, i);
    const segLen = this.at(this.cum, i + 1) - c0;
    const f = segLen > 0 ? (clamped - c0) / segLen : 0;
    const x0 = this.at(this.xs, i);
    const y0 = this.at(this.ys, i);
    return [x0 + f * (this.at(this.xs, i + 1) - x0), y0 + f * (this.at(this.ys, i + 1) - y0)];
  }

  /** Unit direction of travel at `s`, as [east, north]. */
  tangentAt(s: number): [number, number] {
    const i = this.segmentAt(this.clamp(s));
    const dx = this.at(this.xs, i + 1) - this.at(this.xs, i);
    const dy = this.at(this.ys, i + 1) - this.at(this.ys, i);
    const len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  }

  /**
   * The nearest point of the shape to `p` whose distance along the shape lies in
   * [sMin, sMax]. Used both for "at or ahead of the previous report" and for the
   * backward search that detects a reset.
   */
  project(p: LatLon, sMin = 0, sMax = this.length): Projection {
    const lo = this.clamp(sMin);
    const hi = Math.max(lo, this.clamp(sMax));
    const [px, py] = this.toLocal(p);
    let best: Projection = { s: lo, offset: Infinity };
    const first = this.segmentAt(lo);
    const last = this.segmentAt(hi);
    for (let i = first; i <= last; i++) {
      const ax = this.at(this.xs, i);
      const ay = this.at(this.ys, i);
      const dx = this.at(this.xs, i + 1) - ax;
      const dy = this.at(this.ys, i + 1) - ay;
      const len2 = dx * dx + dy * dy;
      let f = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      f = Math.min(1, Math.max(0, f));
      // Keep the answer inside the requested range.
      const s = Math.min(hi, Math.max(lo, this.at(this.cum, i) + f * Math.sqrt(len2)));
      const [qx, qy] = this.localAt(s);
      const offset = Math.hypot(px - qx, py - qy);
      if (offset < best.offset) best = { s, offset };
    }
    return best;
  }

  /** Distances along the shape where it crosses the segment a-b (a bridge's `span`). */
  crossings(a: LatLon, b: LatLon): number[] {
    const [ax, ay] = this.toLocal(a);
    const [bx, by] = this.toLocal(b);
    const sx = bx - ax;
    const sy = by - ay;
    const out: number[] = [];
    for (let i = 0; i + 1 < this.xs.length; i++) {
      const px = this.at(this.xs, i);
      const py = this.at(this.ys, i);
      const rx = this.at(this.xs, i + 1) - px;
      const ry = this.at(this.ys, i + 1) - py;
      const denom = rx * sy - ry * sx;
      if (denom === 0) continue;
      const t = ((ax - px) * sy - (ay - py) * sx) / denom;
      const u = ((ax - px) * ry - (ay - py) * rx) / denom;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        const c0 = this.at(this.cum, i);
        out.push(c0 + t * (this.at(this.cum, i + 1) - c0));
      }
    }
    return out;
  }

  /**
   * The point of the segment a-b nearest to the shape. Used when a route never crosses
   * a bridge's span: that point then stands in as a point landmark (§4.7).
   */
  nearestPointOfSegment(a: LatLon, b: LatLon): LatLon {
    const [ax, ay] = this.toLocal(a);
    const [bx, by] = this.toLocal(b);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = { d: Infinity, f: 0 };
    const consider = (f: number) => {
      const p = this.fromLocal(ax + f * dx, ay + f * dy);
      const d = this.project(p).offset;
      if (d < best.d) best = { d, f };
    };
    consider(0);
    consider(1);
    // The nearest pair of points is at an end of the segment or at a shape vertex
    // projected onto the segment.
    for (let i = 0; i < this.xs.length; i++) {
      if (len2 === 0) break;
      const f = ((this.at(this.xs, i) - ax) * dx + (this.at(this.ys, i) - ay) * dy) / len2;
      if (f > 0 && f < 1) consider(f);
    }
    return this.fromLocal(ax + best.f * dx, ay + best.f * dy);
  }

  private clamp(s: number): number {
    return Math.min(Math.max(s, 0), this.length);
  }

  /** Typed-array read; the indices used here are always in range. */
  private at(arr: Float64Array, i: number): number {
    return arr[i] as number;
  }

  /** Index of the segment holding distance `s` (binary search over `cum`). */
  private segmentAt(s: number): number {
    let lo = 0;
    let hi = this.cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.at(this.cum, mid) <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}
