// The followed vehicle, built in code until the owner models vehicles in Blender
// (design plan §3.5: vehicles ≤ 2,000 triangles). Each model is one geometry with vertex
// colours, so it is one draw call. Units are metres; the origin is the waterline (or
// road) under the centre; the bow faces the model's north, -Z, like every model here.

import { BufferGeometry, Float32BufferAttribute } from "three";

type Vec3 = [number, number, number];
/** A plan-view outline, [x, z] pairs (x east/starboard, z south/stern), convex, any order. */
type Outline = [number, number][];

class Builder {
  readonly positions: number[] = [];
  readonly colors: number[] = [];

  /** A triangle, wound so its face points along `outward`. */
  tri(a: Vec3, b: Vec3, c: Vec3, outward: Vec3, color: Vec3): void {
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const flip = n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0;
    for (const p of flip ? [a, c, b] : [a, b, c]) {
      this.positions.push(...p);
      this.colors.push(...color);
    }
  }

  /** A flat-topped block: `outline` extruded from y0 to y1, its top optionally shrunk. */
  prism(outline: Outline, y0: number, y1: number, color: Vec3, topInset = 0): void {
    const ordered = sortAround(outline);
    const cx = ordered.reduce((sum, [x]) => sum + x, 0) / ordered.length;
    const cz = ordered.reduce((sum, [, z]) => sum + z, 0) / ordered.length;
    const top = ordered.map(([x, z]): Vec3 => [x + (cx - x) * topInset, y1, z + (cz - z) * topInset]);
    const bottom = ordered.map(([x, z]): Vec3 => [x, y0, z]);
    const n = ordered.length;
    for (let i = 1; i + 1 < n; i++) {
      this.tri(top[0] as Vec3, top[i] as Vec3, top[i + 1] as Vec3, [0, 1, 0], color);
      this.tri(bottom[0] as Vec3, bottom[i] as Vec3, bottom[i + 1] as Vec3, [0, -1, 0], color);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const [ax, az] = ordered[i] as [number, number];
      const [bx, bz] = ordered[j] as [number, number];
      const outward: Vec3 = [(ax + bx) / 2 - cx, 0, (az + bz) / 2 - cz];
      this.tri(bottom[i] as Vec3, bottom[j] as Vec3, top[j] as Vec3, outward, color);
      this.tri(bottom[i] as Vec3, top[j] as Vec3, top[i] as Vec3, outward, color);
    }
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals(); // non-indexed, so these are flat face normals
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

function sortAround(outline: Outline): Outline {
  const cx = outline.reduce((sum, [x]) => sum + x, 0) / outline.length;
  const cz = outline.reduce((sum, [, z]) => sum + z, 0) / outline.length;
  return [...outline].sort((a, b) => Math.atan2(a[1] - cz, a[0] - cx) - Math.atan2(b[1] - cz, b[0] - cx));
}

/** sRGB hex to the linear floats three.js expects in vertex colours. */
function rgb(hex: number): Vec3 {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [lin(((hex >> 16) & 255) / 255), lin(((hex >> 8) & 255) / 255), lin((hex & 255) / 255)];
}

const WHITE = rgb(0xf3f5f6);
const NAVY = rgb(0x1d3b63);
const BLUE = rgb(0x2b6cb0);
const GLASS = rgb(0x26313d);
const GREY = rgb(0xb8bec4);

/**
 * A CityCat in low poly: twin hulls, a deck, a two-tone cabin with a window band and a
 * wheelhouse. About 25 m by 7.4 m, as the real catamarans are.
 */
export function buildCityCat(): BufferGeometry {
  const b = new Builder();
  for (const side of [-1, 1]) {
    const x = side * 2.6;
    b.prism(
      [
        [x - 0.8, 12],
        [x + 0.8, 12],
        [x + 0.8, -8.5],
        [x, -12.6],
        [x - 0.8, -8.5],
      ],
      -0.5,
      0.9,
      NAVY,
    );
  }
  const deck: Outline = [
    [-3.7, 11.6],
    [3.7, 11.6],
    [3.7, -6.5],
    [2.3, -10.4],
    [-2.3, -10.4],
    [-3.7, -6.5],
  ];
  b.prism(deck, 0.9, 1.4, WHITE);
  const cabin: Outline = [
    [-3.2, 8.2],
    [3.2, 8.2],
    [3.2, -4.6],
    [2.0, -7.4],
    [-2.0, -7.4],
    [-3.2, -4.6],
  ];
  b.prism(cabin, 1.4, 2.0, BLUE);
  b.prism(cabin, 2.0, 3.1, GLASS);
  b.prism(cabin, 3.1, 3.7, WHITE, 0.04);
  const house: Outline = [
    [-1.7, -0.6],
    [1.7, -0.6],
    [1.7, -3.4],
    [1.2, -4.4],
    [-1.2, -4.4],
    [-1.7, -3.4],
  ];
  b.prism(house, 3.7, 4.5, GLASS);
  b.prism(house, 4.5, 5.0, WHITE, 0.08);
  // A short mast behind the wheelhouse.
  b.prism(
    [
      [-0.15, 1.1],
      [0.15, 1.1],
      [0.15, 0.8],
      [-0.15, 0.8],
    ],
    3.7,
    6.6,
    GREY,
  );
  return b.build();
}

/** A 12.5 m rigid bus in low poly, for the bus rides that share the same code. */
export function buildBus(): BufferGeometry {
  const b = new Builder();
  const body: Outline = [
    [-1.25, 6.25],
    [1.25, 6.25],
    [1.25, -6.25],
    [-1.25, -6.25],
  ];
  b.prism(body, 0.3, 1.2, BLUE);
  b.prism(body, 1.2, 2.5, GLASS);
  b.prism(body, 2.5, 3.1, WHITE, 0.03);
  return b.build();
}
