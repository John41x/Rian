// Distances and shapes on the ground. Flat-earth sums are good to well under a metre
// over the few kilometres of one trail.

import type { LngLat } from "./storage";

const METRES_PER_DEGREE = 111_320;
const FEET_PER_METRE = 3.28084;
const METRES_PER_MILE = 1609.344;

const toMetres = ([lon, lat]: LngLat, [originLon, originLat]: LngLat): [number, number] => [
  (lon - originLon) * METRES_PER_DEGREE * Math.cos((originLat * Math.PI) / 180),
  (lat - originLat) * METRES_PER_DEGREE,
];

/** The shortest distance in metres from a point to a line. */
export function metresToLine(point: LngLat, line: LngLat[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = toMetres(line[i - 1], point);
    const [bx, by] = toMetres(line[i], point);
    const dx = bx - ax, dy = by - ay;
    const along = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
    best = Math.min(best, Math.hypot(ax + along * dx, ay + along * dy));
  }
  return best;
}

export const metresBetween = (a: LngLat, b: LngLat) => Math.hypot(...toMetres(b, a));

/** The lines of a line or the rings of a polygon. */
function paths(geometry: GeoJSON.Geometry): LngLat[][] {
  switch (geometry.type) {
    case "LineString": return [geometry.coordinates as LngLat[]];
    case "MultiLineString":
    case "Polygon": return geometry.coordinates as LngLat[][];
    case "MultiPolygon": return geometry.coordinates.flat() as LngLat[][];
    default: return [];
  }
}

const polygons = (geometry: GeoJSON.Geometry) => (geometry.type === "Polygon" ? [geometry.coordinates]
  : geometry.type === "MultiPolygon" ? geometry.coordinates : []) as LngLat[][][];

/** Is the point left of an odd number of the rings' edges: inside, holes counted out. */
function inside([x, y]: LngLat, rings: LngLat[][]): boolean {
  let odd = false;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
      if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) odd = !odd;
    }
  }
  return odd;
}

/** Straight-line metres from a point to an area: 0 when in it. */
export function metresToArea(point: LngLat, geometry: GeoJSON.Geometry): number {
  if (polygons(geometry).some((rings) => inside(point, rings))) return 0;
  return Math.min(...paths(geometry).map((line) => metresToLine(point, line)));
}

/** The ground a polygon covers, in square metres. */
export function squareMetres(geometry: GeoJSON.Geometry): number {
  const ring = (line: LngLat[]) => {
    const flat = line.map((point) => toMetres(point, line[0]));
    let twice = 0;
    for (let i = 1; i < flat.length; i++) twice += flat[i - 1][0] * flat[i][1] - flat[i][0] * flat[i - 1][1];
    return Math.abs(twice) / 2;
  };
  return polygons(geometry).reduce(
    (sum, [outer, ...holes]) => sum + ring(outer) - holes.reduce((all, hole) => all + ring(hole), 0), 0);
}

export function boundsOf(geometry: GeoJSON.Geometry, ...more: LngLat[]): [number, number, number, number] {
  const points = [...paths(geometry).flat(), ...more];
  const lons = points.map(([lon]) => lon), lats = points.map(([, lat]) => lat);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}

/** A circle on the ground, for the accuracy ring. */
export function circle([lon, lat]: LngLat, metres: number): GeoJSON.Polygon {
  const ring = Array.from({ length: 49 }, (_, i) => {
    const angle = (i / 48) * 2 * Math.PI;
    return [
      lon + (metres * Math.cos(angle)) / (METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180)),
      lat + (metres * Math.sin(angle)) / METRES_PER_DEGREE,
    ];
  });
  return { type: "Polygon", coordinates: [ring] };
}

export const miles = (metres: number) => `${(metres / METRES_PER_MILE).toFixed(2)} mi`;
export const feet = (metres: number) => `${Math.round(metres * FEET_PER_METRE).toLocaleString("en-US")} ft`;

/** "away": straight line, not the way there. */
export function away(metres: number): string {
  if (metres < 10) return "You're there";
  if (metres < 160) return `${Math.round((metres * FEET_PER_METRE) / 10) * 10} ft away`;
  return `${(metres / METRES_PER_MILE).toFixed(1)} mi away`;
}

/** How far the area lies from where the hiker was last seen. */
export function fromSeen(near: number, far: number): string {
  const [from, to] = [near, far].map((metres) => (metres / METRES_PER_MILE).toFixed(1));
  const span = from === to ? `About ${to} mi` : from === "0.0" ? `Within ${to} mi` : `${from} to ${to} mi`;
  return `${span} from where they were last seen`;
}

/** The area's size and about how long searching it takes. */
export function size(area: { length_m: number | null; hours: number; geometry: GeoJSON.Geometry }): string {
  const acres = squareMetres(area.geometry) / 4046.86;
  const ground = area.length_m !== null ? `${miles(area.length_m)} of trail`
    : acres ? `${Math.max(1, Math.round(acres))} acres off trail` : "Off trail";
  const minutes = Math.max(5, Math.round((area.hours * 60) / 5) * 5);
  const time = minutes < 60 ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `${ground}, about ${time}`;
}

export const latLon = ([lon, lat]: LngLat) => [
  `${Math.abs(lat).toFixed(5)} ${lat < 0 ? "S" : "N"}`, `${Math.abs(lon).toFixed(5)} ${lon < 0 ? "W" : "E"}`];

export function clock(time: string): string {
  const at = new Date(time);
  return `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, "0")} ${at.getHours() < 12 ? "AM" : "PM"}`;
}

export function ago(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
