// The product's map style with the prototype's sections, people and marks on top.

import { useEffect, useRef, useState, type RefObject } from "react";
import type { Feature, Position } from "geojson";
import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";
import { addOverlays, baseStyle } from "../src/map-style";
import { ME, RESCUERS, type Person, type Section, type SectionId } from "./examples";
import { FEET_PER_METRE, geo, LENGTH, level, MAIN_WAY, PLACES, pointAt, slice } from "./geo";
import { nightPaint } from "./night";

export type Look = "day" | "night";
type At = [number, number];

// What the desk map shows. Make a new object only when something on it changes.
export interface MapData {
  sections: Section[]; // empty while a search is being set up
  people: Person[];
  searched: { line: "main" | "templeton_west"; from: number; to: number }[];
  seen: { at: At; note: string } | null;
  routes: Position[][]; // what someone just sent still has to walk
  pin: { at: At; title: string; note?: string } | null;
  draft: { at: At; move: (at: At) => void } | null;
}

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
const round = { "line-cap": "round", "line-join": "round" } as const;
const line = (coordinates: Position[], properties: object = {}): Feature =>
  ({ type: "Feature", properties, geometry: { type: "LineString", coordinates } });
const collection = (features: Feature[]) => ({ type: "FeatureCollection" as const, features });

type Anchor = "left" | "right" | "top" | "bottom";

function marker(map: MapLibre, at: At, className: string, anchor: Anchor | "center",
  content: [string, string?] | null, offset: At = [0, 0], tag = "div") {
  const element = document.createElement(tag);
  element.className = `mark ${className}`;
  element.append(document.createElement("i"));
  if (content) {
    // Typed-in words reach these labels, so they only ever go in as text.
    const span = element.appendChild(document.createElement("span"));
    span.appendChild(document.createElement("b")).textContent = content[0];
    if (content[1]) span.appendChild(document.createElement("small")).textContent = content[1];
  }
  // Without its own name MapLibre calls every marker "Map marker".
  element.setAttribute("aria-label", content ? content.filter(Boolean).join(", ") : "Your position");
  const made = new maplibregl.Marker({ element, anchor, offset }).setLngLat(at).addTo(map);
  return { element, made };
}

// Which side of its point each label sits on, chosen so none cover the trail or each other.
const TAGS: Record<Exclude<SectionId, "off">, { at: number; anchor: Anchor }> = {
  low: { at: 0.45, anchor: "left" },
  middle: { at: 0.47, anchor: "right" },
  upper: { at: 0.93, anchor: "right" },
  west: { at: 0.99, anchor: "right" },
  east: { at: 0.75, anchor: "left" },
};
const OFFSETS: Record<Anchor, At> = { left: [16, 0], right: [-16, 0], top: [0, 14], bottom: [0, -14] };

// Width follows the chance, so the likeliest stretch is the first thing seen:
// 4 px at 5%, 14 px at 34% and no wider than 18. Below 15% the casing is thin and faint.
const widthFor = (percent: number) => Math.min(18, Math.max(3.5, 4 + ((percent - 5) / 29) * 10));
const FAINT = 15;

type Handlers = { onSelect?: (id: SectionId) => void; onHover?: (id: SectionId | null) => void };

function addDeskLayers(map: MapLibre, handlers: () => Handlers) {
  for (const id of ["sections", "searched", "routes"]) {
    map.addSource(id, { type: "geojson", data: collection([]) });
  }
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
  map.addLayer({
    id: "sent-route", type: "line", source: "routes",
    paint: { "line-color": token("focus"), "line-width": 4, "line-dasharray": [1.5, 1] },
  });
  add("section-hit", "sections", "#000000", 30, { "line-opacity": 0 });
  map.on("click", "section-hit", (e) => handlers().onSelect?.(e.features![0].properties.id));
  map.on("mousemove", "section-hit", (e) => {
    if (!handlers().onSelect) return;
    map.getCanvas().style.cursor = "pointer";
    handlers().onHover?.(e.features![0].properties.id);
  });
  map.on("mouseleave", "section-hit", () => {
    map.getCanvas().style.cursor = "";
    handlers().onHover?.(null);
  });
}

