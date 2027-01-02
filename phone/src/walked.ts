// The track as it was walked: broken where nobody can have walked from one point to the
// next, so a GPS jump or a long silence doesn't draw a straight line across the map.

import { metresBetween } from "./geo";
import type { LngLat } from "./storage";

const GAP_MS = 60_000;
const FASTEST_MS = 4; // metres a second
const JITTER_M = 30; // closer than this, GPS scatter can look fast

export function walked(points: { at: number; lat: number; lon: number }[]): LngLat[][] {
  const lines: LngLat[][] = [];
  points.forEach((point, i) => {
    const before = points[i - 1];
    const here: LngLat = [point.lon, point.lat];
    const metres = before ? metresBetween([before.lon, before.lat], here) : 0;
    const time = before ? point.at - before.at : 0;
    if (!before || time > GAP_MS || (metres > JITTER_M && metres > (FASTEST_MS * time) / 1000)) lines.push([here]);
    else lines[lines.length - 1].push(here);
  });
  return lines;
}
