// Starting a search, one question at a time, with the map live beside it.

import { useState, type FormEvent } from "react";
import { Cancel, StepHeading } from "./common";
import { dayAndTime, fromZoneInput, toZoneInput } from "./format";
import type { NewSearch } from "./search";
import { ApiError, type Spot } from "./store";

const STEPS = ["who", "seen", "when", "review"] as const;

export interface SearchDraft {
  id: string;
  step: (typeof STEPS)[number];
  description: string;
  seen: { spot: Spot; on: boolean; trail: string | null } | null;
  when: string; // wall-clock time in the trail's zone, as the input holds it
}

export const emptySearch: SearchDraft = { id: "", step: "who", description: "", seen: null, when: "" };

const place = (seen: NonNullable<SearchDraft["seen"]>) =>
  seen.on ? `on ${seen.trail ?? "an unnamed path"}` : "off trail";

function notStarted(error: unknown) {
  const kept = "What you entered is still here.";
  if (!(error instanceof ApiError)) return `Not started. Try again. ${kept}`;
  if (error.status === 0) return `Not started: can't reach the server. ${kept}`;
  if (error.status === 503) return `Not started: the database is unavailable. ${kept}`;
  if (error.status === 409 || error.status === 422) return `Not started: ${error.message}. ${kept}`;
  return `Not started. Try again. ${kept}`;
}

export function StartSearch({ draft, refused, onChange, onCentre, onStart, onCancel }: {
  draft: SearchDraft;
  refused: string;
  onChange: (changes: Partial<SearchDraft>) => void;
  onCentre: () => void;
  onStart: (search: NewSearch) => Promise<void>;
  onCancel: () => void;
}) {
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const { step, seen } = draft;
  const number = STEPS.indexOf(step);

  const go = (to: number) => {
    setError("");
    onChange({ step: STEPS[to], ...(STEPS[to] === "when" && !draft.when && { when: toZoneInput(Date.now()) }) });
  };

  function next(event: FormEvent) {
    event.preventDefault();
    if (step === "who" && !draft.description.trim()) return setError("Enter a name or what they look like");
    if (step === "when") {
      const time = fromZoneInput(draft.when);
      if (Number.isNaN(time)) return setError("Enter the date and time");
      if (time > Date.now()) return setError("That time is in the future. Enter when they were seen.");
    }
    go(number + 1);
  }

  async function start() {
    if (sending) return;
    setSending(true);
    setError("");
    try {
      await onStart({
        id: draft.id,
        description: draft.description.trim(),
        seenAt: new Date(fromZoneInput(draft.when)).toISOString(),
        spot: seen!.spot,
      });
    } catch (failure) {
      setError(notStarted(failure));
    }
    setSending(false);
  }

  const back = number > 0 && <button type="button" className="link" onClick={() => go(number - 1)}>Back</button>;
  const cancel = <Cancel typed={!!draft.description} what="search" onCancel={onCancel} />;

  return (
    <form noValidate onSubmit={next} key={step}>
      <p className="small">{`New search, step ${number + 1} of ${STEPS.length}`}</p>
      {step === "who" && (
        <>
          <StepHeading>Who is missing?</StepHeading>
          <div className="field">
            <label htmlFor="description">Name or description</label>
            <textarea id="description" rows={2} maxLength={80} value={draft.description} aria-invalid={!!error}
              placeholder="Man, red jacket, black pack"
              onChange={(e) => { onChange({ description: e.target.value }); setError(""); }} />
            {error && <p className="error">{error}</p>}
          </div>
          <div className="actions">
            <button type="submit" className="primary">Next</button>
            {cancel}
          </div>
        </>
      )}
      {step === "seen" && (
        <>
          <StepHeading>Where were they last seen?</StepHeading>
          <p className="lead">Click the map.</p>
          <p className="found" role="status">
            {seen && (seen.on ? `Snapped to ${seen.trail ?? "an unnamed path"}.` : "Off trail. No mapped trail is within 50 m.")}
          </p>
          {refused && <p className="error" role="alert">{refused}</p>}
          <div className="actions">
            {seen && <button type="button" className="primary" onClick={() => go(number + 1)}>Use this spot</button>}
            <button type="button" className="secondary" onClick={onCentre}>Use the center of the map</button>
            {back}
            {cancel}
          </div>
        </>
      )}
      {step === "when" && (
        <>
          <StepHeading>When were they last seen?</StepHeading>
          <div className="field">
            <label htmlFor="when">Date and time</label>
            <input id="when" type="datetime-local" max={toZoneInput(Date.now())} value={draft.when}
              aria-invalid={!!error} onChange={(e) => { onChange({ when: e.target.value }); setError(""); }} />
            <p className="small">Sedona time (Arizona)</p>
            {error && <p className="error">{error}</p>}
          </div>
          <div className="actions">
            <button type="submit" className="primary">Next</button>
            {back}
            {cancel}
          </div>
        </>
      )}
      {step === "review" && (
        <>
          <StepHeading>Check and start</StepHeading>
          <p className="sentence">
            {`Looking for ${draft.description.trim()}, last seen ${place(seen!)}, `}
            {`${dayAndTime(new Date(fromZoneInput(draft.when)).toISOString()).replace("Today", "today at")}.`}
          </p>
          <div className="actions">
            {error && <p className="error" role="alert">{error}</p>}
            <button type="button" className="primary" aria-disabled={sending} onClick={start}>
              {sending ? "Working out the chances…" : "Start search"}
            </button>
            {!sending && <>{back}{cancel}</>}
          </div>
        </>
      )}
    </form>
  );
}
