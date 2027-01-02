// Everything that touches the MapLibre map: layers, popups and incident pins.
// React talks to it only through the controller that createMap returns.

import type { Feature, LineString, Position } from "geojson";
import type { GeoJSONSource, MapGeoJSONFeature, PointLike } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";
import type { Areas } from "./search";
import { peopleLayer, type Dot } from "./people-map";
import type { Tracks } from "./team";
import type { Results, SectionProps, Sections, SourceKey, SpotProps, Trail, TrailProps } from "./api";
import { isWeb } from "./format";
import { addOverlays, AREA_HITS, baseStyle, HIT_LAYERS, PLAIN_LAYERS, SEARCH_LAYERS, TRAIL_LAYERS,
  type TrailKind } from "./map-style";
import type { Incident, Spot } from "./store";

const FEET_PER_METRE = 3.28084;
const METRES_PER_MILE = 1609.344;
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

export type Shown = Record<TrailKind, boolean>;

// "browse" shows popups; "place" takes a spot from a click; "search" picks a search area;
// "locked" does none of these.
export type Mode = { name: "browse" | "locked" } | { name: "place"; onPick: (spot: Spot) => void }
  | { name: "search"; onPick: (id: string | null) => void };

// A search as the map draws it. Make a new object only when something on it changes.
export interface SearchLayers {
  areas: Areas | null;
  levels: Map<string, number>;
  selected: string | null;
  // Labelled with their chance.
  labels: { id: string; text: string }[];
  onSelect: (id: string) => void;
}

// A teardrop with an exclamation mark. Fixed markup, never built from outside text.
const PIN = `<svg viewBox="0 0 30 38" width="30" height="38" aria-hidden="true">
  <path class="drop" d="M15 36.5C11 30 2 22.5 2 14.5a13 13 0 0 1 26 0c0 8-9 15.5-13 22Z"/>
  <path class="mark" d="M15 8.5v8M15 21.5v.1"/>
</svg>`;

// --- Small DOM helper for popups. Outside text only ever goes in as text. ---

function el(tag: string, text?: string, ...children: Node[]) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  node.append(...children);
  return node;
}

function sourceLink(url: string | undefined) {
  if (!isWeb(url)) return el("span", "See the source");
  const a = el("a", "See the source") as HTMLAnchorElement;
  Object.assign(a, { href: url, target: "_blank", rel: "noopener" });
  return a;
}

function trailBody(props: TrailProps, all: Feature[]) {
  const { name, official, official_number: number } = props;
  // A named trail is drawn as several pieces, so add them up.
  const pieces = name
    ? all.map((f) => f.properties as TrailProps).filter((p) => p.name === name)
    : [props];
  const miles = pieces.reduce((sum, p) => sum + p.length_miles, 0);
  let status = "Not on the Forest Service map";
  if (official) status = `Forest Service trail ${number ?? ""}`.trim();
  if (official === null || official === undefined) status = "Couldn't check the Forest Service map";
  return el("div", undefined,
    el("strong", name ?? "Unnamed path"),
    el("div", status),
    el("div", `${miles.toFixed(miles < 0.1 ? 2 : 1)} miles`));
}

function sectionBody({ name, official, length_m, climb_m }: SectionProps) {
  const miles = length_m / METRES_PER_MILE;
  let status = official ? "On the official map" : "Not on the official map";
  if (official === null || official === undefined) status = "Couldn't check the official map";
  // MapLibre drops null properties, so an unknown climb arrives as undefined.
  const climb = climb_m === null || climb_m === undefined
    ? "Climb not known"
    : `${Math.round(climb_m * FEET_PER_METRE).toLocaleString("en-US")} ft of climb`;
  return el("div", undefined,
    el("strong", name),
    el("div", `${miles.toFixed(miles < 0.1 ? 2 : 1)} miles`),
    el("div", climb),
    el("div", status));
}

// How far a screen point is from a line drawn on the map.
function pixelsFrom(map: maplibregl.Map, at: maplibregl.Point, line: Position[]) {
  const points = line.map((p) => map.project([p[0], p[1]]));
  return Math.min(...points.slice(1).map((b, i) => {
    const a = points[i];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const share = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a.x + share * dx - at.x, a.y + share * dy - at.y);
  }));
}

