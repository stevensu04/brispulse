// @vitest-environment node
// The camera rig (design plan §4.2): critically damped springs, zoom 15.5-17.5, no snapping.
import { describe, expect, it } from "vitest";
import { CameraRig, DistanceSmoother, RIG_LIMITS, type RigTarget, stepSpring, unwrapNear } from "./cameraRig";

const at = (x: number, z: number, lookBearing = 0, speed: number | null = 0): RigTarget => ({
  point: { x, z },
  lookBearing,
  speed,
});

/** Runs the rig at `fps` for `seconds`, with the target moving as `target(t)`. */
function run(rig: CameraRig, seconds: number, fps: number, target: (t: number) => RigTarget) {
  const views = [];
  for (let i = 1; i <= seconds * fps; i++) views.push(rig.update(target(i / fps), 1 / fps));
  return views;
}

describe("the critically damped spring", () => {
  it("settles on a step without overshooting", () => {
    const spring = { x: 0, v: 0 };
    let previous = 0;
    for (let i = 0; i < 600; i++) {
      stepSpring(spring, 100, 4, 1 / 60);
      expect(spring.x).toBeGreaterThanOrEqual(previous - 1e-9); // never turns back
      expect(spring.x).toBeLessThanOrEqual(100 + 1e-9); // never overshoots
      previous = spring.x;
    }
    expect(spring.x).toBeCloseTo(100, 3);
  });

  it("gives the same motion at 30, 60 and 120 frames a second", () => {
    const end = (fps: number) => {
      const spring = { x: 0, v: 0 };
      for (let i = 0; i < fps; i++) stepSpring(spring, 50, 3, 1 / fps);
      return spring.x;
    };
    expect(end(30)).toBeCloseTo(end(60), 6);
    expect(end(120)).toBeCloseTo(end(60), 6);
  });
});

describe("the camera rig", () => {
  it("starts on the vehicle, then follows it without jumps", () => {
    const rig = new CameraRig();
    const first = rig.update(at(0, 0, 90, 10), 1 / 60);
    expect(first.centre).toEqual({ x: 0, z: 0 });
    // A CityCat at 10 m/s heading east.
    const views = run(rig, 30, 60, (t) => at(10 * t, 0, 90, 10));
    for (let i = 1; i < views.length; i++) {
      const a = views[i - 1]!;
      const b = views[i]!;
      // At most a little more than the vehicle's own 10 m/s per frame.
      expect(Math.hypot(b.centre.x - a.centre.x, b.centre.z - a.centre.z)).toBeLessThan(0.25);
    }
    // It trails the vehicle by a few metres, not tens.
    const last = views.at(-1)!;
    expect(300 - last.centre.x).toBeLessThan(6);
    expect(last.bearing).toBeCloseTo(90, 3);
  });

  it("rounds off a sudden turn of the route instead of snapping", () => {
    const rig = new CameraRig();
    rig.update(at(0, 0, 0), 1 / 60);
    run(rig, 5, 60, () => at(0, 0, 0));
    const views = run(rig, 6, 60, () => at(0, 0, 80));
    const steps = views.map((v, i) => (i === 0 ? v.bearing : v.bearing - views[i - 1]!.bearing));
    expect(Math.max(...steps.slice(1))).toBeLessThan(1.5); // degrees per frame
    expect(views[0]!.bearing).toBeLessThan(2);
    expect(views.at(-1)!.bearing).toBeCloseTo(80, 0);
  });

  it("turns the short way through north", () => {
    expect(unwrapNear(10, 350)).toBe(370);
    const rig = new CameraRig();
    rig.update(at(0, 0, 350), 1 / 60);
    const views = run(rig, 8, 60, () => at(0, 0, 10));
    for (const v of views) expect(v.bearing >= 349.9 || v.bearing <= 10.1).toBe(true);
    expect(views.at(-1)!.bearing).toBeCloseTo(10, 0);
  });

  it("keeps zoom within 15.5-17.5: close at a stop, wider when cruising", () => {
    const rig = new CameraRig();
    rig.update(at(0, 0, 0, 0), 1 / 60);
    const stopped = rig.view().zoom;
    const cruising = run(rig, 20, 30, (t) => at(12 * t, 0, 90, 12)).at(-1)!.zoom;
    expect(stopped).toBeGreaterThan(cruising);
    for (const z of [stopped, cruising]) {
      expect(z).toBeGreaterThanOrEqual(RIG_LIMITS.minZoom);
      expect(z).toBeLessThanOrEqual(RIG_LIMITS.maxZoom);
    }
    const extreme = new CameraRig({ stoppedZoom: 30, cruiseZoom: 2 });
    expect(extreme.zoomFor(0)).toBe(RIG_LIMITS.maxZoom);
    expect(extreme.zoomFor(50)).toBe(RIG_LIMITS.minZoom);
  });

  it("holds the pitch at about 60°", () => {
    expect(new CameraRig().update(at(0, 0), 0.016).pitch).toBe(60);
  });

  it("treats a long pause (a hidden tab) as a short step, not a leap", () => {
    const rig = new CameraRig();
    rig.update(at(0, 0, 0), 1 / 60);
    const after = rig.update(at(1000, 0, 0), 30);
    expect(after.centre.x).toBeLessThan(1000);
    expect(after.centre.x).toBeGreaterThan(0);
  });

  it("keeps zoom when the speed is unknown", () => {
    const rig = new CameraRig();
    rig.update(at(0, 0, 0, 0), 1 / 60);
    const before = rig.view().zoom;
    run(rig, 5, 60, () => at(0, 0, 0, null));
    expect(rig.view().zoom).toBeCloseTo(before, 9);
  });
});

describe("the distance smoother", () => {
  it("turns a sudden 160 m step of the estimate into a glide of a second or more", () => {
    const smoother = new DistanceSmoother();
    let s = 1000;
    for (let i = 0; i < 120; i++) smoother.update(s, 1 / 60);
    s += 160;
    const shown: number[] = [];
    for (let i = 0; i < 240; i++) shown.push(smoother.update(s, 1 / 60));
    const perFrame = shown.map((x, i) => x - (i === 0 ? 1000 : shown[i - 1]!));
    expect(Math.max(...perFrame)).toBeLessThan(3); // under 180 m/s, never a teleport
    expect(shown.findIndex((x) => x > 1150)).toBeGreaterThan(60); // takes over a second
    expect(shown.at(-1)).toBeCloseTo(1160, 0);
  });

  it("never moves backwards while the estimate only moves forwards", () => {
    const smoother = new DistanceSmoother();
    let s = 0;
    let previous = -Infinity;
    for (let i = 0; i < 3000; i++) {
      s += i % 400 === 0 ? 120 : i % 700 < 100 ? 0 : 10 / 60; // steps, stops, cruising
      const shown = smoother.update(s, 1 / 60);
      expect(shown).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(shown).toBeLessThanOrEqual(s + 1e-9);
      previous = shown;
    }
  });

  it("trails a steady 10 m/s by under 7 m, and restarts on a reset", () => {
    const smoother = new DistanceSmoother();
    let shown = 0;
    for (let i = 0; i <= 600; i++) shown = smoother.update((10 * i) / 60, 1 / 60, 10);
    expect(100 - shown).toBeLessThan(7);
    expect(smoother.speed).toBeCloseTo(10, 1);
    expect(smoother.update(5000, 1 / 60)).toBe(5000);
  });
});
