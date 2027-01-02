import "./common";
import "./phone.css";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { JOIN_CODE, NOTICE } from "./examples";
import { Found } from "./phone/Found";
import { Code, Location, Name } from "./phone/Join";
import { Offer, Thanks, Trail, Wait } from "./phone/Section";
import { go, useRoute } from "./route";
import type { Look } from "./TrailMap";

const JUMPS = [["join", "Join"], ["wait", "Waiting"], ["new", "New section"], ["go", "Trail"],
  ["found", "Found"], ["done", "Searched"]];

function Phone() {
  const [page = "join", part] = useRoute("join");
  const [look, setLook] = useState<Look>(
    () => (new URLSearchParams(location.search).get("look") === "night" ? "night" : "day"));
  // Set during render, so the map and the styles read the same tokens.
  document.documentElement.dataset.look = look;
  const [signal, setSignal] = useState(false);
  const [name, setName] = useState("");
  const [declined, setDeclined] = useState(false);
  // "Area searched" can be taken back for ten seconds.
  const [undoable, setUndoable] = useState(false);
  useEffect(() => {
    if (!undoable) return;
    const timer = setTimeout(() => setUndoable(false), 10000);
    return () => clearTimeout(timer);
  }, [undoable]);

  const screen = page === "join"
    ? part === "name" ? <Name name={name} setName={setName} /> : part === "location" ? <Location /> : <Code />
    : page === "wait" ? <Wait name={name} declined={declined} look={look} signal={signal} />
      : page === "new" ? <Offer onDecline={() => setDeclined(true)} />
        : page === "found" ? <Found sent={part === "sent"} signal={signal} />
          : page === "done" ? <Thanks look={look} signal={signal}
            onUndo={undoable ? () => { setUndoable(false); go("go/arrived", true); } : null} />
            : <Trail arrived={part === "arrived"} look={look} signal={signal} onSearched={() => setUndoable(true)} />;

  return (
    <div className="page">
      <div className="controls">
        <div role="group" aria-label="Look">
          {(["day", "night"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={look === value} onClick={() => setLook(value)}>
              {value === "day" ? "Daylight" : "Night"}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Signal">
          {[false, true].map((value) => (
            <button key={String(value)} type="button" aria-pressed={signal === value} onClick={() => setSignal(value)}>
              {value ? "Signal" : "No signal"}
            </button>
          ))}
        </div>
      </div>
      <nav className="jumps" aria-label="Jump to a screen">
        {JUMPS.map(([to, words]) => (
          <button key={to} type="button" aria-current={page === to ? "page" : undefined} onClick={() => go(to)}>{words}</button>
        ))}
      </nav>

      <main className="frame" key={`${page}/${part}`}>{screen}</main>

      <p className="notice-line">{NOTICE}{page === "join" && !part ? ` The code here is ${JOIN_CODE}.` : ""}</p>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Phone />);
