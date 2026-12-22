// The Ride view without OpenFreeMap (design plan §5.4): the ride goes on in 2D, and the
// route is still drawn. This runs the real MapLibre, because the fault it guards against
// was in how MapLibre swaps styles; only WebGL, the workers and the network are faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RideScene as RideSceneType } from "./rideScene";

const ROUTE = [
  { lat: -27.4725, lon: 153.0275 },
  { lat: -27.47, lon: 153.03 },
];

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const TILEJSON_URL = "https://tiles.openfreemap.org/planet";
const STYLE = {
  version: 8,
  sources: { openmaptiles: { type: "vector", url: TILEJSON_URL } },
  layers: [
    { id: "background", type: "background" },
    { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water" },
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

describe("RideScene when OpenFreeMap is unreachable", () => {
  let RideScene: typeof RideSceneType;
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
    ({ RideScene } = await import("./rideScene"));
  });

  afterEach(() => {
    scene?.destroy();
    scene = null;
    vi.useRealTimers();
  });

  function start(network: (url: string) => Promise<Response>) {
    vi.stubGlobal("fetch", (request: FakeRequest) => network(request.url));
    const onTierChange = vi.fn();
    scene = new RideScene({ container: document.createElement("div"), onTierChange });
    scene.setRoute(ROUTE);
    return { scene, onTierChange };
  }

  function expectRouteIn2d(ride: RideSceneType): void {
    expect(ride.stats()).toMatchObject({ tier: "2d", tierReason: "tiles" });
    expect(ride.map.getStyle()?.layers.map((layer) => layer.id)).toEqual(["background", "ride-route"]);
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
});
