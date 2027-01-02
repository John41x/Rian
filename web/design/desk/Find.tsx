// A find from a phone: a quiet bar, then one question.

import { StepHeading } from "../../src/common";
import { FIND, SECTIONS } from "../examples";
import { level } from "../geo";
import { go } from "../route";
import type { Answer, Search } from "./search";

const ANSWERS: [Answer, string][] = [["yes", "Yes"], ["unsure", "Not sure"], ["no", "No"]];

export function FindBar({ search }: { search: Search }) {
  if (!search.find || search.find.answer) return null;
  return (
    <div className="find-bar" role="status">
      <p><strong>{search.find.by} found something</strong> at the upper fork, 1 min ago</p>
      <button type="button" onClick={() => go("find")}>Look</button>
    </div>
  );
}

function Changes({ search }: { search: Search }) {
  const rows = SECTIONS.map((before) => ({ before, after: search.sections.find((s) => s.id === before.id)!.percent }));
  return (
    <table>
      <caption>What changed</caption>
      <thead><tr><th scope="col">Area</th><th scope="col">Before</th><th scope="col">Now</th></tr></thead>
      <tbody>
        {rows.sort((a, b) => b.after - a.after).map(({ before, after }) => (
          <tr key={before.id}>
            <th scope="row">{before.short}</th>
            <td>{before.percent}%</td>
            <td><i className="swatch" style={{ background: `var(--like-${level(after)})` }} />{after}% {after > before.percent ? "↑" : "↓"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function FindPanel({ search }: { search: Search }) {
  const find = search.find!;
  return (
    <aside aria-label="Find">
      <div className="aside-top">
        <StepHeading>{`Find from ${find.by}`}</StepHeading>
        <button type="button" className="close" onClick={() => go("search")}>Close</button>
      </div>
      <div className="photo">Photo will appear here</div>
      <p className="note">{FIND.note}</p>
      <p className="small">{FIND.place}. Accurate to {FIND.accuracy} m.</p>
      <h3>Does this belong to the missing hiker?</h3>
      <div className="answers" role="group" aria-label="Does this belong to the missing hiker?">
        {ANSWERS.map(([value, words]) => (
          <button key={value} type="button" aria-pressed={find.answer === value} onClick={() => {
            search.answer(value);
            go(value === "yes" ? "find/yes" : "find");
          }}>{words}</button>
        ))}
      </div>
      {find.answer === "yes" && <Changes search={search} />}
      {(find.answer === "unsure" || find.answer === "no") && (
        <p className="after">Kept in the log. The percentages have not changed.</p>
      )}
    </aside>
  );
}
