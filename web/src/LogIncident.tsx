// The two steps of logging an incident: where it happened, then what was reported.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Cancel, StepHeading } from "./common";
import { SureChoice } from "./Sighting";
import { fromZoneInput, toZoneInput } from "./format";
import { ApiError, type NewIncident, type Spot, type Sure } from "./store";

const LIMIT = 500;

export interface Draft {
  id: string;
  spot: Spot | null;
  report: string;
  reportedBy: string;
  when: string; // wall-clock time in the trail's zone, as the input holds it
  whenEdited: boolean;
  sighting: Sure | null;
}

export const emptyDraft: Draft = { id: "", spot: null, report: "", reportedBy: "", when: "", whenEdited: false, sighting: null };

export const typed = (draft: Draft) => !!(draft.report || draft.reportedBy || draft.whenEdited);

export function PlaceStep({ draft, refused, onCentre, onUse, onCancel }: {
  draft: Draft;
  refused: string;
  onCentre: () => void;
  onUse: () => void;
  onCancel: () => void;
}) {
  const use = useRef<HTMLButtonElement>(null);
  // Set when the centre button placed the pin, so a keyboard user can carry straight on.
  const [fromButton, setFromButton] = useState(false);
  useEffect(() => {
    if (fromButton && draft.spot) use.current?.focus();
  }, [fromButton, draft.spot]);

  return (
    <>
      <StepHeading>Where did it happen?</StepHeading>
      <p className="lead">Click the map to place the pin</p>
      <p className="small" role="status">{draft.spot ? "Pin placed. Drag it to adjust." : ""}</p>
      {refused && <p className="error" role="alert">{refused}</p>}
      <div className="actions">
        {draft.spot && <button ref={use} type="button" className="primary" onClick={onUse}>Use this spot</button>}
        <button type="button" className="secondary" onClick={() => {
          setFromButton(true);
          onCentre();
        }}>Use the center of the map</button>
        <Cancel typed={typed(draft)} onCancel={onCancel} />
      </div>
    </>
  );
}

// A 401 is handled by whoever saves: it moves to sign-in and keeps the draft.
function notSaved(error: unknown) {
  const kept = "Your report is still here.";
  if (!(error instanceof ApiError)) return `Not saved. Try again. ${kept}`;
  if (error.status === 0) return `Not saved: can't reach the server. ${kept}`;
  if (error.status === 503) return `Not saved: the database is unavailable. ${kept}`;
  if (error.status === 422) return `Not saved: ${error.message}. ${kept}`;
  return `Not saved. Try again. ${kept}`;
}

export function IncidentForm({ draft, name, searching, onChange, onSave, onChangeSpot, onCancel }: {
  draft: Draft;
  name: string;
  searching: boolean; // a leader with a search open may say it was the missing person
  onChange: (changes: Partial<Draft>) => void;
  onSave: (incident: NewIncident) => Promise<void>;
  onChangeSpot: () => void;
  onCancel: () => void;
}) {
  const [errors, setErrors] = useState<{ report?: string; when?: string }>({});
  const [failure, setFailure] = useState("");
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const time = fromZoneInput(draft.when);
    const found: typeof errors = {};
    if (!draft.report.trim()) found.report = "Enter what was reported";
    if (Number.isNaN(time)) found.when = "Enter the date and time";
    else if (time > Date.now()) found.when = "That time is in the future. Enter when it happened.";
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      (event.currentTarget.elements.namedItem(first) as HTMLElement).focus();
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setFailure("");
    try {
      await onSave({
        id: draft.id,
        report: draft.report.trim(),
        reportedBy: draft.reportedBy.trim(),
        occurredAt: new Date(time).toISOString(),
        spot: draft.spot!,
        sighting: searching ? draft.sighting : null,
      });
    } catch (error) {
      setFailure(notSaved(error));
    }
    busy.current = false;
    setSaving(false);
  }

  return (
    <form noValidate onSubmit={submit}>
      <StepHeading>Incident details</StepHeading>
      <div className="field">
        <label htmlFor="report">What was reported?</label>
        <textarea id="report" name="report" rows={4} maxLength={LIMIT} required value={draft.report}
          aria-invalid={!!errors.report} aria-describedby={errors.report ? "report-error" : undefined}
          onChange={(e) => {
            onChange({ report: e.target.value });
            setErrors((now) => ({ ...now, report: undefined }));
          }} />
        {draft.report.length >= LIMIT - 50 && (
          <p className="small" role="status">{`${draft.report.length} of ${LIMIT} characters`}</p>
        )}
        {errors.report && <p id="report-error" className="error">{errors.report}</p>}
      </div>
      <div className="field">
        <label htmlFor="who">Who reported it? <span className="optional">Optional</span></label>
        <input id="who" maxLength={80} autoComplete="off" value={draft.reportedBy}
          onChange={(e) => onChange({ reportedBy: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="when">When did it happen?</label>
        <input id="when" name="when" type="datetime-local" max={toZoneInput(Date.now())} value={draft.when}
          aria-invalid={!!errors.when}
          aria-describedby={errors.when ? "when-zone when-error" : "when-zone"}
          onChange={(e) => {
            onChange({ when: e.target.value, whenEdited: true });
            setErrors((now) => ({ ...now, when: undefined }));
          }} />
        <p id="when-zone" className="small">Sedona time (Arizona)</p>
        {errors.when && <p id="when-error" className="error">{errors.when}</p>}
      </div>
      {searching && <SureChoice value={draft.sighting} onChange={(sighting) => onChange({ sighting })} />}
      <p className="small logger">{`Logged by ${name}`}</p>
      <div className="actions">
        {failure && <p className="error" role="alert">{failure}</p>}
        <button type="submit" className="primary" aria-disabled={saving}>
          {saving ? "Saving…" : "Save incident"}
        </button>
        {!saving && (
          <>
            <button type="button" className="secondary" onClick={onChangeSpot}>Change spot</button>
            <Cancel typed={typed(draft)} onCancel={onCancel} />
          </>
        )}
      </div>
    </form>
  );
}
