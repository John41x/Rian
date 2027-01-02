// The page: the map, and the one panel whose contents follow what the person is doing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { trailList, useSections, useTrailLoad, type Trail } from "./api";
import { Header } from "./common";
import { FoundBanner } from "./FoundBanner";
import { Conditions } from "./Conditions";
import { IncidentDetail, Incidents } from "./Incidents";
import { emptyDraft, IncidentForm, PlaceStep, typed, type Draft } from "./LogIncident";
import type { MapController, Shown } from "./map";
import { MapView } from "./MapView";
import { People } from "./People";
import { AreaPeople, SentToast, type Sent } from "./Send";
import { SignIn } from "./SignIn";
import { levels as levelsOf, percent, ranked, searchApi, snap, useSearch, type NewSearch } from "./search";
import { AreaDetail, SearchEntry, SearchList, TopStrip } from "./SearchView";
import { emptySearch, StartSearch, type SearchDraft } from "./StartSearch";
import { ApiError, store, type Incident, type NewIncident, type Spot, type Sure, type User } from "./store";
import { ago, clock, toZoneInput } from "./format";
import { onArea, outOfContact, staleAge, useNow, useTeam, type Person } from "./team";
import { Checklist, Chooser, Loaded } from "./TrailPanel";
import { useIncidents } from "./useIncidents";

type View = "main" | "signin" | "place" | "form";
// What the main view is about: the trail, setting up a search, or the open search.
type Screen = "trail" | "start" | "search";

