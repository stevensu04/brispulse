// The camera rig (design plan §4.2, §4.3): a third-person camera following the vehicle,
// moved every frame by critically damped springs, so it never snaps. A shaky camera
// ruins a video.
//
// Each frame it is given `point(s)` (where the vehicle is) and the bearing the route
// goes along there (`followBearing`), and returns the map's centre, bearing,
// pitch and zoom. The centre is followed closely, the bearing more gently (a coarse
// ferry shape turns in steps at its vertices; the spring rounds them off), and the zoom
// slowly, from the vehicle's speed: close in at a stop, wider when cruising.

import type { Polyline } from "../geo";
import type { Mode } from "../snapshot";
import { type LocalPoint, localBearing, toLocal } from "./localFrame";

/** A bus camera looks along the route this far ahead (§4.3: `tangent(s + 40 m)`). */
export const BUS_LOOK_AHEAD_M = 40;
/**
 * A ferry camera looks along the chord from this far behind the vehicle to this far ahead
 * (m). TransLink's ferry shapes are coarse (about 100 m between points) and dip into each
 * pontoon, so `tangent(s + 40 m)` swung 136° (median, up to 240°) within 80 m of a stop
 * on the two replays and turned the camera into the city-side towers while the CityCat
 * was docked (seen on the iPhone 13 Pro at Riverside, 2026-12-20). This chord swings 15°
 * (median, up to 45°) there, and stays within 3° (median, 11° at the 90th percentile)
 * of the old direction between stops.
 */
export const FERRY_LOOK = { behindM: 200, aheadM: 300 } as const;

/** Compass bearing the follow camera looks along at distance `s` (degrees). */
export function followBearing(shape: Polyline, s: number, mode: Mode): number {
  if (mode === "ferry") {
    return localBearing(toLocal(shape.pointAt(s - FERRY_LOOK.behindM)), toLocal(shape.pointAt(s + FERRY_LOOK.aheadM)));
  }
  const ahead = shape.tangentAt(s + BUS_LOOK_AHEAD_M);
  // tangentAt is [east, north]; the local frame's z points south.
  return localBearing({ x: 0, z: 0 }, { x: ahead[0], z: -ahead[1] });
}

/** What the camera sees, read from the map each frame. */
export interface CameraGeometry {
  /** From the camera to the point it looks at (the vehicle), metres. */
  distanceM: number;
  /** Degrees from straight down, as MapLibre's pitch. */
  pitchDeg: number;
  /** Half the horizontal field of view, degrees. */
  halfFovXDeg: number;
}

/**
 * While a point landmark's card is up (§4.7), the camera turns round the vehicle so the
 * landmark is in the picture. On a phone held upright the view is only about ±10.5°
 * wide, so a landmark "on your right" 100-200 m away was off the edge for most of the
 * Wheel card on the replays (seen on the iPhone 13 Pro, 2026-12-20).
 */
export const FRAMING = {
  /** Where the landmark's foot sits across the screen: 0 the centre, 1 the edge. */
  screenShare: 0.5,
  /** The camera never turns further than this from the direction of travel (degrees). */
  maxTurnDeg: 75,
  /**
   * The camera also pulls back to at most this zoom (16.8 cruising, 17.5 stopped), so a
   * landmark 300-400 m away shows below the card and the state label instead of behind
   * them. Tried at 390 × 700 on citycat-1 (2026-12-21): at 16.8 the card covered the
   * Wheel; 16 cleared it but left the CityCat a speck; 16.5 clears it with the title
   * panel folded and just touches the card with it open.
   */
  maxZoom: 16.5,
} as const;

/**
 * The bearing that puts `landmark` `FRAMING.screenShare` of the way from the centre to the
 * `side` edge of the screen, with the camera still centred on `vehicle`. A point on the
 * ground at bearing φ from the view direction and r metres from the vehicle shows at
 * tan(x) = r·sin φ / (d + r·sin p·cos φ) across a camera d metres away at pitch p, which
 * solves in closed form for φ. The turn is limited to `FRAMING.maxTurnDeg` from
 * `forward`, so a landmark left behind is let go rather than followed backwards.
 */
