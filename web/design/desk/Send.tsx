// Choosing who to send, and the ten seconds in which to take it back.

import { useEffect, useState } from "react";
import { StepHeading } from "../../src/common";
import type { Section } from "../examples";
import { go } from "../route";
import { candidates, type Search, type Sent } from "./search";

export function Send({ search, section }: { search: Search; section: Section }) {
  const rows = candidates(search, section.id);
  const [chosen, setChosen] = useState(rows.find((r) => !r.blocked)?.name ?? "");
  const back = () => go(`search/${section.id}`, true);
  return (
    <aside aria-label="Send someone">
      <div className="aside-top">
        <StepHeading>Send someone</StepHeading>
        <button type="button" className="close" onClick={back}>Cancel</button>
      </div>
      <p>{section.name}, {section.percent}%</p>
      <fieldset className="people">
        <legend className="small">Free rescuers, nearest first</legend>
        {rows.map((r) => (
          <label key={r.name} className={r.blocked ? "blocked" : ""}>
            <input type="radio" name="rescuer" disabled={!!r.blocked} checked={chosen === r.name}
              onChange={() => setChosen(r.name)} />
            <span>
              <strong>{r.name}</strong>
              <span>{r.blocked || `Free, ${r.miles.toFixed(1)} mi away, reported ${r.note}`}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="actions">
        {chosen ? (
          <button type="button" className="primary" onClick={() => {
            search.send(section.id, chosen);
            back();
          }}>Send {chosen}</button>
        ) : <p>No one is free to send.</p>}
      </div>
    </aside>
  );
}

export function Undo({ search }: { search: Search }) {
  const last = search.sent.at(-1);
  const [gone, setGone] = useState<Sent | undefined>();
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setGone(last), 10000);
    return () => clearTimeout(timer);
  }, [last]);
  if (!last || last.done || last === gone) return null;
  return (
    <div className="toast" role="status">
      <span>{last.name} sent</span>
      <button type="button" onClick={() => search.undo(last)}>Undo</button>
    </div>
  );
}
