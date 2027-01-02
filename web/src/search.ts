// Searches over the API, the signed-in person's view of the open one, and the words for its figures.

import type { FeatureCollection, LineString, MultiLineString, MultiPolygon, Polygon, Position } from "geojson";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Sections } from "./api";
import { ApiError, post, request, type Spot, type Sure, type User } from "./store";

const METRES_PER_MILE = 1609.344;
const SQUARE_METRES_PER_ACRE = 4046.856;
// Opening the view and this often: more ground gets searched, and the farthest they can
// have walked keeps growing.
const EVERY_MS = 60 * 1000;
export const SNAP_METRES = 50;

export interface Search {
  id: string;
  description: string;
  seen_at: string;
  lat: number;
  lon: number;
  seen_on_trail: boolean;
  seen_place: string | null;
  started_by: string;
  started_at: string;
  ended_at: string | null;
  join_code: string | null; // only leaders are sent it
  found: Found | null;
}

// The first report that they were found. No position when the phone had none.
export interface Found {
  rescuer_id: string;
  name: string;
  at: string;
  lat: number | null;
  lon: number | null;
  accuracy_m: number | null;
}

export interface AreaProps {
  id: string;
  name: string;
  kind: "trail" | "off_trail";
  official: boolean | null; // of trail; null off trail or when unchecked
  length_m: number | null;
  ground_m2: number;
  hours: number; // to search it
  chance: number;
  chance_start: number;
  // From where they were last seen. Absent for an area with no ground of its own.
  near_m?: number;
  far_m?: number;
  reachable_share?: number;
  ring_share?: number;
  // Once rescuers have walked there: the chance they'd have found them, and when last.
  searched_share?: number;
  searched_at?: string;
}

// A sighting, and why it can't count if it doesn't.
export interface SightingState {
  id: string;
  sure: Sure;
  problem: "before" | "too_far" | null;
}

export type Shape = LineString | MultiLineString | Polygon | MultiPolygon;

export interface Areas extends FeatureCollection<Shape, AreaProps> {
  outside_start: number;
  outside_now: number;
  computed_at: string;
  sightings: SightingState[];
}

export interface NewSearch {
  id: string; // made once per draft, so sending again can't start it twice
  description: string;
  seenAt: string; // UTC
  spot: Spot;
}

const searches = (trail: string) => `/api/v1/trails/${encodeURIComponent(trail)}/searches`;

export const searchApi = {
  open: (trail: string) => request<Search | null>(`${searches(trail)}/open`),
  one: (id: string) => request<Search>(`/api/v1/searches/${id}`),
  // Shapes never change during a search, so those already here are kept.
  areas: async (id: string, held: Areas | null) => {
    const latest = await request<Areas>(`/api/v1/searches/${id}/areas?shapes=${!held}`);
    const shapes = new Map(held?.features.map((f) => [f.properties.id, f.geometry]));
    return held ? { ...latest, features: latest.features.map((f) =>
      ({ ...f, geometry: shapes.get(f.properties.id)! })) } : latest;
  },
  start: (trail: string, { id, description, seenAt, spot }: NewSearch) =>
    post<Search>(searches(trail), { id, description, seen_at: seenAt, ...spot }),
  end: (id: string) => post<Search>(`/api/v1/searches/${id}/end`, {}),
};

export interface Current {
  // undefined until the first answer
  search: Search | null | undefined;
  areas: Areas | null;
  failed: boolean;
  updated: number | null;
  refresh: () => Promise<void>;
  show: (search: Search | null) => void;
}