export function framingBearing(
  vehicle: LocalPoint,
  landmark: LocalPoint,
  forward: number,
  side: "left" | "right",
  camera: CameraGeometry,
): number {
  const r = Math.hypot(landmark.x - vehicle.x, landmark.z - vehicle.z);
  if (r < 1) return forward;
  const toLandmark = localBearing(vehicle, landmark);
  const t = (side === "right" ? 1 : -1) * FRAMING.screenShare * Math.tan(camera.halfFovXDeg * RAD);
  const sinPitch = Math.sin(camera.pitchDeg * RAD);
  const a = r;
  const b = t * r * sinPitch;
  const phi = Math.atan2(b, a) + Math.asin(clamp((t * camera.distanceM) / Math.hypot(a, b), -1, 1));
  const turn = clamp(unwrapNear(toLandmark - phi / RAD, forward) - forward, -FRAMING.maxTurnDeg, FRAMING.maxTurnDeg);
  return (((forward + turn) % 360) + 360) % 360;
}

const RAD = Math.PI / 180;

/** The follow camera's limits (§5.2): zoom 15.5-17.5, pitch about 60°. */
export const RIG_LIMITS = { minZoom: 15.5, maxZoom: 17.5, pitch: 60 } as const;

export interface RigOptions {
  /** Spring stiffness (natural frequency, 1/s) for the centre, bearing and zoom. */
  centreOmega: number;
  bearingOmega: number;
  zoomOmega: number;
  /** At or above this speed (m/s) the camera sits at `cruiseZoom`. */
  cruiseSpeed: number;
  /** Zoom when stopped, and when cruising. Both inside RIG_LIMITS. */
  stoppedZoom: number;
  cruiseZoom: number;
  pitch: number;
  /** A frame longer than this (s) is treated as this long: a hidden tab pauses rAF. */
  maxStep: number;
}

export const DEFAULT_RIG: RigOptions = {
  centreOmega: 4,
  bearingOmega: 1.6,
  zoomOmega: 0.5,
  cruiseSpeed: 11,
  stoppedZoom: 17.5,
  cruiseZoom: 16.8,
  pitch: RIG_LIMITS.pitch,
  maxStep: 0.25,
};

export interface RigTarget {
  /** The vehicle, `point(s)`, in local metres. */
  point: LocalPoint;
  /** Compass bearing to look along (`followBearing`), degrees. */
  lookBearing: number;
  /** Metres per second along the route; null when unknown (keeps the current zoom). */
  speed: number | null;
  /** At most this zoom, while a landmark is framed (`FRAMING.maxZoom`). */
  maxZoom?: number;
}

export interface RigView {
  centre: LocalPoint;
  /** Degrees, in [0, 360). */
  bearing: number;
  pitch: number;
  zoom: number;
}

/** One spring value with its velocity. */
interface Spring {
  x: number;
  v: number;
}

/**
 * Advances a critically damped spring towards `target` by `dt` seconds. This is the
 * exact solution for a target held still over the step, so it is stable at any frame
 * rate and never overshoots a step change from rest.
 */
export function stepSpring(spring: Spring, target: number, omega: number, dt: number): void {
  const y = spring.x - target;
  const k = spring.v + omega * y;
  const decay = Math.exp(-omega * dt);
  spring.x = target + (y + k * dt) * decay;
  spring.v = (spring.v - omega * k * dt) * decay;
}

