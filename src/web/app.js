// The side panel, and feeding source results into the map as they arrive.

import { addOverlays, baseStyle, HIT_LAYERS, maplibregl, TRAIL_LAYERS } from "./map-style.js";

// Empty when the API serves this page itself; set by the build for other hosting.
const API = document.querySelector('meta[name="rian-api-url"]').content;
const TIME_ZONE = "America/Phoenix";
const HOUR_MS = 3600000;
const CHECKLIST_WORDS = { ok: "Done", empty: "Nothing to report", failed: "Didn't load" };
const FEET_PER_METRE = 3.28084;

const panel = document.getElementById("panel");
const content = document.getElementById("content");
const handle = document.getElementById("handle");
const phone = window.matchMedia("(max-width: 719px)");

const results = {};
const shown = { official: true, informal: true, unknown: true, people: true };

// --- Small DOM helpers. Outside text only ever goes in as text. ---

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

const isWeb = (url) => /^https?:\/\//i.test(url ?? "");

function link(url, ...children) {
  if (!isWeb(url)) return el("span", {}, ...children);
  return el("a", { href: url, target: "_blank", rel: "noopener" }, ...children);
}

function ago(iso) {
  const minutes = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} d ago`;
}

const format = (iso, options) =>
  new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, ...options }).format(new Date(iso));
const clock = (iso) => format(iso, { hour: "numeric", minute: "2-digit" });

// --- Map ---

const map = new maplibregl.Map({
  container: "map",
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
const mapReady = new Promise((resolve) => map.once("load", resolve));
const trailList = fetch(`${API}/api/trails`).then((response) => (response.ok ? response.json() : null));
const overlaysReady = Promise.all([mapReady, trailList]).then(([, trails]) => {
  // One trail so far, so its focus way can be fixed when the layers are made.
  addOverlays(map, trails?.[0].focus_way);
  wirePopups();
  // The compact attribution starts open; fold it so it doesn't cover the map.
  document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
});

function frame(trail) {
  const padding = phone.matches
    ? { top: 24, left: 24, right: 24, bottom: Math.round(window.innerHeight * 0.45) + 24 }
    : { top: 40, bottom: 40, right: 40, left: 360 + 56 };
  map.fitBounds(trail.view, { padding, duration: 0 });
}

// --- Popups ---

const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, maxWidth: "260px" });
let pinned = false;

function trailBody({ properties }) {
  const { name, official, official_number: number } = properties;
  // A named trail is drawn as several pieces, so add them up.
  const pieces = name
    ? results.trails.data.features.filter((f) => f.properties.name === name)
    : [{ properties }];
  const miles = pieces.reduce((sum, f) => sum + f.properties.length_miles, 0);
  let status = "Not on the Forest Service map";
  if (official) status = `Forest Service trail ${number ?? ""}`.trim();
  if (official === null || official === undefined) status = "Couldn't check the Forest Service map";
  return el("div", {},
    el("strong", { textContent: name ?? "Unnamed path" }),
    el("div", { textContent: status }),
    el("div", { textContent: `${miles.toFixed(miles < 0.1 ? 2 : 1)} miles` }));
}

function spotBody({ properties }) {
  const when = properties.date
    ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" })
      .format(new Date(properties.date))
    : "Date not recorded";
  return el("div", {},
    el("strong", { textContent: "Someone was here" }),
    el("div", { textContent: `${when}, accurate to ${properties.accuracy_m} m` }),
    el("div", { textContent: `${properties.trail_ft.toLocaleString("en-US")} ft from the nearest mapped trail` }),
    link(properties.link, "See the source"));
}

function featureAt(point) {
  // A spot is small and sits on top, so it wins over a trail passing near it.
  if (shown.people) {
    const around = [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]];
    const spot = map.queryRenderedFeatures(around, { layers: ["spots"] })[0];
    if (spot) return spot;
  }
  const layers = HIT_LAYERS.filter((id) => id === "hit-focus" || shown[id.replace("hit-", "")]);
  return map.queryRenderedFeatures(point, { layers })[0];
}

function showPopup(feature, at) {
  const body = feature.layer.id === "spots" ? spotBody(feature) : trailBody(feature);
  popup.setLngLat(at).setDOMContent(body).addTo(map);
}

function wirePopups() {
  map.on("mousemove", (event) => {
    const feature = featureAt(event.point);
    map.getCanvas().style.cursor = feature ? "pointer" : "";
    if (pinned) return;
    if (feature) showPopup(feature, event.lngLat);
    else popup.remove();
  });
  map.on("click", (event) => {
    const feature = featureAt(event.point);
    pinned = Boolean(feature);
    if (feature) showPopup(feature, event.lngLat);
    else popup.remove();
  });
}

// --- Map data ---

function setData(source, features) {
  map.getSource(source).setData({ type: "FeatureCollection", features });
}

function peakLabel({ name, ele }) {
  const height = ele ? `${Math.round(ele * FEET_PER_METRE).toLocaleString("en-US")} ft` : "";
  return [name, height].filter(Boolean).join("\n");
}

// The point halfway along a line, by length.
function midpoint(line) {
  const steps = line.slice(1).map((b, i) => Math.hypot(b[0] - line[i][0], b[1] - line[i][1]));
  let left = steps.reduce((sum, step) => sum + step, 0) / 2;
  const index = steps.findIndex((step) => (left -= step) <= 0);
  return line[index + 1];
}

async function draw(result, trail) {
  if (!result.data) return;
  await overlaysReady;
  const features = result.data.features;
  if (result.key === "trails") {
    setData("trails", features.filter((f) => f.geometry.type === "LineString"));
    setData("focus-label", features.filter((f) => f.properties.id === trail.focus_way)
      .map((f) => ({
        type: "Feature",
        properties: { name: f.properties.name },
        geometry: { type: "Point", coordinates: midpoint(f.geometry.coordinates) },
      })));
    setData("peaks", features.filter((f) => f.geometry.type === "Point")
      .map((f) => ({ ...f, properties: { ...f.properties, label: peakLabel(f.properties) } })));
  } else if (result.key === "gps_traces") {
    // MultiPoint is split so the circle layer can filter on plain points.
    setData("traces", features.flatMap((f) => (f.geometry.type !== "MultiPoint" ? [f]
      : f.geometry.coordinates.map((coordinates) => (
        { type: "Feature", properties: {}, geometry: { type: "Point", coordinates } })))));
  } else if (result.key === "fires") {
    setData("fires", features.filter((f) => f.geometry));
  } else if (result.key === "visits") {
    setData("spots", features);
  }
}

function setVisible(kind, visible) {
  shown[kind] = visible;
  for (const layer of TRAIL_LAYERS[kind]) {
    map.setLayoutProperty(layer, "visibility", visible ? "visible" : "none");
  }
  popup.remove();
  pinned = false;
}

// --- Panel ---

function chooser(trails) {
  content.replaceChildren(
    el("h1", { textContent: "Choose a trail" }),
    ...trails.map((trail) => el("button", {
      type: "button", className: "row choose", onclick: () => load(trail),
    }, el("span", {},
      el("strong", { textContent: trail.name }),
      el("span", { className: "small", textContent: trail.area })))),
  );
}

function checklist(trail) {
  const rows = trail.sources.map(({ key, label }) => {
    const result = results[key];
    return el("li", { className: result?.status ?? "" },
      el("span", { className: "grow", textContent: label }),
      el("span", { className: "small", textContent: CHECKLIST_WORDS[result?.status] ?? "Loading" }));
  });
  content.replaceChildren(
    el("h1", { textContent: trail.name }),
    el("p", { className: "small", role: "status", textContent: "Getting the latest data" }),
    el("section", {}, el("ul", { className: "checklist" }, ...rows)),
  );
}

function origin(result, name) {
  const old = result.stale ? ", couldn't refresh" : "";
  return el("p", { className: "small", textContent: `${name}, ${ago(result.fetched_at)}${old}` });
}

function fact(text, result, source) {
  return el("div", { className: "fact" }, el("p", { textContent: text }), origin(result, source));
}

function missing(result, what) {
  return el("div", { className: "fact" },
    el("p", { textContent: `${what} didn't load` }),
    el("p", { className: "small", textContent: result?.error ?? "" }));
}

