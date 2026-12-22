// The Ride view's scene (design plan §4.2 "Scene"): OpenFreeMap's map with white-box
// building extrusions, and a three.js custom layer drawing the landmarks and the
// followed vehicle in local metres (§3.7), in fixed daytime light (M6). It owns the
// quality tier: High, or 2D when three.js cannot start, the frames are too slow, or the
// map tiles fail (§5.4).

import type { Feature } from "geojson";
import {
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  Map as MapLibreMap,
  Marker,
  type StyleSpecification,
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
import { BASEMAP, BASEMAP_URL, recolourBasemap } from "../../lib/basemap";
import type { LatLon } from "../geo";
import type { Mode } from "../snapshot";
import type { CameraGeometry, RigView } from "./cameraRig";
import { fromLocal, localToMercatorMatrix, type LocalPoint, metreInMercator, rotationYForBearing } from "./localFrame";
import type { PlacedModel } from "./landmarkModels";
import type { Tier, TierReason } from "./qualityTier";
import { buildBus, buildCityCat } from "./vehicleModels";

setWorkerUrl(workerUrl);

/** Fixed daytime (M6): the light map, whatever the app's theme. */
const STYLE_URL = BASEMAP_URL.light;
const START: [number, number] = [153.0275, -27.4725];

/**
 * The art style board's day palette for buildings: one light grey, brighter with height,
 * so the city reads as a white-box model (§3.4).
 */
const BUILDING_COLOUR: ExpressionSpecification = ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 0], 0, "#d4d7d9", 60, "#e6e8e9", 150, "#f6f7f7"];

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

const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": BASEMAP.light.land } }],
};

const ROUTE_SOURCE = "ride-route";
const TRANSLINK_ATTRIBUTION =
  'Contains <a href="https://translink.com.au/about-translink/open-data">Translink data</a> © State of Queensland (CC BY 4.0)';

/**
 * How solid the vehicle is drawn in each data state (§4.4): solid while Live, translucent
 * but moving while Estimated, fainter still when Stale (where it has stopped). Strong
 * steps, so the change reads in a compressed phone video.
 */
export const VEHICLE_OPACITY: Record<DataState, number> = { live: 1, estimated: 0.42, stale: 0.28 };
/**
 * Room kept under the title and state label for one window-side card (px), so a card
 * never covers the vehicle. On a phone a card is one line (about 44 px, plus the gap).
 */
export const CARD_ROOM_PX = 56;
/** The vehicle always has at least this much height of map to sit in (px). */
const MIN_FREE_PX = 140;
/** Before the overlay is measured: the vehicle sits this far down the map, as in M6.3. */
const DEFAULT_TOP_SHARE = 0.3;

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
    this.scene.add(new AmbientLight(0xffffff, 1.05));
    const sun = new DirectionalLight(0xffffff, 1.9);
    const az = (SUN_AZIMUTH * Math.PI) / 180;
    const el = ((90 - SUN_POLAR) * Math.PI) / 180;
    // Local frame: x east, y up, z south.
    sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(500);
    this.scene.add(sun);
  }

  onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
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
  private hidden: number[] = [];
  private marker: Marker | null = null;
  private styleTimer: ReturnType<typeof setTimeout> | null = null;
  private tileFailures = 0;
  private tileArrived = false;
  private usingFallbackStyle = false;
  /** Between a style's "style.load" and the next setStyle: layers can be added. */
  private styleReady = false;
  private destroyed = false;

  constructor(options: RideSceneOptions) {
    this.onTierChange = options.onTierChange;
    if (options.forceTier === "2d") {
      this.tierValue = "2d";
      this.reason = "forced";
    }
    try {
      this.map = new MapLibreMap({
        container: options.container,
        style: STYLE_URL,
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
        transformStyle: (_previous, next) => {
          const style = recolourBasemap(next, "light");
          return { ...style, layers: style.layers.filter((layer) => !/shield/.test(layer.id)) };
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
      } else if (!sourceId && !map.isStyleLoaded()) {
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

  /** Drops to 2D for the rest of the ride (never back up, §5.4). */
  dropTo2d(reason: TierReason): void {
    if (this.destroyed || (this.tierValue === "2d" && reason !== "tiles")) return;
    const changed = this.tierValue !== "2d" || this.reason !== reason;
    this.tierValue = "2d";
    this.reason = this.reason === "tiles" ? "tiles" : reason;
    if (this.map.getLayer("ride-three")) this.map.removeLayer("ride-three");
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
      // A translucent hull must not hide the water and buildings behind it.
      material.depthWrite = !transparent;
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
        // reads larger at its true size, with more of the route ahead in view.
        padding: this.padding(high),
      });
    }
    if (this.vehicle) {
      this.vehicle.visible = pose !== null;
      if (pose) {
        this.vehicle.position.set(pose.point.x, 0, pose.point.z);
        this.vehicle.rotation.set(0, rotationYForBearing(pose.heading), 0);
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
    this.map.remove();
  }

  /** Every style load (the first, or the fallback) drops custom layers: add them again. */
  private onStyle(): void {
    if (this.styleTimer) clearTimeout(this.styleTimer);
    const map = this.map;
    this.styleReady = true;
    this.drawRoute();
    if (this.tierValue === "high" && !this.usingFallbackStyle) {
      map.setLight({ anchor: "map", position: [1.15, SUN_AZIMUTH, SUN_POLAR], color: "#ffffff", intensity: 0.35 });
      const firstSymbol = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
      map.addLayer(
        {
          id: "ride-buildings",
          type: "fill-extrusion",
          source: "openmaptiles",
          "source-layer": "building",
          minzoom: 14,
          filter: this.buildingFilter(),
          paint: {
            "fill-extrusion-color": BUILDING_COLOUR,
            "fill-extrusion-height": ["coalesce", ["get", "render_height"], 0],
            "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
            "fill-extrusion-opacity": 1,
          },
        },
        firstSymbol,
      );
      const three = new ThreeLayer((error) => {
        console.error("3D layer failed; continuing in 2D:", error);
        // Leave MapLibre's render pass before changing its layers.
        setTimeout(() => this.dropTo2d("three"), 0);
      });
      this.three = three;
      map.addLayer(three, firstSymbol);
      for (const model of this.models) three.add(model.id, model.object);
      this.ensureVehicle();
    } else {
      this.ensureMarker();
    }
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
    if (source) {
      source.setData(data);
      return;
    }
    map.addSource(ROUTE_SOURCE, { type: "geojson", data });
    const firstSymbol = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
    map.addLayer(
      {
        id: "ride-route",
        type: "line",
        source: ROUTE_SOURCE,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#0f766e", "line-opacity": 0.45, "line-width": ["interpolate", ["linear"], ["zoom"], 12, 2, 17, 6] },
      },
      firstSymbol,
    );
  }

  private useFallbackStyle(): void {
    if (this.usingFallbackStyle || this.destroyed) return;
    console.warn("OpenFreeMap tiles are unavailable; the ride continues in 2D on a plain background.");
    this.usingFallbackStyle = true;
    this.dropTo2d("tiles");
    this.styleReady = false;
    // Without its own `transformStyle`, setStyle takes the constructor's, and MapLibre then
    // waits for the previous style to load before it swaps: here that never happens. The
    // fallback needs no transform, and replaces the old style whole (no diff).
    this.map.setStyle(FALLBACK_STYLE, { diff: false, transformStyle: undefined });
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
