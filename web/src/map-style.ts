// The map: a recoloured OpenFreeMap base, relief, contours and our own trail layers.

import type { ExpressionSpecification, FilterSpecification, LayerSpecification,
  Map as MapLibre, StyleSpecification } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import mlcontour from "maplibre-contour";

maplibregl.setWorkerUrl(workerUrl);

const BASE_STYLE = "https://tiles.openfreemap.org/styles/positron";
const DEM_TILES = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp";
const FEET_PER_METRE = 3.28084;
const FONT = ["Noto Sans Regular"];
const EMPTY = { type: "FeatureCollection" as const, features: [] };

const css = getComputedStyle(document.documentElement);
const token = (name: string) => css.getPropertyValue(`--${name}`).trim();

const demSource = new mlcontour.DemSource({
  url: DEM_TILES, encoding: "terrarium", maxzoom: 13, worker: true,
});
demSource.setupMaplibre(maplibregl);

function recolour(layer: LayerSpecification) {
  const { id, type } = layer;
  const source = "source-layer" in layer ? layer["source-layer"] : undefined;
  // Each layer type has its own paint keys; the checks below only set matching ones.
  const paint = (layer.paint ??= {}) as Record<string, unknown>;
  const hide = () => { layer.layout = { ...layer.layout, visibility: "none" } as typeof layer.layout; };

  if (id.includes("path") || id.includes("shield")) hide();
  else if (type === "background") paint["background-color"] = token("paper");
  else if (source === "water" && type === "fill") paint["fill-color"] = token("water");
  else if (source === "waterway" && type === "line") paint["line-color"] = token("water");
  else if (id === "park" || id === "landcover_wood") {
    paint["fill-color"] = "#E6E8D8";
    paint["fill-opacity"] = 0.6;
  } else if (id === "landuse_residential") paint["fill-color"] = "#F1EDE5";
  else if (id === "building") paint["fill-color"] = token("line");
  else if (source === "transportation" && type === "line") {
    paint["line-color"] = /casing|subtle|rail/.test(id) ? token("line") : "#FFFFFF";
  } else if (type === "symbol") {
    paint["text-color"] = token("muted");
    paint["text-halo-color"] = token("paper");
  }
}

export async function baseStyle(): Promise<StyleSpecification> {
  const response = await fetch(BASE_STYLE);
  if (!response.ok) throw new Error(`Base map: ${response.status}`);
  const style: StyleSpecification = await response.json();
  style.layers.forEach(recolour);
  return style;
}

function triangle(colour: string) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = colour;
  pen.beginPath();
  pen.moveTo(12, 3);
  pen.lineTo(22, 20);
  pen.lineTo(2, 20);
  pen.fill();
  return pen.getImageData(0, 0, 24, 24);
}

function addRelief(map: MapLibre) {
  map.addSource("dem", {
    type: "raster-dem",
    tiles: [demSource.sharedDemProtocolUrl],
    encoding: "terrarium",
    tileSize: 512,
    maxzoom: 13,
    attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
  });
  map.addLayer({
    id: "relief", type: "hillshade", source: "dem",
    paint: {
      "hillshade-shadow-color": "#9C7B5E",
      "hillshade-highlight-color": "#FFFDF8",
      "hillshade-accent-color": "#B08D6E",
      "hillshade-exaggeration": 0.35,
    },
  }, "waterway");

  map.addSource("contours", {
    type: "vector",
    tiles: [demSource.contourProtocolUrl({
      multiplier: FEET_PER_METRE,
      thresholds: { 11: [200, 1000], 13: [40, 200] },
      elevationKey: "ele",
      levelKey: "level",
      contourLayer: "contours",
    })],
    maxzoom: 15,
  });
  map.addLayer({
    id: "contour-lines", type: "line", source: "contours", "source-layer": "contours",
    paint: {
      "line-color": "#8A6F55",
      "line-opacity": ["match", ["get", "level"], 1, 0.4, 0.2],
      "line-width": ["match", ["get", "level"], 1, 1, 0.6],
    },
  }, "waterway");
  map.addLayer({
    id: "contour-labels", type: "symbol", source: "contours", "source-layer": "contours",
    filter: ["==", ["get", "level"], 1],
    layout: {
      "symbol-placement": "line",
      "text-field": ["concat", ["to-string", ["get", "ele"]], " ft"],
      "text-font": FONT,
      "text-size": 10,
    },
    paint: { "text-color": "#8A6F55", "text-halo-color": token("paper"), "text-halo-width": 1.5 },
  }, "waterway");
}

