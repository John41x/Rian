// Everything on these screens that doesn't exist yet: percentages, people and search
// history. All of it is made up. Trail shape, junctions, elevation and sun times are
// real and come from geo.json. Distances are metres along the named line.

export const NOW = "2027-01-02T03:25:00Z"; // 8:25 PM in Sedona, January 1
export const NOTICE = "Design example. Percentages and people are made up.";

export const LAST_SEEN = { time: "2027-01-01T23:40:00Z", at: 712, place: "below the upper fork" };
export const LAST_SYNC_MINUTES = 1;

export type SectionId = "low" | "middle" | "upper" | "west" | "east" | "off";

export interface Reason { effect: "up" | "down"; text: string }

export interface Section {
  id: SectionId;
  name: string;
  short: string; // for the profile and the map
  percent: number; // all sections, off-trail included, total 100
  reason: string;
  who: string;
  reasons: Reason[];
  searched: string;
  assigned: string;
}

const up = (text: string): Reason => ({ effect: "up", text });
const down = (text: string): Reason => ({ effect: "down", text });

export const SECTIONS: Section[] = [
  {
    id: "upper", name: "Upper fork to the saddle", short: "Fork to saddle", percent: 34,
    reason: "Above where they were last seen", who: "No one yet",
    reasons: [
      up("They were climbing toward it when last seen"),
      up("Steep rock that is hard to come down in the dark"),
      up("Nobody has searched it"),
      down("Other hikers came down through here before sunset"),
    ],
    searched: "Not searched yet.",
    assigned: "No one. Rescuer 3 is free, 0.2 mi below.",
  },
  {
    id: "off", name: "Off-trail ground", short: "Off trail", percent: 22,
    reason: "Informal paths lead away from the top", who: "No one yet",
    reasons: [
      up("Unofficial paths leave the trail near the top"),
      up("Bare rock makes the trail easy to lose at night"),
      down("Cliffs block most ways off the upper trail"),
    ],
    searched: "Not searched yet.",
    assigned: "No one.",
  },
  {
    id: "middle", name: "Templeton junction to the upper fork", short: "Junction to fork", percent: 18,
    reason: "Last seen here, half searched", who: "Rescuer 1 searching",
    reasons: [
      up("They were last seen on this stretch"),
      down("The lower half was searched 2 min ago"),
      down("A hurt hiker here would likely be heard from the junction"),
    ],
    searched: "Lower half, just now, on foot in the dark. The rest is not searched.",
    assigned: "Rescuer 1, heading up. Updated 2 min ago.",
  },
  {
    id: "west", name: "Templeton Trail, west of the junction", short: "Templeton west", percent: 12,
    reason: "Easy to take by mistake going down", who: "Rescuer 2, out of contact",
    reasons: [
      up("A wrong turn at the junction leads this way"),
      down("It runs level, so it is walkable in the dark"),
      down("The first part was searched 14 min ago"),
    ],
    searched: "First part, 14 min ago, a quick pass in the dark.",
    assigned: "Rescuer 2. No signal for 14 min.",
  },
  {
    id: "east", name: "Templeton Trail, junction to Easy Breezy", short: "Templeton east", percent: 9,
    reason: "Short way toward other trails", who: "No one yet",
    reasons: [
      up("A wrong turn at the junction leads this way"),
      down("It heads away from the parking area they started from"),
    ],
    searched: "Not searched yet.",
    assigned: "No one.",
  },
  {
    id: "low", name: "Trailhead to Templeton junction", short: "Trailhead to junction", percent: 5,
    reason: "Searched on the way up", who: "Searched by Rescuer 3",
    reasons: [
      down("Rescuer 3 walked it 35 min ago"),
      down("It is close to the road and the parking area"),
      up("A single quick pass at night can miss someone"),
    ],
    searched: "35 min ago by Rescuer 3, a careful pass in the dark.",
    assigned: "No one needed for now.",
  },
];

export type Line = "main" | "templeton_west";

// Where each stretch has been searched, as distances along a line.
export const SEARCHED: { line: Line; from: number; to: number }[] = [
  { line: "main", from: 0, to: 358 },
  { line: "main", from: 358, to: 636 },
  { line: "templeton_west", from: 0, to: 470 },
];

export const RESCUERS: { name: string; line: Line; at: number; note: string; lost?: boolean }[] = [
  { name: "Rescuer 1", line: "main", at: 636, note: "2 min ago" },
  { name: "Rescuer 2", line: "templeton_west", at: 470, note: "Last seen here 14 min ago", lost: true },
  { name: "Rescuer 3", line: "main", at: 452, note: "1 min ago" },
];

// The phone belongs to this rescuer, just after the leader sends them to the top.
export const ME = "Rescuer 3";
