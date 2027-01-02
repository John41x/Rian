// The page: the map, and the one panel whose contents follow what the person is doing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { trailList, useSections, useTrailLoad, type Trail } from "./api";
import { Header } from "./common";
import { IncidentDetail, Incidents } from "./Incidents";
import { emptyDraft, IncidentForm, PlaceStep, typed, type Draft } from "./LogIncident";
import type { MapController, Shown } from "./map";
import { MapView } from "./MapView";
import { SignIn } from "./SignIn";
import { ApiError, store, type Incident, type NewIncident, type Spot, type User } from "./store";
import { toZoneInput } from "./format";
import { Checklist, Chooser, Loaded } from "./TrailPanel";
import { useIncidents } from "./useIncidents";

type View = "main" | "signin" | "place" | "form";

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

  // While logging, the stylesheet lets clicks through earlier pins to the map.
  useEffect(() => {
    document.body.dataset.view = view;
  }, [view]);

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

  useEffect(() => {
    if (!map) return;
    if (view === "place") map.setMode({ name: "place", onPick: placeSpot });
    else map.setMode({ name: view === "form" ? "locked" : "browse" });
    const logging = view === "place" || view === "form";
    map.setDraft(logging ? draft.spot : null, view === "place" ? placeSpot : null);
  }, [map, view, draft.spot, placeSpot]);

  const closeDetail = useCallback(() => {
    map?.closeDetail();
    setSelected(null);
  }, [map]);

  // Kept so that signing in again returns to a half-written report.
  const resume = useRef<View>("main");
  const draftOwner = useRef<string | null>(null);
  const { incidents, updated, failed, refresh, clear, setIncidents } =
    useIncidents(user, trail?.slug, sessionEnded);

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
    setDraft(emptyDraft);
    setFresh(saved.id);
    show("main", `incident-${saved.id}`);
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
            onToggle={(kind) => setShown((s) => ({ ...s, [kind]: !s[kind] }))}
            incidents={
              <Incidents user={user} incidents={incidents} updated={updated} failed={failed} trail={focusTrail} selected={selected}
                fresh={fresh} onSignIn={account.onSignIn} onLog={startLog} onSelect={showIncident} />
            } />
        ) : <Checklist trail={trail} results={results} />}
      </>
    );
  }

  return (
    <>
      <MapView onReady={onMapReady} />
      <aside id="panel" aria-label="Trail information">
        <div id="content" ref={content}>
          {view === "signin" && <SignIn notice={notice} onSubmit={signIn} onBack={() => show("main", "sign-in")} />}
          {view === "place" && (
            <PlaceStep draft={draft} refused={refused} onUse={useSpot} onCancel={cancelLog}
              onCentre={() => map && placeSpot(map.visibleCentre())} />
          )}
          {view === "form" && user && (
            <IncidentForm draft={draft} name={user.name} onSave={save} onCancel={cancelLog}
              onChange={(changes) => setDraft((d) => ({ ...d, ...changes }))}
              onChangeSpot={() => show("place")} />
          )}
          {/* Kept on the page while hidden, so open sections stay open. */}
          <div hidden={view !== "main"}>{trailScreen()}</div>
        </div>
      </aside>
      {open && createPortal(<IncidentDetail key={open.id} incident={open} onClose={() => {
        closeDetail();
        focusNext.current = `incident-${open.id}`;
      }} />, detailBox)}
    </>
  );
}
