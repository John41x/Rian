import "./common";
import "./desk.css";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { clock } from "../src/format";
import { LAST_SEEN, NOTICE, NOW, SECTIONS, type Section, type SectionId } from "./examples";
import { geo, level, PLACES, walk } from "./geo";
import { Profile } from "./Profile";
import { TrailMap } from "./TrailMap";

const minutesSince = (from: string) => Math.round((Date.parse(NOW) - Date.parse(from)) / 60000);
const span = (minutes: number) => `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
const RANKED = [...SECTIONS].sort((a, b) => b.percent - a.percent);
const LATER = "Next step in the design";

const Swatch = ({ percent }: { percent: number }) =>
  <i className="swatch" style={{ background: `var(--like-${level(percent)})` }} aria-hidden="true" />;

function TopStrip() {
  return (
    <header>
      <h1>Missing hiker</h1>
      <p>Last seen {clock(LAST_SEEN.time)}, {LAST_SEEN.place}</p>
      <p><strong>{span(minutesSince(LAST_SEEN.time))}</strong> ago</p>
      <p><strong>Dark for {Math.round(minutesSince(geo.sunset) / 60)} h</strong>, sunrise {clock(geo.sunrise)}</p>
      <p className="notice-line">{NOTICE}</p>
    </header>
  );
}

function Detail({ section, onClose }: { section: Section; onClose: () => void }) {
  const place = section.id === "off" ? null : PLACES[section.id];
  const size = place?.line === "main" ? walk(place.from, place.to) : null;
  const miles = place ? (place.to - place.from) / 1609.34 : 0;
  return (
    <aside aria-label={section.name}>
      <div className="aside-top">
        <h2>{section.name}</h2>
        <button className="close" type="button" onClick={onClose}>Close</button>
      </div>
      <p className="big"><Swatch percent={section.percent} />{section.percent}%</p>
      <p className="small">
        {!place && "Not drawn on the map. "}
        {place ? `Chance they are on this ${miles.toFixed(1)} mi stretch` : "Chance they are away from any trail"}
        {size ? `, with ${size.climb} ft of climb` : ""}
      </p>
      <h3>Why this number</h3>
      <ul className="reasons">
        {section.reasons.map((r) => (
          <li key={r.text}>
            <span className="effect">{r.effect === "up" ? "↑ Raises" : "↓ Lowers"}</span>
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <h3>Last searched</h3>
      <p>{section.searched}</p>
      <h3>Assigned</h3>
      <p>{section.assigned}</p>
    </aside>
  );
}

function Desk() {
  const [selected, setSelected] = useState<SectionId | null>(() => {
    const asked = new URLSearchParams(location.search).get("section");
    return SECTIONS.find((s) => s.id === asked)?.id ?? null;
  });
  const [hovered, setHovered] = useState<SectionId | null>(null);
  const section = SECTIONS.find((s) => s.id === selected);

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && setSelected(null);
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, []);

  return (
    <div className={section ? "desk open" : "desk"}>
      <TopStrip />
      <nav aria-labelledby="next">
        <h2 id="next">Search next</h2>
        <ol>
          {RANKED.map((s, i) => (
            <li key={s.id} className={[s.id === selected && "selected", s.id === hovered && "hovered"].filter(Boolean).join(" ")}
              onPointerEnter={() => setHovered(s.id)} onPointerLeave={() => setHovered(null)}>
              <button type="button" className="pick" aria-pressed={s.id === selected} onClick={() => setSelected(s.id)}>
                <span className="share"><b>{s.percent}%</b><Swatch percent={s.percent} /></span>
                <span>
                  <strong>{s.name}</strong>
                  <span className="why">{s.reason}</span>
                  <span className={s.who.includes("out of contact") ? "who lost" : "who"}>{s.who}</span>
                </span>
              </button>
              {i === 0 && (
                <button type="button" className="send" aria-disabled="true" title={LATER}>Send someone</button>
              )}
            </li>
          ))}
        </ol>
        <p className="small total">All six areas add to 100%.</p>
      </nav>
      <main>
        <TrailMap look="day" selected={selected} hovered={hovered} onSelect={setSelected} onHover={setHovered} />
        <section className="strip" aria-label="Trail profile">
          <p className="title-line"><strong>Cathedral Rock Trail</strong><span>Trailhead to saddle, {walk(0, PLACES.upper.to).miles.toFixed(1)} mi</span>
            <span className="key"><i />Searched</span></p>
          <Profile height={160} selected={selected} hovered={hovered} onSelect={setSelected} onHover={setHovered} />
        </section>
      </main>
      {section && <Detail section={section} onClose={() => setSelected(null)} />}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Desk />);