/** `angle` moved by whole turns to within 180° of `reference` (both degrees). */
export function unwrapNear(angle: number, reference: number): number {
  return angle + 360 * Math.round((reference - angle) / 360);
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export class CameraRig {
  readonly opts: RigOptions;
  private x: Spring | null = null;
  private z: Spring = { x: 0, v: 0 };
  /** Unwrapped bearing, so it turns the short way through north. */
  private bearing: Spring = { x: 0, v: 0 };
  private zoom: Spring = { x: 0, v: 0 };

  constructor(options: Partial<RigOptions> = {}) {
    const opts = { ...DEFAULT_RIG, ...options };
    opts.stoppedZoom = clamp(opts.stoppedZoom, RIG_LIMITS.minZoom, RIG_LIMITS.maxZoom);
    opts.cruiseZoom = clamp(opts.cruiseZoom, RIG_LIMITS.minZoom, RIG_LIMITS.maxZoom);
    this.opts = opts;
  }

  /** The zoom the camera settles at for a speed (m/s). */
  zoomFor(speed: number): number {
    const f = clamp(speed / this.opts.cruiseSpeed, 0, 1);
    return this.opts.stoppedZoom + (this.opts.cruiseZoom - this.opts.stoppedZoom) * f;
  }

  get started(): boolean {
    return this.x !== null;
  }

  /** Starts the rig on a target with no motion (the first frame, not a snap). */
  reset(target: RigTarget): RigView {
    this.x = { x: target.point.x, v: 0 };
    this.z = { x: target.point.z, v: 0 };
    this.bearing = { x: target.lookBearing, v: 0 };
    this.zoom = { x: this.zoomFor(target.speed ?? 0), v: 0 };
    return this.view();
  }

  /** Moves the camera `dt` seconds towards the target. */
  update(target: RigTarget, dt: number): RigView {
    if (!this.x) return this.reset(target);
    const step = clamp(dt, 0, this.opts.maxStep);
    const o = this.opts;
    stepSpring(this.x, target.point.x, o.centreOmega, step);
    stepSpring(this.z, target.point.z, o.centreOmega, step);
    stepSpring(this.bearing, unwrapNear(target.lookBearing, this.bearing.x), o.bearingOmega, step);
    const zoom = target.speed !== null ? this.zoomFor(target.speed) : target.maxZoom !== undefined ? this.zoom.x : null;
    if (zoom !== null) stepSpring(this.zoom, Math.min(zoom, target.maxZoom ?? Infinity), o.zoomOmega, step);
    // Keep the unwrapped bearing small so it never loses precision on a long ride.
    if (Math.abs(this.bearing.x) > 3600) this.bearing.x = ((this.bearing.x % 360) + 360) % 360;
    return this.view();
  }

  view(): RigView {
    return {
      centre: { x: this.x?.x ?? 0, z: this.z.x },
      bearing: ((this.bearing.x % 360) + 360) % 360,
      pitch: this.opts.pitch,
      zoom: clamp(this.zoom.x, RIG_LIMITS.minZoom, RIG_LIMITS.maxZoom),
    };
  }
}

/**
 * What the scene shows of the distance along the route. The estimator never moves its
 * displayed `s` backwards and blends each vehicle report over 2 s, but a new set of
 * predictions can still move its timeline forward in one step (up to about 160 m on the
 * citycat-1 replay). The vehicle and the camera follow `s` through this critically
 * damped spring instead, so such a step becomes a short glide. For a position that only
 * moves forward the spring only moves forward too (its step response never overshoots),
 * and at a steady 10 m/s it trails by 2v/ω, under 7 m.
 */
export class DistanceSmoother {
  private spring: Spring | null = null;

  constructor(
    readonly omega = 3,
    /** Further than this from the estimate (a reset, a new trip): start again there. */
    readonly restartM = 1500,
    readonly maxStep = DEFAULT_RIG.maxStep,
  ) {}

  /** The distance to show, given the estimator's `s` and the frame time. */
  update(s: number, dt: number, speed: number | null = null): number {
    if (!this.spring || Math.abs(s - this.spring.x) > this.restartM) {
      this.spring = { x: s, v: speed ?? 0 };
      return s;
    }
    stepSpring(this.spring, s, this.omega, clamp(dt, 0, this.maxStep));
    return this.spring.x;
  }

  /** Starts again at the next estimate, with no glide (after the page was hidden). */
  reset(): void {
    this.spring = null;
  }

  /** Metres per second of what is shown (smooth, unlike the estimator's raw steps). */
  get speed(): number {
    return this.spring?.v ?? 0;
  }
}
