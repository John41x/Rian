// The product's map style with the prototype's sections and people on top.

import { useEffect, useRef, useState } from "react";
import type { Feature, Position } from "geojson";
import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";
import { addOverlays, baseStyle } from "../src/map-style";
import { LAST_SEEN, ME, RESCUERS, SEARCHED, SECTIONS, type SectionId } from "./examples";
import { FEET_PER_METRE, geo, LENGTH, level, MAIN_WAY, PLACES, pointAt, slice } from "./geo";
import { nightPaint } from "./night";

export type Look = "day" | "night";

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
const round = { "line-cap": "round", "line-join": "round" } as const;
const line = (coordinates: Position[], properties: object = {}): Feature =>
  ({ type: "Feature", properties, geometry: { type: "LineString", coordinates } });
const collection = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });

type Anchor = "left" | "right" | "top" | "bottom";

function marker(map: MapLibre, at: [number, number], className: string, anchor: Anchor | "center",
  html: string, offset: [number, number] = [0, 0], tag = "div") {
  const element = document.createElement(tag);
  element.className = `mark ${className}`;
  element.innerHTML = html; // fixed strings from examples.ts only
  // Without its own name MapLibre calls every marker "Map marker".
  element.setAttribute("aria-label", element.textContent || "Your position");
  new maplibregl.Marker({ element, anchor, offset }).setLngLat(at).addTo(map);
  return element;
}

const label = (title: string, note = "") =>
  `<span><b>${title}</b>${note && `<small>${note}</small>`}</span>`;

// Which side of its point each label sits on, chosen so none cover the trail or each other.
const TAGS: Record<Exclude<SectionId, "off">, { at: number; anchor: Anchor }> = {
  low: { at: 0.45, anchor: "left" },
  middle: { at: 0.47, anchor: "right" },
  upper: { at: 0.8, anchor: "right" },
  west: { at: 0.99, anchor: "right" },
  east: { at: 0.75, anchor: "left" },
};
// Width follows the chance, so the likeliest stretch is the first thing seen:
// 4 px at 5%, 14 px at 34%. Below 15% the casing is thin and faint.
const widthFor = (percent: number) => 4 + ((percent - 5) / 29) * 10;
const FAINT = 15;
const TOP = Math.max(...SECTIONS.filter((s) => s.id !== "off").map((s) => s.percent));

const OFFSETS: Record<Anchor, [number, number]> =
  { left: [16, 0], right: [-16, 0], top: [0, 14], bottom: [0, -14] };

