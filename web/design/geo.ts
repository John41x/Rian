// The real ground: lines and heights from geo.json, measured in metres along each line.

import type { Position } from "geojson";
import data from "./geo.json";
import type { Line, SectionId } from "./examples";

export const geo = data;
export const FEET_PER_METRE = 3.28084;
export const MAIN_WAY = 205239308;

const LINES: Record<Line | "templeton_east", Position[]> = {
  main: data.main.line,
  templeton_west: data.templeton_west,
  templeton_east: data.templeton_east,
};

function metres([ax, ay]: Position, [bx, by]: Position) {
  const scale = Math.cos((ay * Math.PI) / 180);
  return Math.hypot((bx - ax) * scale * 111320, (by - ay) * 110950);
}

function measure(line: Position[]) {
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + metres(line[i - 1], line[i]));
  return along;
}

const between = (a: Position, b: Position, t: number) =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function pointAt(name: keyof typeof LINES, distance: number): [number, number] {
  const line = LINES[name];
  const along = measure(line);
  const i = along.findIndex((d) => d >= distance);
  if (i <= 0) return (i === 0 ? line[0] : line[line.length - 1]) as [number, number];
  return between(line[i - 1], line[i],
    (distance - along[i - 1]) / (along[i] - along[i - 1] || 1)) as [number, number];
}

export function slice(name: keyof typeof LINES, from: number, to = Infinity): Position[] {
  const along = measure(LINES[name]);
  const end = Math.min(to, along[along.length - 1]);
  const inner = LINES[name].filter((_, i) => along[i] > from && along[i] < end);
  return [pointAt(name, from), ...inner, pointAt(name, end)];
}

export const LENGTH = data.main.profile[data.main.profile.length - 1][0];

// Where each section lies. Off-trail ground has no line.
export const PLACES: Record<Exclude<SectionId, "off">,
  { line: keyof typeof LINES; from: number; to: number }> = {
  low: { line: "main", from: 0, to: data.junctions.templeton },
  middle: { line: "main", from: data.junctions.templeton, to: data.junctions.fork },
  upper: { line: "main", from: data.junctions.fork, to: LENGTH },
  west: { line: "templeton_west", from: 0, to: measure(data.templeton_west).at(-1)! },
  east: { line: "templeton_east", from: 0, to: measure(data.templeton_east).at(-1)! },
};

export function heightAt(distance: number) {
  const p = data.main.profile;
  const i = Math.max(1, p.findIndex(([d]) => d >= distance));
  const [d0, h0] = p[i - 1];
  const [d1, h1] = p[i];
  return h0 + ((h1 - h0) * (distance - d0)) / (d1 - d0 || 1);
}

// Distance in miles and total climb in feet between two points on the trail.
export function walk(from: number, to: number) {
  const heights = [heightAt(from),
    ...data.main.profile.filter(([d]) => d > from && d < to).map(([, h]) => h), heightAt(to)];
  const climb = heights.slice(1).reduce((sum, h, i) => sum + Math.max(0, h - heights[i]), 0);
  return {
    miles: (to - from) / 1609.34,
    climb: Math.round((climb * FEET_PER_METRE) / 10) * 10,
  };
}

// Coordinates as they are read out over the radio.
export const latLon = ([lon, lat]: Position) => [`${lat.toFixed(5)} N`, `${Math.abs(lon).toFixed(5)} W`];

// Five steps of the likelihood scale.
export const level = (percent: number) =>
  percent < 8 ? 1 : percent < 13 ? 2 : percent < 20 ? 3 : percent < 30 ? 4 : 5;

// Walking distance in metres between two points; Templeton leaves the main trail at the junction.
export function apart(a: { line: string; at: number }, b: { line: string; at: number }) {
  if (a.line === b.line) return Math.abs(a.at - b.at);
  const toJunction = (p: { line: string; at: number }) =>
    p.line === "main" ? Math.abs(p.at - data.junctions.templeton) : p.at;
  return toJunction(a) + toJunction(b);
}

// The nearest point on any mapped trail, if one is within 50 m of the click.
export function snap(click: Position) {
  const scale = Math.cos((click[1] * Math.PI) / 180) * 111320;
  const flat = ([x, y]: Position) => [(x - click[0]) * scale, (y - click[1]) * 110950];
  let best = { metres: Infinity, point: click, name: "", main: false, at: 0 };
  for (const feature of data.features) {
    if (feature.geometry.type !== "LineString") continue;
    const line = feature.geometry.coordinates as Position[];
    const main = feature.properties.id === MAIN_WAY;
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = flat(line[i - 1]);
      const [bx, by] = flat(line[i]);
      const length = Math.hypot(bx - ax, by - ay);
      const t = Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / (length * length || 1)));
      const off = Math.hypot(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (off < best.metres) {
        const name = feature.properties.name ?? "an unnamed path";
        best = { metres: off, point: between(line[i - 1], line[i], t), name, main, at: walked + length * t };
      }
      walked += length;
    }
  }
  return best.metres <= 50 ? best : null;
}