function spotBody(props: SpotProps) {
  const when = props.date
    ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" })
      .format(new Date(props.date))
    : "Date not recorded";
  return el("div", undefined,
    el("strong", "Someone was here"),
    el("div", `${when}, accurate to ${props.accuracy_m} m`),
    el("div", `${props.trail_ft.toLocaleString("en-US")} ft from the nearest mapped trail`),
    sourceLink(props.link));
}

function peakLabel({ name, ele }: TrailProps) {
  const height = ele ? `${Math.round(ele * FEET_PER_METRE).toLocaleString("en-US")} ft` : "";
  return [name, height].filter(Boolean).join("\n");
}

// The point halfway along a line, by length.
function midpoint(line: Position[]) {
  const steps = line.slice(1).map((b, i) => Math.hypot(b[0] - line[i][0], b[1] - line[i][1]));
  let left = steps.reduce((sum, step) => sum + step, 0) / 2;
  const index = steps.findIndex((step) => (left -= step) <= 0);
  return line[index + 1];
}

export interface MapController {
  frame(trail: Trail): void;
  draw(results: Results, trail: Trail): void;
  setShown(shown: Shown): void;
  setSections(sections: Sections): void;
  // null shows the trail map again.
  setSearch(search: SearchLayers | null): void;
  setSeen(spot: Spot | null, note: string): void;
  setPeople(dots: Dot[], tracks: Tracks | null, selected: string | null, onPick: (id: string) => void): void;
  setFound(spot: Spot | null): void;
  centreOn(spot: Spot): void;
  frameSpot(spot: Spot): void;
  setMode(mode: Mode): void;
  visibleCentre(): Spot;
  setPins(incidents: Incident[], selected: string | null, onSelect: (id: string) => void): void;
  setDraft(spot: Spot | null, onMove: ((spot: Spot) => void) | null): void;
  openDetail(spot: Spot, content: HTMLElement, onDismiss: () => void): void;
  closeDetail(): void;
  remove(): void;
}

