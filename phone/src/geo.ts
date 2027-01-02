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

export function ago(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
