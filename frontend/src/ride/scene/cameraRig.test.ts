// @vitest-environment node
// The camera rig (design plan §4.2): critically damped springs, zoom 15.5-17.5, no snapping.
import { describe, expect, it } from "vitest";
import { Polyline } from "../geo";
import { shapeOf } from "../test/measure";
import { loadReplay } from "../test/recordings";
import {
  type CameraGeometry,
  CameraRig,
  DistanceSmoother,
  FRAMING,
  followBearing,
  framingBearing,
  RIG_LIMITS,
  type RigTarget,
  stepSpring,
  unwrapNear,
} from "./cameraRig";
import { localBearing } from "./localFrame";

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

describe("the direction the camera looks along (followBearing)", () => {
  const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  /** Bearings every 5 m within ±80 m of each stop but the first and last, unwrapped per stop. */
  function swingsAtStops(file: string, look: (shape: Polyline, s: number) => number): number[] {
    const rec = loadReplay(file);
    const shape = shapeOf(rec);
    return rec.stops.slice(1, -1).map((stop) => {
      const s0 = shape.project({ lat: stop.lat, lon: stop.lon }).s;
      const bearings: number[] = [];
      for (let ds = -80; ds <= 80; ds += 5) {
        const b = look(shape, s0 + ds);
        const previous = bearings.at(-1);
        bearings.push(previous === undefined ? b : unwrapNear(b, previous));
      }
      return Math.max(...bearings) - Math.min(...bearings);
    });
  }

  for (const file of ["citycat-1.json", "citycat-2.json"]) {
    it(`barely turns at a ferry stop, where the shape dips into the pontoon (${file})`, () => {
      const swings = swingsAtStops(file, (shape, s) => followBearing(shape, s, "ferry"));
      const old = swingsAtStops(file, (shape, s) => followBearing(shape, s, "bus"));
      // Measured: the chord 15° median, 43-45° at most; tangent(s + 40 m) 136° median, up to 240°.
      expect(Math.max(...swings)).toBeLessThan(60);
      expect(median(swings)).toBeLessThan(25);
      expect(median(old)).toBeGreaterThan(90);
    });

    it(`still follows the river between stops (${file})`, () => {
      const rec = loadReplay(file);
      const shape = shapeOf(rec);
      const stops = rec.stops.map((stop) => shape.project({ lat: stop.lat, lon: stop.lon }).s);
      const off: number[] = [];
      for (let s = 0; s < shape.length; s += 20) {
        if (stops.every((x) => Math.abs(s - x) > 200)) {
          off.push(turn(followBearing(shape, s, "ferry"), followBearing(shape, s, "bus")));
        }
      }
      off.sort((a, b) => a - b);
      expect(off[Math.floor(off.length * 0.5)]).toBeLessThan(6);
      expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(20);
    });
  }

  it("keeps tangent(s + 40 m) for a bus", () => {
    const shape = new Polyline([
      { lat: -27.47, lon: 153.02 },
      { lat: -27.47, lon: 153.021 }, // about 99 m east
      { lat: -27.471, lon: 153.021 }, // then south
    ]);
    expect(followBearing(shape, 70, "bus")).toBeCloseTo(180, 0); // 110 m is past the corner
    expect(followBearing(shape, 20, "bus")).toBeCloseTo(90, 0);
  });

  it("stays defined at both ends of the shape", () => {
    const shape = shapeOf(loadReplay("citycat-1.json"));
    for (const s of [0, shape.length]) expect(Number.isFinite(followBearing(shape, s, "ferry"))).toBe(true);
  });
});

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
}

