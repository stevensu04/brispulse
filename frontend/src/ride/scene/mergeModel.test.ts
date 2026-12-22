// @vitest-environment node
// Merging a model's meshes into one draw call per material (design plan §3.5), on
// synthetic models, on the owner's Wheel of Brisbane and on Story Bridge.
import { readFileSync } from "node:fs";
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { describe, expect, it } from "vitest";
import { mergeModel, triangleCount } from "./mergeModel";
import { buildBus, buildCityCat } from "./vehicleModels";

function box(material: MeshStandardMaterial, x: number, y: number, z: number, indexed = true): Mesh {
  const geometry = new BoxGeometry(2, 2, 2);
  const mesh = new Mesh(indexed ? geometry : geometry.toNonIndexed(), material);
  mesh.position.set(x, y, z);
  return mesh;
}

describe("mergeModel", () => {
  it("makes one mesh of meshes sharing a material, with their transforms baked in", () => {
    const material = new MeshStandardMaterial();
    const root = new Group();
    const child = new Group();
    child.position.set(0, 10, 0);
    child.rotation.set(0, Math.PI / 2, 0);
    child.add(box(material, 5, 0, 0));
    root.add(box(material, 0, 0, 0), box(material, 3, 0, 0), child);
    root.position.set(100, 0, 100); // the root's own placement is not baked in
    const before = new Box3().setFromObject(root);

    const result = mergeModel(root);
    expect(result.sourceMeshes).toBe(3);
    expect(result.drawCalls).toBe(1);
    expect(result.object).toBeInstanceOf(Mesh);
    expect(result.triangles).toBe(36);
    const merged = result.object as Mesh;
    expect(merged.material).toBe(material);
    merged.geometry.computeBoundingBox();
    const after = merged.geometry.boundingBox!.clone().translate(root.position);
    expect(after.min.distanceTo(before.min)).toBeLessThan(1e-6);
    expect(after.max.distanceTo(before.max)).toBeLessThan(1e-6);
    // The rotated child ends up at (0, 10, -5) in the model's frame.
    expect(merged.geometry.boundingBox!.containsPoint(new Vector3(0, 10, -5))).toBe(true);
  });

  it("keeps one draw call per material", () => {
    const a = new MeshStandardMaterial({ name: "a" });
    const b = new MeshStandardMaterial({ name: "b" });
    const root = new Group().add(box(a, 0, 0, 0), box(b, 3, 0, 0), box(a, 6, 0, 0));
    const result = mergeModel(root);
    expect(result.drawCalls).toBe(2);
    expect(result.object).toBeInstanceOf(Group);
    expect(result.object.children).toHaveLength(2);
    expect(result.triangles).toBe(36);
  });

  it("merges indexed and non-indexed meshes, and drops UVs nothing samples", () => {
    const material = new MeshStandardMaterial();
    const result = mergeModel(new Group().add(box(material, 0, 0, 0), box(material, 3, 0, 0, false)));
    const geometry = (result.object as Mesh).geometry;
    expect(result.triangles).toBe(24);
    expect(geometry.getAttribute("uv")).toBeUndefined();
    expect(geometry.getAttribute("normal")).toBeDefined();
  });

  it("leaves the source geometries untouched", () => {
    const material = new MeshStandardMaterial();
    const mesh = box(material, 7, 0, 0);
    const before = Array.from(mesh.geometry.getAttribute("position").array);
    mergeModel(new Group().add(mesh));
    expect(Array.from(mesh.geometry.getAttribute("position").array)).toEqual(before);
  });

  it("refuses a model with no meshes", () => {
    expect(() => mergeModel(new Group())).toThrow();
  });
});

