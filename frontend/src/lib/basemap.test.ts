// @vitest-environment node
import type { StyleSpecification } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { contrast, TOKENS } from "../test/colours";
import { BASEMAP, recolourBasemap } from "./basemap";

const om = { source: "openmaptiles" } as const;
/** A cut-down OpenFreeMap style, with its real layer names. */
const style: StyleSpecification = {
  version: 8,
  sources: { openmaptiles: { type: "vector", url: "https://example.test/planet" } },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#000000" } },
    { id: "water", type: "fill", ...om, "source-layer": "water", paint: { "fill-color": "#111111" } },
    { id: "landcover_wood", type: "fill", ...om, "source-layer": "landcover", paint: { "fill-pattern": "wood-pattern", "fill-opacity": 0 } },
    { id: "building", type: "fill", ...om, "source-layer": "building", paint: { "fill-color": "#111111", "fill-outline-color": "#222222" } },
    { id: "highway_motorway_inner", type: "line", ...om, "source-layer": "transportation", paint: { "line-color": "#111111", "line-width": 3 } },
    { id: "railway_minor", type: "line", ...om, "source-layer": "transportation", paint: { "line-color": "#111111" } },
    { id: "boundary_3", type: "line", ...om, "source-layer": "boundary", paint: { "line-color": "#333333" } },
    { id: "water_name", type: "symbol", ...om, "source-layer": "water_name", paint: { "text-color": "#111111" } },
    { id: "label_city", type: "symbol", ...om, "source-layer": "place", paint: { "text-color": "#111111" } },
  ],
};
const paints = (theme: "light" | "dark") =>
  Object.fromEntries(recolourBasemap(style, theme).layers.map((layer) => [layer.id, "paint" in layer ? layer.paint : undefined]));

describe("recolourBasemap", () => {
  it.each(["light", "dark"] as const)("gives the %s map its colours and keeps the rest of each layer", (theme) => {
    const p = BASEMAP[theme];
    expect(paints(theme)).toEqual({
      background: { "background-color": p.land },
      park: { "fill-color": p.park },
      water: { "fill-color": p.water },
      landcover_wood: { "fill-color": p.wood, "fill-opacity": 1 },
      building: { "fill-color": p.building },
      highway_motorway_inner: { "line-color": p.motorway, "line-width": 3 },
      railway_minor: { "line-color": p.majorRoad },
      boundary_3: { "line-color": "#333333" },
      water_name: { "text-color": p.waterLabel, "text-halo-color": p.water },
      label_city: { "text-color": p.label, "text-halo-color": p.labelHalo },
    });
  });

  it("adds parks under the water, once, and leaves the style it was given alone", () => {
    const before = structuredClone(style);
    const once = recolourBasemap(style, "dark");
    expect(once.layers.slice(0, 3).map((layer) => layer.id)).toEqual(["background", "park", "water"]);
    expect(recolourBasemap(once, "dark").layers).toHaveLength(once.layers.length);
    expect(style).toEqual(before);
  });

  it("adds nothing to a style without the map's tiles, such as the Ride view's fallback", () => {
    const plain: StyleSpecification = { version: 8, sources: {}, layers: [{ id: "background", type: "background" }] };
    expect(recolourBasemap(plain, "light").layers).toHaveLength(1);
  });

  // The grey map before this had early and late dots at 2.6:1 and 2.3:1 on water. Every
  // dot also has a ring in the surface colour.
  it.each(["light", "dark"] as const)("keeps early, late and on-time dots readable on the %s ground", (theme) => {
    const { land, water, park, wood } = BASEMAP[theme];
    for (const dot of ["--delay-early", "--delay-late", "--text-secondary"]) {
      for (const ground of [land, water, park, wood]) {
        expect(contrast(TOKENS[theme][dot]!, ground)).toBeGreaterThanOrEqual(2.65);
      }
    }
  });
});
