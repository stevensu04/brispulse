// The camera rig (design plan §4.2, §4.3): a third-person camera following the vehicle,
// moved every frame by critically damped springs, so it never snaps. A shaky camera
// ruins a video.
//
// Each frame it is given `point(s)` (where the vehicle is) and the bearing of
// `tangent(s + 40 m)` (where the route goes next), and returns the map's centre, bearing,
// pitch and zoom. The centre is followed closely, the bearing more gently (a coarse
// ferry shape turns in steps at its vertices; the spring rounds them off), and the zoom
// slowly, from the vehicle's speed: close in at a stop, wider when cruising.

import type { LocalPoint } from "./localFrame";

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
  /** Compass bearing of `tangent(s + 40 m)`, degrees. */
  lookBearing: number;
  /** Metres per second along the route; null when unknown (keeps the current zoom). */
  speed: number | null;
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
    if (target.speed !== null) stepSpring(this.zoom, this.zoomFor(target.speed), o.zoomOmega, step);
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
