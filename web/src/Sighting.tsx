// Whether a logged report was of the missing person, and what that did to the chances.

import { useId } from "react";
import type { SightingState } from "./search";
import type { Sure } from "./store";

const CHOICES: [Sure | null, string][] = [
  [null, "No, or can't tell"], ["maybe", "Maybe"], ["probably", "Probably"], ["certain", "Certain"],
];

export function SureChoice({ value, onChange }: {
  value: Sure | null;
  onChange: (value: Sure | null) => void;
}) {
  const name = useId();
  return (
    <fieldset className="sure">
      <legend>Was it the missing hiker?</legend>
      <div>
        {CHOICES.map(([choice, words]) => (
          <label key={words}>
            <input type="radio" name={name} checked={value === choice} onChange={() => onChange(choice)} />
            {words}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const SURE = { maybe: "maybe them", probably: "probably them", certain: "certainly them" };

export function sightingWords({ sure, problem }: SightingState) {
  if (problem === "before") return "Not counted: it was before they were last seen";
  if (problem === "too_far") return "Not counted: too far to have walked there by then";
  return `Counted as a sighting, ${SURE[sure]}`;
}