// official is true, false, or null when the Forest Service map could not be checked.
const OFFICIAL: ExpressionSpecification = ["==", ["get", "official"], true];
const UNOFFICIAL: ExpressionSpecification = ["==", ["get", "official"], false];
const UNKNOWN: ExpressionSpecification = ["==", ["get", "official"], null];
const TRAIL_LINES: ExpressionSpecification = ["==", ["geometry-type"], "LineString"];
const WALKWAY: ExpressionSpecification = ["==", ["get", "walkway"], true];
const round = { "line-cap": "round", "line-join": "round" } as const;

export type TrailKind = "official" | "informal" | "unknown" | "people";

export const TRAIL_LAYERS: Record<TrailKind, string[]> = {
  official: ["trail-official", "casing-official", "name-official"],
  informal: ["trail-informal", "casing-informal", "name-informal"],
  unknown: ["trail-unknown", "casing-unknown", "name-unknown"],
  people: ["traces-lines", "traces-points", "spots"],
};
export const HIT_LAYERS = ["hit-official", "hit-informal", "hit-unknown", "hit-focus"];

// A search's areas, and the trail layers they stand in for.
export const SEARCH_LAYERS = ["area-fill", "area-outline", "area-halo", "area-casing", "area-line",
  "area-line-informal", "area-hit-trail", "area-hit-off"];
export const PLAIN_LAYERS = ["casing-focus", "trail-focus", "trail-focus-informal", "name-focus",
  "section-selected"];
export const AREA_HITS = ["area-hit-trail", "area-hit-off"];

// Widths are given at zoom 14 and thin out when zoomed out, so lines don't clump.
const byZoom = (width: number): ExpressionSpecification => [
  "interpolate", ["linear"], ["zoom"], 11, width * 0.4, 14, width, 16, width * 1.35,
];

function addLine(map: MapLibre, id: string, filter: FilterSpecification,
  colour: string | ExpressionSpecification, width: number, paint: object = {},
  layout: object = round, before?: string) {
  map.addLayer({
    id, type: "line", source: "trails", filter, layout,
    paint: { "line-color": colour, "line-width": byZoom(width), ...paint },
  }, before);
}

// A wide invisible line so a trail is easy to point at.
function addHit(map: MapLibre, id: string, filter: FilterSpecification) {
  map.addLayer({
    id, type: "line", source: "trails", filter,
    paint: { "line-width": 24, "line-opacity": 0 },
  });
}

function addName(map: MapLibre, id: string, filter: FilterSpecification, colour: string) {
  map.addLayer({
    id, type: "symbol", source: "trails", filter, minzoom: 13,
    layout: {
      "symbol-placement": "line",
      "text-field": ["get", "name"],
      "text-font": FONT,
      "text-size": 12,
      "text-offset": [0, -0.9],
      "text-max-angle": 60,
    },
    paint: { "text-color": colour, "text-halo-color": token("paper"), "text-halo-width": 2 },
  });
}

