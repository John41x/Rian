// One search's state, and everything the desk screens work out from it.

import { useState } from "react";
import { format, clock } from "../../src/format";
import type { Draft } from "../../src/LogIncident";
import { emptyDraft } from "../../src/LogIncident";
import {
  FOUND, LAST_SEEN, ME, NOW, RESCUERS, SEARCHED, SECTIONS, SPOT_CHANCE, statusOf,
  type Person, type Section, type SectionId,
} from "../examples";
import { apart, geo, LENGTH, PLACES, pointAt, slice } from "../geo";

export interface Seen {
  at: [number, number];
  place: string; // "below the upper fork", "off trail"
  snapped: string; // what the click was matched to
  main: number | null; // distance along the trail, when it is on it
}

export interface Entry {
  id: string;
  time: string;
  who: string;
  what: string;
  place: string;
  at: [number, number];
}

export interface Sent { section: SectionId; name: string; entry: string; done?: boolean }

export const LEADER = "Search leader";
export const CODE_SHOWN = "K7M 2QD";
export const TOP = SECTIONS.find((s) => s.id === "upper")!;

// Bayes' rule after a search that found no one. p is the chance they are in the area
// searched, d the chance of spotting them if so: that area becomes p(1-d)/(1-pd) and
// every other one q/(1-pd). Whole percentages totalling 100, by largest remainder.
export function afterSearch(areas: { id: SectionId; percent: number }[], id: SectionId, d: number) {
  const p = areas.find((a) => a.id === id)!.percent / 100;
  const exact = areas.map((a) => ({ id: a.id, value: (a.percent * (a.id === id ? 1 - d : 1)) / (1 - p * d) }));
  const spare = 100 - exact.reduce((sum, a) => sum + Math.floor(a.value), 0);
  const raised = [...exact].sort((a, b) => (b.value % 1) - (a.value % 1)).slice(0, spare);
  return Object.fromEntries(exact.map((a) =>
    [a.id, Math.floor(a.value) + (raised.includes(a) ? 1 : 0)])) as Record<SectionId, number>;
}

// The middle of a section, or the top of the trail for ground off it.
export function sectionSpot(id: SectionId): [number, number] {
  if (id === "off") return pointAt("main", PLACES.upper.from);
  const { line, from, to } = PLACES[id];
  return pointAt(line, (from + to) / 2);
}

const time = (hoursMinutes: string) => `2027-01-02T${hoursMinutes}:00Z`;
const HISTORY: Entry[] = [
  { id: "h6", time: time("02:52"), who: LEADER, what: "Rescuer 1 sent", place: "Templeton junction to the upper fork", at: sectionSpot("middle") },
  { id: "h5", time: time("02:50"), who: "Rescuer 3", what: "Area searched", place: "Trailhead to Templeton junction", at: sectionSpot("low") },
  { id: "h4", time: time("02:30"), who: LEADER, what: "Rescuer 2 sent", place: "Templeton Trail, west of the junction", at: sectionSpot("west") },
  { id: "h3", time: time("02:05"), who: LEADER, what: "Rescuer 3 sent", place: "Trailhead to Templeton junction", at: sectionSpot("low") },
  { id: "h2", time: time("01:40"), who: "A hiker at the parking area", what: "Incident: passed someone still climbing around 5 PM", place: "Near the upper fork", at: pointAt("main", 770) },
  { id: "h1", time: time("01:20"), who: LEADER, what: "Search started", place: "Below the upper fork", at: pointAt("main", LAST_SEEN.at) },
];