export function App() {
  const [map, setMap] = useState<MapController | null>(null);
  const onMapReady = useCallback((created: MapController) => setMap(created), []);
  const [trails, setTrails] = useState<Trail[] | null>();
  const [trail, setTrail] = useState<Trail | null>(null);
  const { results, panelUp, lost } = useTrailLoad(trail);
  const [shown, setShown] = useState<Shown>({ official: true, informal: true, unknown: true, people: true });
  const sections = useSections(trail, !!results.trails?.data);

  const [view, setView] = useState<View>("main");
  const [user, setUser] = useState<User | null>(() => store.user());
  const [notice, setNotice] = useState("");
  const [refused, setRefused] = useState("");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [selected, setSelected] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [detailBox] = useState(() => document.createElement("div"));
  const [screen, setScreen] = useState<Screen>("trail");
  const [tab, setTab] = useState<"next" | "people" | "log">("next");
  const [area, setArea] = useState<string | null>(null);
  // Picked in the People list or on the map: their area is outlined without opening it.
  const [person, setPerson] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  // Picking an area, on the map or in the list, lets go of whoever was picked.
  const pickArea = useCallback((id: string | null) => {
    setPerson(null);
    setArea(id);
  }, []);
  const [starting, setStarting] = useState<SearchDraft>(emptySearch);

  const content = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    trailList.then(setTrails);
  }, []);

  // After a step closes, focus goes back to something sensible on the main screen.
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  // While logging or placing, the stylesheet lets clicks through earlier pins to the map.
  const placing = screen === "start" && view === "main" && starting.step === "seen";
  useEffect(() => {
    document.body.dataset.view = placing ? "place" : view;
  }, [view, placing]);
  // The layout follows: a search takes the sides of the window, the rest floats one panel.
  useEffect(() => {
    document.body.dataset.screen = screen;
    if (content.current) content.current.scrollTop = 0;
  }, [screen]);

  useEffect(() => {
    if (panelUp) content.current!.scrollTop = 0;
  }, [panelUp]);

  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(null), 4000);
    return () => clearTimeout(timer);
  }, [fresh]);

  // --- Keeping the map in step ---

  useEffect(() => {
    if (map && trail) map.frame(trail);
  }, [map, trail]);

  useEffect(() => {
    if (map && trail) map.draw(results, trail);
  }, [map, trail, results]);

  useEffect(() => map?.setShown(shown), [map, shown]);

  useEffect(() => {
    if (map && sections) map.setSections(sections);
  }, [map, sections]);

  // A pin may only go where the API will take it.
  const placeSpot = useCallback((spot: Spot) => {
    if (!trail) return;
    const [west, south, east, north] = trail.bbox;
    const inside = west <= spot.lon && spot.lon <= east && south <= spot.lat && spot.lat <= north;
    setRefused(inside ? "" : "That spot is outside this map");
    // A new object even when refused, so a dragged pin goes back where it was.
    setDraft((d) => ({ ...d, spot: inside ? spot : d.spot && { ...d.spot } }));
  }, [trail]);

  // Where they were last seen, moved onto a trail when one is within 50 m.
  const placeSeen = useCallback((spot: Spot) => {
    if (!trail) return;
    const [west, south, east, north] = trail.bbox;
    if (!(west <= spot.lon && spot.lon <= east && south <= spot.lat && spot.lat <= north)) {
      setRefused("That spot is outside this map");
      return;
    }
    setRefused("");
    const found = snap(spot, sections);
    setStarting((d) => ({ ...d, seen: { spot: found.spot, on: found.on, trail: found.trail } }));
  }, [trail, sections]);

  useEffect(() => {
    if (!map) return;
    if (view === "place") map.setMode({ name: "place", onPick: placeSpot });
    else if (view === "form") map.setMode({ name: "locked" });
    else if (placing) map.setMode({ name: "place", onPick: placeSeen });
    else if (screen === "search") map.setMode({ name: "search", onPick: pickArea });
    else map.setMode({ name: screen === "start" ? "locked" : "browse" });
    const logging = view === "place" || view === "form";
    map.setDraft(logging ? draft.spot : null, view === "place" ? placeSpot : null);
  }, [map, view, screen, placing, draft.spot, placeSpot, placeSeen, pickArea]);

  const closeDetail = useCallback(() => {
    map?.closeDetail();
    setSelected(null);
  }, [map]);

  // Kept so that signing in again returns to a half-written report.
  const resume = useRef<View>("main");
  const draftOwner = useRef<string | null>(null);
  const { incidents, updated, failed, refresh, clear, setIncidents } =
    useIncidents(user, trail?.slug, sessionEnded);

  const current = useSearch(user, trail?.slug, sessionEnded);
  const { areas } = current;
  const team = useTeam(user, screen === "search" ? current.search?.id : undefined,
    !!current.search?.ended_at, sessionEnded);
  // The team's answer is the newer one: found and ended show within seconds.
  const search = team.search && team.search.id === current.search?.id ? team.search : current.search;
  const now = useNow();
  const order = useMemo(() => (areas ? ranked(areas) : []), [areas]);
  const levels = useMemo(() => (areas ? levelsOf(areas) : new Map<string, number>()), [areas]);
  const chosen = order.find((a) => a.id === area);
  const picked = team.people?.find((p) => p.id === person);
  const outlined = area ?? picked?.assignment?.area_id ?? null;

  const who = useMemo(() => {
    const on = new Map<string, { text: string; lost: boolean }>();
    for (const one of team.people ?? []) {
      if (one.left_at || !one.assignment) continue;
      const before = on.get(one.assignment.area_id);
      const text = onArea(one, now);
      on.set(one.assignment.area_id, {
        text: before ? `${before.text}. ${text}` : text, lost: !!before?.lost || outOfContact(one, now),
      });
    }
    return on;
  }, [team.people, now]);


  useEffect(() => {
    if (!map) return;
    if (screen !== "search") {
      map.setSearch(null);
      return;
    }
    // The three to search first, and whichever is picked, carry their chance on the map.
    const first = order.filter((a) => a.chance > 0).slice(0, 3);
    const labelled = [...first, ...(chosen && !first.includes(chosen) ? [chosen] : [])];
    map.setSearch({
      areas, levels, selected: outlined,
      labels: labelled.map((a) => ({ id: a.id, text: percent(a.chance) })),
      onSelect: pickArea,
    });
  }, [map, screen, areas, levels, order, outlined, chosen, pickArea]);

  function showPerson(one: Person) {
    setArea(null);
    setTab("people");
    setPerson(one.id);
    if (one.position) map?.centreOn(one.position);
  }

  useEffect(() => {
    if (!map) return;
    const people = screen === "search" ? team.people ?? [] : [];
    const dots = people.flatMap((one) => (one.left_at || !one.position ? [] : [{
      id: one.id, name: one.name, lat: one.position.lat, lon: one.position.lon,
      age: staleAge(one.position.recorded_at, now), lost: outOfContact(one, now),
      selected: one.id === person,
    }]));
    map.setPeople(dots, screen === "search" ? team.tracks : null, person, (id) => {
      const one = people.find((p) => p.id === id);
      if (one) showPerson(one);
    });
  });

  const found = screen === "search" ? search?.found ?? null : null;
  const foundLat = found?.lat ?? null;
  const foundLon = found?.lon ?? null;
  useEffect(() => {
    map?.setFound(foundLat === null || foundLon === null ? null : { lat: foundLat, lon: foundLon });
  }, [map, foundLat, foundLon]);

  useEffect(() => {
    if (!map) return;
    if (screen === "search" && search) map.setSeen(search, `Last seen ${clock(search.seen_at)}`);
    else if (screen === "start" && starting.seen) map.setSeen(starting.seen.spot, "Last seen");
    else map.setSeen(null, "");
  }, [map, screen, search, starting.seen]);

  // Once for each search opened: the ground around where they were last seen.
  const framed = useRef<string | null>(null);
  useEffect(() => {
    if (screen !== "search") framed.current = null;
    else if (map && search && framed.current !== search.id) {
      framed.current = search.id;
      map.frameSpot(search);
    }
  }, [map, screen, search]);

  function openSearch() {
    closeDetail();
    pickArea(null);
    setTab("next");
    setScreen("search");
    current.refresh();
  }

  function closeSearch() {
    closeDetail();
    setScreen("trail");
    pickArea(null);
    setSent(null);
    if (search?.ended_at) current.show(null);
  }

  function startSearch() {
    closeDetail();
    // An unfinished one is picked up again.
    setStarting((d) => (d.description ? d : { ...emptySearch, id: crypto.randomUUID() }));
    setRefused("");
    setScreen("start");
  }

  function cancelStart() {
    setStarting(emptySearch);
    setRefused("");
    setScreen("trail");
    focusNext.current = "start-search";
  }

  async function start(added: NewSearch) {
    let started;
    try {
      started = await searchApi.start(trail!.slug, added);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        // Someone else started one first.
        if (error instanceof ApiError && error.status === 409) current.refresh();
        throw error;
      }
      sessionEnded();
      return;
    }
    setStarting(emptySearch);
    current.show(started);
    pickArea(null);
    setTab("next");
    setScreen("search");
    current.refresh();
  }

  async function endSearch() {
    try {
      await searchApi.end(search!.id);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
      sessionEnded();
      return;
    }
    current.show(null);
    setScreen("trail");
    pickArea(null);
    setSent(null);
  }

  function sessionEnded() {
    if (user) draftOwner.current = user.email;
    resume.current = typed(draft) ? view === "signin" ? resume.current : view : "main";
    store.signOut();
    setUser(null);
    clear();
    setNotice("Your session ended. Sign in again");
    show("signin");
  }

  function showIncident(id: string) {
    const incident = incidents.find((i) => i.id === id);
    if (!map || !incident || view !== "main") return;
    setSelected(id);
    map.openDetail(incident.spot, detailBox, closeDetail);
  }

  useEffect(() => {
    map?.setPins(user ? incidents : [], selected, showIncident);
  });

  const focusTrail = useMemo(() => {
    const features = results.trails?.data?.features ?? [];
    const name = features.find((f) => f.properties.id === trail?.focus_way)?.properties.name;
    if (!name) return null;
    const lines = features.flatMap((f) =>
      f.properties.name === name && f.geometry.type === "LineString" ? [f.geometry.coordinates] : []);
    return { name, lines };
  }, [results.trails, trail]);

  // --- Moving between screens ---

  function show(next: View, focus?: string) {
    if (next !== "main") closeDetail();
    setRefused("");
    focusNext.current = focus ?? null;
    setView(next);
  }

  async function signIn(email: string, password: string) {
    const signedIn = await store.signIn(email, password);
    setUser(signedIn);
    setNotice("");
    // A kept report belongs to whoever wrote it.
    const theirs = !draftOwner.current || draftOwner.current === signedIn.email;
    if (!theirs) setDraft(emptyDraft);
    const back = theirs ? resume.current : "main";
    draftOwner.current = null;
    resume.current = "main";
    show(back, back === "main" ? "sign-out" : undefined);
  }

  function signOut() {
    closeDetail();
    store.signOut();
    setUser(null);
    clear();
    setDraft(emptyDraft);
    setStarting(emptySearch);
    setScreen("trail");
    pickArea(null);
    setSent(null);
    focusNext.current = "sign-in";
  }

  function startLog() {
    // A report interrupted by a lost session is picked up again.
    // randomUUID exists only over HTTPS or on localhost, so the page needs one of those.
    const id = crypto.randomUUID();
    setDraft((d) => (typed(d) ? d : { ...emptyDraft, id }));
    show("place");
  }

  function useSpot() {
    setDraft((d) => ({ ...d, when: d.when || toZoneInput(Date.now()) }));
    show("form");
  }

  function cancelLog() {
    setDraft(emptyDraft);
    show("main", "log-incident");
  }

  async function save(incident: NewIncident) {
    let saved: Incident;
    try {
      saved = await store.addIncident(trail!.slug, incident);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
      sessionEnded();
      return;
    }
    // Shown at once; the refresh then puts the list in the server's order.
    setIncidents((list) => [saved, ...list.filter((i) => i.id !== saved.id)]);
    refresh();
    if (saved.sighting) current.refresh();
    setDraft(emptyDraft);
    setFresh(saved.id);
    show("main", `incident-${saved.id}`);
  }

  const judging = !!user?.leads && !!current.search && !current.search.ended_at;

  async function setSighting(id: string, sighting: Sure | null) {
    await store.setSighting(trail!.slug, id, sighting);
    setIncidents((list) => list.map((i) => (i.id === id ? { ...i, sighting } : i)));
    current.refresh();
  }

  // --- The panel ---

  const account = {
    email: user?.email,
    onSignIn: () => {
      setNotice("");
      show("signin");
    },
    onSignOut: signOut,
  };
  const open = incidents.find((i) => i.id === selected);

  const log = (
    <Incidents user={user} incidents={incidents} updated={updated} failed={failed} trail={focusTrail}
      selected={selected} fresh={fresh} sightings={screen === "search" ? areas?.sightings ?? [] : []}
      events={screen === "search" ? team.events : []} onArea={pickArea} onSignIn={account.onSignIn} onLog={startLog} onSelect={showIncident} />
  );

  function searchScreen() {
    return (
      <>
        <div className="tabs">
          <button type="button" aria-current={tab === "next" ? "page" : undefined}
            onClick={() => { closeDetail(); setTab("next"); }}>Search next</button>
          <button type="button" aria-current={tab === "people" ? "page" : undefined}
            onClick={() => { closeDetail(); setTab("people"); }}>People</button>
          <button type="button" aria-current={tab === "log" ? "page" : undefined}
            onClick={() => { pickArea(null); setTab("log"); }}>Log</button>
        </div>
        {team.failed && tab !== "log" && (
          <div className="pad">
            <p className="alert" role="alert">
              {team.updated ? `Couldn't refresh people, last updated ${ago(new Date(team.updated).toISOString())}`
                : "Couldn't load people"}
            </p>
            <button type="button" className="secondary" onClick={team.refresh}>Try again</button>
          </div>
        )}
        {/* Kept while hidden, so "Show all" stays as it was left. */}
        <div hidden={tab !== "next"}>
          <Conditions weather={results.weather} daylight={results.daylight} fires={results.fires} />
          <SearchList current={current} levels={levels} who={who} selected={area} onSelect={pickArea} />
        </div>
        <div hidden={tab !== "people"}>
          <People people={team.people} code={search?.ended_at ? null : search?.join_code ?? null}
            selected={person} now={now} onSelect={showPerson} />
        </div>
        <div hidden={tab !== "log"} className="pad log">{tab === "log" && log}</div>
      </>
    );
  }

  function trailScreen() {
    if (trails === undefined) return null;
    if (trails === null) {
      return (
        <>
          <Header title="Trail map" {...account} />
          <p>Couldn't load the list of trails.</p>
        </>
      );
    }
    if (!trail) {
      return (
        <>
          <Header title="Choose a trail" {...account} />
          <Chooser trails={trails} onChoose={setTrail} />
        </>
      );
    }
    return (
      <>
        {lost && (
          <p className="alert" role="alert">
            Lost the connection before everything loaded. Reload to try again.
          </p>
        )}
        <Header title={trail.name} sub={panelUp ? trail.area : undefined} {...account} />
        {panelUp ? (
          <Loaded trail={trail} results={results} sections={sections} shown={shown}
            search={
              <SearchEntry user={user} current={current} onOpen={openSearch} onStart={startSearch}
                onSignIn={account.onSignIn} />
            }
            onToggle={(kind) => setShown((s) => ({ ...s, [kind]: !s[kind] }))}
            incidents={log} />
        ) : <Checklist trail={trail} results={results} />}
      </>
    );
  }

  return (
    <>
      {screen === "search" && search && (
        <TopStrip search={search} daylight={results.daylight} leads={!!user?.leads}
          onEnd={endSearch} onClose={closeSearch} />
      )}
      <MapView onReady={onMapReady} />
      {found && <FoundBanner found={found}
        onShow={() => map && found.lat !== null && map.centreOn({ lat: found.lat, lon: found.lon! })} />}
      {screen === "search" && sent && (
        <SentToast key={sent.assignment} sent={sent} onDone={() => setSent(null)} onChanged={team.refresh} />
      )}
      <aside id="panel" aria-label={screen === "search" ? "Search" : "Trail information"}>
        <div id="content" ref={content}>
          {view === "signin" && (
            <SignIn notice={notice} onSubmit={signIn} onBack={() => {
              // A search can't be shown to someone signed out.
              if (!user) setScreen("trail");
              show("main", "sign-in");
            }} />
          )}
          {view === "place" && (
            <PlaceStep draft={draft} refused={refused} onUse={useSpot} onCancel={cancelLog}
              onCentre={() => map && placeSpot(map.visibleCentre())} />
          )}
          {view === "form" && user && (
            <IncidentForm draft={draft} name={user.name} searching={judging} onSave={save} onCancel={cancelLog}
              onChange={(changes) => setDraft((d) => ({ ...d, ...changes }))}
              onChangeSpot={() => show("place")} />
          )}
          {view === "main" && screen === "start" && (
            <StartSearch draft={starting} refused={refused} onStart={start} onCancel={cancelStart}
              onChange={(changes) => setStarting((d) => ({ ...d, ...changes }))}
              onCentre={() => map && placeSeen(map.visibleCentre())} />
          )}
          {view === "main" && screen === "search" && searchScreen()}
          {/* Kept on the page while hidden, so open sections stay open. */}
          <div hidden={view !== "main" || screen !== "trail"}>{trailScreen()}</div>
        </div>
      </aside>
      {screen === "search" && chosen && areas && (
        <AreaDetail area={chosen} areas={areas} level={levels.get(chosen.id) ?? 0} onClose={() => {
          setArea(null);
          focusNext.current = `area-${chosen.id}`;
        }} team={search && (
          <AreaPeople key={chosen.id} searchId={search.id} areaId={chosen.id}
            shape={areas.features.find((f) => f.properties.id === chosen.id)!.geometry}
            people={team.people} code={search.join_code} canSend={!!user?.leads && !search.ended_at}
            now={now} onChanged={team.refresh} onSent={setSent} onExpired={sessionEnded} />
        )} />
      )}
      {open && createPortal(<IncidentDetail key={open.id} incident={open}
        state={areas?.sightings.find((s) => s.id === open.id)}
        onSighting={judging ? (sighting) => setSighting(open.id, sighting) : null} onClose={() => {
        closeDetail();
        focusNext.current = `incident-${open.id}`;
      }} />, detailBox)}
    </>
  );
}