function addDeskSections(map: MapLibre, onSelect: (id: SectionId) => void, onHover: (id: SectionId | null) => void) {
  const ids = Object.keys(PLACES) as (keyof typeof PLACES)[];
  const sections = ids.map((id) => {
    const { percent } = SECTIONS.find((s) => s.id === id)!;
    const { line: name, from, to } = PLACES[id];
    // A small gap at each end keeps neighbouring sections apart.
    return line(slice(name, from + 5, to - 5),
      { id, percent, width: widthFor(percent), colour: token(`like-${level(percent)}`) });
  });
  map.addSource("sections", { type: "geojson", data: collection(sections) });
  map.addSource("searched", {
    type: "geojson",
    // Cut at section ends, so each piece of hatching is as wide as the line under it.
    data: collection(SEARCHED.flatMap((r) => ids.flatMap((id) => {
      const place = PLACES[id];
      const from = Math.max(r.from, place.from) + 5;
      const to = Math.min(r.to, place.to - 5);
      if (place.line !== r.line || to <= from) return [];
      const { percent } = SECTIONS.find((s) => s.id === id)!;
      return [line(slice(r.line, from, to), { width: widthFor(percent) })];
    }))),
  });
  const add = (id: string, source: string, colour: unknown, width: unknown, extra: object = {}) =>
    map.addLayer({
      id, type: "line", source, layout: { ...round, "line-sort-key": ["get", "percent"] },
      paint: { "line-color": colour as string, "line-width": width as number, ...extra },
    });
  const wider = (by: number) => ["+", ["get", "width"], by];
  const faint = ["<", ["get", "percent"], FAINT];
  add("section-halo", "sections", token("focus"), wider(12));
  map.setFilter("section-halo", ["==", ["get", "id"], ""]);
  add("section-edge", "sections", token("casing"), ["case", faint, wider(2), wider(6)],
    { "line-opacity": ["case", faint, 0.6, 1] });
  add("section-fill", "sections", ["get", "colour"], ["get", "width"]);
  // Hatching: short cross strokes along anything already searched.
  map.addLayer({
    id: "section-searched", type: "line", source: "searched",
    paint: {
      "line-color": token("hatch"), "line-width": ["get", "width"], "line-opacity": 0.5,
      "line-dasharray": [0.14, 0.62],
    },
  });
  add("section-hit", "sections", "#000000", 30, { "line-opacity": 0 });
  map.on("click", "section-hit", (e) => onSelect(e.features![0].properties.id));
  map.on("mousemove", "section-hit", (e) => {
    map.getCanvas().style.cursor = "pointer";
    onHover(e.features![0].properties.id);
  });
  map.on("mouseleave", "section-hit", () => {
    map.getCanvas().style.cursor = "";
    onHover(null);
  });

  const tags = new Map<SectionId, HTMLElement>();
  for (const id of ids) {
    const section = SECTIONS.find((s) => s.id === id)!;
    const { line: name, from, to } = PLACES[id];
    const { at, anchor } = TAGS[id];
    const element = marker(map, pointAt(name, from + (to - from) * at),
      section.percent === TOP ? "tag first" : "tag", anchor,
      `<i style="background:var(--like-${level(section.percent)})"></i>${section.percent}%`,
      OFFSETS[anchor], "button");
    element.setAttribute("type", "button");
    element.setAttribute("aria-label", `${section.name}, ${section.percent}%`);
    element.addEventListener("click", () => onSelect(id));
    element.addEventListener("pointerenter", () => onHover(id));
    element.addEventListener("pointerleave", () => onHover(null));
    tags.set(id, element);
  }

  for (const r of RESCUERS) {
    const west = r.line === "templeton_west";
    marker(map, pointAt(r.line, r.at), `person${r.lost ? " lost" : ""}`, west ? "top" : "right",
      `<i></i>${label(r.name, r.note)}`, west ? [0, -7] : [7, 0]);
  }
  marker(map, pointAt("main", LAST_SEEN.at), "seen-here", "right",
    `${label("Last seen", "4:40 PM")}<i></i>`, [10, 0]);
  return tags;
}

function addPhoneRoute(map: MapLibre) {
  const me = RESCUERS.find((r) => r.name === ME)!;
  map.addSource("route", { type: "geojson", data: line(slice("main", me.at, LENGTH)) });
  for (const [id, colour, width] of [["route-edge", token("casing"), 14], ["route", token("focus"), 8]] as const) {
    map.addLayer({
      id, type: "line", source: "route", layout: round,
      paint: { "line-color": colour, "line-width": width },
    });
  }
  for (const r of RESCUERS) {
    if (r.name === ME) marker(map, pointAt(r.line, r.at), "you", "center", "<i></i>");
    else {
      // Ages are as of the last sync, so none can be newer than it.
      const age = r.note.replace("Last seen here ", "");
      marker(map, pointAt(r.line, r.at), `person mate${r.lost ? " lost" : ""}`,
        r.line === "main" ? "left" : "top", `<i></i>${label(`${r.name}, ${age}`)}`,
        r.line === "main" ? [-7, 0] : [0, -7]);
    }
  }
  marker(map, pointAt("main", LENGTH), "goal", "left", `<i></i>${label("Saddle")}`, [-6, 0]);
}

interface Props {
  look: Look;
  phone?: boolean;
  selected?: SectionId | null;
  hovered?: SectionId | null;
  onSelect?: (id: SectionId) => void;
  onHover?: (id: SectionId | null) => void;
}