export function useSearch() {
  const [person, setPerson] = useState({ description: "", age: "", experience: "" });
  const [seen, setSeen] = useState<Seen | null>(null);
  const [when, setWhen] = useState("");
  const [lastSeenTime, setTime] = useState(LAST_SEEN.time);
  const [sent, setSent] = useState<Sent[]>([]);
  const [logged, setLogged] = useState<Entry[]>([]);
  const [searched, setSearched] = useState(false);
  const [hiker, setHiker] = useState<"found" | "ended" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);

  const odds = searched ? afterSearch(SECTIONS, TOP.id, SPOT_CHANCE) : null;
  const sections: Section[] = SECTIONS.map((s) => (!odds ? s : {
    ...s,
    percent: odds[s.id],
    ...(s.id === TOP.id && {
      reason: "Searched 1 min ago",
      reasons: [{ effect: "down" as const, text: `${ME} searched it 1 min ago` },
        ...s.reasons.filter((r) => !r.untilSearched)],
      searched: `1 min ago by ${ME}, in the dark.`,
    }),
  }));

  const people: Person[] = RESCUERS.map((r) => {
    const here = searched && r.name === ME ? { ...r, at: LENGTH } : r;
    if (hiker && r.name === ME) return { ...r, at: FOUND.at, on: TOP.id };
    const job = sent.find((s) => s.name === r.name && !s.done);
    return job ? { ...here, on: job.section, going: true } : here;
  });

  const lastSeen: Seen = seen ?? {
    at: pointAt("main", LAST_SEEN.at), place: LAST_SEEN.place,
    snapped: "Cathedral Rock Trail", main: LAST_SEEN.at,
  };
  const log = [...logged, ...HISTORY].sort((a, b) => b.time.localeCompare(a.time));

  // Each new thing happens a minute after the last, on the design's clock.
  const stamp = () => new Date(Date.parse(NOW) + logged.length * 60000).toISOString();
  const record = (entry: Omit<Entry, "id" | "time"> & { id?: string }) => {
    const id = entry.id ?? `n${crypto.randomUUID()}`;
    setLogged((all) => [{ time: stamp(), ...entry, id }, ...all]);
    return id;
  };

  return {
    person, setPerson, seen, setSeen, lastSeen, when, setWhen, lastSeenTime, setTime,
    sections, people, log, record, sent, draft, setDraft, searched, hiker,
    stretches: searched ? [...SEARCHED, { ...PLACES.upper, line: "main" as const }] : SEARCHED,
    endSearch: () => setHiker("ended"),
    send(section: SectionId, name: string) {
      const found = SECTIONS.find((s) => s.id === section)!;
      const entry = record({ who: LEADER, what: `${name} sent`, place: found.name, at: sectionSpot(section) });
      setSent((all) => [...all, { section, name, entry }]);
    },
    undo(one: Sent) {
      setSent((all) => all.filter((s) => s !== one));
      setLogged((all) => all.filter((e) => e.id !== one.entry));
    },
    areaSearched() {
      setSearched(true);
      setSent((all) => all.map((s) => (s.name === ME || s.section === TOP.id ? { ...s, done: true } : s)));
      record({ who: ME, what: "Area searched", place: TOP.name, at: sectionSpot(TOP.id) });
    },
    hikerFound: () => setHiker("found"),
  };
}

export type Search = ReturnType<typeof useSearch>;

// Who could be sent to a section, nearest first; then those who can't, and why.
export function candidates(search: Search, id: SectionId) {
  const target = id === "off" ? { line: "main", from: PLACES.upper.from, to: PLACES.upper.from } : PLACES[id];
  const line = target.line === "templeton_east" ? "east" : target.line;
  const rows = search.people.map((r) => {
    const near = line === r.line ? Math.max(target.from, Math.min(target.to, r.at)) : 0;
    const miles = apart(r, { line, at: near }) / 1609.34;
    const name = search.sections.find((s) => s.id === r.on)?.short.toLowerCase();
    const blocked = r.lost ? `${statusOf(r)}, last reported ${r.note}. A new section would not reach them.`
      : r.on ? `${statusOf(r)}, ${name}` : "";
    return { ...r, miles, blocked };
  });
  return rows.sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || a.miles - b.miles);
}

export function whoIsOn(search: Search, id: SectionId) {
  const here = search.people.filter((r) => r.on === id);
  if (here.length) {
    return here.map((r) => `${r.name}: ${statusOf(r)}`).join(", ");
  }
  return id === "low" || (id === TOP.id && search.searched) ? `Searched by ${ME}` : "No one yet";
}

// The route someone just sent has left to walk, along the main trail.
export function routes(search: Search) {
  return search.people.filter((r) => r.going && r.line === "main").map((r) => {
    const job = r.on === "off" ? "upper" : r.on!;
    const goal = PLACES[job].line === "main" ? PLACES[job].from : geo.junctions.templeton;
    const line = slice("main", Math.min(r.at, goal), Math.max(r.at, goal));
    const rest = PLACES[job].line === "main" ? [] : slice(PLACES[job].line, 0, 120);
    return [...(r.at > goal ? line.reverse() : line), ...rest];
  });
}

export const dayTime = (iso: string) =>
  `${format(iso, { weekday: "long" })} at ${clock(iso)}`;
