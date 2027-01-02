// The People tab: the code to join with, and everyone who has.

import { ago } from "./format";
import { doing, lostSince, outOfContact, type Person } from "./team";

export const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;

export function People({ people, code, selected, now, onSelect }: {
  people: Person[] | null;
  code: string | null; // null for rescuers, and once the search is over
  selected: string | null;
  now: number;
  onSelect: (person: Person) => void;
}) {
  // Those who have gone come last; otherwise the order they joined in, so rows stay put.
  const order = people && [...people].sort((a, b) => Number(!!a.left_at) - Number(!!b.left_at));
  return (
    <>
      <h2 className="sr-only">People</h2>
      {code && (
        <div className="pad join">
          <p className="join-code">Join code <b>{spaced(code)}</b></p>
          <p className="small">Rescuers enter this in the Rian app.</p>
        </div>
      )}
      {!order && <p className="pad small" role="status">Loading people</p>}
      {order?.length === 0 && <p className="pad">No one has joined yet.</p>}
      <ul className="team">
        {order?.map((person) => (
          <li key={person.id}>
            <button type="button" aria-pressed={person.id === selected} onClick={() => onSelect(person)}>
              <strong title={person.name}><bdi>{person.name}</bdi></strong>
              <span>{doing(person)}</span>
              {outOfContact(person, now) && <span className="lost">{lostSince(person)}</span>}
              <span className="why">
                {person.position ? `Position ${ago(person.position.recorded_at)}` : "No position yet"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
