// The Ride view's scene (design plan §4.2 "Scene"): OpenFreeMap's map with white-box
// building extrusions, and a three.js custom layer drawing the landmarks and the
// followed vehicle in local metres (§3.7), in the app's light or dark theme. It owns the
// quality tier: High, or 2D when three.js cannot start, the frames are too slow, or the
// map tiles fail (§5.4).

import type { Feature, FeatureCollection } from "geojson";
import {
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type LineLayerSpecification,
  Map as MapLibreMap,
  Marker,
  type StyleSpecification,
  type StyleSwapOptions,
  setWorkerUrl,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import {
  AmbientLight,
  Box3,
  Camera,
  DirectionalLight,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import type { DataState } from "../estimator";
import { type StopMark, stopNameParts } from "../overlay";
import { BASEMAP, BASEMAP_URL, recolourBasemap } from "../../lib/basemap";
import type { Theme } from "../../lib/theme";
import type { LatLon } from "../geo";
import type { Mode } from "../snapshot";
import type { CameraGeometry, RigView } from "./cameraRig";
import { fromLocal, localToMercatorMatrix, type LocalPoint, metreInMercator, rotationYForBearing } from "./localFrame";
import type { PlacedModel } from "./landmarkModels";
import type { Tier, TierReason } from "./qualityTier";
import { buildBus, buildCityCat } from "./vehicleModels";

setWorkerUrl(workerUrl);

const START: [number, number] = [153.0275, -27.4725];

interface Look {
  /** Buildings on the ground, at 60 m and at 150 m: one tint near the land's, lighter with height. */
  buildings: [string, string, string];
  /** How much darker a wall turned from the sun is (0 to 1). */
  shading: number;
  route: string;
  /** The middle of a stop's dot; its ring is the route's colour. */
  stop: string;
  /** A thin edge that keeps the route apart from the roads it runs along. */
  routeEdge: string;
  /** The three.js lights, for the landmarks and the vehicle. */
  ambient: number;
  sun: number;
}

/**
 * The ground is the app's map in the same theme (`basemap.ts`). The buildings stay close
 * to it, so the route, the vehicle and the landmarks stand out.
 */
const LOOK: Record<Theme, Look> = {
  light: {
    buildings: ["#f0ebe0", "#f5f1e8", "#faf8f2"],
    shading: 0.18,
    route: "#0f766e",
    stop: "#ffffff",
    routeEdge: "#ffffff",
    ambient: 1.05,
    sun: 1.9,
  },
  dark: {
    buildings: ["#3d4752", "#4a5663", "#5a6877"],
    shading: 0.3,
    route: "#2fbfa5",
    stop: "#0c0f12",
    routeEdge: "#0c0f12",
    ambient: 0.8,
    sun: 1.5,
  },
};

function buildingColour(theme: Theme): ExpressionSpecification {
  const [low, mid, high] = LOOK[theme].buildings;
  return ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 0], 0, low, 60, mid, 150, high];
}

/**
 * The sun, fixed: from the north-north-east and high, as at a Brisbane midday. The map's
 * extrusion light and the three.js light point the same way, so models and buildings
 * are shaded alike. MapLibre: [radial, azimuth ° clockwise from north, polar ° from up].
 */
const SUN_AZIMUTH = 34;
const SUN_POLAR = 40;

/** If OpenFreeMap has not delivered its style by then, the ride goes on in 2D. */
const STYLE_TIMEOUT_MS = 15_000;
/** This many lost tiles before any tile arrived: the tiles are down. */
const TILE_FAILURES = 6;

function fallbackStyle(theme: Theme): StyleSpecification {
  return {
    version: 8,
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": BASEMAP[theme].land } }],
  };
}
/**
 * Without its own `transformStyle`, setStyle takes the constructor's, and MapLibre then
 * waits for the previous style to load before it swaps, which never happens when that
 * style is the one that failed. The fallback needs no transform, and replaces the old
 * style whole (no diff).
 */
const FALLBACK_SWAP: StyleSwapOptions = { diff: false, transformStyle: undefined };

const ROUTE_SOURCE = "ride-route";
const STOPS_SOURCE = "ride-stops";
/**
 * Radius of a stop's dot (px) at zoom 12 and at zoom 17, without its ring. The dots face
 * the rider: lying on the ground, a stop far ahead would be a thin line.
 */
