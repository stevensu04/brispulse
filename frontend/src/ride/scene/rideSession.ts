// One ride, wired together (design plan §4.3): the data loop feeds the estimator from a
// data source (live or replay); the frame loop reads the estimate for "now", moves the
// camera rig and the vehicle, and lets MapLibre draw. Kept out of React so the frame
// loop never waits on a render.

import { type Estimate, Estimator } from "../estimator";
import type { Theme } from "../../lib/theme";
import { type LatLon, Polyline } from "../geo";
import { type GuideCard, HeadsUp, LandmarkGuide, type LandmarkManifest, parseManifest } from "../landmarks";
import { OverlayModel, type OverlayState, sameOverlay, stopMarks } from "../overlay";
import { type ShapeCheck, type ShapePack, resolveShape } from "../shapes";
import type { Mode, TripSnapshot } from "../snapshot";
import { ReplayTripSource, type ReplaySpeed } from "../replaySource";
import type { SourceStatus, TripDataSource } from "../source";
import type { StopRef } from "../tripProgress";
import { keepScreenOn, type WakeLockState } from "../wakeLock";
import { CameraRig, DistanceSmoother, followBearing, framingBearing, type RigTarget } from "./cameraRig";
import { LANDMARKS_BASE, SHAPES_URL } from "./config";
import { hiddenFootprints, loadLandmarkModels } from "./landmarkModels";
import { type LocalPoint, localBearing, toLocal } from "./localFrame";
import { type Tier, TierMonitor, type TierReason } from "./qualityTier";
import { NoWebGLError, RideScene, type SceneStats, type VehiclePose } from "./rideScene";

/** The vehicle faces along the route between these distances behind and ahead (m). */
const HEADING_CHORD_M = 20;
/** The overlay is worked out this often (ms); the guide's cards are checked every frame. */
const OVERLAY_EVERY_MS = 250;

export interface RideState {
  source: SourceStatus;
  /** Route number and headsign once the first snapshot arrives. */
  title: string | null;
  /** `ok` / `unverified` snap to the route; anything else shows reported positions. */
  shape: ShapeCheck["status"] | "pending";
  tier: Tier;
  tierReason: TierReason | null;
  /** Set when the map cannot be drawn at all. */
  fatal: string | null;
  /** A replay's "REPLAY · recorded <date>" (and speed), shown at all times. */
  replayLabel: string | null;
  /** The overlay (data state, next stop, ETA range, track bar, cards, banner); null until placed. */
  overlay: OverlayState | null;
  /** Whether the screen is kept on (§4.6); null until known. */
  screen: WakeLockState | null;
  /** A replay's playback speed; null for a live ride. */
  replaySpeed: ReplaySpeed | null;
}

export interface FrameStats {
  /** Average frame time over the last second, ms. */
  frameMs: number;
  fps: number;
  scene: SceneStats | null;
}

export interface RideSessionOptions {
  container: HTMLElement;
  source: TripDataSource;
  /** A replay's own shape (it never depends on the pack, §3.3). */
  shape?: LatLon[];
  replayLabel?: string | null;
  /** Known up front for a replay; a live ride learns it from the first snapshot. */
  mode?: Mode;
  theme?: Theme;
  forceTier?: Tier | null;
}

type Listener = () => void;

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

export class RideSession {
  private readonly source: TripDataSource;
  private scene: RideScene | null = null;
  private readonly rig = new CameraRig();
  private readonly smoother = new DistanceSmoother();
  private readonly monitor = new TierMonitor();
  private estimator: Estimator | null = null;
  private shapeLine: Polyline | null = null;
  /** The ride's mode, fixed with the shape: it decides how the camera looks ahead. */
  private mode: Mode = "ferry";
  private readonly pending: TripSnapshot[] = [];
  private pack: Promise<ShapePack | null> | null = null;
  private latestReport: { point: LatLon; heading: number | null } | null = null;
  private overlay: OverlayModel | null = null;
  private manifest: LandmarkManifest | null = null;
  private guide: LandmarkGuide | null = null;
  /** The guide's cards: the camera frames their landmarks (`frameLandmark`). */
  private cards: GuideCard[] = [];
  /** The cards the rider sees: a card goes once its landmark is on screen (`HeadsUp`). */
  private shownCards: GuideCard[] = [];
  private readonly headsUp = new HeadsUp();
  private lastOverlayAt = -Infinity;
  /** What the map's stops were last drawn from, to draw them again only when it changes. */
  private stopsShown = "";
  private releaseScreen: (() => void) | null = null;
  /** Set when the page comes back: the next frame jumps to the estimate instead of gliding. */
  private snapNext = false;
  private state: RideState;
  private readonly listeners = new Set<Listener>();
  private unsubscribe: (() => void) | null = null;
  private frame: number | null = null;
  private lastFrameAt: number | null = null;
  private readonly frameTimes: number[] = [];
  private readonly forceTier: Tier | null;
  private stopped = false;