// The trail's open search. One that ends while it is on screen stays, marked as ended.
export function useSearch(user: User | null, trail: string | undefined, onExpired: () => void): Current {
  const [search, setSearch] = useState<Search | null>();
  const [areas, setAreas] = useState<Areas | null>(null);
  const [failed, setFailed] = useState(false);
  const [updated, setUpdated] = useState<number | null>(null);
  const known = useRef<Search | null>(null);
  const shaped = useRef<{ id: string; areas: Areas } | null>(null);
  const latest = useRef(0); // only the latest request may write
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });

  const show = useCallback((next: Search | null) => {
    latest.current++;
    known.current = next;
    setSearch(next);
    setAreas(null);
    setFailed(false);
  }, []);

  const refresh = useCallback(async () => {
    if (!user || !trail) return;
    const turn = ++latest.current;
    try {
      let found = await searchApi.open(trail);
      const before = known.current;
      if (before && found?.id !== before.id) found = await searchApi.one(before.id);
      const chances = found && await searchApi.areas(found.id, shaped.current?.id === found.id ? shaped.current.areas : null);
      if (turn !== latest.current) return;
      known.current = found;
      setSearch(found);
      shaped.current = found && chances && { id: found.id, areas: chances };
      setAreas(chances);
      setFailed(false);
      setUpdated(Date.now());
    } catch (error) {
      if (turn !== latest.current) return;
      if (error instanceof ApiError && error.status === 401) expired.current();
      else setFailed(true);
    }
  }, [user, trail]);

  useEffect(() => {
    if (!user) {
      show(null);
      setSearch(undefined);
    }
  }, [user, show]);

  useEffect(() => {
    const whenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refresh();
    const timer = setInterval(whenVisible, EVERY_MS);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [refresh]);

  return { search, areas, failed, updated, refresh, show };
}

// --- Ranking and colour ---

// Chance found for each hour spent searching: the order that finds people soonest.
export const perHour = (area: AreaProps) => area.chance / area.hours;
export const ranked = (areas: Areas) =>
  areas.features.map((f) => f.properties).sort((a, b) => perHour(b) - perHour(a));

// Chance per area of ground, so a long trail doesn't look likelier for being long.
const density = (area: AreaProps) => (area.ground_m2 ? area.chance / area.ground_m2 : 0);

// Each step of the scale is 0.71 of the one above, down from the densest ground, so the
// five reach from there to a quarter of it. 0 is none.
export function levels(areas: Areas) {
  const most = Math.max(...areas.features.map((f) => density(f.properties)));
  return new Map(areas.features.map(({ properties }) => {
    const here = density(properties);
    const level = here > 0 ? Math.max(1, 5 - Math.floor(2 * Math.log2(most / here))) : 0;
    return [properties.id, level];
  }));
}

// --- Words ---

export function percent(chance: number) {
  const value = chance * 100;
  if (value === 0) return "0%";
  if (value < 0.1) return "under 0.1%";
  return `${value < 9.95 ? value.toFixed(1) : Math.round(value)}%`;
}

export function miles(metres: number) {
  const value = metres / METRES_PER_MILE;
  return `${value < 0.095 ? value.toFixed(2) : value.toFixed(1)} mi`;
}

export function size(area: AreaProps) {
  if (area.kind === "trail") return `${miles(area.length_m!)} of trail`;
  const acres = area.ground_m2 / SQUARE_METRES_PER_ACRE;
  return `${Math.max(1, Math.round(acres)).toLocaleString("en-US")} acres`;
}

export function duration(hours: number) {
  const minutes = Math.max(1, Math.round(hours * 60));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

// --- Snapping a click to a trail ---

// The nearest point of any section within 50 m, with that section's trail name.
export function snap(spot: Spot, sections: Sections | null) {
  const scale = Math.cos((spot.lat * Math.PI) / 180) * 111320;
  const flat = ([lon, lat]: Position) => [(lon - spot.lon) * scale, (lat - spot.lat) * 110950];
  let best = { metres: SNAP_METRES, spot, trail: null as string | null, on: false };
  for (const { geometry, properties } of sections?.features ?? []) {
    const line = geometry.coordinates;
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = flat(line[i - 1]);
      const [bx, by] = flat(line[i]);
      const dx = bx - ax;
      const dy = by - ay;
      const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const metres = Math.hypot(ax + along * dx, ay + along * dy);
      if (metres <= best.metres) {
        const [a, b] = [line[i - 1], line[i]];
        const at = { lon: a[0] + along * (b[0] - a[0]), lat: a[1] + along * (b[1] - a[1]) };
        best = { metres, spot: at, trail: properties.way_name, on: true };
      }
    }
  }
  return best;
}
