// Landmark models from the manifest (design plan §3.5): each `.glb` is loaded from
// GitHub Pages, merged into one draw call per material, and placed at its anchor in the
// local-metre frame. A model the owner has not finished yet can stand in as a box
// (`placeholderBox`), so the footprints under it are covered from the start (§3.4).

import { BoxGeometry, type Material, Mesh, MeshLambertMaterial, MeshStandardMaterial, type Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { LandmarkManifest, LandmarkModel } from "../landmarks";
import { rotationYForBearing, toLocal } from "./localFrame";
import { mergeModel } from "./mergeModel";

export interface PlacedModel {
  id: string;
  object: Object3D;
  triangles: number;
  drawCalls: number;
  /** Meshes in the file before merging. */
  sourceMeshes: number;
  placeholder: boolean;
}

/** Puts a model's origin at its anchor, turned to its bearing. */
export function place(object: Object3D, model: LandmarkModel): void {
  const p = toLocal(model.anchor);
  object.position.set(p.x, model.elevation, p.z);
  object.rotation.set(0, rotationYForBearing(model.rotation), 0);
  object.scale.setScalar(model.scale);
}

/**
 * Lambert shading is cheaper than the glTF's physically based material and matches the
 * flat, low-poly look; colour, vertex colours, texture and sidedness are kept.
 */
function toLambert(material: Material): Material {
  if (!(material instanceof MeshStandardMaterial)) return material;
  const lambert = new MeshLambertMaterial({
    name: material.name,
    color: material.color,
    map: material.map,
    vertexColors: material.vertexColors,
    side: material.side,
    transparent: material.transparent,
    opacity: material.opacity,
  });
  material.dispose();
  return lambert;
}

const PLACEHOLDER_COLOUR = 0xe9ebec;

function placeholder(model: LandmarkModel & { placeholderBox: NonNullable<LandmarkModel["placeholderBox"]> }): PlacedModel {
  const { eastWest, northSouth, height } = model.placeholderBox;
  const geometry = new BoxGeometry(eastWest, height, northSouth).translate(0, height / 2, 0);
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ color: PLACEHOLDER_COLOUR }));
  mesh.name = `${model.id} (placeholder box)`;
  place(mesh, model);
  return { id: model.id, object: mesh, triangles: 12, drawCalls: 1, sourceMeshes: 1, placeholder: true };
}

async function loadOne(loader: GLTFLoader, base: string, model: LandmarkModel): Promise<PlacedModel> {
  if (model.placeholderBox) return placeholder({ ...model, placeholderBox: model.placeholderBox });
  const gltf = await loader.loadAsync(new URL(model.file, new URL(base, window.location.href)).href);
  const merged = mergeModel(gltf.scene);
  merged.object.traverse((node) => {
    const mesh = node as Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material)) mesh.material = toLambert(mesh.material);
  });
  merged.object.name = model.id;
  place(merged.object, model);
  return { id: model.id, ...merged, placeholder: false };
}

/**
 * Loads every model in the manifest. A model that fails is reported and skipped; the
 * ride goes on without it.
 */
export async function loadLandmarkModels(manifest: LandmarkManifest, base: string): Promise<PlacedModel[]> {
  const loader = new GLTFLoader();
  const models = manifest.landmarks.flatMap((landmark) => landmark.models);
  const results = await Promise.allSettled(models.map((model) => loadOne(loader, base, model)));
  const placed: PlacedModel[] = [];
  results.forEach((result, i) => {
    if (result.status === "fulfilled") placed.push(result.value);
    else console.warn(`landmark model ${models[i]?.file} failed to load:`, result.reason);
  });
  return placed;
}

/** OpenFreeMap building feature IDs the manifest asks to hide (usually none, §3.4). */
export function hiddenFootprints(manifest: LandmarkManifest): number[] {
  return manifest.landmarks.flatMap((landmark) => landmark.models.flatMap((model) => model.hideFootprints));
}
