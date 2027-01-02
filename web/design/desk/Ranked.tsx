// "Search next": the ranked sections, and the detail of one.

import { level, PLACES, walk } from "../geo";
import { statusOf, type Section, type SectionId } from "../examples";
import { go } from "../route";
import { TOP, whoIsOn, type Search } from "./search";

const Swatch = ({ percent }: { percent: number }) =>
  <i className="swatch" style={{ background: `var(--like-${level(percent)})` }} aria-hidden="true" />;

// "Send someone", or who has already been sent.
function SendButton({ search, section }: { search: Search; section: Section }) {
  const there = search.people.find((r) => r.on === section.id);
  if (there) {
    return <p className="on-way">{there.name}: {statusOf(there)}</p>;
  }
  return <button type="button" className="send" onClick={() => go(`send/${section.id}`)}>Send someone</button>;
}

interface Props {
  search: Search;
  selected: SectionId | null;
  hovered: SectionId | null;
  onHover: (id: SectionId | null) => void;
}

export function Ranked({ search, selected, hovered, onHover }: Props) {
  const ranked = [...search.sections].sort((a, b) => b.percent - a.percent);
  return (
    <>
      <h2 className="sr-only">Search next</h2>
      <ol>
        {ranked.map((s, i) => {
          const who = whoIsOn(search, s.id);
          return (
            <li key={s.id} className={[s.id === selected && "selected", s.id === hovered && "hovered"].filter(Boolean).join(" ")}
              onPointerEnter={() => onHover(s.id)} onPointerLeave={() => onHover(null)}>
              <button type="button" className="pick" aria-pressed={s.id === selected} onClick={() => go(`search/${s.id}`)}>
                <span className="share"><b>{s.percent}%</b><Swatch percent={s.percent} /></span>
                <span>
                  <strong>{s.name}</strong>
                  <span className="why">{s.reason}</span>
                  {/* On the first row the button's place already says who went. */}
                  {!(i === 0 && search.people.some((r) => r.on === s.id)) && (
                    <span className={who.includes("Out of contact") ? "who lost" : "who"}>{who}</span>
                  )}
                </span>
              </button>
              {i === 0 && <SendButton search={search} section={s} />}
            </li>
          );
        })}
      </ol>
      <p className="small total">All six areas add to 100%.</p>
    </>
  );
}

export function Detail({ search, section }: { search: Search; section: Section }) {
  const place = section.id === "off" ? null : PLACES[section.id];
  const size = place?.line === "main" ? walk(place.from, place.to) : null;
  const miles = place ? (place.to - place.from) / 1609.34 : 0;
  const free = search.people.filter((r) => !r.on && !r.lost);
  return (
    <aside aria-label={section.name}>
      <div className="aside-top">
        <h2>{section.name}</h2>
        <button className="close" type="button" onClick={() => go("search")}>Close</button>
      </div>
      <p className="big"><Swatch percent={section.percent} />{section.percent}%</p>
      <p className="small">
        {!place && "Not drawn on the map. "}
        {place ? `Chance they are on this ${miles.toFixed(1)} mi stretch` : "Chance they are away from any trail"}
        {size ? `, with ${size.climb} ft of climb` : ""}
      </p>
      {search.searched && section.id === TOP.id && (
        <p className="still">Searched in the dark, so it still has {section.percent}%.</p>
      )}
      <SendButton search={search} section={section} />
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
      <h3>Free now</h3>
      <p>{free.length ? free.map((r) => r.name).join(", ") : "No one."}</p>
    </aside>
  );
}
