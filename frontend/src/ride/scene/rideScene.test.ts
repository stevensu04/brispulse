// The Ride view's map as its styles come and go: OpenFreeMap out of reach (design plan
// §5.4: the ride goes on in 2D with the route still drawn), and the app's theme changing
// during a ride. This runs the real MapLibre, because what it guards against is in how
// MapLibre swaps styles; only WebGL, the workers and the network are faked, and three.js
// in the theme tests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BASEMAP, BASEMAP_URL } from "../../lib/basemap";
import type { Theme } from "../../lib/theme";
import type { RideScene as RideSceneType, SceneStop } from "./rideScene";

const ROUTE = [
  { lat: -27.4725, lon: 153.0275 },
  { lat: -27.47, lon: 153.03 },
];

const STOPS: SceneStop[] = [
  { point: ROUTE[0]!, name: "South Bank station, platform 1", kind: "passed" },
  { point: ROUTE[1]!, name: "Cultural Centre station, platform 1", kind: "next" },
];
const ROUTE_LAYERS = ["ride-route-edge", "ride-route"];
const STOP_LAYERS = ["ride-stops-edge", "ride-stops"];

const STYLE_URL = BASEMAP_URL.light;
const TILEJSON_URL = "https://tiles.openfreemap.org/planet";
const STYLE = {
  version: 8,
  sources: { openmaptiles: { type: "vector", url: TILEJSON_URL } },
  layers: [
    { id: "background", type: "background" },
    { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water" },
  ],
};

/** The dark style has labels between its roads as well as on top. */
const om = { source: "openmaptiles" };
const DARK_STYLE = {
  ...STYLE,
  layers: [
    ...STYLE.layers,
    { id: "water_name", type: "symbol", ...om, "source-layer": "water_name" },
    { id: "highway_minor", type: "line", ...om, "source-layer": "transportation" },
    { id: "place_city", type: "symbol", ...om, "source-layer": "place" },
  ],
};

/** A WebGL2 context that accepts every call and draws nothing. */
function fakeWebGl(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const known: Record<string, unknown> = {
    canvas,
    drawingBufferWidth: 300,
    drawingBufferHeight: 300,
    getContextAttributes: () => ({}),
    getExtension: () => null,
    getParameter: () => 4096,
    getProgramParameter: () => 0,
    getShaderParameter: () => true,
    getSupportedExtensions: () => [],
    isContextLost: () => false,
  };
  return new Proxy(known, {
    get: (target, key) => (key in target ? target[key as string] : /^[A-Z]/.test(String(key)) ? 1 : () => ({})),
  }) as unknown as WebGL2RenderingContext;
}

/** jsdom has none; MapLibre checks for it when it sends data to a worker. */
class FakeImageData {}

/** MapLibre uses `fetch` only if Request has its own `signal`, which Vitest's has not. */
class FakeRequest {
  readonly headers = new Headers();
  constructor(readonly url: string) {}
  get signal(): null {
    return null;
  }
}

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class SilentWorker extends EventTarget {
  postMessage(): void {}
  terminate(): void {}
}

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

// The theme tests need the 3D layer to start: three.js cannot on the fake WebGL.
const renderers = vi.hoisted(() => ({ fake: false, made: 0 }));
vi.mock("three", async (original) => {
  const three = await original<typeof import("three")>();
  class FakeRenderer {
    autoClear = true;
    info = { render: { calls: 0, triangles: 0 } };
    constructor(parameters?: ConstructorParameters<typeof three.WebGLRenderer>[0]) {
      if (!renderers.fake) return new three.WebGLRenderer(parameters) as never;
      renderers.made += 1;
    }
    resetState(): void {}
    setViewport(): void {}
    setRenderTarget(): void {}
    render(): void {}
    dispose(): void {}
  }
  return { ...three, WebGLRenderer: FakeRenderer };
});

describe("RideScene", () => {
  let RideScene: typeof RideSceneType;
  let vehicleScale: typeof import("./rideScene").vehicleScale;
  let scene: RideSceneType | null = null;

  beforeEach(async () => {
    // Not undone after each test: MapLibre still finishes some work once a map is removed.
    vi.stubGlobal("Worker", SilentWorker);
    vi.stubGlobal("ImageData", FakeImageData);
    vi.stubGlobal("Request", FakeRequest);
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      return fakeWebGl(this) as never;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    ({ RideScene, vehicleScale } = await import("./rideScene"));
  });

  afterEach(() => {
    scene?.destroy();
    scene = null;
    renderers.fake = false;
    renderers.made = 0;
    vi.useRealTimers();
  });

  function start(network: (url: string) => Promise<Response>, theme: Theme = "light") {
    vi.stubGlobal("fetch", (request: FakeRequest) => network(request.url));
    const onTierChange = vi.fn();
    scene = new RideScene({ container: document.createElement("div"), theme, onTierChange });
    scene.setRoute(ROUTE);
    scene.setStops(STOPS);
    return { scene, onTierChange };
  }

  function expectRouteIn2d(ride: RideSceneType): void {
    expect(ride.stats()).toMatchObject({ tier: "2d", tierReason: "tiles" });
    expect(ride.map.getStyle()?.layers.map((layer) => layer.id)).toEqual(["background", ...ROUTE_LAYERS, ...STOP_LAYERS]);
    expect(ride.map.getStyle().sources["ride-route"]).toMatchObject({
      data: { geometry: { coordinates: ROUTE.map((p) => [p.lon, p.lat]) } },
    });
  }

  /** The request that failed, so a test cannot pass because something else went wrong. */
  function expectFailedRequest(url: string): void {
    // three.js cannot start on the fake WebGL and says so too; only the map's errors count.
    const mapErrors = vi.mocked(console.error).mock.calls.filter(([label]) => label === "map:");
    expect(mapErrors).toEqual([["map:", `AJAXError: Failed to fetch (0): ${url}`]]);
  }

  it("draws the route when the style cannot be fetched", async () => {
    const { scene: ride, onTierChange } = start(() => Promise.reject(new TypeError("Failed to fetch")));
    await vi.waitFor(() => expectRouteIn2d(ride));
    expectFailedRequest(STYLE_URL);
    expect(onTierChange).toHaveBeenCalledExactlyOnceWith("2d", "tiles");
  });

  it("draws the route when the style never answers", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { scene: ride } = start(() => new Promise(() => {}));
    vi.advanceTimersByTime(15_000);
    vi.useRealTimers();
    await vi.waitFor(() => expectRouteIn2d(ride));
  });

  it("draws the route when the style loads but its tile index does not", async () => {
    const { scene: ride } = start((url) =>
      url === STYLE_URL ? Promise.resolve(json(STYLE)) : Promise.reject(new TypeError("Failed to fetch")),
    );
    await vi.waitFor(() => expectRouteIn2d(ride));
    expectFailedRequest(TILEJSON_URL);
  });

  it("draws the route when the tiles keep failing, but not for one lost tile", async () => {
    const { scene: ride } = start((url) =>
      url === STYLE_URL
        ? Promise.resolve(json(STYLE))
        : Promise.resolve(json({ tiles: ["https://tiles.openfreemap.org/{z}/{x}/{y}.pbf"], maxzoom: 14 })),
    );
    await vi.waitFor(() => expect(ride.map.getSource("openmaptiles")?.loaded()).toBe(true));
    const failTile = () =>
      ride.map.getSource("openmaptiles")?.fire({ type: "error", error: new Error("Failed to fetch"), tile: {} } as never);
    failTile();
    expect(ride.map.getSource("openmaptiles")).toBeDefined();
    for (let i = 0; i < 5; i += 1) failTile();
    await vi.waitFor(() => expectRouteIn2d(ride));
  });

  const offline = () => Promise.reject(new TypeError("Failed to fetch"));
  const online = (url: string) => {
    if (url === BASEMAP_URL.light) return Promise.resolve(json(STYLE));
    if (url === BASEMAP_URL.dark) return Promise.resolve(json(DARK_STYLE));
    return Promise.resolve(json({ tiles: ["https://tiles.openfreemap.org/{z}/{x}/{y}.pbf"], maxzoom: 14 }));
  };
  const land = (ride: RideSceneType) => ride.map.getPaintProperty("background", "background-color");

  it("changes the ground, the buildings and the route with the theme, and keeps the 3D layer", async () => {
    renderers.fake = true;
    const { scene: ride, onTierChange } = start(online);
    await vi.waitFor(() => expect(ride.map.getLayer("ride-three")).toBeDefined());
    const layer = () => (ride as unknown as { three: unknown }).three;
    const before = {
      layer: layer(),
      buildings: ride.map.getPaintProperty("ride-buildings", "fill-extrusion-color"),
      route: ride.map.getPaintProperty("ride-route", "line-color"),
    };
    ride.setTheme("dark");
    await vi.waitFor(() => expect(land(ride)).toBe(BASEMAP.dark.land));
    // On top of every road, under the labels on top, though the style has a label lower down.
    expect(ride.map.getLayersOrder()).toEqual(
      ["background", "park", "water", "water_name", "highway_minor", ...ROUTE_LAYERS, "ride-buildings", ...STOP_LAYERS, "ride-three", "place_city"],
    );
    expect(ride.map.getPaintProperty("ride-buildings", "fill-extrusion-color")).not.toEqual(before.buildings);
    expect(ride.map.getPaintProperty("ride-route", "line-color")).not.toBe(before.route);
    ride.setTheme("light");
    await vi.waitFor(() => expect(land(ride)).toBe(BASEMAP.light.land));
    expect(ride.map.getPaintProperty("ride-buildings", "fill-extrusion-color")).toEqual(before.buildings);
    // The same layer all along, so the vehicle and the landmarks are still in it.
    expect(layer()).toBe(before.layer);
    expect(renderers.made).toBe(1);
    expect(onTierChange).not.toHaveBeenCalled();
  });

  it("ends in the last theme chosen when it changes before the first style has loaded", async () => {
    renderers.fake = true;
    const { scene: ride } = start(online);
    ride.setTheme("dark");
    ride.setTheme("light");
    ride.setTheme("dark");
    await vi.waitFor(() => expect(land(ride)).toBe(BASEMAP.dark.land));
    expect(ride.map.getLayersOrder().filter((id) => id.startsWith("ride-"))).toEqual([...ROUTE_LAYERS, "ride-buildings", ...STOP_LAYERS, "ride-three"]);
  });

  it("keeps the 3D map it has when the other theme's style cannot be fetched", async () => {
    renderers.fake = true;
    const { scene: ride } = start((url) => (url === BASEMAP_URL.dark ? offline() : online(url)));
    await vi.waitFor(() => expect(ride.map.getLayer("ride-three")).toBeDefined());
    ride.setTheme("dark");
    await vi.waitFor(() => expectFailedRequest(BASEMAP_URL.dark));
    expect(ride.tier).toBe("high");
    expect(land(ride)).toBe(BASEMAP.light.land);
    expect(ride.map.getLayer("ride-three")).toBeDefined();
  });

  it("follows the theme on the plain background too", async () => {
    const { scene: ride } = start(offline, "dark");
    await vi.waitFor(() => expectRouteIn2d(ride));
    expect(land(ride)).toBe(BASEMAP.dark.land);
    ride.setTheme("light");
    await vi.waitFor(() => {
      expectRouteIn2d(ride);
      expect(land(ride)).toBe(BASEMAP.light.land);
    });
  });

  it("draws a bus larger than life when the camera is far, and less so as it comes nearer", async () => {
    renderers.fake = true;
    const { scene: ride } = start(online);
    ride.setVehicleMode("bus");
    await vi.waitFor(() => expect(ride.map.getLayer("ride-three")).toBeDefined());
    const mesh = () => (ride as unknown as { vehicle: { scale: { x: number; y: number; z: number } } }).vehicle;
    const scaleAt = (zoom: number) => {
      const point = { x: 0, z: 0 };
      ride.update({ centre: point, bearing: 0, pitch: 60, zoom }, { point, heading: 90 });
      const { x, y, z } = mesh().scale;
      expect([y, z]).toEqual([x, x]);
      return x;
    };
    expect(scaleAt(17)).toBeCloseTo(3.8, 1);
    expect(scaleAt(17.5)).toBeCloseTo(2.7, 1);
    // Never smaller than its true size.
    expect(vehicleScale(25, 19, -27.47)).toBe(1);
  });

  it("hides the inside of the vehicle while it is translucent", async () => {
    renderers.fake = true;
    const { scene: ride } = start(online);
    ride.setVehicleMode("bus");
    await vi.waitFor(() => expect(ride.map.getLayer("ride-three")).toBeDefined());
    type Shell = { visible: boolean; renderOrder: number; material: { colorWrite: boolean; depthWrite: boolean } };
    const vehicle = (ride as unknown as { vehicle: { renderOrder: number; children: Shell[] } }).vehicle;
    const shell = vehicle.children[0]!;
    expect(shell.visible).toBe(false);
    ride.setVehicleState("estimated");
    expect(shell).toMatchObject({ visible: true, material: { colorWrite: false, depthWrite: true } });
    expect(shell.renderOrder).toBeLessThan(vehicle.renderOrder);
    ride.setVehicleState("live");
    expect(shell.visible).toBe(false);
  });

  it("names the next stop on the map, without its platform", () => {
    const { scene: ride } = start(offline);
    const names = () => [...ride.map.getContainer().querySelectorAll(".ride-stop-name")].map((el) => el.textContent);
    expect(names()).toEqual(["Cultural Centre station"]);
    ride.setStops(STOPS.map((stop) => ({ ...stop, kind: "passed" })));
    expect(names()).toEqual([]);
  });
});
