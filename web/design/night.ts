// A night repaint of the map: true dark ground, dim warm relief, nothing large and bright.

import type { Map as MapLibre } from "maplibre-gl";

export function nightPaint(map: MapLibre) {
  const set = (id: string, property: string, value: unknown) => map.setPaintProperty(id, property as "line-color", value as string);
  for (const layer of map.getStyle().layers) {
    const { id, type } = layer;
    const source = "source-layer" in layer ? layer["source-layer"] : undefined;
    if (type === "background") set(id, "background-color", "#0B0C0B");
    else if (id === "relief") {
      set(id, "hillshade-shadow-color", "#000000");
      set(id, "hillshade-highlight-color", "#3B3125");
      set(id, "hillshade-accent-color", "#000000");
      set(id, "hillshade-exaggeration", 0.55);
    } else if (id === "contour-lines") set(id, "line-color", "#8A7355");
    else if (id === "contour-labels") {
      set(id, "text-color", "#AD9F87");
      set(id, "text-halo-color", "#0B0C0B");
    } else if (id === "peaks") {
      set(id, "text-color", "#B9B1A1");
      set(id, "text-halo-color", "#0B0C0B");
      set(id, "icon-opacity", 0);
    } else if (source === "water" && type === "fill") set(id, "fill-color", "#12232A");
    else if (source === "waterway" && type === "line") set(id, "line-color", "#1C333C");
    else if (type === "fill") {
      set(id, "fill-color", id === "building" ? "#191714" : "#10120E");
      if (id === "building") set(id, "fill-outline-color", "#191714");
    } else if (source === "transportation" && type === "line") {
      set(id, "line-color", /casing|subtle|rail/.test(id) ? "#0B0C0B" : "#25231F");
    } else if (type === "symbol") {
      set(id, "text-color", "#A8A193");
      set(id, "text-halo-color", "#0B0C0B");
    } else if (id.startsWith("casing-")) set(id, "line-color", "#000000");
    else if (id === "trail-official") set(id, "line-color", "#5E9580");
    else if (id === "trail-informal") set(id, "line-color", "#A8674A");
    else if (id === "walkways") set(id, "line-color", "#4A4741");
  }
}
