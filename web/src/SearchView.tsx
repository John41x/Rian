// The open search: the strip across the top, the ranked areas, one area's detail, and the
// way into it from the trail panel.

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Results } from "./api";
import { ago, clock, dayAndTime, format } from "./format";
import { duration, miles, percent, perHour, ranked, size,
  type AreaProps, type Areas, type Current, type Search } from "./search";
import type { User } from "./store";
import { useEachMinute } from "./TrailPanel";

const TOP = 10;
const ACCURACY = "https://github.com/John41x/Rian/blob/main/docs/ACCURACY.md";

export function SearchEntry({ user, current, onOpen, onStart, onSignIn }: {
  user: User | null;
  current: Current;
  onOpen: () => void;
  onStart: () => void;
  onSignIn: () => void;
}) {
  const { search, failed, refresh } = current;
  let body;
  if (!user) {
    body = <button type="button" className="link quiet" onClick={onSignIn}>Sign in to start or see a search</button>;
  } else if (search) {
    body = (
      <>
        <p className="described">{`A search is open for ${search.description}.`}</p>
        <button id="open-search" type="button" className="primary" onClick={onOpen}>Open the search</button>
      </>
    );
  } else if (search === null) {
    body = user.leads
      ? <button id="start-search" type="button" className="primary" onClick={onStart}>Start a search</button>
      : <p className="small">No search is open. A search leader starts one.</p>;
  } else if (failed) {
    body = (
      <>
        <p className="alert" role="alert">Couldn't check for a search</p>
        <button type="button" className="secondary" onClick={refresh}>Try again</button>
      </>
    );
  } else body = <p className="small">Checking for a search</p>;
  return <section aria-label="Search" className="entry-point">{body}</section>;
}

function light(daylight: Results["daylight"], now: number) {
  if (!daylight?.data) return null;
  const { sunrise, sunset, civil_dusk: dusk } = daylight.data;
  if (now < Date.parse(sunrise)) return <><strong>Dark</strong>, sunrise {clock(sunrise)}</>;
  if (now < Date.parse(sunset)) return <>Sunset {clock(sunset)}</>;
  if (now < Date.parse(dusk)) return <>Dark by <strong>{clock(dusk)}</strong></>;
  return <><strong>Dark</strong> since {clock(dusk)}</>;
}

const where = (search: Search) =>
  (search.seen_on_trail ? `on ${search.seen_place ?? "a trail"}` : "off trail");

function lastSeen(search: Search) {
  const today = format(Date.now(), { dateStyle: "short" });
  const same = format(search.seen_at, { dateStyle: "short" }) === today;
  return same ? clock(search.seen_at) : dayAndTime(search.seen_at);
}

export function TopStrip({ search, daylight, leads, onEnd, onClose }: {
  search: Search;
  daylight: Results["daylight"];
  leads: boolean;
  onEnd: () => Promise<void>;
  onClose: () => void;
}) {
  const now = useEachMinute();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), [asking]);
  const since = Math.max(0, (now - Date.parse(search.seen_at)) / 3600000);

  async function end() {
    if (sending) return;
    setSending(true);
    setFailed(false);
    try {
      await onEnd();
    } catch {
      setFailed(true);
      setSending(false);
    }
  }

  return (
    <header id="top">
      <h1>Missing hiker</h1>
      <p className="described" title={search.description}>{search.description}</p>
      <p title={`Last seen ${lastSeen(search)}, ${where(search)}`} className="described">
        Last seen {lastSeen(search)}, {where(search)}
      </p>
      <p><strong>{duration(since)}</strong> ago</p>
      <p>{light(daylight, now)}</p>
      <p className="notice-line">For practice searches only.</p>
      <div className="top-actions">
        {search.ended_at ? (
          <p role="status"><strong>This search has ended.</strong></p>
        ) : leads && (asking ? (
          <div role="group" aria-label="End this search?" className="ending">
            <span>{failed ? "Couldn't end it." : "End this search?"}</span>
            <button ref={keep} type="button" className="secondary" onClick={() => setAsking(false)}>Keep searching</button>
            <button type="button" className="secondary" aria-disabled={sending} onClick={end}>Yes, end it</button>
          </div>
        ) : <button type="button" className="secondary" onClick={() => setAsking(true)}>End search</button>)}
        <button type="button" className="link" onClick={onClose}>Trail map</button>
      </div>
    </header>
  );
}

const Swatch = ({ level }: { level: number }) => <i className={`swatch like-${level}`} aria-hidden="true" />;