// Puts the current search on the map and returns its markers, to be removed before the next.
function draw(map: MapLibre, data: MapData, handlers: () => Handlers) {
  const markers: maplibregl.Marker[] = [];
  const tags = new Map<SectionId, HTMLElement>();
  const set = (source: string, features: Feature[]) =>
    map.getSource<GeoJSONSource>(source)!.setData(collection(features));
  const shown = data.sections.filter((s) => s.id !== "off") as (Section & { id: Exclude<SectionId, "off"> })[];
  const top = Math.max(...shown.map((s) => s.percent));

  set("sections", shown.map(({ id, percent }) => {
    const { line: name, from, to } = PLACES[id];
    // A small gap at each end keeps neighbouring sections apart.
    return line(slice(name, from + 5, to - 5),
      { id, percent, width: widthFor(percent), colour: token(`like-${level(percent)}`) });
  }));
  // Cut at section ends, so each piece of hatching is as wide as the line under it.
  set("searched", data.searched.flatMap((r) => shown.flatMap(({ id, percent }) => {
    const place = PLACES[id];
    const from = Math.max(r.from, place.from) + 5;
    const to = Math.min(r.to, place.to - 5);
    if (place.line !== r.line || to <= from) return [];
    return [line(slice(r.line, from, to), { width: widthFor(percent) })];
  })));
  set("routes", data.routes.map((r) => line(r)));

  for (const section of shown) {
    const { id, percent } = section;
    const { line: name, from, to } = PLACES[id];
    const { at, anchor } = TAGS[id];
    const { element, made } = marker(map, pointAt(name, from + (to - from) * at),
      percent === top ? "tag first" : "tag", anchor, [`${percent}%`], OFFSETS[anchor], "button");
    element.setAttribute("type", "button");
    element.setAttribute("aria-label", `${section.name}, ${percent}%`);
    element.querySelector("i")!.style.background = `var(--like-${level(percent)})`;
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      handlers().onSelect?.(id);
    });
    element.addEventListener("pointerenter", () => handlers().onHover?.(id));
    element.addEventListener("pointerleave", () => handlers().onHover?.(null));
    tags.set(id, element);
    markers.push(made);
  }

  for (const r of data.people) {
    const west = r.line === "templeton_west";
    markers.push(marker(map, pointAt(r.line, r.at), `person${r.lost ? " lost" : ""}`,
      west ? "top" : "right", [r.name, r.going ? "On the way" : r.note], west ? [0, -7] : [7, 0]).made);
  }
  if (data.seen) {
    markers.push(marker(map, data.seen.at, "seen-here", "left", ["Last seen", data.seen.note], [-10, 0]).made);
  }
  if (data.pin) {
    markers.push(marker(map, data.pin.at, "spot", "left", [data.pin.title, data.pin.note], [-9, 0]).made);
  }
  if (data.draft) {
    const { move } = data.draft;
    const { made } = marker(map, data.draft.at, "draft", "center", null);
    made.getElement().setAttribute("aria-label", "New incident spot");
    made.setDraggable(true).on("dragend", () => {
      const { lng, lat } = made.getLngLat();
      move([lng, lat]);
    });
    markers.push(made);
  }
  return { markers, tags };
}

function addPhoneRoute(map: MapLibre, waiting = false) {
  const me = RESCUERS.find((r) => r.name === ME)!;
  if (!waiting) {
    map.addSource("route", { type: "geojson", data: line(slice("main", me.at, LENGTH)) });
    for (const [id, colour, width] of [["route-edge", token("casing"), 14], ["route", token("focus"), 8]] as const) {
      map.addLayer({
        id, type: "line", source: "route", layout: round,
        paint: { "line-color": colour, "line-width": width },
      });
    }
  }
  for (const r of RESCUERS.slice(0, 3)) {
    if (r.name === ME) marker(map, pointAt(r.line, r.at), "you", "center", null);
    else {
      // Ages are as of the last sync, so none can be newer than it.
      const age = r.note.replace("Last seen here ", "");
      marker(map, pointAt(r.line, r.at), `person mate${r.lost ? " lost" : ""}`,
        r.line === "main" ? "left" : "top", [`${r.name}, ${age}`],
        r.line === "main" ? [-7, 0] : [0, -7]);
    }
  }
  marker(map, pointAt("main", LENGTH), "goal", "left", ["Saddle"], [-6, 0]);
}

interface Props extends Handlers {
  look: Look;
  phone?: boolean;
  waiting?: boolean; // on the phone, before there is a section to walk
  data?: MapData;
  selected?: SectionId | null;
  hovered?: SectionId | null;
  onPick?: (at: At) => void; // set while a click means "here"
  focus?: At | null;
  centre?: RefObject<(() => At) | null>;
}