  constructor(private readonly options: RideSessionOptions) {
    this.source = options.source;
    this.forceTier = options.forceTier ?? null;
    this.state = {
      source: this.source.status(),
      title: null,
      shape: "pending",
      tier: this.forceTier ?? "high",
      tierReason: this.forceTier === "2d" ? "forced" : null,
      fatal: null,
      replayLabel: options.replayLabel ?? null,
      overlay: null,
      screen: null,
      replaySpeed: this.source instanceof ReplayTripSource ? this.source.speed : null,
    };
  }

  /** The state for the overlay; a new object whenever something changes. */
  getState = (): RideState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  start(): void {
    try {
      this.scene = new RideScene({
        container: this.options.container,
        theme: this.options.theme,
        forceTier: this.forceTier,
        onTierChange: (tier, reason) => this.setState({ tier, tierReason: reason }),
      });
    } catch (error) {
      const message = error instanceof NoWebGLError ? error.message : "The map could not start.";
      console.error(message, error);
      this.setState({ fatal: message });
      return;
    }
    if (this.options.mode) this.scene.setVehicleMode(this.options.mode);
    if (this.options.shape) this.useShape(new Polyline(this.options.shape), "ok");
    else this.pack = fetchJson(SHAPES_URL).then(
      (json) => json as ShapePack,
      (error) => {
        console.warn("shapes.json could not be loaded:", error);
        return null;
      },
    );
    void this.loadLandmarks();
    this.unsubscribe = this.source.subscribe((event) => {
      if (event.type === "status") this.setState({ source: event.status });
      else this.onSnapshot(event.snapshot);
    });
    this.source.start();
    this.frame = requestAnimationFrame(this.tick);
    this.releaseScreen = keepScreenOn({
      onChange: (screen) => this.setState({ screen }),
      onReturn: () => this.resync(),
    });
  }

  /**
   * Safari runs nothing while the page is hidden (spike S4), so on return the ride jumps
   * to where the vehicle is now rather than gliding there, and a live ride asks for the
   * trip at once instead of waiting for its next poll. A replay's clock has kept going,
   * as a live trip would have.
   */
  private resync(): void {
    this.smoother.reset();
    this.snapNext = true;
    this.lastOverlayAt = -Infinity;
    if (this.source.kind === "live") {
      this.source.stop();
      this.source.start();
    }
  }

  /** 1× or 4× for a replay (§4.8), without a jump in its time. */
  setReplaySpeed(speed: ReplaySpeed): void {
    if (!(this.source instanceof ReplayTripSource) || this.source.speed === speed) return;
    this.source.setSpeed(speed);
    this.setState({ replaySpeed: speed });
  }

  setTheme(theme: Theme): void {
    this.scene?.setTheme(theme);
  }

  stop(): void {
    this.stopped = true;
    this.releaseScreen?.();
    this.releaseScreen = null;
    this.unsubscribe?.();
    this.source.stop();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.scene?.destroy();
    this.scene = null;
  }

  frameStats(): FrameStats {
    const n = this.frameTimes.length;
    const mean = n > 0 ? this.frameTimes.reduce((a, b) => a + b, 0) / n : 0;
    return { frameMs: mean, fps: mean > 0 ? 1000 / mean : 0, scene: this.scene?.stats() ?? null };
  }