export function SearchList({ current, levels, who, selected, onSelect }: {
  current: Current;
  who: Map<string, { text: string; lost: boolean }>; // on each area that has someone
  levels: Map<string, number>;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { areas, failed, updated, refresh } = current;

  // An area picked on the map is brought into view when it is in the list.
  useEffect(() => {
    if (selected) document.getElementById(`area-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const stale = failed && (
    <div className="pad">
      <p className="alert" role="alert">
        {areas && updated ? `Couldn't refresh, last updated ${ago(new Date(updated).toISOString())}` : "Couldn't load the search"}
      </p>
      <button type="button" className="secondary" onClick={refresh}>Try again</button>
    </div>
  );
  if (!areas) return stale || <p className="pad small" role="status">Loading the search</p>;
  const order = ranked(areas);
  // Ground they can't have reached yet is not something to search next.
  const top = order.filter((a) => a.chance > 0).slice(0, TOP);

  return (
    <>
      {stale}
      <div className="pad list-top">
        <h2 className="sr-only">Search next</h2>
        <p className="small">Ordered by chance per hour of searching, which finds people soonest.</p>
        <p className="outside"><span>Outside this map</span><b>{percent(areas.outside_now)}</b></p>
      </div>
      <ol className="areas">
        {(all ? order : top).map((area) => (
          <li key={area.id}>
            <button id={`area-${area.id}`} type="button" className="pick" aria-pressed={area.id === selected}
              onClick={() => onSelect(area.id)}>
              <span className="share">
                <b className={area.chance < 0.001 ? "tiny" : undefined}>{percent(area.chance)}</b>
                <Swatch level={levels.get(area.id) ?? 0} />
              </span>
              <span>
                <strong>{area.name}</strong>
                <span className="why">{`${size(area)}, ${duration(area.hours)} to search`}</span>
                {area.searched_at && <span className="why">{`Searched ${ago(area.searched_at)}`}</span>}
                {who.has(area.id) && (
                  <span className={`who${who.get(area.id)!.lost ? " lost" : ""}`}>{who.get(area.id)!.text}</span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <div className="pad list-end">
        {order.length > top.length && (
          <button type="button" className="secondary" onClick={() => setAll(!all)}>
            {all ? `Show the top ${TOP}` : `Show all ${order.length}`}
          </button>
        )}
        <p className="scale small">
          <span>Map color: chance per acre</span>
          <span>less {[1, 2, 3, 4, 5].map((level) => <Swatch key={level} level={level} />)} more</span>
          <span><Swatch level={0} /> too far to have reached yet</span>
        </p>
        <p className="small">
          Based on distance from where they were last seen, tested on 50 real cases.{" "}
          <a href={ACCURACY} target="_blank" rel="noopener">How accurate is this?</a>
        </p>
      </div>
    </>
  );
}

// Only what the model worked from, in words.
function reasons(area: AreaProps) {
  if (area.near_m === undefined) {
    return ["Other trails run so close that none of the ground is counted as this one's."];
  }
  const reach = area.reachable_share!;
  const ring = area.ring_share! * 100;
  return [
    `${miles(area.near_m)} to ${miles(area.far_m!)} from where they were last seen. `
      + "Half of the hikers in the tested cases were found within 1.7 mi.",
    reach >= 1 ? "All of it is close enough for them to have reached by now, at up to 3 mph in a straight line."
      : reach > 0 ? `Only ${Math.max(1, Math.round(reach * 100))}% of it is close enough to have reached by now, at up to 3 mph. The rest counts as nothing yet.`
        : "Too far to have reached by now, even at 3 mph in a straight line.",
    `It is ${ring < 1 ? "under 1" : Math.round(ring)}% of all the ground that far from where they were last seen.`,
  ];
}

export function AreaDetail({ area, areas, level, team, onClose }: {
  team: ReactNode; // who is on it, and sending someone
  area: AreaProps;
  areas: Areas;
  level: number;
  onClose: () => void;
}) {
  const place = ranked(areas).findIndex((a) => a.id === area.id) + 1;
  const trail = area.kind === "trail";
  const counted = areas.sightings.filter((s) => !s.problem).length;
  let official = "Not on the official map";
  if (area.official) official = "On the official map";
  else if (area.official === null) official = "Couldn't check the official map";

  return (
    <aside id="why" aria-label={area.name} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="title">
        <h2>{area.name}</h2>
        <button type="button" className="link" onClick={onClose}>Close</button>
      </div>
      <p className={`big${area.chance < 0.001 ? " tiny" : ""}`}><Swatch level={level} />{percent(area.chance)}</p>
      <p>{trail ? `Chance they are on or within 50 m of this ${size(area)}` : `Chance they are in these ${size(area)} off trail`}</p>
      {trail && <p className="small">{official}</p>}
      {team}
      <h3>Why this number</h3>
      <ul className="reasons">{reasons(area).map((text) => <li key={text}>{text}</li>)}</ul>
      {counted > 0 && (
        <p>{counted === 1 ? "A logged sighting changed this number too. It is in the Log." : `${counted} logged sightings changed this number too. They are in the Log.`}</p>
      )}
      {area.searched_at && (
        <>
          <h3>Searched</h3>
          <p>{`Last walked ${ago(area.searched_at)}. If they were here, there was about a ${Math.max(5, Math.round(area.searched_share! * 20) * 5)}% chance of finding them, which lowers this number.`}</p>
        </>
      )}
      <h3>To search it</h3>
      <p>{`About ${duration(area.hours)}, `}{trail ? "walking the trail at 1.2 mph." : "at 0.6 mph in passes 20 m wide."}</p>
      <p>{`Chance per hour of searching: ${percent(perHour(area))}.`}</p>
      <p>{`Number ${place.toLocaleString("en-US")} of ${areas.features.length.toLocaleString("en-US")} in the search order.`}</p>
      {percent(area.chance) !== percent(area.chance_start) && (
        <p className="small">{`When the search started it was ${percent(area.chance_start)}.`}</p>
      )}
    </aside>
  );
}