function daylightText({ sunrise, sunset, civil_dusk: dusk }) {
  const now = new Date();
  if (now < new Date(sunrise)) return `Dark now. Sunrise at ${clock(sunrise)}`;
  if (now < new Date(sunset)) {
    const minutes = Math.floor((new Date(sunset) - now) / 60000);
    const left = `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    return `Sunset at ${clock(sunset)}, ${left} of daylight left`;
  }
  if (now < new Date(dusk)) return `Sunset was ${clock(sunset)}, dark by ${clock(dusk)}`;
  return `Sunset was ${clock(sunset)}, dark now`;
}

// Weather can be hours old, so only an hour that covers this moment counts as current.
function currentWeather(weather) {
  if (!weather?.data) return [missing(weather, "Weather")];
  const now = Date.now();
  const alerts = weather.data.alerts
    .filter((alert) => !alert.ends || new Date(alert.ends) > now)
    .map((alert) => {
      const until = alert.ends
        ? ` until ${format(alert.ends, { weekday: "long", hour: "numeric", minute: "2-digit" })}`
        : "";
      return el("p", { className: "alert", textContent: `${alert.event}${until}` });
    });
  const hour = weather.data.hours
    .find((h) => new Date(h.time) <= now && now < new Date(h.end));
  const text = hour ? `${hour.temp_f}°F, ${hour.forecast.toLowerCase()}` : "Forecast is out of date";
  return [...alerts, fact(text, weather, "National Weather Service")];
}

function fireWarnings(fires) {
  if (!fires?.data) return [missing(fires, "Wildfire check")];
  return fires.data.features.map(({ properties: { name, acres } }) => {
    const size = acres == null ? "" : `, ${Math.round(acres).toLocaleString("en-US")} acres`;
    const text = `Wildfire: ${name ?? "unnamed"}${size}, within 30 km`;
    return el("div", { className: "alert" }, el("p", { textContent: text }), origin(fires, "NIFC"));
  });
}

const flow = (cfs) => (cfs >= 10 ? Math.round(cfs) : cfs);

function rightNow() {
  const { weather, daylight, water, fires } = results;
  return el("section", { id: "right-now" },
    el("h2", { textContent: "Right now" }),
    ...fireWarnings(fires),
    ...currentWeather(weather),
    daylight?.data ? fact(daylightText(daylight.data), daylight, "Calculated here")
      : missing(daylight, "Daylight"),
    // The creek's age is that of the gauge reading, not of our request for it.
    water?.data
      ? fact(`${water.data.name}: ${flow(water.data.cfs)} cubic feet per second`,
        { ...water, fetched_at: water.data.time }, "USGS gauge reading")
      : missing(water, "Creek flow"),
  );
}

function toggle(kind, label, sample, detail) {
  const state = el("span", { className: "state", ariaHidden: "true", textContent: shown[kind] ? "On" : "Off" });
  const button = el("button", { type: "button", className: "row" },
    el("span", { className: `sample ${sample}` }),
    el("span", { className: "grow" },
      el("div", { textContent: label }),
      el("div", { className: "small", textContent: detail })),
    state);
  button.setAttribute("aria-pressed", shown[kind]);
  button.onclick = () => {
    setVisible(kind, !shown[kind]);
    button.setAttribute("aria-pressed", shown[kind]);
    state.textContent = shown[kind] ? "On" : "Off";
  };
  return el("li", {}, button);
}

// Public GPS tracks and off-trail spots share one switch: both say people have been there.
function peopleToggle() {
  const { gps_traces: tracks, visits } = results;
  // Spots take longest to arrive, so the panel is often up before them.
  let spots = "Finding spots away from trails…";
  if (visits) spots = "Off-trail spots didn't load";
  let detail = `${tracks?.data ? "Public GPS tracks" : "GPS tracks didn't load"}. ${spots}`;
  const count = visits?.data?.features.length;
  if (visits?.data) {
    detail = `${count} ${count === 1 ? "spot" : "spots"} away from mapped trails`;
    detail += tracks?.data ? ", plus public GPS tracks" : ". GPS tracks didn't load";
  }
  const row = visits && !visits.data && !tracks?.data
    ? el("li", {}, missing(visits, "Where people have been"))
    : toggle("people", "Where people have been", "spot", detail);
  row.id = "people-row";
  return row;
}

function trailToggles() {
  const { trails } = results;
  const lines = (trails?.data?.features ?? [])
    .filter((f) => f.geometry.type === "LineString" && !f.properties.walkway);
  const count = (official) => {
    const n = lines.filter((f) => f.properties.official === official).length;
    return `${n} ${n === 1 ? "section" : "sections"}`;
  };
  const unchecked = lines.some((f) => f.properties.official === null);
  let rows = [missing(trails, "The trail map")];
  if (unchecked) {
    rows = [toggle("unknown", "Trails, not checked against the Forest Service map", "unknown", count(null))];
  } else if (trails?.data) {
    rows = [
      toggle("official", "Official trails", "", count(true)),
      toggle("informal", "Not on the official map", "informal", count(false)),
    ];
  }
  return el("section", {},
    el("h2", { textContent: "Trails" }),
    el("ul", {}, ...rows, peopleToggle()));
}

function collapsed(title, ...children) {
  return el("details", {}, el("summary", { textContent: title }), ...children);
}

function photos() {
  const result = results.photos;
  if (!result?.data) return collapsed("Photos", missing(result, "Photos"));
  return collapsed("Photos", el("ul", { className: "photos" }, ...result.data.map((photo) => el("li", {},
    link(photo.page,
      isWeb(photo.thumb) && el("img", { src: photo.thumb, alt: photo.title, loading: "lazy" }),
      el("span", { className: "small", textContent: `${photo.author}, ${photo.licence}` }))))));
}

function sourceList(trail) {
  const rows = trail.sources.map(({ key, label }) => {
    const result = results[key];
    let words = result ? "failed" : "still loading";
    if (result && result.status !== "failed") {
      words = result.stale ? "couldn't refresh, showing an older copy" : "ok";
    }
    const age = result && result.status !== "failed" ? `${ago(result.fetched_at)}, ` : "";
    return el("li", {}, link(result?.source_url,
      el("div", { textContent: label }),
      el("div", { className: "small", textContent: `${age}${words}. ${result?.summary ?? ""}` })));
  });
  return el("ul", { className: "sources" }, ...rows);
}

function byHand(trail) {
  return collapsed("Check by hand",
    el("p", { className: "small", textContent: "The app doesn't read these pages automatically." }),
    el("ul", { className: "links" }, ...trail.links.map(([label, url]) => el("li", {}, link(url, label)))));
}

function loaded(trail) {
  content.replaceChildren(
    el("h1", { textContent: trail.name }),
    el("p", { className: "small", textContent: trail.area }),
    rightNow(), trailToggles(), photos(), collapsed("Sources", sourceList(trail)), byHand(trail),
  );
  content.scrollTop = 0;
}

// An open page must not keep showing an old hour or an ended alert as current.
setInterval(() => document.getElementById("right-now")?.replaceWith(rightNow()), 60000);

// Redraws only what depends on the visits, leaving the reader's place in the panel alone.
function showVisits(trail) {
  const row = document.getElementById("people-row");
  const focused = row.contains(document.activeElement);
  const next = peopleToggle();
  row.replaceWith(next);
  if (focused) next.querySelector("button")?.focus({ preventScroll: true });
  content.querySelector("ul.sources").replaceWith(sourceList(trail));
}

function load(trail) {
  frame(trail);
  checklist(trail);
  let panelUp = false;
  // Everything but the slow visits, plus the trail map made from two of the sources.
  const ready = () => results.trails
    && trail.sources.every(({ key }) => key === "visits" || results[key]);
  const showPanel = () => {
    panelUp = true;
    loaded(trail);
  };
  const stream = new EventSource(`${API}/api/trails/${encodeURIComponent(trail.slug)}/load`);
  stream.addEventListener("source", (event) => {
    const result = JSON.parse(event.data);
    results[result.key] = result;
    draw(result, trail);
    if (panelUp) {
      if (result.key === "visits") showVisits(trail);
    } else if (ready()) showPanel();
    else checklist(trail);
  });
  stream.addEventListener("done", () => {
    stream.close();
    if (!panelUp) showPanel();
  });
  stream.onerror = () => {
    stream.close();
    results.visits ??= {
      key: "visits", status: "failed", summary: "Off-trail visits didn't load",
      error: "Lost the connection", data: null,
    };
    if (panelUp) showVisits(trail);
    else {
      showPanel();
      content.prepend(el("p", { className: "alert", role: "alert", textContent: "Lost the connection before everything loaded. Reload to try again." }));
    }
  };
}

handle.onclick = () => {
  const closed = panel.classList.toggle("closed");
  document.body.classList.toggle("sheet-closed", closed);
  handle.setAttribute("aria-expanded", !closed);
};

const trails = await trailList;
if (trails) chooser(trails);
else content.replaceChildren(el("p", { textContent: "Couldn't load the list of trails." }));
