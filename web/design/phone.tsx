import "./common";
import "./phone.css";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LAST_SYNC_MINUTES, ME, NOTICE, RESCUERS } from "./examples";
import { LENGTH, PLACES, walk } from "./geo";
import { Profile } from "./Profile";
import { TrailMap, type Look } from "./TrailMap";

const LATER = "Next step in the design";

function Phone() {
  const [look, setLook] = useState<Look>(
    () => (new URLSearchParams(location.search).get("look") === "night" ? "night" : "day"));
  // Set during render, so the map and the styles read the same tokens.
  document.documentElement.dataset.look = look;
  useEffect(() => { document.body.dataset.ready = ""; }, [look]);
  const ahead = walk(RESCUERS.find((r) => r.name === ME)!.at, LENGTH);

  return (
    <div className="page">
      <div className="looks" role="group" aria-label="Look">
        {(["day", "night"] as const).map((name) => (
          <button key={name} type="button" aria-pressed={look === name} onClick={() => setLook(name)}>
            {name === "day" ? "Daylight" : "Night"}
          </button>
        ))}
      </div>

      <div className="frame">
        <header>
          <h1>Go up to the saddle</h1>
          <p>{ahead.miles.toFixed(1)} mi, {ahead.climb} ft of climb</p>
        </header>
        <main><TrailMap key={look} look={look} phone /></main>
        <section aria-label="Your stretch of trail">
          <Profile from={PLACES.middle.from} height={144} me={ME} />
        </section>
        <footer>
          <p className="status" role="status">
            <strong>No signal.</strong> Your track is being saved.
            <span>Last sync {LAST_SYNC_MINUTES} min ago</span>
          </p>
          <button type="button" className="found" aria-disabled="true" title={LATER}>I found something</button>
          <button type="button" className="done" aria-disabled="true" title={LATER}>Done with this section</button>
        </footer>
      </div>

      <p className="notice-line">{NOTICE}</p>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Phone />);
