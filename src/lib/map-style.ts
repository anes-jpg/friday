/** FRIDAY Next-Gen Vector & Raster Cartography Style Engine (§04 & Blueprint §4)
 *
 * Implements high-performance editorial cartography styles:
 * - SATELLITE: Esri World Imagery (high-resolution Earth satellite imagery feed) + dark reference labels
 * - CARBON / TERRAIN: Neutral OpenFreeMap vector cartography with no API key
 * - Offline PMTiles protocol integration for zero-network environments
 * - Strict adherence to the One-Signal Law: purple signal exclusively for active targets/routes
 */

import type { StyleSpecification } from "maplibre-gl"
import * as maplibregl from "maplibre-gl"
import * as pmtiles from "pmtiles"

let pmTilesRegistered = false

/** Initializes the PMTiles custom URL protocol handler for offline map archive loading */
export function registerPmTilesProtocol(): pmtiles.Protocol | null {
  if (typeof window === "undefined") return null
  if (pmTilesRegistered) return null
  try {
    const protocol = new pmtiles.Protocol()
    maplibregl.addProtocol("pmtiles", protocol.tile)
    pmTilesRegistered = true
    return protocol
  } catch (err) {
    console.warn("[MapLibre] PMTiles protocol already registered or failed:", err)
    return null
  }
}

/** Satellite Imagery Style (Esri World Imagery + Esri World Boundaries & Places) */
export const FRIDAY_SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  name: "FRIDAY Satellite Basemap",
  metadata: {
    "friday:designer": "FRIDAY Systems",
    "friday:theme": "orbital-satellite",
  },
  sources: {
    esri_satellite: {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      attribution: "&copy; Esri, Maxar, Earthstar Geographics, USDA, USGS, AeroGRID, IGN, and the GIS User Community",
      maxzoom: 19,
    },
    esri_labels: {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: "background",
      type: "background",
      paint: {
        "background-color": "#05070a",
      },
    },
    {
      id: "satellite-tiles",
      type: "raster",
      source: "esri_satellite",
      paint: {
        "raster-opacity": 0.95,
        "raster-contrast": 0.1,
        "raster-saturation": 0.05,
      },
    },
    {
      id: "satellite-labels",
      type: "raster",
      source: "esri_labels",
      paint: {
        "raster-opacity": 0.85,
      },
    },
  ],
}

export type FridayMapTheme = "dark" | "bright"

const mapPalettes = {
  dark: {
    canvas: "#1b1b1b", land: "#292929", terrain: "#333333", landuse: "#363636", terrainLanduse: "#404040",
    water: "#101010", waterway: "#454545", building: "#484848", buildingEdge: "#666666", depth: "#777777",
    roadMajor: "#c8c8c8", roadSecondary: "#a0a0a0", roadLocal: "#696969", boundary: "#858585",
    label: "#ededed", poi: "#f5f5f5", streetLabel: "#c7c7c7", route: "#c8c8c8",
  },
  bright: {
    canvas: "#f5f5f5", land: "#ececec", terrain: "#e5e5e5", landuse: "#e2e2e2", terrainLanduse: "#dcdcdc",
    water: "#c9c9c9", waterway: "#adadad", building: "#d0d0d0", buildingEdge: "#a7a7a7", depth: "#b6b6b6",
    roadMajor: "#858585", roadSecondary: "#a0a0a0", roadLocal: "#bcbcbc", boundary: "#989898",
    label: "#383838", poi: "#292929", streetLabel: "#515151", route: "#4a4a4a",
  },
} satisfies Record<FridayMapTheme, Record<string, string>>