const STOP_RADIUS = { passed: [1.5, 3.5], ahead: [2.5, 6], next: [4, 9] } as const;
const STOP_RING = [1.5, 4] as const;

function stopRadius(extra: number): ExpressionSpecification {
  const at = (i: 0 | 1): ExpressionSpecification => [
    "match",
    ["get", "kind"],
    "passed",
    STOP_RADIUS.passed[i] + extra,
    "next",
    STOP_RADIUS.next[i] + extra,
    STOP_RADIUS.ahead[i] + extra,
  ];
  return ["interpolate", ["linear"], ["zoom"], 12, at(0), 17, at(1)];
}
const TRANSLINK_ATTRIBUTION =
  'Contains <a href="https://translink.com.au/about-translink/open-data">Translink data</a> © State of Queensland (CC BY 4.0)';

/**
 * How solid the vehicle is drawn in each data state (§4.4): solid while Live, translucent
 * but moving while Estimated, fainter still when Stale (where it has stopped). Strong
 * steps, so the change reads in a compressed phone video.
 */
export const VEHICLE_OPACITY: Record<DataState, number> = { live: 1, estimated: 0.42, stale: 0.28 };
const SHELL = "vehicle-shell";
/**
 * The vehicle is drawn at least this long (px, before the camera's tilt shortens it). At
 * its true size a bus is about 23 px on a moving ride, smaller than a stop's dot.
 */
export const VEHICLE_MIN_PX = 90;
/** How much larger than life a vehicle of this length is drawn; never smaller. */
export function vehicleScale(lengthM: number, zoom: number, lat: number): number {
  const trueLengthPx = lengthM * metreInMercator(lat) * 512 * 2 ** zoom;
  return Math.max(1, VEHICLE_MIN_PX / trueLengthPx);
}
/**
 * Room kept under the title and state label for one window-side card (px), so a card
 * never covers the vehicle. On a phone a card is one line (about 44 px, plus the gap).
 */
export const CARD_ROOM_PX = 56;
/** The vehicle always has at least this much height of map to sit in (px). */
const MIN_FREE_PX = 140;
/** Before the overlay is measured: the vehicle sits this far down the map, as in M6.3. */
const DEFAULT_TOP_SHARE = 0.3;

export interface SceneStop extends Pick<StopMark, "name" | "kind"> {
  point: LatLon;
}

export interface VehiclePose {
  point: LocalPoint;
  /** Compass bearing the bow faces, degrees. */
  heading: number;
}

export interface SceneStats {
  tier: Tier;
  tierReason: TierReason | null;
  drawCalls: number;
  triangles: number;
  models: { id: string; triangles: number; drawCalls: number; sourceMeshes: number; placeholder: boolean }[];
  /** How long each model's off-screen warm-up draw took, ms. */
  warmUps: Record<string, number>;
}

export interface RideSceneOptions {
  container: HTMLElement;
  theme?: Theme;
  /** Start in 2D (development `?tier=2d`). */
  forceTier?: Tier | null;
  onTierChange?: (tier: Tier, reason: TierReason | null) => void;
}

/** Thrown when the browser cannot draw a map at all (no WebGL). */
export class NoWebGLError extends Error {
  constructor(cause: unknown) {
    super("This browser cannot draw the map (WebGL is unavailable).");
    this.name = "NoWebGLError";
    this.cause = cause;
  }
}

/** The three.js side: one scene in local metres drawn inside MapLibre's frame. */
class ThreeLayer implements CustomLayerInterface {
  readonly id = "ride-three";
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  readonly scene = new Scene();
  private readonly ambient = new AmbientLight(0xffffff);
  private readonly sun = new DirectionalLight(0xffffff);
  private readonly camera = new Camera();
  private readonly localToMerc = new Matrix4().fromArray(localToMercatorMatrix());
  private renderer: WebGLRenderer | null = null;
  private warmTarget: WebGLRenderTarget | null = null;
  private readonly warmCamera = new PerspectiveCamera(40, 1, 0.5, 5000);
  private readonly warmQueue: { id: string; object: Object3D }[] = [];
  readonly warmUps: Record<string, number> = {};
  drawCalls = 0;
  triangles = 0;

  constructor(private readonly onFailure: (error: unknown) => void) {
    const az = (SUN_AZIMUTH * Math.PI) / 180;
    const el = ((90 - SUN_POLAR) * Math.PI) / 180;
    // Local frame: x east, y up, z south.
    this.sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(500);
    this.scene.add(this.ambient, this.sun);
  }

