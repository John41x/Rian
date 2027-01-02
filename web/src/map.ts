// Everything that touches the MapLibre map: layers, popups and incident pins.
// React talks to it only through the controller that createMap returns.

import type { Feature, Position } from "geojson";
import type { GeoJSONSource, MapGeoJSONFeature, PointLike } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";
import type { Results, SourceKey, SpotProps, Trail, TrailProps } from "./api";
import { isWeb } from "./format";
import { addOverlays, baseStyle, HIT_LAYERS, TRAIL_LAYERS, type TrailKind } from "./map-style";
import type { Incident, Spot } from "./store";

const FEET_PER_METRE = 3.28084;
const phone = window.matchMedia("(max-width: 719px)");
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

export type Shown = Record<TrailKind, boolean>;

// "browse" shows popups; "place" takes a spot from a click; "locked" does neither.
export type Mode = { name: "browse" | "locked" } | { name: "place"; onPick: (spot: Spot) => void };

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
  setMode(mode: Mode): void;
  visibleCentre(): Spot;
  reveal(spot: Spot): void;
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

  function showPopup(feature: MapGeoJSONFeature, at: maplibregl.LngLat) {
    const body = feature.layer.id === "spots"
      ? spotBody(feature.properties as SpotProps)
      : trailBody(feature.properties as TrailProps, trailFeatures);
    popup.setLngLat(at).setDOMContent(body).addTo(map);
  }

  function hidePopup() {
    popup.remove();
    pinned = false;
  }

  // Marker clicks also reach the map; they are the marker's business.
  const onPin = (event: Event) => !!(event.target as Element).closest?.(".pin");

  map.on("mousemove", (event) => {
    if (mode.name !== "browse") return;
    const feature = featureAt(event.point);
    map.getCanvas().style.cursor = feature ? "pointer" : "";
    if (pinned || detail.isOpen()) return;
    if (feature) showPopup(feature, event.lngLat);
    else popup.remove();
  });
  map.on("click", (event) => {
    if (onPin(event.originalEvent)) return;
    if (mode.name === "place") mode.onPick({ lat: event.lngLat.lat, lon: event.lngLat.lng });
    if (mode.name !== "browse") return;
    dismissDetail?.();
    const feature = featureAt(event.point);
    pinned = Boolean(feature);
    if (feature) showPopup(feature, event.lngLat);
    else popup.remove();
  });

  // --- The part of the map the panel doesn't cover ---

  function visibleArea() {
    const { clientWidth: width, clientHeight: height } = container;
    const panel = document.getElementById("panel")!.getBoundingClientRect();
    return phone.matches
      ? { left: 0, width, height: panel.top, fullWidth: width, fullHeight: height }
      : { left: panel.right, width: width - panel.right, height, fullWidth: width, fullHeight: height };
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
      const padding = phone.matches
        ? { top: 24, left: 24, right: 24, bottom: Math.round(window.innerHeight * 0.45) + 24 }
        : { top: 40, bottom: 40, right: 40, left: 360 + 56 };
      map.fitBounds(trail.view, { padding, duration: 0 });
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

    // On a phone the form covers most of the map; keep the chosen spot in the strip above it.
    reveal(spot) {
      if (!phone.matches) return;
      const area = visibleArea();
      map.easeTo({
        center: [spot.lon, spot.lat],
        offset: [0, area.height / 2 + 24 - area.fullHeight / 2],
        duration: calm.matches ? 0 : 500,
      });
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
      const y = phone.matches ? area.height - 32 : area.height * 0.72;
      map.easeTo({
        center: at,
        zoom: Math.max(map.getZoom(), 15),
        offset: [x - area.fullWidth / 2, y - area.fullHeight / 2],
        duration: calm.matches ? 0 : 800,
      });
    },

    closeDetail() {
      dismissDetail = null;
      detail.remove();
    },

    remove: () => map.remove(),
  };
}
