// The page: the map, and the one panel whose contents follow what the person is doing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { trailList, useTrailLoad, type Trail } from "./api";
import { Header } from "./common";
import { IncidentDetail, Incidents } from "./Incidents";
import { emptyDraft, IncidentForm, PlaceStep, type Draft } from "./LogIncident";
import type { MapController, Shown } from "./map";
import { MapView } from "./MapView";
import { SignIn } from "./SignIn";
import { store, type Incident, type NewIncident, type Spot, type User } from "./store";
import { toZoneInput } from "./format";
import { Checklist, Chooser, Loaded } from "./TrailPanel";

type View = "main" | "signin" | "place" | "form";

export function App() {
  const [map, setMap] = useState<MapController | null>(null);
  const onMapReady = useCallback((created: MapController) => setMap(created), []);
  const [trails, setTrails] = useState<Trail[] | null>();
  const [trail, setTrail] = useState<Trail | null>(null);
  const { results, panelUp, lost } = useTrailLoad(trail);
  const [shown, setShown] = useState<Shown>({ official: true, informal: true, unknown: true, people: true });
  const [closed, setClosed] = useState(false);

  const [view, setView] = useState<View>("main");
  const [user, setUser] = useState<User | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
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

  useEffect(() => {
    document.body.dataset.sheet = view;
    document.body.classList.toggle("sheet-closed", closed);
  }, [view, closed]);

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
    if (!map) return;
    const moveSpot = (spot: Spot) => setDraft((d) => ({ ...d, spot }));
    if (view === "place") map.setMode({ name: "place", onPick: moveSpot });
    else map.setMode({ name: view === "form" ? "locked" : "browse" });
    const logging = view === "place" || view === "form";
    map.setDraft(logging ? draft.spot : null, view === "place" ? moveSpot : null);
    if (view === "form" && draft.spot) map.reveal(draft.spot);
  }, [map, view, draft.spot]);

  const closeDetail = useCallback(() => {
    map?.closeDetail();
    setSelected(null);
  }, [map]);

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
    if (next !== "main") {
      closeDetail();
      setClosed(false);
    }
    focusNext.current = focus ?? null;
    setView(next);
  }

  async function signIn(email: string, password: string) {
    setUser(await store.signIn(email, password));
    setIncidents(await store.listIncidents());
    show("main", "sign-out");
  }

  function signOut() {
    closeDetail();
    setUser(null);
    focusNext.current = "sign-in";
  }

  function startLog() {
    setDraft(emptyDraft);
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
    const saved = await store.addIncident(incident);
    setIncidents(await store.listIncidents());
    setDraft(emptyDraft);
    setFresh(saved.id);
    show("main", `incident-${saved.id}`);
  }

  // --- The panel ---

  const account = {
    email: user?.email,
    onSignIn: () => show("signin"),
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
          <Loaded trail={trail} results={results} shown={shown}
            onToggle={(kind) => setShown((s) => ({ ...s, [kind]: !s[kind] }))}
            incidents={
              <Incidents user={user} incidents={incidents} trail={focusTrail} selected={selected}
                fresh={fresh} onSignIn={account.onSignIn} onLog={startLog} onSelect={showIncident} />
            } />
        ) : <Checklist trail={trail} results={results} />}
      </>
    );
  }

  return (
    <>
      <MapView onReady={onMapReady} />
      <aside id="panel" aria-label="Trail information" className={closed ? "closed" : ""}>
        <button id="handle" type="button" aria-expanded={!closed} aria-controls="content"
          aria-label="Show or hide trail information" onClick={() => setClosed(!closed)} />
        {/* Outside the scrolling part, so it is always in view. */}
        <p className="small mockup">Mockup: nothing is saved yet</p>
        <div id="content" ref={content}>
          {view === "signin" && <SignIn onSubmit={signIn} onBack={() => show("main", "sign-in")} />}
          {view === "place" && (
            <PlaceStep draft={draft} onUse={useSpot} onCancel={cancelLog}
              onCentre={() => setDraft((d) => ({ ...d, spot: map?.visibleCentre() ?? d.spot }))} />
          )}
          {view === "form" && user && (
            <IncidentForm draft={draft} email={user.email} onSave={save} onCancel={cancelLog}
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