  setTheme(theme: Theme): void {
    this.ambient.intensity = LOOK[theme].ambient;
    this.sun.intensity = LOOK[theme].sun;
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    // A new map style adds the same layer again: the models are already on the GPU.
    if (this.renderer) return;
    try {
      this.renderer = new WebGLRenderer({ canvas: map.getCanvas(), context: gl });
      this.renderer.autoClear = false;
      this.warmTarget = new WebGLRenderTarget(64, 64);
    } catch (error) {
      this.renderer = null;
      this.onFailure(error);
    }
  }

  onRemove(): void {
    this.warmTarget?.dispose();
    this.warmTarget = null;
    // The context belongs to MapLibre: forget three's caches without losing the context.
    this.renderer?.dispose();
    this.renderer = null;
  }

  /**
   * Adds a model and queues it for its warm-up: one draw off screen, at load, so its
   * first upload to the GPU does not land in the middle of the ride. In spike S3 the only
   * long frame of a 10-minute run (196-203 ms) was a model's first appearance.
   */
  add(id: string, object: Object3D): void {
    this.scene.add(object);
    this.warmQueue.push({ id, object });
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    const renderer = this.renderer;
    if (!renderer) return;
    try {
      renderer.resetState();
      const warm = this.warmQueue.shift();
      if (warm && this.warmTarget) this.warmUp(renderer, warm.id, warm.object);
      // MapLibre owns the canvas size; follow it (rotating the phone resizes the canvas).
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      this.camera.projectionMatrix.fromArray(options.defaultProjectionData.mainMatrix).multiply(this.localToMerc);
      this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
      renderer.render(this.scene, this.camera);
      this.drawCalls = renderer.info.render.calls;
      this.triangles = renderer.info.render.triangles;
    } catch (error) {
      this.renderer = null;
      this.onFailure(error);
    }
  }

  private warmUp(renderer: WebGLRenderer, id: string, object: Object3D): void {
    const started = performance.now();
    const sphere = new Box3().setFromObject(object).getBoundingSphere(new Sphere());
    const r = Math.max(sphere.radius, 1);
    this.warmCamera.position.copy(sphere.center).add(new Vector3(0, r, r * 2.5));
    this.warmCamera.far = r * 10;
    this.warmCamera.updateProjectionMatrix();
    this.warmCamera.lookAt(sphere.center);
    renderer.setRenderTarget(this.warmTarget);
    renderer.render(this.scene, this.warmCamera);
    renderer.setRenderTarget(null);
    this.warmUps[id] = Math.round((performance.now() - started) * 10) / 10;
  }
}

export class RideScene {
  readonly map: MapLibreMap;
  private theme: Theme;
  /** One for the whole ride: a new map style keeps it, with the vehicle and the models in it. */
  private three: ThreeLayer | null = null;
  private tierValue: Tier = "high";
  private reason: TierReason | null = null;
  private readonly onTierChange?: RideSceneOptions["onTierChange"];
  private readonly vehicles: Partial<Record<Mode, Mesh>> = {};
  private vehicle: Mesh | null = null;
  private vehicleMode: Mode | null = null;
  private vehicleState: DataState = "live";
  /** Pixels at the bottom covered by the overlay's sheet: the vehicle stays above them. */
  private bottomInset = 0;
  /** Pixels at the top taken by the title and the state label; null until measured. */
  private topInset: number | null = null;
  private models: PlacedModel[] = [];
  private route: LatLon[] | null = null;
  private stops: SceneStop[] = [];
  /** The next stop's name, as an element: the plain background has no fonts for map labels. */
  private nextStop: Marker | null = null;
  private hidden: number[] = [];
  private marker: Marker | null = null;
  private styleTimer: ReturnType<typeof setTimeout> | null = null;
  private tileFailures = 0;
  private tileArrived = false;
  private usingFallbackStyle = false;
  /** From a style's "style.load" until another one starts to load: layers can be added. */
  private styleReady = false;
  private destroyed = false;