/** Vector tiles keep streets crisp; the basemap itself carries no activity colors. */
function createNeutralMapStyle(terrain: boolean, theme: FridayMapTheme = "dark"): StyleSpecification {
  const palette = mapPalettes[theme]
  return {
    version: 8,
    name: terrain ? "FRIDAY Terrain Basemap" : "FRIDAY Carbon Basemap",
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    ...(terrain ? { terrain: { source: "elevation", exaggeration: 1 } } : {}),
    sources: {
      ...(terrain ? { elevation: { type: "raster-dem" as const, tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"], tileSize: 256, encoding: "terrarium" as const, maxzoom: 14, attribution: "Elevation © Mapzen / AWS Open Data" } } : {}),
      openfreemap: {
        type: "vector",
        url: "https://tiles.openfreemap.org/planet",
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://openfreemap.org">OpenFreeMap</a> · OpenMapTiles',
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": palette.canvas } },
      { id: "landcover", type: "fill", source: "openfreemap", "source-layer": "landcover", paint: { "fill-color": terrain ? palette.terrain : palette.land, "fill-opacity": 0.9 } },
      { id: "landuse", type: "fill", source: "openfreemap", "source-layer": "landuse", paint: { "fill-color": terrain ? palette.terrainLanduse : palette.landuse, "fill-opacity": 0.78 } },
      { id: "water", type: "fill", source: "openfreemap", "source-layer": "water", paint: { "fill-color": palette.water } },
      { id: "waterways", type: "line", source: "openfreemap", "source-layer": "waterway", paint: { "line-color": palette.waterway, "line-width": 1.25 } },
      { id: "buildings", type: "fill", source: "openfreemap", "source-layer": "building", minzoom: 13, paint: { "fill-color": palette.building, "fill-outline-color": palette.buildingEdge } },
      ...(terrain ? [{ id: "building-depth", type: "fill-extrusion" as const, source: "openfreemap", "source-layer": "building", minzoom: 13,
        paint: { "fill-extrusion-color": palette.depth, "fill-extrusion-height": ["coalesce", ["get", "render_height"], 0] as maplibregl.ExpressionSpecification, "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0] as maplibregl.ExpressionSpecification, "fill-extrusion-opacity": 0.9 } }] : []),
      {
        id: "streets", type: "line", source: "openfreemap", "source-layer": "transportation",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["match", ["get", "class"], ["motorway", "trunk"], palette.roadMajor, ["primary", "secondary"], palette.roadSecondary, palette.roadLocal],
          "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.8, 12, 2, 16, 4.5],
        },
      },
      { id: "boundaries", type: "line", source: "openfreemap", "source-layer": "boundary", filter: ["<=", ["get", "admin_level"], 4], paint: { "line-color": palette.boundary, "line-width": 0.9, "line-dasharray": [3, 3] } },
      {
        id: "place-labels", type: "symbol", source: "openfreemap", "source-layer": "place",
        layout: {
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["match", ["get", "class"], "country", 14, ["city", "town"], 12, 10],
          "text-max-width": 8,
        },
        paint: { "text-color": palette.label, "text-halo-color": palette.canvas, "text-halo-width": 1.75 },
      },
      {
        id: "poi-labels", type: "symbol", source: "openfreemap", "source-layer": "poi", minzoom: 13,
        layout: { "text-field": ["coalesce", ["get", "name:fr"], ["get", "name"], ["get", "name:ar"]], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-max-width": 10, "text-padding": 8 },
        paint: { "text-color": palette.poi, "text-halo-color": palette.canvas, "text-halo-width": 2 },
      },
      {
        id: "street-labels", type: "symbol", source: "openfreemap", "source-layer": "transportation_name", minzoom: 13,
        layout: { "symbol-placement": "line", "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": ["Noto Sans Regular"], "text-size": 10 },
        paint: { "text-color": palette.streetLabel, "text-halo-color": palette.canvas, "text-halo-width": 1.5 },
      },
    ],
  }
}

export const FRIDAY_CARBON_STYLE = createNeutralMapStyle(false)
export const FRIDAY_TERRAIN_STYLE = createNeutralMapStyle(true)
const FRIDAY_BRIGHT_CARBON_STYLE = createNeutralMapStyle(false, "bright")
const FRIDAY_BRIGHT_TERRAIN_STYLE = createNeutralMapStyle(true, "bright")

/** OSM raster fallback stays grayscale and is legible against either app theme. */
function createRasterMapStyle(theme: FridayMapTheme): StyleSpecification {
  const palette = mapPalettes[theme]
  const brightness = theme === "dark"
    ? { "raster-brightness-min": 0.35, "raster-brightness-max": 0.7 }
    : { "raster-brightness-min": 0.2, "raster-brightness-max": 1 }

  return {
    version: 8,
    name: theme === "dark" ? "FRIDAY Vector Basemap" : "FRIDAY Bright Vector Basemap",
    sources: {
      openfreemap: {
        type: "raster",
        tiles: [
          "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        ],
        tileSize: 256,
        attribution: "&copy; OpenStreetMap contributors",
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: "background",
        type: "background",
        paint: {
          "background-color": palette.canvas,
        },
      },
      {
        id: "osm-layer",
        type: "raster",
        source: "openfreemap",
        paint: {
          "raster-opacity": 0.9,
          "raster-contrast": 0.1,
          "raster-saturation": -1,
          ...brightness,
        },
      },
    ],
  }
}

export const FRIDAY_VECTOR_STYLE = createRasterMapStyle("dark")
const FRIDAY_BRIGHT_VECTOR_STYLE = createRasterMapStyle("bright")

export type FridayMapPreset = "satellite" | "carbon" | "terrain" | "vector"

export function getFridayMapStyle(mode: FridayMapPreset = "carbon", theme: FridayMapTheme = "dark"): StyleSpecification {
  switch (mode) {
    case "satellite":
      return FRIDAY_SATELLITE_STYLE
    case "terrain":
      return theme === "bright" ? FRIDAY_BRIGHT_TERRAIN_STYLE : FRIDAY_TERRAIN_STYLE
    case "vector":
      return theme === "bright" ? FRIDAY_BRIGHT_VECTOR_STYLE : FRIDAY_VECTOR_STYLE
    case "carbon":
    default:
      return theme === "bright" ? FRIDAY_BRIGHT_CARBON_STYLE : FRIDAY_CARBON_STYLE
  }
}

export function getFridayMapRoutePaint(route: { active?: boolean; color?: string; width?: number; dashed?: boolean }, theme: FridayMapTheme = "dark") {
  return {
    // sRGB equivalent of --color-acid; MapLibre paints cannot consume CSS variables.
    "line-color": route.active ? "#927fff" : mapPalettes[theme].route,
    "line-width": route.width || 3.5,
    "line-opacity": route.active ? 0.95 : 0.72,
    ...(route.dashed ? { "line-dasharray": [2, 2] } : {}),
  }
}
