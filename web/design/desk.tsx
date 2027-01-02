import "./common";
import "./desk.css";

import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { clock } from "../src/format";
import { FoundBar, Searched } from "./desk/Bars";
import { NewIncident, Timeline } from "./desk/Log";
import { Detail, Ranked } from "./desk/Ranked";
import { routes, useSearch, type Search } from "./desk/search";
import { Send, Undo } from "./desk/Send";
import { Code, Review, SeenWhen, SeenWhere, Who } from "./desk/Start";
import { FOUND, ME, NOTICE, NOW, type SectionId } from "./examples";
import { geo, PLACES, pointAt, snap, walk } from "./geo";
import { Profile } from "./Profile";
import { go, useRoute } from "./route";
import { TrailMap, type MapData } from "./TrailMap";

const minutesSince = (from: string) => Math.round((Date.parse(NOW) - Date.parse(from)) / 60000);
const span = (minutes: number) => `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
const NOBODY: MapData["people"] = [];

function TopStrip({ search, starting }: { search: Search; starting: boolean }) {
  const name = search.person.description.trim();
  return (
    <header>
      {starting ? <h1>New search</h1> : (
        <>
          <h1>Missing hiker</h1>
          {name && <p className="described" title={name}>{name}</p>}
          <p>Last seen {clock(search.lastSeenTime)}, {search.lastSeen.place}</p>
          <p><strong>{span(minutesSince(search.lastSeenTime))}</strong> ago</p>
          <p><strong>Dark for {Math.round(minutesSince(geo.sunset) / 60)} h</strong>, sunrise {clock(geo.sunrise)}</p>
        </>
      )}
      <p className="notice-line">{NOTICE}</p>
    </header>
  );
}

// Where a click matched the trail, in words.
function seenAt(at: [number, number]) {
  const hit = snap(at);
  if (!hit) return { at, place: "off trail", snapped: "", main: null };
  const place = !hit.main ? `on ${hit.name}`
    : hit.at < PLACES.middle.from ? "below Templeton junction"
      : hit.at < PLACES.upper.from ? "below the upper fork" : "near the saddle";
  return {
    at: hit.point as [number, number], main: hit.main ? hit.at : null,
    snapped: hit.name, place: hit.main ? place : "away from Cathedral Rock Trail",
  };
}

function Desk() {
  const [page = "start", part, extra] = useRoute("start/who");
  const search = useSearch();
  const [hovered, setHovered] = useState<SectionId | null>(null);
  const centre = useRef<(() => [number, number]) | null>(null);
  const starting = page === "start";
  const section = search.sections.find((s) => s.id === part);
  const selected = (page === "search" || page === "send") && section ? section.id : null;
  const picking = page === "log" && part === "new";
  const pickingSeen = starting && part === "seen";
  const entry = page === "log" && part !== "new" ? search.log.find((e) => e.id === part) : undefined;

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && page === "search" && go("search");
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [page]);
  const { sent, searched, hiker, seen, draft } = search;
  const draftSpot = picking ? draft.spot : null;
  const data = useMemo<MapData>(() => ({
    sections: starting ? [] : search.sections,
    // The hiker's pin stands for whoever is with them.
    people: starting ? NOBODY : search.people.filter((r) => !hiker || r.name !== ME),
    searched: starting ? [] : search.stretches,
    seen: starting && !seen ? null : { at: search.lastSeen.at, note: clock(search.lastSeenTime) },
    routes: starting ? [] : routes(search),
    pin: entry ? { at: entry.at, title: clock(entry.time), note: entry.place }
      : !starting && hiker ? { at: pointAt("main", FOUND.at), title: "Hiker found", note: `${ME}, 1 min ago` } : null,
    draft: draftSpot ? {
      at: [draftSpot.lon, draftSpot.lat],
      move: ([lon, lat]) => search.setDraft((d) => ({ ...d, spot: { lon, lat } })),
    } : null,
    // The search object is new on every render, so list what the map actually shows.
  }), [starting, sent, searched, hiker, seen, search.lastSeenTime, entry?.id, page, draftSpot]);

  const onPick = pickingSeen ? (at: [number, number]) => search.setSeen(seenAt(at))
    : picking && part === "new" && extra !== "details"
      ? ([lon, lat]: [number, number]) => search.setDraft((d) => ({ ...d, spot: { lon, lat } }))
      : undefined;
  const live = !starting && page !== "log";
  const aside = page === "send" && section ? <Send key={section.id} search={search} section={section} />
    : page === "search" && section ? <Detail search={search} section={section} /> : null;

  return (
    <div className={aside ? "desk open" : "desk"}>
      <TopStrip search={search} starting={starting} />
      {!starting && <FoundBar search={search} />}
      <nav aria-label={starting ? "New search" : "Search"}>
        {!starting && !picking && (
          <div className="tabs">
            <button type="button" aria-current={page !== "log" ? "page" : undefined} onClick={() => go("search")}>Search next</button>
            <button type="button" aria-current={page === "log" ? "page" : undefined} onClick={() => go("log")}>Log</button>
          </div>
        )}
        {starting ? (
          part === "seen" ? <SeenWhere search={search} onCentre={() => {
            const at = centre.current?.();
            if (at) search.setSeen(seenAt(at));
          }} />
            : part === "when" ? <SeenWhen search={search} />
              : part === "review" ? <Review search={search} />
                : part === "code" ? <Code /> : <Who search={search} />
        ) : picking ? <NewIncident search={search} details={extra === "details"} centre={centre} />
          : page === "log" ? <Timeline search={search} selected={part} />
            : <Ranked search={search} selected={selected} hovered={hovered} onHover={setHovered} />}
      </nav>
      <main>
        <TrailMap look="day" data={data} selected={selected} hovered={hovered} centre={centre}
          focus={entry?.at ?? null} onPick={onPick}
          onSelect={live ? (id) => go(`search/${id}`) : undefined} onHover={setHovered} />
        {!starting && (
          <>
            <div className="toasts">
              <Searched search={search} />
              <Undo search={search} />
            </div>
            <section className="strip" aria-label="Trail profile">
              <p className="title-line"><strong>Cathedral Rock Trail</strong><span>Trailhead to saddle, {walk(0, PLACES.upper.to).miles.toFixed(1)} mi</span>
                <span className="key"><i />Searched</span></p>
              <Profile height={160} selected={selected} hovered={hovered} list={search.sections} people={search.people} searched={search.stretches}
                seenAt={search.lastSeen.main} onSelect={(id) => go(`search/${id}`)} onHover={setHovered} />
            </section>
          </>
        )}
      </main>
      {aside}
      {!starting && (
        <div className="demo">
          {!search.searched && !search.hiker && <button type="button" onClick={search.areaSearched}>Demo: area searched</button>}
          {!search.hiker && <button type="button" onClick={search.hikerFound}>Demo: hiker found</button>}
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Desk />);