  constructor(options: RideSceneOptions) {
    this.onTierChange = options.onTierChange;
    this.theme = options.theme ?? "light";
    if (options.forceTier === "2d") {
      this.tierValue = "2d";
      this.reason = "forced";
    }
    try {
      this.map = new MapLibreMap({
        container: options.container,
        style: BASEMAP_URL[this.theme],
        center: START,
        zoom: 15.5,
        pitch: this.tierValue === "high" ? 60 : 0,
        maxPitch: 70,
        // TransLink's licence asks for attribution wherever its data is shown; the Replay
        // page has no About page to carry it, so the map does.
        attributionControl: { compact: true, customAttribution: TRANSLINK_ATTRIBUTION },
        // OpenFreeMap's style is known good, so it is not validated again. Its three US
        // road-shield layers are dropped: Brisbane has none, and their filters print a
        // console warning for every road without a number.
        validateStyle: false,
        // MapLibre uses this for every later style too, so it reads the theme each time.
        // After a lost WebGL context it gets the style with the ride's own layers in it:
        // onStyle adds those.
        transformStyle: (_previous, next) => {
          const style = recolourBasemap(next, this.theme);
          return { ...style, layers: style.layers.filter((layer) => !/shield|^ride-/.test(layer.id)) };
        },
        // The camera rig drives the view; a touch must not fight it.
        interactive: false,
      });
    } catch (error) {
      throw new NoWebGLError(error);
    }
    const map = this.map;
    // Development only: the map in the browser console, for inspection.
    if (import.meta.env.DEV) (window as unknown as { __rideMap?: MapLibreMap }).__rideMap = map;
    map.on("styledataloading", () => {
      this.styleReady = false;
    });
    map.on("style.load", () => this.onStyle());
    map.on("sourcedata", (event) => {
      if (event.sourceId === "openmaptiles" && event.tile) this.tileArrived = true;
    });
    map.on("error", (event) => {
      const { sourceId, tile } = event as { sourceId?: string; tile?: unknown };
      console.error("map:", event.error?.message ?? event);
      if (this.usingFallbackStyle) return;
      if (sourceId === "openmaptiles") {
        if (this.tileArrived) return;
        // No tile on the event: the index that says where the tiles are failed. MapLibre
        // asks for it once, so no tile will come.
        if (!tile || ++this.tileFailures >= TILE_FAILURES) this.useFallbackStyle();
      } else if (!sourceId && !this.styleReady) {
        // With a style in place, one that fails later (a change of theme) leaves it there.
        this.useFallbackStyle();
      }
    });
    this.styleTimer = setTimeout(() => {
      if (!map.isStyleLoaded()) this.useFallbackStyle();
    }, STYLE_TIMEOUT_MS);
  }

  get tier(): Tier {
    return this.tierValue;
  }

  /** The app's theme changed: the ground, the buildings, the route and the light follow. */
  setTheme(theme: Theme): void {
    if (this.destroyed || theme === this.theme) return;
    this.theme = theme;
    if (this.usingFallbackStyle) this.map.setStyle(fallbackStyle(theme), FALLBACK_SWAP);
    else this.map.setStyle(BASEMAP_URL[theme]);
  }

  /** Drops to 2D for the rest of the ride (never back up, §5.4). */
  dropTo2d(reason: TierReason): void {
    if (this.destroyed || (this.tierValue === "2d" && reason !== "tiles")) return;
    const changed = this.tierValue !== "2d" || this.reason !== reason;
    this.tierValue = "2d";
    this.reason = this.reason === "tiles" ? "tiles" : reason;
    if (this.map.getLayer("ride-three")) this.map.removeLayer("ride-three");
    this.three?.onRemove(); // if a style was still loading, the map did not have the layer
    if (this.map.getLayer("ride-buildings")) this.map.removeLayer("ride-buildings");
    this.three = null;
    this.vehicle = null;
    for (const key of Object.keys(this.vehicles) as Mode[]) delete this.vehicles[key];
    this.ensureMarker();
    if (changed) this.onTierChange?.(this.tierValue, this.reason);
  }

  /** The route the vehicle follows, drawn as a line on the map. */
  setRoute(points: LatLon[] | null): void {
    this.route = points;
    this.drawRoute();
  }

  /** The trip's stops, marked on the route; the next one is larger and named. */
  setStops(stops: SceneStop[]): void {
    this.stops = stops;
    this.drawStops();
    this.nextStop?.remove();
    this.nextStop = null;
    const next = stops.find((stop) => stop.kind === "next");
    if (!next?.name || this.destroyed) return;
    const element = document.createElement("div");
    element.className = "ride-stop-name";
    // The sheet under the map says the same.
    element.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    // The sheet gives the platform or stop number.
    name.textContent = stopNameParts(next.name).name;
    element.append(name);
    this.nextStop = new Marker({ element, anchor: "bottom" }).setLngLat([next.point.lon, next.point.lat]).addTo(this.map);
  }

