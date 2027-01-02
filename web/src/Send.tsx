// Who is on the picked area, sending someone to it, and the ten seconds in which to take that back.

import { useEffect, useRef, useState } from "react";
import { spaced } from "./People";
import { ApiError } from "./store";
import { away, doing, lostSince, metresTo, outOfContact, teamApi, type Person } from "./team";
import type { Shape } from "./search";

export interface Sent {
  assignment: string;
  name: string;
}

const reason = (error: unknown) =>
  (error instanceof ApiError && error.message ? error.message : "Something went wrong.");

interface Props {
  searchId: string;
  areaId: string;
  shape: Shape;
  people: Person[] | null;
  code: string | null;
  canSend: boolean;
  now: number;
  onChanged: () => Promise<void>;
  onSent: (sent: Sent) => void;
  onExpired: () => void;
}

export function AreaPeople(props: Props) {
  const { areaId, people, canSend } = props;
  const [choosing, setChoosing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  useEffect(() => {
    if (closed.current) opener.current?.focus();
    closed.current = false;
  });

  if (!people) return null;
  const here = people.filter((p) => !p.left_at && p.assignment?.area_id === areaId);
  const close = () => {
    closed.current = true;
    setChoosing(false);
  };
  return (
    <div className="on-area">
      {here.map((person) => <OnIt key={person.assignment!.id} person={person} {...props} />)}
      {canSend && choosing && <Choose {...props} people={people} onClose={close} />}
      {canSend && !choosing && !here.length && (
        <button ref={opener} type="button" className="primary" onClick={() => setChoosing(true)}>Send someone</button>
      )}
      {!canSend && !here.length && <p className="small">No one is on this area.</p>}
    </div>
  );
}

function OnIt({ person, canSend, now, onChanged, onExpired }: Props & { person: Person }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), [asking]);

  async function callBack() {
    if (busy) return;
    setBusy(true);
    setFailed("");
    try {
      await teamApi.cancel(person.assignment!.id);
      await onChanged();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onExpired();
      else setFailed(`Couldn't call them back. ${reason(error)}`);
    }
    setBusy(false);
  }

  return (
    <div className="assigned">
      <p><strong><bdi>{person.name}</bdi></strong></p>
      <p>{doing(person)}</p>
      {outOfContact(person, now) && <p className="lost">{lostSince(person)}</p>}
      {failed && <p className="error" role="alert">{failed}</p>}
      {canSend && (asking ? (
        <div className="confirm" role="group" aria-label={`Call ${person.name} back?`}>
          <p>Call <bdi>{person.name}</bdi> back?</p>
          <button ref={keep} type="button" className="secondary" onClick={() => setAsking(false)}>Leave them</button>
          <button type="button" className="secondary" aria-disabled={busy} onClick={callBack}>Yes, call back</button>
        </div>
      ) : <button type="button" className="secondary" onClick={() => setAsking(true)}>Call back</button>)}
    </div>
  );
}

function Choose({ searchId, areaId, shape, people, code, now, onChanged, onSent, onExpired, onClose }:
  Props & { people: Person[]; onClose: () => void }) {
  const rows = people.map((person) => {
    const blocked = person.left_at || person.assignment ? doing(person)
      : outOfContact(person, now) ? lostSince(person) : "";
    const metres = person.position ? metresTo(person.position, shape) : Infinity;
    return { person, blocked, metres };
  });
  // Nearest first as it stood when this opened: rows must not move under the pointer.
  const [order] = useState(() => [...rows]
    .sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || a.metres - b.metres)
    .map((row) => row.person.id));
  const place = (id: string) => (order.indexOf(id) + 1 || order.length + 1);
  rows.sort((a, b) => place(a.person.id) - place(b.person.id));

  const [chosen, setChosen] = useState<string | null>(
    () => order.find((id) => rows.some((row) => row.person.id === id && !row.blocked)) ?? null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // Kept for a second try, so a send whose answer was lost isn't made twice.
  const attempt = useRef<{ rescuer: string; id: string } | null>(null);
  const first = useRef<HTMLHeadingElement>(null);
  useEffect(() => first.current?.focus(), []);

  const free = rows.filter((row) => !row.blocked);
  const picked = rows.find((row) => row.person.id === chosen);
  // Filled in once there is someone to pick, and never changed for them after that: one who
  // stops being free stays picked, and the button says to choose again.
  useEffect(() => {
    if (!chosen && free[0]) setChosen(free[0].person.id);
  });
  const ready = picked && !picked.blocked ? picked.person : null;

  async function send() {
    if (!ready || busy) return;
    setBusy(true);
    setFailed("");
    if (attempt.current?.rescuer !== ready.id) attempt.current = { rescuer: ready.id, id: crypto.randomUUID() };
    try {
      const sent = await teamApi.send(searchId, attempt.current.id, ready.id, areaId);
      attempt.current = null;
      await onChanged();
      if (sent.cancelled_at) setFailed("That was called back. Send again if you still want to.");
      else {
        onSent({ assignment: sent.id, name: ready.name });
        onClose();
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return onExpired();
      setFailed(reason(error));
      await onChanged();
    }
    setBusy(false);
  }

  return (
    <div className="choose-person" onKeyDown={(e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    }}>
      <div className="title">
        <h3 ref={first} tabIndex={-1}>Send someone</h3>
        <button type="button" className="link" onClick={onClose}>Cancel</button>
      </div>
      <fieldset>
        <legend className="small">Free rescuers, nearest first</legend>
        {rows.map(({ person, blocked, metres }) => (
          <label key={person.id} className={blocked ? "blocked" : undefined}>
            <input type="radio" name="rescuer" disabled={!!blocked} checked={chosen === person.id}
              onChange={() => setChosen(person.id)} />
            <span>
              <strong><bdi>{person.name}</bdi></strong>
              <span>{blocked || `Free, ${metres === Infinity ? "position not known" : away(metres)}`}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {failed && <p className="error" role="alert">{failed}</p>}
      {!rows.length && code && <p>{`No one has joined yet. The join code is ${spaced(code)}.`}</p>}
      {!free.length && !!rows.length && <p>No one is free to send.</p>}
      {free.length > 0 && (
        <button type="button" className="primary" disabled={!ready} aria-disabled={busy} onClick={send}>
          <span className="send-name">{ready ? `Send ${ready.name}` : "Choose someone"}</span>
        </button>
      )}
    </div>
  );
}

const UNDO_MS = 10 * 1000;

export function SentToast({ sent, onDone, onChanged }: {
  sent: Sent;
  onDone: () => void;
  onChanged: () => Promise<void>;
}) {
  const [failed, setFailed] = useState(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    const timer = setTimeout(() => done.current(), UNDO_MS);
    return () => clearTimeout(timer);
  }, [sent]);

  async function undo() {
    try {
      await teamApi.cancel(sent.assignment);
      await onChanged();
      onDone();
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="toast" role="status">
      <span><bdi>{sent.name}</bdi> sent</span>
      {failed && <span>Couldn't undo. Try again.</span>}
      <button type="button" onClick={undo}>Undo</button>
    </div>
  );
}
