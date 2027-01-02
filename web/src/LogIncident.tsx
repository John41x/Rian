// The two steps of logging an incident: where it happened, then what was reported.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Cancel, StepHeading } from "./common";
import { fromZoneInput, toZoneInput } from "./format";
import type { NewIncident, Spot } from "./store";

const LIMIT = 500;

export interface Draft {
  spot: Spot | null;
  report: string;
  reportedBy: string;
  when: string; // wall-clock time in the trail's zone, as the input holds it
  whenEdited: boolean;
}

export const emptyDraft: Draft = { spot: null, report: "", reportedBy: "", when: "", whenEdited: false };

const typed = (draft: Draft) => !!(draft.report || draft.reportedBy || draft.whenEdited);

export function PlaceStep({ draft, onCentre, onUse, onCancel }: {
  draft: Draft;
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
  const verb = window.matchMedia("(max-width: 719px)").matches ? "Tap" : "Click";

  return (
    <>
      <StepHeading>Where did it happen?</StepHeading>
      <p className="lead">{`${verb} the map to place the pin`}</p>
      <p className="small" role="status">{draft.spot ? "Pin placed. Drag it to adjust." : ""}</p>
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

export function IncidentForm({ draft, email, onChange, onSave, onChangeSpot, onCancel }: {
  draft: Draft;
  email: string;
  onChange: (changes: Partial<Draft>) => void;
  onSave: (incident: NewIncident) => void;
  onChangeSpot: () => void;
  onCancel: () => void;
}) {
  const [errors, setErrors] = useState<{ report?: string; when?: string }>({});

  function submit(event: FormEvent<HTMLFormElement>) {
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
    onSave({
      report: draft.report.trim(),
      reportedBy: draft.reportedBy.trim(),
      occurredAt: new Date(time).toISOString(),
      spot: draft.spot!,
    });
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
      <p className="small logger">{`Logged by ${email}`}</p>
      <div className="actions">
        <button type="submit" className="primary">Save incident</button>
        <button type="button" className="secondary" onClick={onChangeSpot}>Change spot</button>
        <Cancel typed={typed(draft)} onCancel={onCancel} />
      </div>
    </form>
  );
}