describe("the Wheel of Brisbane model", () => {
  it("loads as 5 meshes and merges into one draw call of 1,028 triangles, standing on the ground", async () => {
    const bytes = readFileSync(new URL("../../../../landmarks/wheel-of-brisbane.glb", import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().parseAsync(buffer, "");
    const result = mergeModel(gltf.scene);
    expect(result.sourceMeshes).toBe(5);
    expect(result.drawCalls).toBe(1);
    expect(result.triangles).toBe(1028);
    const bounds = (result.object as Mesh).geometry.boundingBox!;
    expect(bounds.min.y).toBeCloseTo(0, 3); // the ground anchor is the origin
    expect(bounds.max.y).toBeGreaterThan(55); // about 60 m tall
    expect(bounds.max.y).toBeLessThan(65);
  });
});

describe("the Wheel's boarding pavilion model", () => {
  it("merges into one draw call and covers the canopy footprints under the Wheel (§3.4, S5)", async () => {
    const bytes = readFileSync(new URL("../../../../landmarks/wheel-pavilion.glb", import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().parseAsync(buffer, "");
    const result = mergeModel(gltf.scene);
    expect(result.sourceMeshes).toBe(2);
    expect(result.drawCalls).toBe(1);
    expect(result.triangles).toBe(24);
    const b = (result.object as Mesh).geometry.boundingBox!;
    // Measured in M6.3 from the anchor: the 5 m canopies reach 16.1 m west, 15.7 m east,
    // 17.0 m north (glTF -Z) and 13.2 m south; the model must reach past them with a margin.
    expect(-b.min.x).toBeGreaterThanOrEqual(16.4);
    expect(b.max.x).toBeGreaterThanOrEqual(16.0);
    expect(-b.min.z).toBeGreaterThanOrEqual(17.3);
    expect(b.max.z).toBeGreaterThanOrEqual(13.5);
    expect(b.min.y).toBeCloseTo(0, 3);
    expect(b.max.y).toBeGreaterThanOrEqual(5.5);
  });
});

describe("the Story Bridge model (landmarks/tools/story_bridge.py)", () => {
  const PANEL = 38.5 * 0.3048; // the trusses are 7 + 24 + 7 panels of 38 ft 6 in
  const MAIN_PIER = 12 * PANEL; // half of the 281.7 m main span
  const TRUSS_END = 19 * PANEL; // and the 82.1 m anchor arm

  async function load() {
    const bytes = readFileSync(new URL("../../../../landmarks/story-bridge.glb", import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return { size: bytes.byteLength, gltf: await new GLTFLoader().parseAsync(buffer, "") };
  }

  /** Every triangle of the merged model, as its three corners. */
  async function triangles(): Promise<Vector3[][]> {
    const { gltf } = await load();
    const merged = (mergeModel(gltf.scene).object as Mesh).geometry;
    const pos = (merged.getIndex() ? merged.toNonIndexed() : merged).getAttribute("position");
    return Array.from({ length: pos.count / 3 }, (_, t) =>
      [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(pos, t * 3 + k)),
    );
  }

  it("is one draw call within the landmark budget (§3.5: ≤ 15,000 triangles, ≤ 300 KB)", async () => {
    const { size, gltf } = await load();
    const result = mergeModel(gltf.scene);
    expect(result.drawCalls).toBe(1);
    expect(result.triangles).toBeLessThanOrEqual(15_000);
    expect(size).toBeLessThanOrEqual(300 * 1024);
    expect((result.object as Mesh).geometry.getAttribute("color")).toBeDefined();
  });

  it("has the bridge's size: 446 m of truss and 93 m of southern approach, 74 m high, 27 m wide", async () => {
    const { gltf } = await load();
    const b = (mergeModel(gltf.scene).object as Mesh).geometry.boundingBox!;
    expect(b.min.y).toBeCloseTo(0, 3); // the piers stand on the water
    expect(b.max.y).toBeGreaterThan(73);
    expect(b.max.y).toBeLessThan(75);
    // The deck is 27 m wide; the rock under the north end reaches a little further.
    expect(b.max.x - b.min.x).toBeGreaterThan(27);
    expect(b.max.x - b.min.x).toBeLessThan(36);
    expect(-b.min.z).toBeGreaterThan(TRUSS_END); // north, with its abutment
    expect(-b.min.z).toBeLessThan(TRUSS_END + 20);
    expect(b.max.z).toBeCloseTo(TRUSS_END + 93, 0); // south
  });

  it("has Story Bridge's outline: peaks over the main piers, shallow at mid-span, down to the deck at the ends", async () => {
    const all = await triangles();
    /** The highest point of a slice across the bridge at z. */
    const topAt = (z: number) => {
      let top = -Infinity;
      for (const t of all) {
        for (let i = 0; i < 3; i++) {
          const [p, q] = [t[i]!, t[(i + 1) % 3]!];
          if ((p.z - z) * (q.z - z) > 0 || p.z === q.z) continue;
          top = Math.max(top, p.y + ((z - p.z) / (q.z - p.z)) * (q.y - p.y));
        }
      }
      return top;
    };
    const deck = 34.7;
    for (const side of [-1, 1]) {
      const peak = topAt(side * MAIN_PIER);
      expect(peak).toBeGreaterThan(73);
      // The curve sags: half-way from the pier to mid-span it is well under the straight line.
      expect(topAt((side * MAIN_PIER) / 2)).toBeLessThan((peak + topAt(0)) / 2 - 5);
      expect(topAt(side * TRUSS_END) - deck).toBeLessThan(3); // only the parapet is left
    }
    expect(topAt(0) - deck).toBeGreaterThan(7);
    expect(topAt(0) - deck).toBeLessThan(12);
  });

  it("leaves the river channel clear: nothing below 30 m between the main piers", async () => {
    // Whole triangles, not corners: a long beam has no corner in the channel it crosses.
    // Each main pier is under 10 m long at its foot, so the channel is |z| < 134 m.
    const over = (await triangles()).filter((t) => Math.min(...t.map((c) => c.z)) < 134 && Math.max(...t.map((c) => c.z)) > -134);
    expect(over.length).toBeGreaterThan(1000);
    expect(Math.min(...over.flat().map((c) => c.y))).toBeGreaterThanOrEqual(30); // a CityCat is under 6 m tall
  });

  it("shows only chords, floor beams, the approach and piers under the deck", async () => {
    // Seen from the river, a truss member running down past the deck towards the bottom chord
    // looks like a loose piece hanging under it: each one must end inside the slab.
    const { gltf } = await load();
    gltf.scene.updateMatrixWorld(true);
    const boxes = new Map<string, Box3>();
    gltf.scene.traverse((o) => {
      if (o instanceof Mesh) boxes.set(o.name.replaceAll("_", " "), new Box3().setFromObject(o, true));
    });
    const slab = boxes.get("Deck")!;
    const under = [...boxes].filter(([, b]) => b.min.y < slab.min.y - 0.001).map(([name]) => name);
    expect(under.sort()).toEqual([
      "Anchor pier",
      "Approach piers",
      "Approach trusses",
      "Bottom chords",
      "Floor beams",
      "Main pier north",
      "Main pier south",
      "North abutment",
    ]);
    for (const name of ["Top chords", "Verticals", "Diagonals"]) {
      expect(boxes.get(name)!.min.y).toBeLessThan(slab.max.y); // and none stops short of the slab
    }
  });

  it("stands on both main piers, 281.7 m apart", async () => {
    const feet = (await triangles()).flat().filter((c) => c.y < 0.01 && Math.abs(c.z) < TRUSS_END - 10);
    for (const side of [-1, 1]) {
      const z = feet.filter((c) => Math.sign(c.z) === side).map((c) => c.z);
      expect((Math.min(...z) + Math.max(...z)) / 2).toBeCloseTo(side * MAIN_PIER, 1);
    }
  });
});

describe("vehicle models", () => {
  it("are single geometries within the 2,000-triangle vehicle budget (§3.5)", () => {
    for (const geometry of [buildCityCat(), buildBus()]) {
      expect(triangleCount(geometry)).toBeLessThanOrEqual(2000);
      expect(geometry.getAttribute("color")).toBeDefined();
    }
  });

  it("builds a CityCat about 25 m long with its bow to the model's north (-Z)", () => {
    const geometry = buildCityCat();
    const b = geometry.boundingBox!;
    expect(b.max.z - b.min.z).toBeGreaterThan(23);
    expect(b.max.z - b.min.z).toBeLessThan(27);
    expect(b.max.x - b.min.x).toBeLessThan(8);
    expect(-b.min.z).toBeGreaterThan(b.max.z); // the pointed bows reach further forward
  });

  it("winds every face outwards (flat shading lights the outside)", () => {
    // Each model is a set of closed blocks. In a closed block every edge is walked once in
    // each direction, unless a face is turned round; the volume says which way is out.
    for (const geometry of [buildCityCat(), buildBus()]) {
      const pos = geometry.getAttribute("position");
      const corner = (i: number) => new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      const key = (v: Vector3) => v.toArray().map((n) => n.toFixed(4)).join(",");
      const edges = new Map<string, number>();
      let volume = 0;
      for (let i = 0; i < pos.count; i += 3) {
        const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
        for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
          const [f, t] = [key(from), key(to)];
          const [name, step] = f < t ? [`${f}|${t}`, 1] : [`${t}|${f}`, -1];
          edges.set(name, (edges.get(name) ?? 0) + step);
        }
        volume += a.dot(b.cross(c)) / 6;
      }
      expect([...edges.values()].filter((n) => n !== 0)).toEqual([]);
      expect(volume).toBeGreaterThan(0);
    }
  });

  it("builds a bus 12.5 m long whose roof shows the front: dark glass to the north (-Z)", () => {
    const geometry = buildBus();
    const box = geometry.boundingBox!;
    expect(box.max.z - box.min.z).toBeCloseTo(12.6, 0);
    const pos = geometry.getAttribute("position");
    const color = geometry.getAttribute("color");
    const darkRoof = Array.from({ length: pos.count }, (_, i) => i).filter((i) => pos.getY(i) > 2.9 && color.getX(i) < 0.1);
    expect(darkRoof.length).toBeGreaterThan(0);
    for (const i of darkRoof) expect(pos.getZ(i)).toBeLessThan(-4);
  });
});