function addTrails(map: MapLibre, focusWay: number | undefined) {
  const firstLabel = map.getStyle().layers.find((l) => l.type === "symbol" && l.id.startsWith("water"))!.id;
  for (const name of ["trails", "peaks", "traces", "spots", "fires", "focus-label", "sections", "section-selected"]) {
    map.addSource(name, { type: "geojson", data: EMPTY });
  }

  map.addLayer({
    id: "fire-area", type: "fill", source: "fires",
    paint: { "fill-color": token("warn"), "fill-opacity": 0.18 },
  }, firstLabel);
  map.addLayer({
    id: "fire-edge", type: "line", source: "fires",
    paint: { "line-color": token("warn"), "line-opacity": 0.6, "line-width": 2 },
  }, firstLabel);

  addLine(map, "walkways", ["all", TRAIL_LINES, WALKWAY], token("muted"), 1,
    { "line-opacity": 0.5 }, round, firstLabel);

  const isFocus: ExpressionSpecification = ["==", ["get", "id"], focusWay ?? null];
  const others: ExpressionSpecification = ["all", TRAIL_LINES, ["!", WALKWAY], ["!", isFocus]];
  const kinds: [string, ExpressionSpecification, string, number, number][] = [
    ["unknown", UNKNOWN, token("muted"), 2.25, 0.85],
    ["informal", UNOFFICIAL, token("informal"), 2, 0.9],
    ["official", OFFICIAL, token("trail"), 2.25, 0.85],
  ];
  for (const [kind, status, colour, width, opacity] of kinds) {
    const filter: ExpressionSpecification = ["all", others, status];
    const dashed = kind === "informal";
    addLine(map, `casing-${kind}`, filter, "#FFFFFF", width + 2, { "line-opacity": 0.7 }, round, firstLabel);
    addLine(map, `trail-${kind}`, filter, colour, width,
      { "line-opacity": opacity, ...(dashed && { "line-dasharray": [3, 2] }) },
      dashed ? { "line-join": "round" } : round, firstLabel);
    addHit(map, `hit-${kind}`, filter);
    addName(map, `name-${kind}`, filter, colour);
  }

  // Above the trails, or their white casing would hide the tracks that follow them.
  map.addLayer({
    id: "traces-lines", type: "line", source: "traces", filter: TRAIL_LINES,
    layout: round,
    paint: { "line-color": token("ink"), "line-opacity": 0.5, "line-width": 1.25 },
  }, firstLabel);
  map.addLayer({
    id: "traces-points", type: "circle", source: "traces", filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-color": token("ink"), "circle-opacity": 0.4, "circle-radius": 1.5 },
  }, firstLabel);

  // The chosen trail goes on top of everything and stays on whatever is toggled.
  const focus: ExpressionSpecification = ["all", TRAIL_LINES, isFocus];
  addLine(map, "casing-focus", focus, "#FFFFFF", 8.5);
  // Styled by its own status: solid when official or unchecked, dashed when not.
  addLine(map, "trail-focus", ["all", focus, ["!=", ["get", "official"], false]],
    ["case", OFFICIAL, token("trail"), token("muted")], 4.5);
  addLine(map, "trail-focus-informal", ["all", focus, UNOFFICIAL], token("informal"), 4.5,
    { "line-dasharray": [3, 1.2] }, { "line-join": "round" });
  addHit(map, "hit-focus", focus);

  // Sections are only pointed at; the one picked is drawn over its trail.
  map.addLayer({
    id: "hit-sections", type: "line", source: "sections",
    paint: { "line-width": 24, "line-opacity": 0 },
  });
  map.addLayer({
    id: "section-selected", type: "line", source: "section-selected", layout: round,
    paint: { "line-color": token("focus"), "line-width": byZoom(6) },
  });

  // Places someone stood, away from any mapped way. Deliberately never joined up.
  map.addLayer({
    id: "spots", type: "circle", source: "spots",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 2.5, 14, 3.5, 16, 4.5],
      "circle-color": "#FFFFFF",
      "circle-stroke-color": token("ink"),
      "circle-stroke-width": 1.5,
    },
  });

  map.addImage("peak", triangle(token("ink")), { pixelRatio: 2 });
  map.addLayer({
    id: "peaks", type: "symbol", source: "peaks",
    layout: {
      "icon-image": "peak",
      "text-field": ["get", "label"],
      "text-font": FONT,
      "text-size": 12,
      // Below and to the left, clear of the trail that climbs past the peak's east side.
      "text-anchor": "top-right",
      "text-offset": [0.3, 0.5],
      "text-optional": true,
      // Named peaks win the space over unnamed high points.
      "symbol-sort-key": ["case", ["has", "name"], 0, 1],
    },
    paint: { "text-color": token("ink"), "text-halo-color": token("paper"), "text-halo-width": 2 },
  });
  // A level label beside the middle of the trail: text bent along its switchbacks
  // crosses the line. Added last, so it is placed before any other label.
  map.addLayer({
    id: "name-focus", type: "symbol", source: "focus-label",
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "text-anchor": "top-left",
      "text-offset": [0.7, 0.2],
      "text-justify": "left",
      "text-max-width": 7,
    },
    paint: { "text-color": token("ink"), "text-halo-color": token("paper"), "text-halo-width": 2 },
  });
}

