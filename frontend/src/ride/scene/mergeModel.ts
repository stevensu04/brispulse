// Merging a loaded model into as few draw calls as it has materials (design plan §3.5:
// "one material ... so each model is one draw call"). The Wheel of Brisbane arrives from
// Blender as 5 meshes sharing one material; drawn as they are, that is 5 draw calls.
// Here every mesh is baked into the model's own frame (its node transforms applied) and
// meshes that share a material become one geometry, so the Wheel is one draw call.

import { type BufferGeometry, type Material, Mesh, type Object3D, Group, Matrix4 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface MergeResult {
  /** One mesh per distinct material: a single Mesh for a one-material model. */
  object: Mesh | Group;
  /** How many meshes the model had before merging. */
  sourceMeshes: number;
  /** Draw calls after merging (one per material). */
  drawCalls: number;
  triangles: number;
}

export function triangleCount(geometry: BufferGeometry): number {
  const index = geometry.getIndex();
  const count = index ? index.count : (geometry.getAttribute("position")?.count ?? 0);
  return Math.floor(count / 3);
}

/** Whether any of the materials samples a texture through the mesh's UVs. */
function usesTexture(material: Material): boolean {
  const m = material as Material & Record<string, unknown>;
  return ["map", "normalMap", "aoMap", "emissiveMap", "roughnessMap", "metalnessMap", "alphaMap"].some(
    (key) => m[key] != null,
  );
}

/**
 * Bakes each mesh under `root` into `root`'s frame and merges the meshes that share a
 * material. Attributes not present on every mesh of a group are dropped, and so are UVs
 * when the material has no texture (the Wheel's export carries UVs it never uses).
 * The source geometries are left untouched.
 */
export function mergeModel(root: Object3D): MergeResult {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  const groups = new Map<string, { material: Material; geometries: BufferGeometry[] }>();
  let sourceMeshes = 0;

  root.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) throw new Error(`${mesh.name || "mesh"}: multi-material meshes are not supported`);
    sourceMeshes++;
    const geometry = mesh.geometry.clone();
    geometry.applyMatrix4(new Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld));
    const key = mesh.material.uuid;
    const group = groups.get(key) ?? { material: mesh.material, geometries: [] };
    group.geometries.push(geometry);
    groups.set(key, group);
  });
  if (groups.size === 0) throw new Error("the model has no meshes");

  const meshes: Mesh[] = [];
  let triangles = 0;
  for (const { material, geometries } of groups.values()) {
    const merged = mergeGroup(geometries, usesTexture(material));
    triangles += triangleCount(merged);
    const mesh = new Mesh(merged, material);
    mesh.name = material.name || "merged";
    meshes.push(mesh);
  }
  const object = meshes.length === 1 ? (meshes[0] as Mesh) : new Group().add(...meshes);
  object.name = root.name;
  return { object, sourceMeshes, drawCalls: meshes.length, triangles };
}

function mergeGroup(geometries: BufferGeometry[], keepUv: boolean): BufferGeometry {
  // mergeGeometries needs the same attributes everywhere, and all indexed or none.
  const names = Object.keys(geometries[0]?.attributes ?? {}).filter(
    (name) => (keepUv || !name.startsWith("uv")) && geometries.every((g) => g.getAttribute(name) !== undefined),
  );
  const indexed = geometries.every((g) => g.getIndex() !== null);
  const prepared = geometries.map((g) => {
    const flat = indexed ? g : g.getIndex() ? g.toNonIndexed() : g;
    for (const name of Object.keys(flat.attributes)) if (!names.includes(name)) flat.deleteAttribute(name);
    flat.morphAttributes = {};
    flat.clearGroups();
    return flat;
  });
  const merged = prepared.length === 1 ? (prepared[0] as BufferGeometry) : mergeGeometries(prepared, false);
  if (!merged) throw new Error("the meshes could not be merged");
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
