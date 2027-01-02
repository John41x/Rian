// The title over the map during a search: what to do now.

import { away, clock, metresToArea, size } from "./geo";
import { position } from "./duty";
import type { Found } from "./duty";
import { STALE_MS } from "./MapParts";
import type { View } from "./useDuty";
import type { Fix } from "./useLocation";

export const foundWords = (found: Found) => `${found.name} found them at ${clock(found.at)}`;

/** Straight-line distance to the area, saying so when the position is an old one. */
export function distance(view: View, fix: Fix | null, now: number): string {
  const here = position(view.session.rescuer, fix);
  if (!here || !view.duty.area) return "Finding where you are…";
  const words = away(metresToArea([here.lon, here.lat], view.duty.area.geometry));
  const minutes = Math.floor((now - here.at) / 60_000);
  return now - here.at > STALE_MS && minutes ? `${words}, from ${minutes} min ago` : words;
}

export function headline(view: View, fix: Fix | null, now: number): { title: string; sub?: string } {
  const { phase, after, duty, team, mine } = view;
  if (mine) return { title: "You found them" };
  if (phase === "offered") return { title: "New area" };
  if (phase === "going") return { title: `Go to ${duty.area!.name}`, sub: distance(view, fix, now) };
  if (phase === "searching") return { title: `Search ${duty.area!.name}`, sub: size(duty.area!) };
  if (team.found) return { title: foundWords(team.found) };
  if (after === "called_back") return { title: "The leader called you back. Wait for the next area." };
  if (after === "searched") return { title: "Thank you. Wait for the next area" };
  return { title: after ? "Wait for the next area" : "Wait for your first area" };
}