describe("turning the camera to a landmark while its card is up (framingBearing)", () => {
  // An upright phone (390 × 700) at the follow zoom: about 550 m away, ±10.5° wide.
  const phone: CameraGeometry = { distanceM: 640, pitchDeg: 60, halfFovXDeg: 10.5 };
  const desktop: CameraGeometry = { distanceM: 470, pitchDeg: 60, halfFovXDeg: 28 };
  const DEG = Math.PI / 180;
  const vehicle = { x: 100, z: -50 };
  /** Where a landmark shows across the screen: 0 the centre, ±1 the edges. */
  function across(camera: CameraGeometry, bearing: number, landmark: { x: number; z: number }): number {
    const r = Math.hypot(landmark.x - vehicle.x, landmark.z - vehicle.z);
    const phi = (localBearing(vehicle, landmark) - bearing) * DEG;
    const p = camera.pitchDeg * DEG;
    const tanX = (r * Math.sin(phi)) / (camera.distanceM + r * Math.sin(p) * Math.cos(phi));
    return tanX / Math.tan(camera.halfFovXDeg * DEG);
  }
  /** A landmark `r` m from the vehicle at `rel`° clockwise from a travel bearing of 40°. */
  const at = (r: number, rel: number) => ({
    x: vehicle.x + r * Math.sin((40 + rel) * DEG),
    z: vehicle.z - r * Math.cos((40 + rel) * DEG),
  });

  for (const camera of [phone, desktop]) {
    it(`puts the landmark half-way to the edge on its side (${camera.halfFovXDeg}° wide)`, () => {
      for (const r of [80, 150, 250, 400]) {
        for (const rel of [30, 60, 90, 120]) {
          const right = framingBearing(vehicle, at(r, rel), 40, "right", camera);
          const left = framingBearing(vehicle, at(r, -rel), 40, "left", camera);
          // Close to the vehicle a landmark cannot reach that far across a wide view;
          // it then goes as far towards its side as it can, still on screen.
          const tan = FRAMING.screenShare * Math.tan(camera.halfFovXDeg * DEG);
          const reachable = tan * camera.distanceM <= r * Math.hypot(1, tan * Math.sin(camera.pitchDeg * DEG));
          for (const [bearing, landmark, sign] of [
            [right, at(r, rel), 1],
            [left, at(r, -rel), -1],
          ] as const) {
            if (Math.abs(unwrapNear(bearing, 40) - 40) >= FRAMING.maxTurnDeg - 1e-6) continue;
            const x = across(camera, bearing, landmark);
            if (reachable) expect(x).toBeCloseTo(sign * FRAMING.screenShare, 6);
            else expect(sign * x).toBeGreaterThan(0.2);
          }
        }
      }
    });
  }

  it("needs a real turn on a phone: the Wheel abeam was off the edge", () => {
    const wheel = at(150, 90);
    expect(Math.abs(across(phone, 40, wheel))).toBeGreaterThan(1); // looking ahead: off screen
    const turned = framingBearing(vehicle, wheel, 40, "right", phone);
    expect(unwrapNear(turned, 40) - 40).toBeGreaterThan(30); // turned towards the right
    expect(unwrapNear(turned, 40) - 40).toBeLessThanOrEqual(FRAMING.maxTurnDeg);
  });

  it("never turns more than the limit, and lets a landmark behind go", () => {
    for (const rel of [140, 160, 179]) {
      const b = framingBearing(vehicle, at(200, rel), 40, "right", phone);
      expect(Math.abs(unwrapNear(b, 40) - 40)).toBeLessThanOrEqual(FRAMING.maxTurnDeg + 1e-9);
    }
    expect(framingBearing({ x: 0, z: 0 }, { x: 0, z: 0 }, 123, "right", phone)).toBe(123);
  });
});

describe("the rig's zoom while a landmark is framed (maxZoom)", () => {
  it("pulls back to the cap, then returns when the cap goes", () => {
    const rig = new CameraRig();
    rig.reset(at(0, 0, 0, 0)); // stopped: 17.5
    const framed = run(rig, 20, 60, () => ({ ...at(0, 0, 0, 0), maxZoom: FRAMING.maxZoom }));
    expect(framed.at(-1)?.zoom).toBeCloseTo(FRAMING.maxZoom, 1);
    const after = run(rig, 20, 60, () => at(0, 0, 0, 0));
    expect(after.at(-1)?.zoom).toBeCloseTo(17.5, 1);
    expect(FRAMING.maxZoom).toBeGreaterThanOrEqual(RIG_LIMITS.minZoom);
  });

  it("caps the zoom even when the speed is unknown", () => {
    const rig = new CameraRig();
    rig.reset(at(0, 0, 0, 0));
    const views = run(rig, 20, 60, () => ({ ...at(0, 0, 0, null), maxZoom: FRAMING.maxZoom }));
    expect(views.at(-1)?.zoom).toBeCloseTo(FRAMING.maxZoom, 1);
  });
});
