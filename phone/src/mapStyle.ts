// The map's look, built from what is on the phone: the base map recoloured, relief,
// contours, our trails and peaks. Day follows web/src/map-style.ts and night follows
// web/design/night.ts.

import type { LayerSpecification, StyleSpecification } from "@maplibre/maplibre-react-native";

import { DEM_ZOOM, savedBounds } from "./download";
import { demFolder, type Pack } from "./storage";
import { COLORS, type Look } from "./theme";

const MAP = {
  day: {
    relief: { shadow: "#9C7B5E", highlight: "#FFFDF8", accent: "#B08D6E", strength: 0.35 },
    contour: "#8A6F55", contourText: "#8A6F55", park: "#E6E8D8", residential: "#F1EDE5", building: "#E4DED3",
    road: "#FFFFFF", roadEdge: "#E4DED3", water: "#8FB8C9", stream: "#8FB8C9", label: "#6A6F73",
    casing: "#FFFFFF", official: "#2F5D50", informal: "#B4532A", peak: "#22262A",
  },
  night: {
    relief: { shadow: "#000000", highlight: "#3B3125", accent: "#000000", strength: 0.55 },
    contour: "#8A7355", contourText: "#AD9F87", park: "#10120E", residential: "#10120E", building: "#191714",
    road: "#25231F", roadEdge: "#0B0C0B", water: "#12232A", stream: "#1C333C", label: "#A8A193",
    casing: "#000000", official: "#5E9580", informal: "#A8674A", peak: "#B9B1A1",
  },
};

const FONT = ["Noto Sans Regular"];
const ROUND = { "line-cap": "round", "line-join": "round" } as const;
// Widths are given at zoom 14 and thin out when zoomed out, so lines don't clump.
export const byZoom = (width: number) =>
  ["interpolate", ["linear"], ["zoom"], 11, width * 0.4, 14, width, 16, width * 1.35] as never;

/** One base map layer in our colours, or null to leave it out. */
function recolour(layer: LayerSpecification, look: Look, scale: number): LayerSpecification | null {
  const { id, type } = layer;
  const source = "source-layer" in layer ? layer["source-layer"] : undefined;
  const c = MAP[look], paper = COLORS[look].paper;
  // Paths are ours to draw, road shields are noise on a trail map, and a dashed county
  // line could be taken for an informal path.
  if (id.includes("path") || id.includes("shield") || source === "boundary") return null;
  let paint: Record<string, unknown> = { ...(layer.paint as object) };
  let layout = layer.layout as Record<string, unknown> | undefined;

  if (type === "background") paint = { "background-color": paper };
  else if (source === "water" && type === "fill") paint["fill-color"] = c.water;
  else if (source === "waterway" && type === "line") paint["line-color"] = c.stream;
  else if (source === "aeroway" && type === "line") paint["line-color"] = c.road; // else a white runway at night
  else if (id === "park" || id === "landcover_wood") paint = { "fill-color": c.park, "fill-opacity": 0.6 };
  else if (type === "fill") {
    paint["fill-color"] = id === "building" ? c.building : c.residential;
    if (id === "building") paint["fill-outline-color"] = c.building;
  } else if (source === "transportation" && type === "line") {
    paint["line-color"] = /casing|subtle|rail/.test(id) ? c.roadEdge : c.road;
  } else if (type === "symbol") {
    paint["text-color"] = c.label;
    paint["text-halo-color"] = paper;
    if (look === "night") paint["icon-opacity"] = 0;
    const size = layout?.["text-size"];
    if (typeof size === "number") layout = { ...layout, "text-size": size * scale };
  }
  return { ...layer, paint, layout } as LayerSpecification;
}

const peakLabel = (name: string | null, feet: number | null) =>
  [name, feet === null ? null : `${feet.toLocaleString("en-US")} ft`].filter(Boolean).join("\n");

/** One level label for each named way, at the middle of its longest section. Text bent
 *  along the switchbacks breaks apart and crosses the line. */
function wayNames(sections: Pack["sections"]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const longest: Record<string, Pack["sections"]["features"][number]> = {};
  for (const section of sections.features) {
    const name = section.properties.way_name;
    if (name && !(longest[name]?.properties.length_m >= section.properties.length_m)) longest[name] = section;
  }
  return {
    type: "FeatureCollection",
    features: Object.entries(longest).map(([name, { geometry, properties }]) => ({
      type: "Feature",
      properties: { name, rank: properties.official ? 0 : 1 }, // official names win the space
      geometry: { type: "Point", coordinates: geometry.coordinates[Math.floor(geometry.coordinates.length / 2)] },
    })),
  };
}

