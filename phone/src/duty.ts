// The rescuer's part in a search: the area they were given, what they have said about it,
// and the others. All kept on the phone, so it reads the same with no signal.

import * as Crypto from "expo-crypto";
import { AppState, Vibration } from "react-native";

import RianNotify from "../modules/rian-notify";
import { addReport, changed, dropReport, keep, kept, lastPoint, reports, type Kind, type Report } from "./db";
import type { Fix } from "./useLocation";

export interface Area {
  id: string; // of the assignment
  area_id: string;
  name: string;
  kind: "trail" | "off_trail";
  length_m: number | null;
  hours: number;
  near_m: number;
  far_m: number;
  sent_at: string;
  heading_at: string | null;
  arrived_at: string | null;
  geometry: GeoJSON.Geometry;
}

export interface Teammate {
  id: string;
  name: string;
  lat: number;
  lon: number;
  recorded_at: string;
  doing: string | null;
}

/** Someone's report that they found the hiker. */
export interface Found {
  name: string;
  at: string;
  lat: number | null;
  lon: number | null;
}

export interface Team {
  teammates: Teammate[];
  found: Found | null;
}

/** What the service answers to a track, about everything but the track. */
export interface News extends Partial<Team> {
  assignment?: (Omit<Area, "geometry"> & { geometry: GeoJSON.Geometry | null }) | null;
}

export interface Duty {
  area: Area | null;
  /** How the last area ended, while there is none. */
  after: "searched" | "declined" | "called_back" | null;
}

/** For this long "Area searched" can be undone. */
export const UNDO_MS = 10_000;
const FRESH_MS = 30_000;
const NONE: Duty = { area: null, after: null };

export const readDuty = (rescuer: string) => kept<Duty>(`duty.${rescuer}`) ?? NONE;
export const readTeam = (rescuer: string) => kept<Team>(`team.${rescuer}`) ?? { teammates: [], found: null };

export type Phase = "waiting" | "offered" | "going" | "searching";

/** Where the rescuer is with their area, from what they said and what the service knows. */
export function progress(duty: Duty, said: Report[]): { phase: Phase; after: Duty["after"] } {
  const { area } = duty;
  if (!area) return { phase: "waiting", after: duty.after };
  const kinds = new Set(said.filter((r) => r.assignment_id === area.id).map((r) => r.kind));
  if (kinds.has("searched")) return { phase: "waiting", after: "searched" };
  if (kinds.has("cant_go")) return { phase: "waiting", after: "declined" };
  if (kinds.has("arrived") || area.arrived_at) return { phase: "searching", after: null };
  if (kinds.has("heading") || area.heading_at) return { phase: "going", after: null };
  return { phase: "offered", after: null };
}

/** The newest position there is: the live one, else the last of the track. */
export function position(rescuer: string, fix: Fix | null): Fix | null {
  const point = lastPoint(rescuer);
  if (fix && (!point || fix.at >= point.at)) return fix;
  return point && { lon: point.lon, lat: point.lat, accuracy: point.accuracy ?? 0, at: point.at };
}

/** Write down what the rescuer says. Sending it is sync.ts. */
export function say(rescuer: string, kind: Kind, fix: Fix | null) {
  const { area } = readDuty(rescuer);
  const at = Date.now();
  const where = position(rescuer, fix);
  // An old position is only worth passing on for a find, with its age on screen.
  const usable = where && (kind === "found" || at - where.at < FRESH_MS) ? where : null;
  addReport(rescuer, {
    id: Crypto.randomUUID(), kind, at, assignment_id: area?.id ?? null,
    lat: usable?.lat ?? null, lon: usable?.lon ?? null, accuracy: usable?.accuracy ?? null,
    fix_at: usable?.at ?? null, hold_until: kind === "searched" ? at + UNDO_MS : 0,
  });
  RianNotify.clear();
}

/** The "Area searched" that can still be taken back. */
export const undoable = (said: Report[], now: number) =>
  said.find((r) => r.kind === "searched" && r.sent === 0 && r.hold_until > now) ?? null;

export function undo(rescuer: string) {
  const held = undoable(reports(rescuer), Date.now());
  if (held) dropReport(held.id);
}

/** Take in what the service says about the area and the others. */
export function hear(rescuer: string, news: News) {
  if (news.teammates) keep(`team.${rescuer}`, { teammates: news.teammates, found: news.found ?? null });
  const duty = readDuty(rescuer);
  const { assignment } = news;
  if (assignment) {
    const geometry = assignment.geometry ?? (duty.area?.id === assignment.id ? duty.area.geometry : null);
    if (geometry) keep(`duty.${rescuer}`, { area: { ...assignment, geometry }, after: null } satisfies Duty);
    if (geometry && duty.area?.id !== assignment.id) announce(assignment.name);
  } else if (assignment === null && duty.area) {
    const said = reports(rescuer);
    const { after } = progress(duty, said);
    // While "Area searched" can still be undone, the area stays.
    if (!undoable(said, Date.now())) {
      keep(`duty.${rescuer}`, { area: null, after: after ?? "called_back" } satisfies Duty);
      RianNotify.clear();
    }
  }
  changed();
}

/** Once for each assignment: this only runs when its id is new to the phone. */
function announce(name: string) {
  if (AppState.currentState === "active") Vibration.vibrate([0, 500, 250, 500]);
  else RianNotify.show(`New area: ${name}`, "Open Rian to answer.");
}
