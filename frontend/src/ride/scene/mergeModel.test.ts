// @vitest-environment node
// Merging a model's meshes into one draw call per material (design plan §3.5), on
// synthetic models and on the owner's Wheel of Brisbane.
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

describe("the Story Bridge model (built in code, M6.4)", () => {
  async function load() {
    const bytes = readFileSync(new URL("../../../../landmarks/story-bridge.glb", import.meta.url));
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return { size: bytes.byteLength, gltf: await new GLTFLoader().parseAsync(buffer, "") };
  }

  it("is one draw call within the landmark budget (§3.5: ≤ 15,000 triangles, ≤ 300 KB)", async () => {
    const { size, gltf } = await load();
    const result = mergeModel(gltf.scene);
    expect(result.drawCalls).toBe(1);
    expect(result.triangles).toBeLessThanOrEqual(15_000);
    expect(size).toBeLessThanOrEqual(300 * 1024);
    expect((result.object as Mesh).geometry.getAttribute("color")).toBeDefined();
  });

  it("has the bridge's proportions: about 545 m of truss along -Z/+Z, 74 m high, 24 m wide", async () => {
    const { gltf } = await load();
    const b = (mergeModel(gltf.scene).object as Mesh).geometry.boundingBox!;
    expect(b.min.y).toBeCloseTo(0, 3); // the piers stand on the water
    expect(b.max.y).toBeGreaterThan(70);
    expect(b.max.y).toBeLessThan(80);
    expect(b.max.x - b.min.x).toBeLessThan(30);
    expect(b.max.z - b.min.z).toBeGreaterThan(500);
    expect(b.max.z - b.min.z).toBeLessThan(600);
  });

  it("leaves the river channel clear: nothing below the roadway between the river piers", async () => {
    // The main span is 282 m; each river pier is 14 m long, so the channel is |z| < 134 m.
    const { gltf } = await load();
    const geometry = (mergeModel(gltf.scene).object as Mesh).geometry;
    const pos = geometry.getAttribute("position");
    let lowest = Infinity;
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getZ(i)) < 134) lowest = Math.min(lowest, pos.getY(i));
    expect(lowest).toBeGreaterThanOrEqual(30); // a CityCat is under 6 m tall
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
    // The bus is a stack of convex blocks around the vertical axis, so every side face
    // must point away from that axis, every top face up and every bottom face down.
    const geometry = buildBus();
    const pos = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    for (let i = 0; i < pos.count; i += 3) {
      const centroid = new Vector3();
      for (let k = 0; k < 3; k++) centroid.add(new Vector3(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)));
      centroid.divideScalar(3);
      const n = new Vector3(normal.getX(i), normal.getY(i), normal.getZ(i));
      if (Math.abs(n.y) > 0.99) continue; // a top or bottom face
      expect(n.x * centroid.x + n.z * centroid.z).toBeGreaterThan(0);
    }
    const tops = Array.from({ length: pos.count / 3 }, (_, t) => normal.getY(t * 3)).filter((y) => y > 0.99);
    expect(tops.length).toBeGreaterThan(0);
  });
});