// Search areas, coloured by chance per acre. Off-trail ground is only tinted.
function addAreas(map: MapLibre) {
  map.addSource("areas", { type: "geojson", data: EMPTY });
  const colour: ExpressionSpecification = ["match", ["get", "level"],
    1, token("like-1"), 2, token("like-2"), 3, token("like-3"), 4, token("like-4"), 5, token("like-5"),
    token("muted")];
  const ground: ExpressionSpecification = ["==", ["geometry-type"], "Polygon"];
  const line: ExpressionSpecification = ["==", ["geometry-type"], "LineString"];
  const informal: ExpressionSpecification = ["==", ["get", "official"], false];
  const hidden = { visibility: "none" } as const;
  const add = (layer: LayerSpecification) =>
    map.addLayer({ ...layer, layout: { ...hidden, ...layer.layout } } as LayerSpecification,
      "name-unknown");

  add({ id: "area-fill", type: "fill", source: "areas",
    filter: ["all", ground, [">", ["get", "level"], 0]],
    // Without antialiasing there are no hairlines between neighbouring areas.
    paint: { "fill-color": colour, "fill-opacity": 0.18, "fill-antialias": false } });
  add({ id: "area-outline", type: "line", source: "areas", filter: ["==", ["get", "id"], ""],
    layout: round, paint: { "line-color": token("focus"), "line-width": 2.5 } });
  add({ id: "area-halo", type: "line", source: "areas", filter: ["==", ["get", "id"], ""],
    layout: round, paint: { "line-color": token("focus"), "line-width": byZoom(11) } });
  add({ id: "area-casing", type: "line", source: "areas", filter: line, layout: round,
    paint: { "line-color": "#FFFFFF", "line-width": byZoom(6.5) } });
  add({ id: "area-line", type: "line", source: "areas", filter: ["all", line, ["!", informal]],
    layout: round, paint: { "line-color": colour, "line-width": byZoom(4) } });
  add({ id: "area-line-informal", type: "line", source: "areas", filter: ["all", line, informal],
    paint: { "line-color": colour, "line-width": byZoom(4), "line-dasharray": [2, 0.8] } });
  add({ id: "area-hit-trail", type: "line", source: "areas", filter: line,
    paint: { "line-width": 16, "line-opacity": 0 } });
  add({ id: "area-hit-off", type: "fill", source: "areas", filter: ground,
    paint: { "fill-opacity": 0 } });
}

// Where each rescuer has walked, above the areas and below the names.
function addTracks(map: MapLibre) {
  map.addSource("tracks", { type: "geojson", data: EMPTY });
  const line = (id: string, colour: string, width: number, filter?: FilterSpecification) =>
    map.addLayer({
      id, type: "line", source: "tracks", layout: round, ...(filter && { filter }),
      paint: { "line-color": colour, "line-width": width },
    }, "name-unknown");
  line("track-casing", "#FFFFFF", 3.5);
  line("track", token("ink"), 1.5);
  line("track-selected", token("focus"), 3, ["==", ["get", "rescuer_id"], ""]);
}

export function addOverlays(map: MapLibre, focusWay: number | undefined) {
  addRelief(map);
  addTrails(map, focusWay);
  addAreas(map);
  addTracks(map);
}
