// Builds landmarks/story-bridge.glb: a low-poly Story Bridge made in code (design plan
// §3.5, M6.4). It stands in until the owner models the bridge in Blender; a Blender
// export with the same file name, origin and axes replaces it without any code change.
//
//   node landmarks/tools/build_story_bridge.mjs
//
// No dependencies: the glTF binary is written by hand. Axes as every model here: metres,
// +Y up, the bridge's north end towards -Z, +X east; the origin is the middle of the river
// span at water level. One mesh, one material, vertex colours, so it is one draw call.
//
// Proportions from the bridge's commonly published figures (not surveyed): a steel
// cantilever bridge 777 m long, main span 282 m between the river piers, 24 m wide, about
// 30 m of clearance under the roadway, 74 m high. The anchor-arm length is an estimate. The truss is drawn above the roadway (a through truss), its top chord
// rising from the suspended span in the middle to the river piers and falling again along
// the anchor arms. Members are thicker than the real ones so they stay visible at the
// follow camera's zoom (about 1 m per pixel).

import { writeFileSync } from "node:fs";

const OUT = new URL("../story-bridge.glb", import.meta.url);

/** Panel length: the main span in 16 panels. */
const PANEL = 282 / 16;
/** Panels from the middle to the river pier, and to the anchor pier. */
const TO_RIVER_PIER = 8;
const TO_ANCHOR_PIER = 15;
const HALF_WIDTH = 11; // truss centre lines, east and west
const DECK_Y = 30.5; // underside of the roadway
const DECK_DEPTH = 2.5;
const TOP_AT_RIVER_PIER = 74;
const TOP_AT_MIDDLE = 42;
const TOP_AT_ANCHOR = 43;
/** The suspended span's top chord is level this far either side of the middle. */
const SUSPENDED_HALF = 2;

const STEEL = "#66737d";
const STEEL_LIGHT = "#7b8790";
const DECK = "#8a9298";
const PIER = "#cfcabd";

/** Height of the top chord at panel point k (k = 0 is the middle). */
function topAt(k) {
  const a = Math.abs(k);
  if (a <= SUSPENDED_HALF) return TOP_AT_MIDDLE;
  if (a <= TO_RIVER_PIER) {
    const t = (a - SUSPENDED_HALF) / (TO_RIVER_PIER - SUSPENDED_HALF);
    return TOP_AT_MIDDLE + (TOP_AT_RIVER_PIER - TOP_AT_MIDDLE) * t ** 1.7;
  }
  const t = (a - TO_RIVER_PIER) / (TO_ANCHOR_PIER - TO_RIVER_PIER);
  return TOP_AT_RIVER_PIER - (TOP_AT_RIVER_PIER - TOP_AT_ANCHOR) * t ** 0.85;
}

// ---------- geometry ----------

const positions = [];
const normals = [];
const colours = [];
const indices = [];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => scale(a, 1 / Math.hypot(...a));

/** sRGB hex to linear RGBA bytes (glTF vertex colours are linear). */
function linear(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return [...c.map((v) => Math.round(255 * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))), 255];
}

/** One flat quad, wound so its face points along `outward`. */
function quad(a, b, c, d, outward, colour) {
  let n = unit(cross(sub(b, a), sub(c, a)));
  const flip = dot(n, outward) < 0;
  if (flip) n = scale(n, -1);
  const base = positions.length / 3;
  for (const p of [a, b, c, d]) {
    positions.push(...p);
    normals.push(...n);
    colours.push(...colour);
  }
  if (flip) indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * A beam from p to q with a `w` × `h` cross-section: `w` measured along `side` (made
 * perpendicular to the beam), `h` along the third axis.
 */
function beam(p, q, w, h, side, hex) {
  const colour = linear(hex);
  const d = unit(sub(q, p));
  const s = unit(sub(side, scale(d, dot(side, d))));
  const u = cross(s, d);
  const corner = (end, i, j) => add(add(end, scale(s, (i * w) / 2)), scale(u, (j * h) / 2));
  const P = [corner(p, -1, -1), corner(p, 1, -1), corner(p, 1, 1), corner(p, -1, 1)];
  const Q = [corner(q, -1, -1), corner(q, 1, -1), corner(q, 1, 1), corner(q, -1, 1)];
  const centre = scale(add(p, q), 0.5);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const mid = scale(add(add(P[i], P[j]), add(Q[i], Q[j])), 0.25);
    quad(P[i], P[j], Q[j], Q[i], sub(mid, centre), colour);
  }
  quad(P[0], P[1], P[2], P[3], scale(d, -1), colour);
  quad(Q[0], Q[1], Q[2], Q[3], d, colour);
}

/** An axis-aligned block from (x0, y0, z0) to (x1, y1, z1). */
function block(x0, y0, z0, x1, y1, z1, hex) {
  beam([(x0 + x1) / 2, y0, (z0 + z1) / 2], [(x0 + x1) / 2, y1, (z0 + z1) / 2], x1 - x0, z1 - z0, [1, 0, 0], hex);
}

const ACROSS = [1, 0, 0];
const ALONG = [0, 0, 1];
const zOf = (k) => -k * PANEL; // panel point k north of the middle is at -Z
const ends = TO_ANCHOR_PIER * PANEL;

// Roadway and its two edge girders (the trusses' bottom chords).
block(-HALF_WIDTH - 1, DECK_Y, -ends - 8, HALF_WIDTH + 1, DECK_Y + DECK_DEPTH * 0.6, ends + 8, DECK);
for (const x of [-HALF_WIDTH, HALF_WIDTH]) {
  beam([x, DECK_Y + 1.2, -ends], [x, DECK_Y + 1.2, ends], 2.2, DECK_DEPTH + 0.8, ACROSS, STEEL);
}

