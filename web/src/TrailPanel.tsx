// The trail side of the panel: choosing a trail, the loading checklist and the loaded facts.

import { useEffect, useState, type ReactNode } from "react";
import type { Results, Sections, SourceKey, SourceResult, Trail } from "./api";
import { ago, clock, format, isWeb } from "./format";
import type { Shown } from "./map";
import type { TrailKind } from "./map-style";

const CHECKLIST_WORDS = { ok: "Done", empty: "Nothing to report", failed: "Didn't load" };

function Link({ url, children }: { url: string | undefined; children: ReactNode }) {
  if (!isWeb(url)) return <span>{children}</span>;
  return <a href={url} target="_blank" rel="noopener">{children}</a>;
}

export function Chooser({ trails, onChoose }: { trails: Trail[]; onChoose: (trail: Trail) => void }) {
  return trails.map((trail) => (
    <button key={trail.slug} type="button" className="row choose" onClick={() => onChoose(trail)}>
      <span>
        <strong>{trail.name}</strong>
        <span className="small">{trail.area}</span>
      </span>
    </button>
  ));
}

export function Checklist({ trail, results }: { trail: Trail; results: Results }) {
  return (
    <>
      <p className="small" role="status">Getting the latest data</p>
      <section>
        <ul className="checklist">
          {trail.sources.map(({ key, label }) => {
            const status = results[key]?.status;
            return (
              <li key={key} className={status ?? ""}>
                <span className="grow">{label}</span>
                <span className="small">{status ? CHECKLIST_WORDS[status] : "Loading"}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

// --- Right now ---

function Origin({ result, name }: { result: SourceResult; name: string }) {
  const old = result.stale ? ", couldn't refresh" : "";
  return <p className="small">{`${name}, ${ago(result.fetched_at)}${old}`}</p>;
}

function Fact({ text, result, source }: { text: string; result: SourceResult; source: string }) {
  return <div className="fact"><p>{text}</p><Origin result={result} name={source} /></div>;
}

function Missing({ result, what }: { result: SourceResult | undefined; what: string }) {
  return (
    <div className="fact">
      <p>{`${what} didn't load`}</p>
      <p className="small">{result?.error ?? ""}</p>
    </div>
  );
}

function daylightText({ sunrise, sunset, civil_dusk: dusk }:
  { sunrise: string; sunset: string; civil_dusk: string }) {
  const now = new Date();
  if (now < new Date(sunrise)) return `Dark now. Sunrise at ${clock(sunrise)}`;
  if (now < new Date(sunset)) {
    const minutes = Math.floor((Date.parse(sunset) - now.getTime()) / 60000);
    const left = `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    return `Sunset at ${clock(sunset)}, ${left} of daylight left`;
  }
  if (now < new Date(dusk)) return `Sunset was ${clock(sunset)}, dark by ${clock(dusk)}`;
  return `Sunset was ${clock(sunset)}, dark now`;
}

// Weather can be hours old, so only an hour that covers this moment counts as current.
export const alertText = (alert: { event: string; ends?: string }) => alert.event + (alert.ends
  ? ` until ${format(alert.ends, { weekday: "long", hour: "numeric", minute: "2-digit" })}` : "");

function Weather({ weather }: { weather: Results["weather"] }) {
  if (!weather?.data) return <Missing result={weather} what="Weather" />;
  const now = new Date();
  const alerts = weather.data.alerts.filter((alert) => !alert.ends || new Date(alert.ends) > now);
  const hour = weather.data.hours.find((h) => new Date(h.time) <= now && now < new Date(h.end));
  const text = hour ? `${hour.temp_f}°F, ${hour.forecast.toLowerCase()}` : "Forecast is out of date";
  return (
    <>
      {alerts.map((alert, i) => (
        <p key={i} className="alert">{alertText(alert)}</p>
      ))}
      <Fact text={text} result={weather} source="National Weather Service" />
    </>
  );
}

export function Fires({ fires, quiet = false }: { fires: Results["fires"]; quiet?: boolean }) {
  if (!fires?.data) return quiet ? <p className="small">Wildfire check didn't load.</p> : <Missing result={fires} what="Wildfire check" />;
  return fires.data.features.map(({ properties: { name, acres } }, i) => {
    const size = acres == null ? "" : `, ${Math.round(acres).toLocaleString("en-US")} acres`;
    return (
      <div key={i} className="alert">
        <p>{`Wildfire: ${name ?? "unnamed"}${size}, within 30 km`}</p>
        <Origin result={fires} name="NIFC" />
      </div>
    );
  });
}

const flow = (cfs: number) => (cfs >= 10 ? Math.round(cfs) : cfs);

// An open page must not keep showing an old hour or an ended alert as current.
export function useEachMinute() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function RightNow({ results }: { results: Results }) {
  const { weather, daylight, water, fires } = results;
  useEachMinute();

  return (
    <section>
      <h2>Right now</h2>
      <Fires fires={fires} />
      <Weather weather={weather} />
      {daylight?.data
        ? <Fact text={daylightText(daylight.data)} result={daylight} source="Calculated here" />
        : <Missing result={daylight} what="Daylight" />}
      {/* The creek's age is that of the gauge reading, not of our request for it. */}
      {water?.data
        ? <Fact text={`${water.data.name}: ${flow(water.data.cfs)} cubic feet per second`}
          result={{ ...water, fetched_at: water.data.time }} source="USGS gauge reading" />
        : <Missing result={water} what="Creek flow" />}
    </section>
  );
}

// --- Layer toggles ---

interface Toggles {
  shown: Shown;
  onToggle: (kind: TrailKind) => void;
}

function Toggle({ kind, label, sample, detail, shown, onToggle }:
  Toggles & { kind: TrailKind; label: string; sample: string; detail: string }) {
  return (
    <li>
      <button type="button" className="row" aria-pressed={shown[kind]} onClick={() => onToggle(kind)}>
        <span className={`sample ${sample}`} />
        <span className="grow">
          <div>{label}</div>
          <div className="small">{detail}</div>
        </span>
        <span className="state" aria-hidden="true">{shown[kind] ? "On" : "Off"}</span>
      </button>
    </li>
  );
}

// Public GPS tracks and off-trail spots share one switch: both say people have been there.
function People({ results, ...toggles }: Toggles & { results: Results }) {
  const { gps_traces: tracks, visits } = results;
  // Spots take longest to arrive, so the panel is often up before them.
  let spots = "Finding spots away from trails…";
  if (visits) spots = "Off-trail spots didn't load";
  let detail = `${tracks?.data ? "Public GPS tracks" : "GPS tracks didn't load"}. ${spots}`;
  if (visits?.data) {
    const count = visits.data.features.length;
    detail = `${count} ${count === 1 ? "spot" : "spots"} away from mapped trails`;
    detail += tracks?.data ? ", plus public GPS tracks" : ". GPS tracks didn't load";
  }
  if (visits && !visits.data && !tracks?.data) {
    return <li><Missing result={visits} what="Where people have been" /></li>;
  }
  return <Toggle kind="people" label="Where people have been" sample="spot" detail={detail} {...toggles} />;
}

function Trails({ results, sections, ...toggles }:
  Toggles & { results: Results; sections: Sections | null }) {
  const { trails } = results;
  const lines = (trails?.data?.features ?? [])
    .filter((f) => f.geometry.type === "LineString" && !f.properties.walkway);
  // Sections when there are any, which needs the database; otherwise how far the lines run.
  const amount = (official: boolean | null) => {
    if (sections?.features.length) {
      const n = sections.features.filter((f) => f.properties.official === official).length;
      return `${n} ${n === 1 ? "section" : "sections"}`;
    }
    const miles = lines.filter((f) => f.properties.official === official)
      .reduce((sum, f) => sum + f.properties.length_miles, 0);
    return `${miles.toFixed(1)} miles`;
  };
  let rows: ReactNode = <Missing result={trails} what="The trail map" />;
  if (lines.some((f) => f.properties.official === null)) {
    rows = <Toggle kind="unknown" label="Trails, not checked against the Forest Service map"
      sample="unknown" detail={amount(null)} {...toggles} />;
  } else if (trails?.data) {
    rows = (
      <>
        <Toggle kind="official" label="Official trails" sample="" detail={amount(true)} {...toggles} />
        <Toggle kind="informal" label="Not on the official map" sample="informal" detail={amount(false)} {...toggles} />
      </>
    );
  }
  return (
    <section>
      <h2>Trails</h2>
      <ul>{rows}<People results={results} {...toggles} /></ul>
    </section>
  );
}

// --- Collapsed extras ---

function Collapsed({ title, children }: { title: string; children: ReactNode }) {
  return <details><summary>{title}</summary>{children}</details>;
}

function Photos({ result }: { result: Results["photos"] }) {
  if (!result?.data) return <Missing result={result} what="Photos" />;
  return (
    <ul className="photos">
      {result.data.map((photo, i) => (
        <li key={i}>
          <Link url={photo.page}>
            {isWeb(photo.thumb) && <img src={photo.thumb} alt={photo.title} loading="lazy" />}
            <span className="small">{`${photo.author}, ${photo.licence}`}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SourceRow({ label, result }: { label: string; result: Results[SourceKey] }) {
  let words = result ? "failed" : "still loading";
  let age = "";
  if (result && result.status !== "failed") {
    words = result.stale ? "couldn't refresh, showing an older copy" : "ok";
    age = `${ago(result.fetched_at)}, `;
  }
  return (
    <li>
      <Link url={result?.source_url}>
        <div>{label}</div>
        <div className="small">{`${age}${words}. ${result?.summary ?? ""}`}</div>
      </Link>
    </li>
  );
}

export function Loaded({ trail, results, sections, search, incidents, ...toggles }:
  Toggles & {
    trail: Trail; results: Results; sections: Sections | null; search: ReactNode; incidents: ReactNode;
  }) {
  return (
    <>
      {search}
      <RightNow results={results} />
      {incidents}
      <Trails results={results} sections={sections} {...toggles} />
      <Collapsed title="Photos"><Photos result={results.photos} /></Collapsed>
      <Collapsed title="Sources">
        <ul className="sources">
          {trail.sources.map(({ key, label }) => <SourceRow key={key} label={label} result={results[key]} />)}
        </ul>
      </Collapsed>
      <Collapsed title="Check by hand">
        <p className="small">The app doesn't read these pages automatically.</p>
        <ul className="links">
          {trail.links.map(([label, url]) => <li key={url}><Link url={url}>{label}</Link></li>)}
        </ul>
      </Collapsed>
    </>
  );
}
