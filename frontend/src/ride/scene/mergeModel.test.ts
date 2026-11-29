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
