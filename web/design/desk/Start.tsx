// Starting a search, one question at a time, with the map live beside it.

import { useState, type FormEvent } from "react";
import { StepHeading } from "../../src/common";
import { fromZoneInput, toZoneInput } from "../../src/format";
import { NOW } from "../examples";
import { go } from "../route";
import { CODE_SHOWN, dayTime, type Search } from "./search";

const STEPS = ["who", "seen", "when", "review"];
const EXPERIENCE = ["New to hiking", "Experienced"];

export function personWords({ person }: Search) {
  return [person.description.trim() || "a missing hiker", person.age && `age ${person.age}`,
    person.experience && person.experience.toLowerCase()].filter(Boolean).join(", ");
}

const Step = ({ at }: { at: string }) =>
  <p className="small">New search, step {STEPS.indexOf(at) + 1} of {STEPS.length}</p>;
const Back = ({ to }: { to: string }) =>
  <button type="button" className="link" onClick={() => go(to)}>Back</button>;

export function Who({ search }: { search: Search }) {
  const { person, setPerson } = search;
  const [error, setError] = useState("");
  function next(event: FormEvent) {
    event.preventDefault();
    if (person.description.trim()) go("start/seen");
    else {
      setError("Enter a name or what they look like");
      document.getElementById("description")!.focus();
    }
  }
  return (
    <form className="step" noValidate onSubmit={next}>
      <Step at="who" />
      <StepHeading>Who is missing?</StepHeading>
      <div className="field">
        <label htmlFor="description">Name or description</label>
        <textarea id="description" rows={2} maxLength={80} value={person.description} aria-invalid={!!error}
          placeholder="Man, red jacket, black pack"
          onChange={(e) => { setPerson({ ...person, description: e.target.value }); setError(""); }} />
        {error && <p className="error">{error}</p>}
      </div>
      <div className="field">
        <label htmlFor="age">Age <span className="optional">Optional</span></label>
        <input id="age" inputMode="numeric" maxLength={3} value={person.age}
          onChange={(e) => setPerson({ ...person, age: e.target.value.replace(/\D/g, "") })} />
      </div>
      <fieldset className="field">
        <legend>Experience <span className="optional">Optional</span></legend>
        {EXPERIENCE.map((name) => (
          <label key={name} className="choice">
            <input type="radio" name="experience" checked={person.experience === name}
              onChange={() => setPerson({ ...person, experience: name })} />
            {name}
          </label>
        ))}
      </fieldset>
      <div className="actions"><button type="submit" className="primary">Next</button></div>
    </form>
  );
}

export function SeenWhere({ search, onCentre }: { search: Search; onCentre: () => void }) {
  const { seen } = search;
  return (
    <div className="step">
      <Step at="seen" />
      <StepHeading>Where were they last seen?</StepHeading>
      <p className="lead">Click the map.</p>
      <p className="found" role="status">
        {seen && (seen.snapped
          ? `Snapped to ${seen.snapped}, ${seen.place}.`
          : "Off trail. No mapped trail is within 50 m.")}
      </p>
      <div className="actions">
        {seen && <button type="button" className="primary" onClick={() => go("start/when")}>Use this spot</button>}
        <button type="button" className="secondary" onClick={onCentre}>Use the center of the map</button>
        <Back to="start/who" />
      </div>
    </div>
  );
}

export function SeenWhen({ search }: { search: Search }) {
  const value = search.when || toZoneInput(Date.parse(search.lastSeenTime));
  const [error, setError] = useState("");
  function next(event: FormEvent) {
    event.preventDefault();
    const time = fromZoneInput(value);
    if (Number.isNaN(time)) setError("Enter the date and time");
    else if (time > Date.parse(NOW)) setError("That time is in the future. Enter when they were seen.");
    else {
      search.setTime(new Date(time).toISOString());
      go("start/review");
    }
  }
  return (
    <form className="step" noValidate onSubmit={next}>
      <Step at="when" />
      <StepHeading>When were they last seen?</StepHeading>
      <div className="field">
        <label htmlFor="when">Date and time</label>
        <input id="when" type="datetime-local" max={toZoneInput(Date.parse(NOW))} value={value} aria-invalid={!!error}
          onChange={(e) => { search.setWhen(e.target.value); setError(""); }} />
        <p className="small">Sedona time (Arizona)</p>
        {error && <p className="error">{error}</p>}
      </div>
      <div className="actions">
        <button type="submit" className="primary">Next</button>
        <Back to="start/seen" />
      </div>
    </form>
  );
}

export function Review({ search }: { search: Search }) {
  const { lastSeen } = search;
  return (
    <div className="step">
      <Step at="review" />
      <StepHeading>Check and start</StepHeading>
      <p className="sentence">
        Looking for {personWords(search)}, last seen {lastSeen.snapped ? `on ${lastSeen.snapped}, ` : ""}
        {lastSeen.place}, on {dayTime(search.lastSeenTime)}.
      </p>
      <div className="actions">
        <button type="button" className="primary" onClick={() => go("start/code")}>Start search</button>
        <Back to="start/when" />
      </div>
    </div>
  );
}

export function Code() {
  const [copied, setCopied] = useState("");
  return (
    <div className="step">
      <StepHeading>Search started</StepHeading>
      <p className="lead">Rescuers join with this code.</p>
      <p className="code" aria-label={`Join code ${CODE_SHOWN.split("").join(" ")}`}>{CODE_SHOWN}</p>
      <button type="button" className="secondary" onClick={() => {
        navigator.clipboard.writeText(CODE_SHOWN.replace(" ", ""))
          .then(() => setCopied("Copied"), () => setCopied("Couldn't copy. Read it out."));
      }}>Copy</button>
      <p className="small" role="status">{copied}</p>
      <div className="actions">
        <button type="button" className="primary" onClick={() => go("search")}>Open the search</button>
      </div>
    </div>
  );
}