export function TrailMap(props: Props) {
  const { look, phone, waiting, data, selected = null, hovered = null, focus = null } = props;
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre | null>(null);
  const [tags, setTags] = useState(new Map<SectionId, HTMLElement>());
  const [failed, setFailed] = useState(false);
  const now = useRef(props);
  now.current = props;
  const reframe = useRef(() => {});

  useEffect(() => {
    let m: MapLibre | null = null;
    let watch: ResizeObserver | null = null;
    let stopped = false;
    (async () => {
      const style = await baseStyle();
      if (stopped) return;
      m = new maplibregl.Map({
        container: box.current!, style, center: [-111.7915, 34.822], zoom: 15,
        maxPitch: 0, dragRotate: false, pitchWithRotate: false, touchPitch: false,
        attributionControl: false,
      });
      const it = m;
      it.touchZoomRotate.disableRotation();
      it.keyboard.disableRotation();
      it.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "USGS 3DEP" }),
        phone ? "top-right" : "bottom-right");
      if (!phone) it.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-right");
      await new Promise((resolve) => it.once("load", resolve));
      if (stopped) return;
      addOverlays(it, MAIN_WAY);
      box.current!.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      const features = geo.features as Feature[];
      const set = (name: string, list: Feature[]) =>
        it.getSource<GeoJSONSource>(name)!.setData(collection(list));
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
        it.setPaintProperty(`trail-${kind}`, "line-opacity", 0.45);
        it.setPaintProperty(`casing-${kind}`, "line-opacity", 0.3);
        it.setLayoutProperty(`name-${kind}`, "visibility", "none");
      }
      if (phone) it.setLayoutProperty("peaks", "visibility", "none");
      if (look === "night") nightPaint(it);

      if (phone) addPhoneRoute(it, waiting);
      else {
        addDeskLayers(it, () => now.current);
        it.on("click", (e) => now.current.onPick?.([e.lngLat.lng, e.lngLat.lat]));
        if (now.current.centre) {
          now.current.centre.current = () => {
            const { lng, lat } = it.getCenter();
            return [lng, lat];
          };
        }
      }

      reframe.current = () => {
        it.resize();
        if (phone) {
          it.fitBounds([pointAt("main", LENGTH), pointAt("main", PLACES.middle.from - 20)], {
            padding: { top: 44, bottom: 44, left: 90, right: 90 }, duration: 0, maxZoom: 16.6,
          });
          return;
        }
        const strip = now.current.data?.sections.length ? 204 : 56;
        if (now.current.focus) {
          it.jumpTo({ center: now.current.focus, zoom: 15.6, padding: { top: 0, left: 0, right: 0, bottom: strip - 56 } });
          return;
        }
        // Every section in view, clear of the profile along the bottom.
        const all = new maplibregl.LngLatBounds();
        for (const { line: name, from, to } of Object.values(PLACES)) {
          for (const at of slice(name, from, to)) all.extend(at as At);
        }
        it.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
        it.fitBounds(all, { padding: { top: 56, bottom: strip, left: 56, right: 56 }, duration: 0 });
      };
      reframe.current();
      watch = new ResizeObserver(() => reframe.current());
      watch.observe(box.current!);
      it.once("idle", () => { document.body.dataset.ready = "true"; });
      setMap(it);
    })().catch(() => setFailed(true));
    return () => {
      stopped = true;
      watch?.disconnect();
      setMap(null);
      m?.remove();
    };
  }, [look, phone]);

  useEffect(() => {
    if (!map || !data) return;
    const drawn = draw(map, data, () => now.current);
    setTags(drawn.tags);
    return () => drawn.markers.forEach((m) => m.remove());
  }, [map, data]);

  const framing = `${focus}|${data?.sections.length}`;
  useEffect(() => { if (map) reframe.current(); }, [map, framing]);

  useEffect(() => {
    if (map) map.getCanvas().style.cursor = props.onPick ? "crosshair" : "";
  }, [map, !!props.onPick]);

  useEffect(() => {
    if (!map?.getLayer("section-halo")) return;
    map.setFilter("section-halo",
      ["in", ["get", "id"], ["literal", [selected, hovered].filter(Boolean)]]);
    for (const [id, element] of tags) {
      element.classList.toggle("selected", id === selected);
      element.classList.toggle("hovered", id === hovered);
      element.setAttribute("aria-pressed", String(id === selected));
    }
  }, [map, tags, selected, hovered]);

  return (
    <div className="map-box">
      <div ref={box} className="map-canvas" />
      {failed && <p className="map-failed" role="alert">The base map didn't load. Check the connection and reload.</p>}
    </div>
  );
}