  setModels(models: PlacedModel[], hideFootprints: number[]): void {
    this.models = models;
    this.hidden = hideFootprints;
    if (this.three) for (const model of models) this.three.add(model.id, model.object);
    if (this.map.getLayer("ride-buildings")) this.map.setFilter("ride-buildings", this.buildingFilter());
  }

  /** Shows the vehicle model for this mode (a CityCat, or a bus for bus rides). */
  setVehicleMode(mode: Mode): void {
    this.vehicleMode = mode;
    this.ensureVehicle();
  }

  private ensureVehicle(): void {
    const mode = this.vehicleMode;
    if (!this.three || !mode) return;
    let mesh = this.vehicles[mode];
    if (!mesh) {
      mesh = new Mesh(mode === "ferry" ? buildCityCat() : buildBus(), new MeshLambertMaterial({ vertexColors: true }));
      mesh.name = mode === "ferry" ? "citycat" : "bus";
      mesh.visible = false;
      // Drawn just before a translucent vehicle, into the depth buffer only: the outside
      // then shows, not every wall, window and roof part through each other.
      const shell = new Mesh(mesh.geometry, new MeshLambertMaterial({ colorWrite: false, transparent: true }));
      shell.name = SHELL;
      shell.renderOrder = -1;
      mesh.add(shell);
      this.vehicles[mode] = mesh;
      this.three.add(mesh.name, mesh);
    }
    if (this.vehicle && this.vehicle !== mesh) this.vehicle.visible = false;
    this.vehicle = mesh;
    this.applyVehicleState();
  }

  /**
   * Where the overlay leaves the map free (px from the top and from the bottom): the
   * vehicle is centred between the top controls (plus room for a card) and the sheet.
   */
  setInsets(insets: { top?: number; bottom?: number }): void {
    if (insets.top !== undefined) this.topInset = Math.max(0, Math.round(insets.top));
    if (insets.bottom !== undefined) this.bottomInset = Math.max(0, Math.round(insets.bottom));
  }

  /** Live, Estimated or Stale: the vehicle is drawn solid or translucent to match. */
  setVehicleState(state: DataState): void {
    if (state === this.vehicleState) return;
    this.vehicleState = state;
    this.applyVehicleState();
  }

  private applyVehicleState(): void {
    const opacity = VEHICLE_OPACITY[this.vehicleState];
    const material = this.vehicle?.material;
    if (material instanceof MeshLambertMaterial) {
      const transparent = opacity < 1;
      if (material.transparent !== transparent) material.needsUpdate = true;
      material.transparent = transparent;
      material.opacity = opacity;
      material.depthWrite = !transparent;
      const shell = this.vehicle?.getObjectByName(SHELL);
      if (shell) shell.visible = transparent;
    }
    this.marker?.getElement().setAttribute("data-state", this.vehicleState);
  }

  /** One frame: the camera, and the vehicle where the estimator puts it (or nowhere). */
  update(view: RigView | null, pose: VehiclePose | null): void {
    if (this.destroyed) return;
    if (view) {
      const centre = fromLocal(view.centre);
      const high = this.tierValue === "high";
      this.map.jumpTo({
        center: [centre.lon, centre.lat],
        bearing: view.bearing,
        pitch: high ? view.pitch : 0,
        zoom: view.zoom,
        // In 3D the vehicle sits below the middle of the screen: nearer the camera, so it
        // reads larger, with more of the route ahead in view.
        padding: this.padding(high),
      });
    }
    if (this.vehicle) {
      this.vehicle.visible = pose !== null;
      if (pose) {
        this.vehicle.position.set(pose.point.x, 0, pose.point.z);
        this.vehicle.rotation.set(0, rotationYForBearing(pose.heading), 0);
        const box = this.vehicle.geometry.boundingBox;
        if (box) this.vehicle.scale.setScalar(vehicleScale(box.max.z - box.min.z, this.map.getZoom(), this.map.getCenter().lat));
      }
    }
    if (this.marker) {
      if (pose) {
        const at = fromLocal(pose.point);
        this.marker.setLngLat([at.lon, at.lat]).setRotation(pose.heading);
        if (!this.marker.getElement().isConnected) this.marker.addTo(this.map);
      } else {
        this.marker.remove();
      }
    }
  }

