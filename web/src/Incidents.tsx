// The incident list in the panel, and the detail shown in a pin's popup.

import { useEffect, useRef, useState } from "react";
import { ago, dayAndTime, milesToLines } from "./format";
import type { SightingState } from "./search";
import { SureChoice, sightingWords } from "./Sighting";
import type { Incident, Sure, User } from "./store";
import { happened, type Happening } from "./team";

// The focus trail's name and line pieces, for "0.2 mi from ...".
export interface NearTrail {
  name: string;
  lines: number[][][];
}

function place({ spot }: Incident, trail: NearTrail | null) {
  if (!trail) return "";
  const miles = milesToLines(spot, trail.lines);
  return `, ${miles < 0.1 ? "less than 0.1" : miles.toFixed(1)} mi from ${trail.name}`;
}

export function Incidents({ user, incidents, updated, failed, trail, selected, fresh, sightings, events = [], onArea,
  onSignIn, onLog, onSelect }: {
  user: User | null;
  incidents: Incident[];
  updated: number | null;
  failed: boolean;
  trail: NearTrail | null;
  selected: string | null;
  fresh: string | null;
  sightings: SightingState[]; // only while a search is on
  events?: Happening[]; // of the search, mixed in by time
  onArea?: (id: string) => void;
  onSignIn: () => void;
  onLog: () => void;
  onSelect: (id: string) => void;
}) {
  // A pin click can select a row that is scrolled out of sight.
  useEffect(() => {
    if (selected) document.getElementById(`incident-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const rows = [
    ...incidents.map((incident) => ({ at: incident.occurredAt, incident, event: null })),
    ...events.map((event) => ({ at: event.at, incident: null, event })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return (
    <section>
      <h2 id="incidents-heading" tabIndex={-1}>{events.length ? "Everything so far" : "Incidents"}</h2>
      {!user ? (
        <button type="button" className="link quiet" onClick={onSignIn}>Sign in to see and log incidents</button>
      ) : (
        <>
          <button id="log-incident" type="button" className="primary" onClick={onLog}>Log an incident</button>
          {failed && (
            <p className="alert stale" role="status">
              {updated
                ? `Couldn't refresh, last updated ${ago(new Date(updated).toISOString())}`
                : "Couldn't load incidents"}
            </p>
          )}
          {!rows.length && !(failed && !updated) && (
            <p className="small empty">{updated ? "No incidents logged yet" : "Loading incidents"}</p>
          )}
          <ul className="incidents">
            {rows.map(({ at, incident, event }) => (event ? (
              <li key={`${at} ${event.kind} ${event.name} ${event.area_id}`}>
                <EventRow event={event} onArea={onArea} />
              </li>
            ) : (
              <li key={incident.id}>
                <button id={`incident-${incident.id}`} type="button"
                  className={`incident${incident.id === fresh ? " fresh" : ""}`}
                  aria-current={incident.id === selected}
                  onClick={() => onSelect(incident.id)}>
                  <span className="report">{incident.report}</span>
                  <span className="small">{dayAndTime(incident.occurredAt) + place(incident, trail)}</span>
                  <span className="small">{`Logged by ${incident.loggedBy}`}</span>
                  <SightingLine state={sightings.find((s) => s.id === incident.id)} />
                </button>
              </li>
            )))}
          </ul>
        </>
      )}
    </section>
  );
}

function EventRow({ event, onArea }: { event: Happening; onArea?: (id: string) => void }) {
  const words = (
    <>
      <span>{happened(event)}</span>
      <span className="small">{dayAndTime(event.at)}</span>
    </>
  );
  // Only what has a place on the map can be clicked.
  return event.area_id && onArea
    ? <button type="button" className="incident" onClick={() => onArea(event.area_id!)}>{words}</button>
    : <div className="incident">{words}</div>;
}

function SightingLine({ state }: { state: SightingState | undefined }) {
  if (!state) return null;
  return <span className={state.problem ? "small lost" : "small"}>{sightingWords(state)}</span>;
}

export function IncidentDetail({ incident, state, onSighting, onClose }: {
  incident: Incident;
  state: SightingState | undefined;
  // Only for a leader with a search open.
  onSighting: ((sighting: Sure | null) => Promise<void>) | null;
  onClose: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState("Copy");
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const coordinates = `${incident.spot.lat.toFixed(5)}, ${incident.spot.lon.toFixed(5)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(coordinates);
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy");
    }
  }

  return (
    <div className="detail" role="dialog" aria-labelledby="detail-title"
      onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="title">
        <h2 id="detail-title" ref={heading} tabIndex={-1}>Incident</h2>
        <button type="button" className="link" onClick={onClose}>Close</button>
      </div>
      <p className="report">{incident.report}</p>
      <dl>
        <dt>Happened</dt>
        <dd>{dayAndTime(incident.occurredAt)}</dd>
        <dt>Reported by</dt>
        <dd>{incident.reportedBy || "Not recorded"}</dd>
        <dt>Logged by</dt>
        <dd>{incident.loggedBy}<br />{dayAndTime(incident.loggedAt)}</dd>
        <dt>Coordinates</dt>
        <dd className="coordinates">
          {coordinates}
          <button type="button" className="link" aria-live="polite" onClick={copy}>{copied}</button>
        </dd>
      </dl>
      {onSighting && (
        <SureChoice value={incident.sighting} onChange={(sighting) => {
          setFailed(false);
          onSighting(sighting).catch(() => setFailed(true));
        }} />
      )}
      {failed && <p className="error" role="alert">Not saved. Try again.</p>}
      <p><SightingLine state={state} /></p>
    </div>
  );
}