export function TrailMap({ look, phone, selected = null, hovered = null, onSelect, onHover }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState<{ map: MapLibre; tags: Map<SectionId, HTMLElement> } | null>(null);
  const [failed, setFailed] = useState(false);
  const handlers = useRef({ onSelect, onHover });
  handlers.current = { onSelect, onHover };

  useEffect(() => {
    let map: MapLibre | null = null;
    let watch: ResizeObserver | null = null;
    let stopped = false;
    (async () => {
      const style = await baseStyle();
      if (stopped) return;
      map = new maplibregl.Map({
        container: box.current!, style, center: [-111.7915, 34.822], zoom: 15,
        maxPitch: 0, dragRotate: false, pitchWithRotate: false, touchPitch: false,
        attributionControl: false,
      });
      const m = map;
      m.touchZoomRotate.disableRotation();
      m.keyboard.disableRotation();
      m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "USGS 3DEP" }),
        phone ? "top-right" : "bottom-right");
      if (!phone) m.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-right");
      await new Promise((resolve) => m.once("load", resolve));
      if (stopped) return;
      addOverlays(m, MAIN_WAY);
      box.current!.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      const features = geo.features as Feature[];
      const set = (name: string, list: Feature[]) =>
        m.getSource<GeoJSONSource>(name)!.setData(collection(list));
      set("trails", features.filter((f) => f.geometry.type === "LineString"));
      set("peaks", features.filter((f) => f.geometry.type === "Point" && f.properties!.name).map((f) => ({
        ...f,
        properties: {
          ...f.properties,
          label: `${f.properties!.name}\n${Math.round(f.properties!.ele * FEET_PER_METRE).toLocaleString("en-US")} ft`,
        },
      })));

      // These screens are about the sections, so the trail styling drops back.
      for (const kind of ["official", "informal", "unknown"]) {
        m.setPaintProperty(`trail-${kind}`, "line-opacity", 0.45);
        m.setPaintProperty(`casing-${kind}`, "line-opacity", 0.3);
        m.setLayoutProperty(`name-${kind}`, "visibility", "none");
      }
      if (phone) m.setLayoutProperty("peaks", "visibility", "none");
      if (look === "night") nightPaint(m);

      let tags = new Map<SectionId, HTMLElement>();
      if (phone) addPhoneRoute(m);
      else {
        tags = addDeskSections(m, (id) => handlers.current.onSelect?.(id),
          (id) => handlers.current.onHover?.(id));
      }

      const frame = () => {
        m.resize();
        if (phone) {
          m.fitBounds([pointAt("main", LENGTH), pointAt("main", PLACES.middle.from - 20)], {
            padding: { top: 44, bottom: 44, left: 90, right: 90 }, duration: 0, maxZoom: 16.6,
          });
        } else {
          // Every section in view, clear of the profile along the bottom.
          const all = new maplibregl.LngLatBounds();
          for (const { line: name, from, to } of Object.values(PLACES)) {
            for (const at of slice(name, from, to)) all.extend(at as [number, number]);
          }
          m.fitBounds(all, { padding: { top: 56, bottom: 204, left: 56, right: 56 }, duration: 0 });
        }
      };
      frame();
      watch = new ResizeObserver(frame);
      watch.observe(box.current!);
      m.once("idle", () => { document.body.dataset.ready = "true"; });
      setReady({ map: m, tags });
    })().catch(() => setFailed(true));
    return () => {
      stopped = true;
      watch?.disconnect();
      map?.remove();
    };
  }, [look, phone]);

  useEffect(() => {
    if (!ready || phone) return;
    ready.map.setFilter("section-halo",
      ["in", ["get", "id"], ["literal", [selected, hovered].filter(Boolean)]]);
    for (const [id, element] of ready.tags) {
      element.classList.toggle("selected", id === selected);
      element.classList.toggle("hovered", id === hovered);
      element.setAttribute("aria-pressed", String(id === selected));
    }
  }, [ready, phone, selected, hovered]);

  return (
    <div className="map-box">
      <div ref={box} className="map-canvas" />
      {failed && <p className="map-failed" role="alert">The base map didn't load. Check the connection and reload.</p>}
    </div>
  );
}