  /**
   * The vehicle sits in the middle of the map the overlay leaves free: below the title,
   * the state label and room for a card, above the sheet. In 3D that is low on the
   * screen, nearer the camera, so it reads larger with more of the route ahead in view.
   */
  private padding(high: boolean): { top: number; bottom: number; left: number; right: number } {
    const height = this.map.getContainer().clientHeight;
    // The sheet never takes more than 45 % of the map from the camera.
    const bottom = Math.min(this.bottomInset, Math.round(height * 0.45));
    const wanted = this.topInset === null ? (high ? Math.round(height * DEFAULT_TOP_SHARE) : 0) : this.topInset + CARD_ROOM_PX;
    const top = Math.max(0, Math.min(wanted, height - bottom - MIN_FREE_PX));
    return { top, bottom, left: 0, right: 0 };
  }

  /**
   * What the camera sees now: its distance to the map centre (MapLibre's
   * cameraToCenterDistance, 0.5·height / tan(fov / 2) pixels, in metres at the centre's
   * latitude), its pitch and half its horizontal field of view. Null before layout.
   */
  cameraGeometry(): CameraGeometry | null {
    const canvas = this.map.getCanvas();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return null;
    const halfFov = (this.map.getVerticalFieldOfView() * Math.PI) / 360;
    const worldPx = 512 * 2 ** this.map.getZoom();
    const metresPerPx = 1 / (metreInMercator(this.map.getCenter().lat) * worldPx);
    return {
      distanceM: ((0.5 * height) / Math.tan(halfFov)) * metresPerPx,
      pitchDeg: this.map.getPitch(),
      halfFovXDeg: (Math.atan((Math.tan(halfFov) * width) / height) * 180) / Math.PI,
    };
  }

  /**
   * Whether a point on the ground shows in the open part of the map: on screen, at least
   * `marginPx` below the top controls (so a tall landmark standing there is not cut off by
   * them) and above the sheet.
   */
  showsOnScreen(p: LatLon, marginPx = 40): boolean {
    const element = this.map.getContainer();
    const { x, y } = this.map.project([p.lon, p.lat]);
    const top = (this.topInset ?? 0) + marginPx;
    const bottom = element.clientHeight - this.bottomInset;
    return x >= 0 && x <= element.clientWidth && y >= top && y <= bottom;
  }

  stats(): SceneStats {
    return {
      tier: this.tierValue,
      tierReason: this.reason,
      drawCalls: this.three?.drawCalls ?? 0,
      triangles: this.three?.triangles ?? 0,
      models: this.models.map(({ id, triangles, drawCalls, sourceMeshes, placeholder }) => ({
        id,
        triangles,
        drawCalls,
        sourceMeshes,
        placeholder,
      })),
      warmUps: { ...(this.three?.warmUps ?? {}) },
    };
  }

  destroy(): void {
    this.destroyed = true;
    if (this.styleTimer) clearTimeout(this.styleTimer);
    this.marker?.remove();
    this.nextStop?.remove();
    this.map.remove();
  }

  /** Every style load (the first, a change of theme, or the fallback): add the ride's layers. */
  private onStyle(): void {
    if (this.styleTimer) clearTimeout(this.styleTimer);
    const map = this.map;
    this.styleReady = true;
    this.drawRoute();
    if (this.tierValue === "high" && !this.usingFallbackStyle) {
      const look = LOOK[this.theme];
      map.setLight({ anchor: "map", position: [1.15, SUN_AZIMUTH, SUN_POLAR], color: "#ffffff", intensity: look.shading });
      const labels = this.firstLabel();
      map.addLayer(
        {
          id: "ride-buildings",
          type: "fill-extrusion",
          source: "openmaptiles",
          "source-layer": "building",
          minzoom: 14,
          filter: this.buildingFilter(),
          paint: {
            "fill-extrusion-color": buildingColour(this.theme),
            "fill-extrusion-height": ["coalesce", ["get", "render_height"], 0],
            "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
            "fill-extrusion-opacity": 1,
          },
        },
        labels,
      );
      if (!this.three) {
        this.three = new ThreeLayer((error) => {
          console.error("3D layer failed; continuing in 2D:", error);
          // Leave MapLibre's render pass before changing its layers.
          setTimeout(() => this.dropTo2d("three"), 0);
        });
        for (const model of this.models) this.three.add(model.id, model.object);
        this.ensureVehicle();
      }
      this.three.setTheme(this.theme);
      // MapLibre keeps a custom layer when it can turn the old style into the new one.
      if (map.getLayer("ride-three")) map.moveLayer("ride-three", labels);
      else map.addLayer(this.three, labels);
      this.drawStops();
    } else {
      this.drawStops();
      this.ensureMarker();
    }
  }

