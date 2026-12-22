// The ground under everything on both maps (the live map and the Ride view): the
// OpenFreeMap styles, recoloured. Colours follow Apple Maps, two steps paler, because the
// vehicles are the subject here and their early / late colours must stand out.

import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { Theme } from "./theme";

// OpenFreeMap: free OpenStreetMap-based tiles, no key or registration. Attribution is
// added by the map itself.
export const BASEMAP_URL: Record<Theme, string> = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

export interface BasemapPalette {
  land: string;
  water: string;
  park: string;
  wood: string;
  building: string;
  airport: string;
  motorway: string;
  majorRoad: string;
  minorRoad: string;
  label: string;
  labelHalo: string;
  waterLabel: string;
}

export const BASEMAP: Record<Theme, BasemapPalette> = {
  light: {
    land: "#fbfaf4",
    water: "#b5e3f5",
    park: "#d8efc4",
    wood: "#cbe8b4",
    building: "#efece4",
    airport: "#e8eef4",
    motorway: "#bcc3cc",
    majorRoad: "#d0d5db",
    minorRoad: "#e3e5e8",
    label: "#1f2321",
    labelHalo: "#ffffff",
    waterLabel: "#2c6f94",
  },
  dark: {
    land: "#1c1f22",
    water: "#15344a",
    park: "#2a4a36",
    wood: "#264231",
    building: "#25292d",
    airport: "#262c36",
    motorway: "#525b66",
    majorRoad: "#3a4148",
    minorRoad: "#2c3136",
    label: "#b9bec4",
    labelHalo: "#14171a",
    waterLabel: "#7fb0cc",
  },
};

function fillColour(id: string, source: string, p: BasemapPalette): string | null {
  if (source === "water") return p.water;
  if (source === "park" || id.includes("park")) return p.park;
  if (id.includes("wood")) return p.wood;
  if (source === "building") return p.building;
  if (source === "aeroway") return p.airport;
  if (id.includes("residential") || id.includes("pier")) return p.land;
  return null;
}

function lineColour(id: string, source: string, p: BasemapPalette): string | null {
  if (source === "waterway") return p.water;
  if (source === "aeroway") return p.airport;
  if (id.includes("pier")) return p.land;
  if (id.includes("motorway")) return p.motorway;
  if (id.includes("major")) return p.majorRoad;
  if (id.includes("minor") && !id.includes("railway")) return p.minorRoad;
  if (id.includes("path")) return p.minorRoad;
  if (id.includes("railway")) return id.includes("dash") ? p.land : p.majorRoad;
  return null;
}

function recolourLayer(layer: LayerSpecification, p: BasemapPalette): LayerSpecification {
  const source = ("source-layer" in layer && layer["source-layer"]) || "";
  if (layer.type === "background") return { ...layer, paint: { ...layer.paint, "background-color": p.land } };
  if (layer.type === "fill") {
    const colour = fillColour(layer.id, source, p);
    if (!colour) return layer;
    const paint = { ...layer.paint, "fill-color": colour };
    delete paint["fill-outline-color"];
    // The dark style fills woods with a pattern its own sprite lacks, so none were drawn.
    delete paint["fill-pattern"];
    // OpenFreeMap fades woods and airports in as you zoom; here they are part of the picture.
    if (colour === p.wood || colour === p.airport) paint["fill-opacity"] = 1;
    return { ...layer, paint };
  }
  if (layer.type === "line") {
    const colour = lineColour(layer.id, source, p);
    return colour ? { ...layer, paint: { ...layer.paint, "line-color": colour } } : layer;
  }
  if (layer.type === "symbol" && layer.paint?.["text-color"]) {
    const onWater = source === "waterway" || source === "water_name";
    return {
      ...layer,
      paint: {
        ...layer.paint,
        "text-color": onWater ? p.waterLabel : p.label,
        "text-halo-color": onWater ? p.water : p.labelHalo,
      },
    };
  }
  return layer;
}

/** An OpenFreeMap style in this app's colours. Layers it does not recognise stay as they are. */
export function recolourBasemap(style: StyleSpecification, theme: Theme): StyleSpecification {
  const palette = BASEMAP[theme];
  const layers = style.layers.map((layer) => recolourLayer(layer, palette));
  // The dark style leaves out the parks and reserves that the light one draws.
  const hasParks = layers.some((layer) => "source-layer" in layer && layer["source-layer"] === "park");
  if (!hasParks && style.sources["openmaptiles"]) {
    const afterBackground = layers.findIndex((layer) => layer.type === "background") + 1;
    layers.splice(afterBackground, 0, {
      id: "park",
      type: "fill",
      source: "openmaptiles",
      "source-layer": "park",
      filter: ["match", ["geometry-type"], ["MultiPolygon", "Polygon"], true, false],
      paint: { "fill-color": palette.park },
    });
  }
  return { ...style, layers };
}