/** The whole map. `scale` is the phone's font size setting, for the map's own labels. */
export function mapStyle(base: StyleSpecification, pack: Pack, look: Look, scale: number): StyleSpecification {
  const c = MAP[look], paper = COLORS[look].paper;
  const text = Math.min(scale, 1.6);
  const halo = { "text-halo-color": paper, "text-halo-width": 2 };
  const below = base.layers.flatMap((layer) => recolour(layer, look, text) ?? []);
  // Relief and contours sit under water and roads.
  const water = below.findIndex((layer) => layer.id === "waterway");
  const labels = below.findIndex((layer) => layer.type === "symbol");

  const terrain: LayerSpecification[] = [
    {
      id: "relief", type: "hillshade", source: "dem",
      paint: {
        "hillshade-shadow-color": c.relief.shadow,
        "hillshade-highlight-color": c.relief.highlight,
        "hillshade-accent-color": c.relief.accent,
        "hillshade-exaggeration": c.relief.strength,
      },
    },
    {
      id: "contour-lines", type: "line", source: "contours", minzoom: 13,
      paint: {
        "line-color": c.contour,
        "line-opacity": ["case", ["get", "index"], 0.5, 0.25],
        "line-width": ["case", ["get", "index"], 1, 0.6],
      },
    },
    {
      id: "contour-index", type: "line", source: "contours", maxzoom: 13, filter: ["==", ["get", "index"], true],
      paint: { "line-color": c.contour, "line-opacity": 0.4, "line-width": 1 },
    },
    {
      id: "contour-labels", type: "symbol", source: "contours", filter: ["==", ["get", "index"], true],
      layout: {
        "symbol-placement": "line",
        "text-field": ["concat", ["to-string", ["get", "ele"]], " ft"],
        "text-font": FONT,
        "text-size": 10 * text,
      },
      paint: { "text-color": c.contourText, "text-halo-color": paper, "text-halo-width": 1.5 },
    },
  ];

  // official is true, false, or null when the Forest Service map could not be checked.
  const trails: LayerSpecification[] = ([
    ["unknown", null, COLORS[look].muted, 2.25],
    ["informal", false, c.informal, 2],
    ["official", true, c.official, 2.75],
  ] as const).flatMap(([kind, official, colour, width]): LayerSpecification[] => {
    const filter = ["==", ["get", "official"], official] as never;
    const dashed = kind === "informal";
    return [
      {
        id: `casing-${kind}`, type: "line", source: "sections", filter, layout: ROUND,
        paint: { "line-color": c.casing, "line-opacity": 0.7, "line-width": byZoom(width + 2) },
      },
      {
        id: `trail-${kind}`, type: "line", source: "sections", filter,
        layout: dashed ? { "line-join": "round" } : ROUND,
        paint: { "line-color": colour, "line-width": byZoom(width), ...(dashed && { "line-dasharray": [3, 2] }) },
      },
    ];
  });

  const names: LayerSpecification[] = [
    {
      id: "trail-names", type: "symbol", source: "wayNames", minzoom: 13,
      layout: {
        "text-field": ["get", "name"],
        "text-font": FONT,
        "text-size": 12 * text,
        "text-anchor": "top-left",
        "text-offset": [0.6, 0.2],
        "text-justify": "left",
        "text-max-width": 8,
        "symbol-sort-key": ["get", "rank"],
      },
      paint: { "text-color": COLORS[look].ink, ...halo },
    },
    {
      id: "peaks", type: "symbol", source: "peaks",
      layout: {
        "icon-image": "peak",
        "icon-size": 0.25, // a 48 px picture, shown 12 wide
        "text-field": ["get", "label"],
        "text-font": FONT,
        "text-size": 12 * text,
        "text-anchor": "top-right",
        "text-offset": [0.3, 0.5],
        "text-optional": true,
      },
      paint: { "text-color": c.peak, "icon-opacity": look === "night" ? 0.5 : 1, ...halo },
    },
  ];

  const { openmaptiles } = base.sources;
  return {
    ...base,
    sources: {
      openmaptiles,
      dem: {
        type: "raster-dem",
        tiles: [`${demFolder().uri.replace(/\/?$/, "/")}{z}/{x}/{y}.webp`],
        encoding: "terrarium",
        tileSize: 512,
        minzoom: DEM_ZOOM.min,
        maxzoom: DEM_ZOOM.max,
        bounds: savedBounds(pack.bbox),
        // MapLibre only lists links, and only for tile sources, so the pack's are here too.
        attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a> '
          + '<a href="https://www.usgs.gov/3d-elevation-program">USGS 3DEP</a> '
          + '<a href="https://www.fs.usda.gov/coconino">USDA Forest Service</a>',
      },
      contours: { type: "geojson", data: pack.contours },
      sections: { type: "geojson", data: pack.sections },
      wayNames: { type: "geojson", data: wayNames(pack.sections) },
      peaks: {
        type: "geojson",
        data: {
          ...pack.peaks,
          features: pack.peaks.features.map((peak) => ({
            ...peak, properties: { label: peakLabel(peak.properties.name, peak.properties.ele_ft) },
          })),
        },
      },
    },
    layers: [
      ...below.slice(0, water), ...terrain, ...below.slice(water, labels), ...trails,
      ...below.slice(labels), ...names,
    ],
  };
}
