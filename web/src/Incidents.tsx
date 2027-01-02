// The incident list in the panel, and the detail shown in a pin's popup.

import { useEffect, useRef, useState } from "react";
import { ago, dayAndTime, milesToLines } from "./format";
import type { Incident, User } from "./store";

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

export function Incidents({ user, incidents, updated, failed, trail, selected, fresh,
  onSignIn, onLog, onSelect }: {
  user: User | null;
  incidents: Incident[];
  updated: number | null;
  failed: boolean;
  trail: NearTrail | null;
  selected: string | null;
  fresh: string | null;
  onSignIn: () => void;
  onLog: () => void;
  onSelect: (id: string) => void;
}) {
  // A pin click can select a row that is scrolled out of sight.
  useEffect(() => {
    if (selected) document.getElementById(`incident-${selected}`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <section>
      <h2 id="incidents-heading" tabIndex={-1}>Incidents</h2>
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
          {!incidents.length && !(failed && !updated) && (
            <p className="small empty">{updated ? "No incidents logged yet" : "Loading incidents"}</p>
          )}
          <ul className="incidents">
            {incidents.map((incident) => (
              <li key={incident.id}>
                <button id={`incident-${incident.id}`} type="button"
                  className={`incident${incident.id === fresh ? " fresh" : ""}`}
                  aria-current={incident.id === selected}
                  onClick={() => onSelect(incident.id)}>
                  <span className="report">{incident.report}</span>
                  <span className="small">{dayAndTime(incident.occurredAt) + place(incident, trail)}</span>
                  <span className="small">{`Logged by ${incident.loggedBy}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function IncidentDetail({ incident, onClose }: { incident: Incident; onClose: () => void }) {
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
    </div>
  );
}