// The two trusses: top chord, verticals and diagonals sloping down towards the river
// piers, as in a cantilever.
const deckTop = DECK_Y + DECK_DEPTH;
for (const x of [-HALF_WIDTH, HALF_WIDTH]) {
  for (let k = -TO_ANCHOR_PIER; k <= TO_ANCHOR_PIER; k++) {
    const here = [x, topAt(k), zOf(k)];
    beam([x, deckTop, zOf(k)], here, 2.0, 2.0, ACROSS, Math.abs(k) === TO_RIVER_PIER ? STEEL : STEEL_LIGHT);
    if (k === TO_ANCHOR_PIER) continue;
    const next = [x, topAt(k + 1), zOf(k + 1)];
    beam(here, next, 3.0, 3.0, ACROSS, STEEL);
    // Each diagonal runs from the top chord down towards the nearer river pier.
    const towardsPier = Math.abs(k) < Math.abs(k + 1) ? k + 1 : k;
    const awayFromPier = towardsPier === k ? k + 1 : k;
    const topEnd = [x, topAt(awayFromPier), zOf(awayFromPier)];
    beam(topEnd, [x, deckTop, zOf(towardsPier)], 1.8, 1.8, ACROSS, STEEL_LIGHT);
  }
}

// Top bracing between the trusses where the truss is tall enough to walk under.
for (let k = -TO_ANCHOR_PIER; k <= TO_ANCHOR_PIER; k++) {
  if (topAt(k) - deckTop < 14) continue;
  const y = topAt(k) - 1;
  beam([-HALF_WIDTH, y, zOf(k)], [HALF_WIDTH, y, zOf(k)], 1.4, 1.4, ALONG, STEEL_LIGHT);
}

// River piers (in the water at the banks) and anchor piers.
for (const k of [-TO_RIVER_PIER, TO_RIVER_PIER]) {
  block(-HALF_WIDTH - 3, 0, zOf(k) - 7, HALF_WIDTH + 3, DECK_Y, zOf(k) + 7, PIER);
}
for (const k of [-TO_ANCHOR_PIER, TO_ANCHOR_PIER]) {
  block(-HALF_WIDTH - 1.5, 0, zOf(k) - 4, HALF_WIDTH + 1.5, DECK_Y, zOf(k) + 4, PIER);
}

// ---------- glTF binary ----------

const vertexCount = positions.length / 3;
if (vertexCount > 65535) throw new Error("too many vertices for 16-bit indices");
const pos = new Float32Array(positions);
const nor = new Float32Array(normals);
const col = new Uint8Array(colours);
const idx = new Uint16Array(indices);
const pad4 = (n) => (n + 3) & ~3;

const views = [pos, nor, col, idx];
const offsets = [];
let length = 0;
for (const view of views) {
  offsets.push(length);
  length = pad4(length + view.byteLength);
}
const bin = new Uint8Array(length);
views.forEach((view, i) => bin.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), offsets[i]));

const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < pos.length; i += 3) {
  for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], pos[i + a]);
    max[a] = Math.max(max[a], pos[i + a]);
  }
}

const gltf = {
  asset: { version: "2.0", generator: "BrisPulse landmarks/tools/build_story_bridge.mjs" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: "story-bridge" }],
  meshes: [
    {
      name: "story-bridge",
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }],
    },
  ],
  materials: [
    {
      name: "story-bridge",
      pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 },
    },
  ],
  buffers: [{ byteLength: length }],
  bufferViews: [
    { buffer: 0, byteOffset: offsets[0], byteLength: pos.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offsets[1], byteLength: nor.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offsets[2], byteLength: col.byteLength, target: 34962 },
    { buffer: 0, byteOffset: offsets[3], byteLength: idx.byteLength, target: 34963 },
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: vertexCount, type: "VEC3", min, max },
    { bufferView: 1, componentType: 5126, count: vertexCount, type: "VEC3" },
    { bufferView: 2, componentType: 5121, normalized: true, count: vertexCount, type: "VEC4" },
    { bufferView: 3, componentType: 5123, count: idx.length, type: "SCALAR" },
  ],
};

let json = new TextEncoder().encode(JSON.stringify(gltf));
const jsonPadded = new Uint8Array(pad4(json.length)).fill(0x20);
jsonPadded.set(json);
json = jsonPadded;

const total = 12 + 8 + json.length + 8 + bin.length;
const out = new Uint8Array(total);
const dv = new DataView(out.buffer);
dv.setUint32(0, 0x46546c67, true); // "glTF"
dv.setUint32(4, 2, true);
dv.setUint32(8, total, true);
dv.setUint32(12, json.length, true);
dv.setUint32(16, 0x4e4f534a, true); // "JSON"
out.set(json, 20);
const binAt = 20 + json.length;
dv.setUint32(binAt, bin.length, true);
dv.setUint32(binAt + 4, 0x004e4942, true); // "BIN"
out.set(bin, binAt + 8);

writeFileSync(OUT, out);
console.log(
  `story-bridge.glb: ${idx.length / 3} triangles, ${vertexCount} vertices, ${out.length} bytes; ` +
    `extent x ${min[0].toFixed(1)}..${max[0].toFixed(1)}, y ${min[1].toFixed(1)}..${max[1].toFixed(1)}, ` +
    `z ${min[2].toFixed(1)}..${max[2].toFixed(1)} m`,
);