  private setState(patch: Partial<RideState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private async loadLandmarks(): Promise<void> {
    try {
      const manifest = parseManifest(await fetchJson(`${LANDMARKS_BASE}manifest.json`));
      this.manifest = manifest;
      this.makeGuide();
      const models = await loadLandmarkModels(manifest, LANDMARKS_BASE);
      if (!this.stopped) this.scene?.setModels(models, hiddenFootprints(manifest));
    } catch (error) {
      console.warn("landmarks could not be loaded; riding without them:", error);
    }
  }

  private onSnapshot(snapshot: TripSnapshot): void {
    if (this.state.title === null) {
      const title = [snapshot.routeShortName, snapshot.headsign ? `to ${snapshot.headsign}` : null]
        .filter(Boolean)
        .join(" · ");
      this.setState({ title: title || null });
      this.scene?.setVehicleMode(snapshot.mode);
    }
    if (snapshot.vehicle) this.noteReport(snapshot.vehicle);
    this.overlay?.ingest(snapshot);
    if (this.estimator) {
      this.estimator.ingest(snapshot);
      return;
    }
    this.pending.push(snapshot);
    if (this.state.shape === "pending" && this.pack && this.pending.length === 1) void this.resolveLiveShape(snapshot);
  }

  /** Live rides: the trip's shape from the pack, checked against its version (§3.3). */
  private async resolveLiveShape(first: TripSnapshot): Promise<void> {
    const pack = await this.pack;
    if (this.stopped) return;
    const check = resolveShape(pack, first.shapeId, first.staticVersion);
    if (check.shape) this.useShape(check.shape, check.status);
    else {
      console.warn(`route shapes outdated (${check.status}): showing reported positions without snapping`);
      this.setState({ shape: check.status });
    }
  }

  private useShape(shape: Polyline, status: ShapeCheck["status"]): void {
    this.shapeLine = shape;
    const mode = this.options.mode ?? this.pending[0]?.mode ?? "ferry";
    this.mode = mode;
    this.estimator = new Estimator(shape, mode);
    this.overlay = new OverlayModel(this.estimator);
    this.makeGuide();
    for (const snapshot of this.pending.splice(0)) {
      this.estimator.ingest(snapshot);
      this.overlay.ingest(snapshot);
    }
    const points: LatLon[] = [];
    const step = Math.max(10, shape.length / 2000);
    for (let s = 0; s < shape.length; s += step) points.push(shape.pointAt(s));
    points.push(shape.pointAt(shape.length));
    this.scene?.setRoute(points);
    this.setState({ shape: status });
  }

  /** The window-side guide needs both the trip's shape and the manifest. */
  private makeGuide(): void {
    if (this.guide || !this.manifest || !this.shapeLine) return;
    this.guide = new LandmarkGuide(this.shapeLine, this.manifest);
  }

  /** The rider's stop (or none): its alerts can fire again. */
  setDestination(stop: StopRef | null): void {
    this.overlay?.setDestination(stop);
    this.lastOverlayAt = -Infinity;
  }

  /** Pixels of the map covered by the overlay at the top (title, label) and bottom (sheet). */
  setInsets = (insets: { top?: number; bottom?: number }): void => {
    this.scene?.setInsets(insets);
  };

  /** Clears the banner before its time (the rider closed it). */
  dismissBanner(): void {
    this.overlay?.dismissBanner();
    this.lastOverlayAt = -Infinity;
  }

  /** The overlay for this moment (a few times a second), and the vehicle's look to match. */
  private refreshOverlay(estimate: Estimate, shownS: number, time: number): void {
    if (!this.overlay) return;
    this.scene?.setVehicleState(estimate.state);
    const overlay = this.overlay.update(this.source.latest(), estimate, shownS, this.shownCards, this.source.now(), time);
    if (!sameOverlay(overlay, this.state.overlay)) this.setState({ overlay });
    this.showStops(overlay);
  }

  /** Every stop on the route line, where the route passes it rather than at its kerb. */
  private showStops(overlay: OverlayState): void {
    const shape = this.shapeLine;
    if (!shape || !this.estimator) return;
    const marks = stopMarks(this.estimator.placedStops, overlay);
    const key = JSON.stringify(marks);
    if (key === this.stopsShown) return;
    this.stopsShown = key;
    this.scene?.setStops(marks.map(({ s, name, kind }) => ({ point: shape.pointAt(s), name, kind })));
  }

  /** Without a shape, the vehicle stands at its last reported position, facing its last move. */
  private noteReport(vehicle: { lat: number; lon: number }): void {
    const point = { lat: vehicle.lat, lon: vehicle.lon };
    const previous = this.latestReport;
    if (previous && previous.point.lat === point.lat && previous.point.lon === point.lon) return;
    const heading = previous ? localBearing(toLocal(previous.point), toLocal(point)) : null;
    this.latestReport = { point, heading };
  }

  private tick = (time: number): void => {
    if (this.stopped) return;
    this.frame = requestAnimationFrame(this.tick);
    const dtMs = this.lastFrameAt === null ? 0 : time - this.lastFrameAt;
    this.lastFrameAt = time;
    if (dtMs > 0 && dtMs < 1000) {
      this.frameTimes.push(dtMs);
      if (this.frameTimes.length > 60) this.frameTimes.shift();
    }
    const scene = this.scene;
    if (!scene) return;
    if (scene.tier === "high" && this.forceTier !== "high" && !document.hidden && this.monitor.sample(time, dtMs)) {
      console.warn("Frames are slower than 30 fps; switching the ride to 2D.");
      scene.dropTo2d("slow");
    }
    const pose = this.pose(dtMs / 1000);
    if (!pose) {
      scene.update(null, null);
      return;
    }
    const view = this.snapNext ? this.rig.reset(pose.target) : this.rig.update(pose.target, dtMs / 1000);
    this.snapNext = false;
    scene.update(view, pose.vehicle);
    if (pose.estimate && pose.s !== null) {
      // The cards follow the vehicle as it is shown, so a card never runs ahead of the picture.
      this.cards = this.guide?.update(pose.s, this.source.now()) ?? [];
      const shown = this.headsUp.update(this.cards, time / 1000, (card) => this.landmarkOnScreen(card));
      const changed = shown.length !== this.shownCards.length || shown.some((c, i) => c.label !== this.shownCards[i]?.label);
      if (changed) this.shownCards = shown;
      if (changed || time - this.lastOverlayAt >= OVERLAY_EVERY_MS) {
        this.lastOverlayAt = time;
        this.refreshOverlay(pose.estimate, pose.s, time);
      }
    }
  };

  /**
   * While a point landmark's card says left or right, the camera turns round the vehicle
   * to bring the landmark into the picture (`framingBearing`); otherwise it looks along
   * the route. It keeps framing after the card itself has gone (`HeadsUp`). Only in 3D:
   * the 2D tier draws no landmarks. The rig's bearing spring makes both turns gentle.
   */
  private frameLandmark(vehicle: LocalPoint, forward: number): number {
    const scene = this.scene;
    if (!scene || scene.tier !== "high" || !this.manifest) return forward;
    for (const card of this.cards) {
      if (card.position !== "left" && card.position !== "right") continue;
      const landmark = this.manifest.landmarks.find((l) => l.id === card.landmarkId);
      if (landmark?.kind !== "point") continue;
      const camera = scene.cameraGeometry();
      if (!camera) return forward;
      return framingBearing(vehicle, toLocal(landmark.position), forward, card.position, camera);
    }
    return forward;
  }

  /** Whether a point landmark's model is in the picture (3D only: in 2D the card is all there is). */
  private landmarkOnScreen(card: GuideCard): boolean {
    const scene = this.scene;
    if (!scene || scene.tier !== "high" || !this.manifest) return false;
    const landmark = this.manifest.landmarks.find((l) => l.id === card.landmarkId);
    return landmark?.kind === "point" && scene.showsOnScreen(landmark.position);
  }

  /** Where the vehicle is now, and what the camera should follow. */
  private pose(dt: number): { vehicle: VehiclePose; target: RigTarget; estimate: Estimate | null; s: number | null } | null {
    const shape = this.shapeLine;
    if (this.estimator && shape) {
      const estimate = this.estimator.at(this.source.now());
      if (estimate.s === null) return null;
      const s = this.smoother.update(estimate.s, dt, estimate.speed);
      const point = toLocal(shape.pointAt(s));
      const heading = localBearing(toLocal(shape.pointAt(s - HEADING_CHORD_M)), toLocal(shape.pointAt(s + HEADING_CHORD_M)));
      const lookBearing = this.frameLandmark(point, followBearing(shape, s, this.mode));
      return { vehicle: { point, heading }, target: { point, lookBearing, speed: this.smoother.speed }, estimate, s };
    }
    if (this.state.shape !== "pending" && this.latestReport) {
      const point = toLocal(this.latestReport.point);
      const heading = this.latestReport.heading ?? 0;
      return { vehicle: { point, heading }, target: { point, lookBearing: heading, speed: null }, estimate: null, s: null };
    }
    return null;
  }
}
