// The side panel, and feeding source results into the map as they arrive.

import { addOverlays, baseStyle, HIT_LAYERS, maplibregl, TRAIL_LAYERS } from "/static/map-style.js";

// Opening view per trail, [west, south], [east, north]. Others open on their whole box.
const OPENING_VIEWS = { "castle-rock": [[-111.7765, 34.7895], [-111.7605, 34.8030]] };
const TIME_ZONE = "America/Phoenix";
const STORIES_SHOWN = 4;
const HOUR_MS = 3600000;
const CHECKLIST_WORDS = { ok: "Done", empty: "Nothing to report", failed: "Didn't load" };
const FEET_PER_METRE = 3.28084;

const panel = document.getElementById("panel");
const content = document.getElementById("content");
const handle = document.getElementById("handle");
const phone = window.matchMedia("(max-width: 719px)");

const results = {};
const shown = { official: true, informal: true, unknown: true, traces: false, sightings: false };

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
  center: [-111.765, 34.798],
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
const trailList = fetch("/api/trails").then((response) => (response.ok ? response.json() : null));
const overlaysReady = Promise.all([mapReady, trailList]).then(([, trails]) => {
  // One trail so far, so its focus way can be fixed when the layers are made.
  addOverlays(map, trails?.[0].focus_way);
  wirePopups();
  // The compact attribution starts open; fold it so it doesn't cover the map.
  document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
});

function frame(trail) {
  const [west, south, east, north] = trail.bbox;
  const bounds = OPENING_VIEWS[trail.slug] ?? [[west, south], [east, north]];
  const padding = phone.matches
    ? { top: 24, left: 24, right: 24, bottom: Math.round(window.innerHeight * 0.45) + 24 }
    : { top: 40, bottom: 40, right: 40, left: 360 + 56 };
  map.fitBounds(bounds, { padding, duration: 0 });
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

function sightingBody({ properties }) {
  return el("div", {},
    el("strong", { textContent: properties.species }),
    el("div", { textContent: `Seen ${properties.date ?? "on an unknown date"}` }),
    link(properties.link, "View on iNaturalist"));
}

function featureAt(point) {
  const layers = [...HIT_LAYERS, "sightings"]
    .filter((id) => id === "hit-focus" || shown[id.replace("hit-", "")]);
  return map.queryRenderedFeatures(point, { layers })[0];
}

function showPopup(feature, at) {
  const body = feature.layer.id === "sightings" ? sightingBody(feature) : trailBody(feature);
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
  } else if (result.key === "inaturalist") {
    setData("sightings", features.filter((f) => f.geometry));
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
      ? fact(`${water.data.name}: ${water.data.cfs} cubic feet per second`,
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

function trailToggles() {
  const { trails, gps_traces: traces, inaturalist } = results;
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
  const optional = (result, kind, label, detail) => (result?.data
    ? toggle(kind, label, kind, detail ?? `Updated ${ago(result.fetched_at)}`)
    : el("li", {}, missing(result, label)));
  return el("section", {},
    el("h2", { textContent: "Trails" }),
    el("ul", {}, ...rows,
      optional(traces, "traces", "Public GPS tracks", "Faster tracks, such as cars, removed"),
      optional(inaturalist, "sightings", "Recent wildlife and plant sightings")));
}

// A list of headlines, the first few visible and the rest behind "Show more".
function stories(list) {
  const items = list.map((story, index) => el("li", { className: "story", hidden: index >= STORIES_SHOWN },
    link(story.link,
      el("span", { className: "title", textContent: story.title }),
      el("span", {
        className: "small",
        textContent: `${story.outlet}, ${format(story.published, { month: "short", day: "numeric", year: "numeric" })}`,
      }))));
  const nodes = [el("ul", {}, ...items)];
  if (items.length > STORIES_SHOWN) {
    const more = el("button", { type: "button", className: "more", textContent: "Show more" });
    more.setAttribute("aria-expanded", "false");
    more.onclick = () => {
      const open = more.getAttribute("aria-expanded") !== "true";
      items.slice(STORIES_SHOWN).forEach((item) => { item.hidden = !open; });
      more.setAttribute("aria-expanded", open);
      more.textContent = open ? "Show fewer" : "Show more";
    };
    nodes.push(more);
  }
  return nodes;
}

function news(trail) {
  const result = results.news;
  const section = el("section", {}, el("h2", { textContent: "Reports near this trail" }));
  if (!result?.data) {
    section.append(missing(result, "Rescue news"));
    return section;
  }
  const { nearby, region } = result.data;
  section.append(...(nearby.length ? stories(nearby)
    : [el("p", { textContent: "No recent headlines name this trail's landmarks" })]));
  section.append(origin(result, "Google News"));
  if (region.length) {
    const elsewhere = collapsed(`Elsewhere around ${trail.region}`, ...stories(region));
    elsewhere.className = "elsewhere";
    section.append(elsewhere);
  }
  return section;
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

function sources(trail) {
  const rows = trail.sources.map(({ key, label }) => {
    const result = results[key];
    let words = "failed";
    if (result && result.status !== "failed") {
      words = result.stale ? "couldn't refresh, showing an older copy" : "ok";
    }
    const age = result && result.status !== "failed" ? `${ago(result.fetched_at)}, ` : "";
    return el("li", {}, link(result?.source_url,
      el("div", { textContent: label }),
      el("div", { className: "small", textContent: `${age}${words}. ${result?.summary ?? ""}` })));
  });
  return collapsed("Sources", el("ul", { className: "sources" }, ...rows));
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
    rightNow(), trailToggles(), news(trail), photos(), sources(trail), byHand(trail),
  );
  content.scrollTop = 0;
}

// An open page must not keep showing an old hour or an ended alert as current.
setInterval(() => document.getElementById("right-now")?.replaceWith(rightNow()), 60000);

function load(trail) {
  frame(trail);
  checklist(trail);
  const stream = new EventSource(`/api/trails/${encodeURIComponent(trail.slug)}/load`);
  stream.addEventListener("source", (event) => {
    const result = JSON.parse(event.data);
    results[result.key] = result;
    draw(result, trail);
    checklist(trail);
  });
  const finish = () => {
    stream.close();
    loaded(trail);
  };
  stream.addEventListener("done", finish);
  stream.onerror = () => {
    finish();
    content.prepend(el("p", { className: "alert", role: "alert", textContent: "Lost the connection before everything loaded. Reload to try again." }));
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