export async function createMap(
  container: HTMLElement,
  trails: Promise<Trail[] | null>,
): Promise<MapController> {
  const map = new maplibregl.Map({
    container,
    style: await baseStyle(),
    center: [-111.79, 34.82],
    zoom: 12,
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: false,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
  map.addControl(new maplibregl.ScaleControl({ unit: "imperial" }), "bottom-right");
  const loaded = new Promise((resolve) => map.once("load", resolve));
  const [, list] = await Promise.all([loaded, trails]);
  // One trail so far, so its focus way can be fixed when the layers are made.
  addOverlays(map, list?.[0].focus_way);
  // The compact attribution starts open; fold it so it doesn't cover the map.
  container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");

  let shown: Shown = { official: true, informal: true, unknown: true, people: true };
  let mode: Mode = { name: "browse" };
  let trailFeatures: Feature[] = [];
  let sectionFeatures: Sections["features"] = [];
  // The trail drawn on top stays clickable whatever is toggled, and so do its sections.
  let focusName: string | undefined;
  const drawn = new Map<SourceKey, unknown>();

  // --- Trail and spot popups ---

  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: "260px" });
  const detail = new maplibregl.Popup({
    closeButton: false, closeOnClick: false, maxWidth: "300px",
    anchor: "bottom", offset: [0, -52], focusAfterOpen: false, className: "detail-popup",
  });
  let dismissDetail: (() => void) | null = null;
  let pinned = false;

  function featureAt(point: maplibregl.Point): MapGeoJSONFeature | undefined {
    // A spot is small and sits on top, so it wins over a trail passing near it.
    if (shown.people) {
      const around: [PointLike, PointLike] = [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]];
      const spot = map.queryRenderedFeatures(around, { layers: ["spots"] })[0];
      if (spot) return spot;
    }
    const layers = HIT_LAYERS
      .filter((id) => id === "hit-focus" || shown[id.replace("hit-", "") as TrailKind]);
    return map.queryRenderedFeatures(point, { layers })[0];
  }

  // The nearest section that is on show. At a junction several are under the pointer.
  function sectionAt(point: maplibregl.Point) {
    const near = map.queryRenderedFeatures(point, { layers: ["hit-sections"] }).flatMap((hit) => {
      const section = sectionFeatures.find((f) => f.properties.id === hit.properties.id);
      if (!section) return [];
      const { official, way_name } = section.properties;
      const kind = official === true ? "official" : official === false ? "informal" : "unknown";
      if (!shown[kind] && !(focusName && way_name === focusName)) return [];
      return [{ section, away: pixelsFrom(map, point, section.geometry.coordinates) }];
    });
    return near.sort((a, b) => a.away - b.away)[0]?.section;
  }

  function highlight(line: LineString | null) {
    map.getSource<GeoJSONSource>("section-selected")!.setData({
      type: "FeatureCollection",
      features: line ? [{ type: "Feature", properties: {}, geometry: line }] : [],
    });
  }

  function showPopup(feature: MapGeoJSONFeature, at: maplibregl.LngLat) {
    const body = feature.layer.id === "spots"
      ? spotBody(feature.properties as SpotProps)
      : trailBody(feature.properties as TrailProps, trailFeatures);
    popup.setLngLat(at).setDOMContent(body).addTo(map);
  }

  function hidePopup() {
    popup.remove();
    pinned = false;
    highlight(null);
  }

  // Marker clicks also reach the map; they are the marker's business.
  const onPin = (event: Event) => !!(event.target as Element).closest?.(".pin, .who-mark");

  const team = peopleLayer(map);
  let drawnTracks: Tracks | null = null;
  let thick: string | null = null;

  // --- The search ---

  let search: SearchLayers | null = null;
  let seen: maplibregl.Marker | null = null;
  const labels: maplibregl.Marker[] = [];

  // A stretch of trail wins over the ground it crosses.
  function areaAt(point: maplibregl.Point): string | null {
    if (!search?.areas) return null;
    for (const layer of AREA_HITS) {
      const hit = map.queryRenderedFeatures(point, { layers: [layer] })[0];
      if (hit) return hit.properties.id as string;
    }
    return null;
  }

  function hoverArea(point: maplibregl.Point, at: maplibregl.LngLat) {
    const id = areaAt(point);
    const area = search?.areas?.features.find((f) => f.properties.id === id);
    map.getCanvas().style.cursor = area ? "pointer" : "";
    if (area) popup.setLngLat(at).setDOMContent(el("div", area.properties.name)).addTo(map);
    else popup.remove();
  }

  // A point on the area's own shape to hang its label on.
  function anchorOf({ geometry }: Areas["features"][number]) {
    if (geometry.type === "LineString") return midpoint(geometry.coordinates);
    const parts = geometry.type === "MultiPolygon" ? geometry.coordinates.map((p) => p[0])
      : geometry.coordinates;
    return midpoint(parts.reduce((a, b) => (b.length > a.length ? b : a)));
  }

  function showSearchLayers(on: boolean) {
    for (const id of SEARCH_LAYERS) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
    for (const id of PLAIN_LAYERS) map.setLayoutProperty(id, "visibility", on ? "none" : "visible");
    for (const kind of Object.keys(shown) as TrailKind[]) {
      for (const id of TRAIL_LAYERS[kind]) {
        // Trail names stay, so the areas can be told apart.
        const visible = shown[kind] && (!on || id.startsWith("name-"));
        map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
      }
    }
  }

  function drawSearch(next: SearchLayers | null) {
    if (!!next !== !!search) {
      hidePopup();
      showSearchLayers(!!next);
    }
    const before = search;
    search = next;
    labels.splice(0).forEach((marker) => marker.remove());
    if (before?.areas !== next?.areas || before?.levels !== next?.levels) {
      map.getSource<GeoJSONSource>("areas")!.setData({
        type: "FeatureCollection",
        features: (next?.areas?.features ?? []).map((f) => ({
          type: "Feature",
          geometry: f.geometry,
          properties: {
            id: f.properties.id, level: next!.levels.get(f.properties.id) ?? 0,
            official: f.properties.official ?? null,
          },
        })),
      });
    }
    for (const [id, type] of [["area-halo", "LineString"], ["area-outline", "Polygon"]]) {
      map.setFilter(id, ["all", ["==", ["geometry-type"], type], ["==", ["get", "id"], next?.selected ?? ""]]);
    }
    for (const { id, text } of next?.labels ?? []) {
      const area = next!.areas!.features.find((f) => f.properties.id === id)!;
      const button = el("button", text) as HTMLButtonElement;
      button.type = "button";
      button.className = `tag${id === next!.selected ? " selected" : ""}`;
      button.setAttribute("aria-label", `${area.properties.name}, ${text}`);
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        next!.onSelect(id);
      });
      const [lon, lat] = anchorOf(area);
      labels.push(new maplibregl.Marker({ element: button }).setLngLat([lon, lat]).addTo(map));
    }
    team.arrange();
  }

  map.on("mousemove", (event) => {
    if (mode.name === "search") return hoverArea(event.point, event.lngLat);
    if (mode.name !== "browse") return;
    const feature = featureAt(event.point);
    map.getCanvas().style.cursor = feature ? "pointer" : "";
    if (pinned || detail.isOpen()) return;
    if (feature) showPopup(feature, event.lngLat);
    else popup.remove();
  });
  map.on("click", (event) => {
    if (onPin(event.originalEvent)) return;
    if (mode.name === "search") {
      dismissDetail?.();
      mode.onPick(areaAt(event.point));
    }
    if (mode.name === "place") mode.onPick({ lat: event.lngLat.lat, lon: event.lngLat.lng });
    if (mode.name !== "browse") return;
    dismissDetail?.();
    hidePopup();
    const feature = featureAt(event.point);
    const section = feature?.layer.id === "spots" ? undefined : sectionAt(event.point);
    if (section) {
      highlight(section.geometry);
      popup.setLngLat(event.lngLat).setDOMContent(sectionBody(section.properties)).addTo(map);
    } else if (feature) showPopup(feature, event.lngLat);
    pinned = Boolean(section || feature);
  });

  const onEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && mode.name === "browse") hidePopup();
  };
  window.addEventListener("keydown", onEscape);

  // --- The part of the map the panel doesn't cover ---

  function visibleArea() {
    const { clientWidth: width, clientHeight: height } = container;
    const panel = document.getElementById("panel")!.getBoundingClientRect();
    // During a search the map starts where the panel ends, so nothing of it is covered.
    const left = Math.max(0, panel.right - container.getBoundingClientRect().left);
    return { left, width: width - left, height, fullWidth: width };
  }

  // --- Incident pins ---

  const pins = new Map<string, maplibregl.Marker>();
  let draft: maplibregl.Marker | null = null;
  let select: (id: string) => void = () => {};
  let moveDraft: ((spot: Spot) => void) | null = null;

  function pinElement(className: string, label: string) {
    const button = el("button") as HTMLButtonElement;
    button.type = "button";
    button.className = `pin ${className}`;
    button.setAttribute("aria-label", label);
    button.innerHTML = PIN;
    return button;
  }

  return {
    frame(trail) {
      const padding = { top: 40, bottom: 40, right: 40, left: 400 + 56 };
      map.fitBounds(trail.view, { padding, duration: 0 });
    },

    setSearch: drawSearch,

    setSeen(spot, note) {
      seen?.remove();
      seen = null;
      if (!spot) return;
      const element = el("div", undefined, el("i"), el("span", note));
      element.className = "seen";
      // Labelled to the left, clear of the figures on the areas around it.
      seen = new maplibregl.Marker({ element, anchor: "right", offset: [8, 0] })
        .setLngLat([spot.lon, spot.lat]).addTo(map);
      team.arrange();
    },

    setPeople(dots, tracks, selected, onPick) {
      if (tracks !== drawnTracks) {
        drawnTracks = tracks;
        map.getSource<GeoJSONSource>("tracks")!.setData(tracks ?? { type: "FeatureCollection", features: [] });
      }
      if (selected !== thick) {
        thick = selected;
        map.setFilter("track-selected", ["==", ["get", "rescuer_id"], selected ?? ""]);
      }
      team.set(dots, onPick);
    },

    setFound: team.setFound,

    centreOn(spot) {
      map.easeTo({
        center: [spot.lon, spot.lat],
        zoom: Math.max(map.getZoom(), 14.5),
        duration: calm.matches ? 0 : 500,
      });
    },

    frameSpot(spot) {
      map.resize();
      map.jumpTo({ center: [spot.lon, spot.lat], zoom: 13.4 });
    },

    draw(results, trail) {
      const set = (source: string, features: Feature[]) =>
        map.getSource<GeoJSONSource>(source)!.setData({ type: "FeatureCollection", features });
      const fresh = <K extends SourceKey>(key: K) => {
        const result = results[key];
        if (!result?.data || drawn.get(key) === result) return null;
        drawn.set(key, result);
        return result.data as NonNullable<NonNullable<Results[K]>["data"]>;
      };

      const trails = fresh("trails");
      if (trails) {
        const { features } = trails;
        trailFeatures = features;
        focusName = features.find((f) => f.properties.id === trail.focus_way)?.properties.name;
        set("trails", features.filter((f) => f.geometry.type === "LineString"));
        set("focus-label", features.flatMap((f) =>
          f.properties.id === trail.focus_way && f.geometry.type === "LineString"
            ? [{
              type: "Feature" as const,
              properties: { name: f.properties.name },
              geometry: { type: "Point" as const, coordinates: midpoint(f.geometry.coordinates) },
            }]
            : []));
        set("peaks", features.filter((f) => f.geometry.type === "Point")
          .map((f) => ({ ...f, properties: { ...f.properties, label: peakLabel(f.properties) } })));
      }
      // MultiPoint is split so the circle layer can filter on plain points.
      const traces = fresh("gps_traces");
      if (traces) {
        set("traces", traces.features.flatMap((f): Feature[] => (f.geometry.type !== "MultiPoint" ? [f]
          : f.geometry.coordinates.map((coordinates) => (
            { type: "Feature", properties: {}, geometry: { type: "Point", coordinates } })))));
      }
      const fires = fresh("fires");
      if (fires) set("fires", fires.features.filter((f) => f.geometry) as Feature[]);
      const visits = fresh("visits");
      if (visits) set("spots", visits.features);
    },

    setSections(sections) {
      sectionFeatures = sections.features;
      map.getSource<GeoJSONSource>("sections")!.setData(sections);
    },

    setShown(next) {
      const changed = (Object.keys(next) as TrailKind[]).filter((kind) => next[kind] !== shown[kind]);
      shown = next;
      if (!changed.length) return;
      for (const kind of changed) {
        for (const layer of TRAIL_LAYERS[kind]) {
          map.setLayoutProperty(layer, "visibility", shown[kind] ? "visible" : "none");
        }
      }
      hidePopup();
    },

    setMode(next) {
      if (next.name !== mode.name) {
        hidePopup();
        map.getCanvas().style.cursor = next.name === "place" ? "crosshair" : "";
      }
      mode = next;
    },

    visibleCentre() {
      const area = visibleArea();
      const { lat, lng } = map.unproject([area.left + area.width / 2, area.height / 2]);
      return { lat, lon: lng };
    },

    setPins(incidents, selected, onSelect) {
      select = onSelect;
      for (const [id, marker] of pins) {
        if (incidents.some((incident) => incident.id === id)) continue;
        marker.remove();
        pins.delete(id);
      }
      for (const { id, report, spot } of incidents) {
        let marker = pins.get(id);
        if (!marker) {
          const element = pinElement("", `Incident: ${report.split("\n")[0]}`);
          element.addEventListener("click", () => select(id));
          marker = new maplibregl.Marker({ element, anchor: "bottom" })
            .setLngLat([spot.lon, spot.lat]).addTo(map);
          pins.set(id, marker);
        }
        marker.getElement().classList.toggle("selected", id === selected);
      }
    },

    setDraft(spot, onMove) {
      moveDraft = onMove;
      if (!spot) {
        draft?.remove();
        draft = null;
        return;
      }
      if (!draft) {
        draft = new maplibregl.Marker({ element: pinElement("draft selected", "New incident spot"), anchor: "bottom" });
        draft.on("dragend", () => {
          const { lat, lng } = draft!.getLngLat();
          moveDraft?.({ lat, lon: lng });
        });
        draft.setLngLat([spot.lon, spot.lat]).addTo(map);
      }
      draft.setLngLat([spot.lon, spot.lat]).setDraggable(!!onMove);
    },

    openDetail(spot, content, onDismiss) {
      hidePopup();
      dismissDetail = onDismiss;
      const at: [number, number] = [spot.lon, spot.lat];
      detail.setLngLat(at).setDOMContent(content).addTo(map);
      // Put the pin low in the visible area, leaving room for the popup above it.
      const area = visibleArea();
      const x = area.left + area.width / 2;
      map.easeTo({
        center: at,
        zoom: Math.max(map.getZoom(), 15),
        offset: [x - area.fullWidth / 2, area.height * 0.22],
        duration: calm.matches ? 0 : 800,
      });
    },

    closeDetail() {
      dismissDetail = null;
      detail.remove();
    },

    remove() {
      window.removeEventListener("keydown", onEscape);
      team.remove();
      map.remove();
    },
  };
}