  /**
   * The first of the labels on top of the map: the ride's layers go under them, over all
   * the rest. The dark style also has labels between its roads, which do not count.
   */
  private firstLabel(): string | undefined {
    const layers = this.map.getStyle().layers.filter((layer) => !layer.id.startsWith("ride-"));
    let first = layers.length;
    while (layers[first - 1]?.type === "symbol") first -= 1;
    return layers[first]?.id;
  }

  private buildingFilter(): FilterSpecification {
    const base: FilterSpecification = ["!=", ["get", "hide_3d"], true];
    return this.hidden.length > 0 ? ["all", base, ["!", ["in", ["id"], ["literal", this.hidden]]]] : base;
  }

  private drawRoute(): void {
    const map = this.map;
    if (!this.styleReady) return;
    const data: Feature = {
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: (this.route ?? []).map((p) => [p.lon, p.lat]) },
    };
    const source = map.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined;
    if (source) source.setData(data);
    else map.addSource(ROUTE_SOURCE, { type: "geojson", data });
    if (map.getLayer("ride-route")) return;
    // A live ride's route can arrive after the buildings: it still goes under them.
    const before = map.getLayer("ride-buildings") ? "ride-buildings" : this.firstLabel();
    const { route, routeEdge } = LOOK[this.theme];
    const line = (id: string, colour: string, thin: number, thick: number): LineLayerSpecification => ({
      id,
      type: "line",
      source: ROUTE_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": colour, "line-width": ["interpolate", ["linear"], ["zoom"], 12, thin, 17, thick] },
    });
    map.addLayer(line("ride-route-edge", routeEdge, 5, 14), before);
    map.addLayer(line("ride-route", route, 3, 9), before);
  }

  /** The stops' dots: over the buildings, since most stations have a roof, and under the vehicle. */
  private drawStops(): void {
    const map = this.map;
    if (!this.styleReady) return;
    const data: FeatureCollection = {
      type: "FeatureCollection",
      features: this.stops.map(({ point, kind }) => ({
        type: "Feature",
        properties: { kind },
        geometry: { type: "Point", coordinates: [point.lon, point.lat] },
      })),
    };
    const source = map.getSource(STOPS_SOURCE) as GeoJSONSource | undefined;
    if (source) source.setData(data);
    else map.addSource(STOPS_SOURCE, { type: "geojson", data });
    if (map.getLayer("ride-stops")) return;
    const before = map.getLayer("ride-three") ? "ride-three" : this.firstLabel();
    const { route, routeEdge, stop } = LOOK[this.theme];
    const [thin, thick] = STOP_RING;
    const ring: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 12, thin, 17, thick];
    map.addLayer(
      { id: "ride-stops-edge", type: "circle", source: STOPS_SOURCE, paint: { "circle-color": routeEdge, "circle-pitch-scale": "viewport", "circle-radius": stopRadius(6) } },
      before,
    );
    map.addLayer(
      {
        id: "ride-stops",
        type: "circle",
        source: STOPS_SOURCE,
        paint: { "circle-color": stop, "circle-pitch-scale": "viewport", "circle-radius": stopRadius(0), "circle-stroke-color": route, "circle-stroke-width": ring },
      },
      before,
    );
  }

  private useFallbackStyle(): void {
    if (this.usingFallbackStyle || this.destroyed) return;
    console.warn("OpenFreeMap tiles are unavailable; the ride continues in 2D on a plain background.");
    this.usingFallbackStyle = true;
    this.dropTo2d("tiles");
    this.styleReady = false;
    this.map.setStyle(fallbackStyle(this.theme), FALLBACK_SWAP);
  }

  /** The 2D vehicle: a marker pointing along the route. */
  private ensureMarker(): void {
    if (this.marker) return;
    const element = document.createElement("div");
    element.className = "ride-marker";
    element.setAttribute("aria-hidden", "true");
    element.setAttribute("data-state", this.vehicleState);
    this.marker = new Marker({ element, rotationAlignment: "map", pitchAlignment: "map" });
  }
}
