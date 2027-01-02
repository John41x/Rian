// One timeline of everything that happened, and the product's own incident flow.

import { useEffect, type RefObject } from "react";
import { clock, toZoneInput } from "../../src/format";
import { emptyDraft, IncidentForm, PlaceStep } from "../../src/LogIncident";
import { NOW } from "../examples";
import { snap } from "../geo";
import { go } from "../route";
import { LEADER, type Search } from "./search";

// The form refuses times ahead of the real clock, which may be behind the design's.
const now = () => Math.min(Date.now(), Date.parse(NOW));

export function Timeline({ search, selected }: { search: Search; selected?: string }) {
  return (
    <>
      <div className="log-top">
        <h2 className="sr-only">Log</h2>
        <button type="button" className="secondary" onClick={() => {
          search.setDraft({ ...emptyDraft, id: crypto.randomUUID() });
          go("log/new");
        }}>Log an incident</button>
      </div>
      <ol>
        {search.log.map((e) => (
          <li key={e.id} className={e.id === selected ? "selected" : ""}>
            <button type="button" className="entry" aria-pressed={e.id === selected}
              onClick={() => go(e.id === "find" ? "find" : `log/${e.id}`)}>
              <time dateTime={e.time}>{clock(e.time)}</time>
              <span>
                <strong>{e.what}</strong>
                <span className="why">{e.place}</span>
                <span className="who">{e.who}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

export function NewIncident({ search, details, centre }:
  { search: Search; details: boolean; centre: RefObject<(() => [number, number]) | null> }) {
  const { draft, setDraft } = search;
  // The draft is left as it is on the way out: "Log an incident" starts a fresh one.
  const cancel = () => go("log", true);
  const missing = details && !draft.spot;
  useEffect(() => { if (missing) go("log/new", true); }, [missing]);

  if (!details || missing) {
    return (
      <div className="step">
        <PlaceStep draft={draft} refused="" onCancel={cancel}
          onCentre={() => {
            const at = centre.current?.();
            if (at) setDraft((d) => ({ ...d, spot: { lon: at[0], lat: at[1] } }));
          }}
          onUse={() => {
            setDraft((d) => ({ ...d, when: d.when || toZoneInput(now()) }));
            go("log/new/details");
          }} />
      </div>
    );
  }
  return (
    <div className="step">
      <IncidentForm draft={draft} name={LEADER} onCancel={cancel} onChangeSpot={() => go("log/new")}
        onChange={(changes) => setDraft((d) => ({ ...d, ...changes }))}
        onSave={async (incident) => {
          const at: [number, number] = [incident.spot.lon, incident.spot.lat];
          const id = search.record({
            who: incident.reportedBy || LEADER,
            what: `Incident: ${incident.report}`,
            place: snap(at)?.name ?? "Off trail",
            at,
          });
          go(`log/${id}`, true);
        }} />
    </div>
  );
}
