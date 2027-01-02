// The people on a search: loading them and their tracks, and the words for what each is doing.

import type { FeatureCollection, MultiLineString, Position } from "geojson";
import { useCallback, useEffect, useRef, useState } from "react";
import { ago, clock } from "./format";
import { miles, searchApi, type Search, type Shape } from "./search";
import { ApiError, post, request, type Spot, type User } from "./store";

const EVERY_MS = 15 * 1000;
const LOST_MS = 10 * 60 * 1000;
const OLD_MS = 2 * 60 * 1000;

export interface Assignment {
  id: string;
  area_id: string;
  area_name: string;
  sent_at: string;
  heading_at: string | null;
  arrived_at: string | null;
}

export interface Person {
  id: string;
  name: string;
  left_at: string | null;
  last_heard_at: string;
  position: (Spot & { recorded_at: string; accuracy_m: number | null }) | null;
  assignment: Assignment | null;
  last_done: { area_id: string; area_name: string; kind: "searched" | "declined"; at: string } | null;
}

export type Tracks = FeatureCollection<MultiLineString, { rescuer_id: string; name: string }>;

// Something that happened in the search. Logged incidents come from their own list.
export interface Happening {
  at: string;
  kind: "started" | "ended" | "joined" | "left" | "sent" | "called_back"
    | "heading" | "arrived" | "searched" | "cant_go" | "found";
  name: string | null;
  area_name: string | null;
  area_id: string | null;
  leader: string | null;
}

export const teamApi = {
  events: (search: string) => request<Happening[]>(`/api/v1/searches/${search}/events`),
  people: (search: string) => request<Person[]>(`/api/v1/searches/${search}/rescuers`),
  tracks: (search: string) => request<Tracks>(`/api/v1/searches/${search}/tracks`),
  send: (search: string, id: string, rescuer: string, area: string) =>
    post<{ id: string; cancelled_at: string | null }>(`/api/v1/searches/${search}/assignments`,
      { id, rescuer_id: rescuer, area_id: area }),
  cancel: (id: string) => post(`/api/v1/assignments/${id}/cancel`, {}),
};

// The time, often enough that ages keep up even while nothing new arrives.
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

interface Held {
  id: string;
  search: Search;
  people: Person[];
  tracks: Tracks;
  events: Happening[];
  updated: number;
}

export interface Team {
  search: Search | null;
  people: Person[] | null;
  tracks: Tracks | null;
  events: Happening[];
  updated: number | null;
  failed: boolean;
  refresh: () => Promise<void>;
}

// Asked again every 15 s while the search is on screen and open. A failure keeps the last answer.
export function useTeam(user: User | null, searchId: string | undefined, ended: boolean,
  onExpired: () => void): Team {
  const [held, setHeld] = useState<Held | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0); // only the latest request may write
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });

  const refresh = useCallback(async () => {
    if (!user || !searchId) return;
    const turn = ++latest.current;
    try {
      const [search, people, tracks, events] = await Promise.all([searchApi.one(searchId),
        teamApi.people(searchId), teamApi.tracks(searchId), teamApi.events(searchId)]);
      if (turn !== latest.current) return;
      setHeld({ id: searchId, search, people, tracks, events, updated: Date.now() });
      setFailed(false);
    } catch (error) {
      if (turn !== latest.current) return;
      if (error instanceof ApiError && error.status === 401) expired.current();
      else setFailed(true);
    }
  }, [user, searchId]);

  const done = ended || !!(held?.id === searchId && held?.search.ended_at);
  useEffect(() => {
    setFailed(false);
    refresh();
    if (done) return;
    const whenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = setInterval(whenVisible, EVERY_MS);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [refresh, done]);

  const mine = user && held && held.id === searchId ? held : null;
  return {
    search: mine?.search ?? null, people: mine?.people ?? null, tracks: mine?.tracks ?? null,
    events: mine?.events ?? [],
    updated: mine?.updated ?? null, failed, refresh,
  };
}

// --- Words ---

/** One line of the log. */
export function happened({ kind, name, area_name: area, leader }: Happening): string {
  switch (kind) {
    case "started": return `Search started by ${leader}`;
    case "ended": return "Search ended";
    case "joined": return `${name} joined`;
    case "left": return `${name} left`;
    case "sent": return `${name} sent to ${area} by ${leader}`;
    case "called_back": return `${name} called back from ${area}`;
    case "heading": return `${name} is heading to ${area}`;
    case "arrived": return `${name} started searching ${area}`;
    case "searched": return `${name} searched ${area}`;
    case "cant_go": return `${name} can't go to ${area}`;
    case "found": return `${name} found them`;
  }
}

export const outOfContact = (person: Person, now: number) =>
  !person.left_at && now - Date.parse(person.last_heard_at) >= LOST_MS;

export const lostSince = (person: Person) => `Out of contact since ${clock(person.last_heard_at)}`;

/** What they are doing, in plain words. */
export function doing({ left_at, assignment, last_done }: Person) {
  if (left_at) return `Left at ${clock(left_at)}`;
  if (assignment) {
    const { area_name: area, sent_at, heading_at, arrived_at } = assignment;
    if (arrived_at) return `Searching ${area} since ${clock(arrived_at)}`;
    // Until they answer, nobody knows they are on the way.
    if (heading_at) return `Heading to ${area}, sent ${ago(sent_at)}`;
    return `Sent ${ago(sent_at)} to ${area}, no answer yet`;
  }
  if (last_done?.kind === "declined") return `Can't go to ${last_done.area_name}`;
  return "Free";
}

/** The same, short enough for the row of the area they are on. */
export function onArea(person: Person, now: number) {
  const { assignment, name } = person;
  if (outOfContact(person, now)) return `${name}, out of contact`;
  if (assignment?.arrived_at) return `${name} is searching`;
  return assignment?.heading_at ? `${name} is heading there` : `${name} sent, no answer yet`;
}

// The age of a position, only once it is old enough to matter.
export const staleAge = (recorded: string, now: number) =>
  (now - Date.parse(recorded) > OLD_MS ? ago(recorded) : "");

// --- Distance ---

// 0 inside a ring, by how often a ray from the point crosses it.
function inside([x, y]: Position, ring: Position[]) {
  return ring.reduce((odd, a, i) => {
    const b = ring[(i + 1) % ring.length];
    const crosses = a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    return crosses ? !odd : odd;
  }, false);
}

// Flat-earth metres from a point to the nearest part of an area.
export function metresTo(spot: Spot, shape: Shape) {
  const polygons = shape.type === "Polygon" ? [shape.coordinates]
    : shape.type === "MultiPolygon" ? shape.coordinates : [];
  const here = [spot.lon, spot.lat];
  if (polygons.some((rings) => rings.filter((ring) => inside(here, ring)).length % 2)) return 0;
  const lines = shape.type === "LineString" ? [shape.coordinates]
    : shape.type === "MultiLineString" ? shape.coordinates : polygons.flat();
  const scale = Math.cos((spot.lat * Math.PI) / 180) * 111320;
  const flat = ([lon, lat]: Position) => [(lon - spot.lon) * scale, (lat - spot.lat) * 110950];
  let best = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = flat(line[i - 1]);
      const [bx, by] = flat(line[i]);
      const dx = bx - ax;
      const dy = by - ay;
      const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(ax + along * dx, ay + along * dy));
    }
  }
  return best;
}

// Closer than a tenth of a mile the figure means little, with positions minutes old.
export const away = (metres: number) => (metres < 160 ? "under 0.1 mi away" : `${miles(metres)} away`);
