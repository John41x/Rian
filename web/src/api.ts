// The API's shapes, and loading a trail's sources as they arrive.

import type { Feature, FeatureCollection, Geometry, LineString } from "geojson";
import { useEffect, useState } from "react";

// Empty means the API serves this page itself. VITE_API_URL is set at build time.
export const API = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

export interface Trail {
  slug: string;
  name: string;
  area: string;
  links: [label: string, url: string][];
  focus_way: number;
  bbox: [west: number, south: number, east: number, north: number];
  view: [[number, number], [number, number]];
  sources: { key: SourceKey; label: string }[];
}

export interface TrailProps {
  id?: number;
  name?: string;
  // null when the Forest Service map could not be checked
  official?: boolean | null;
  official_number?: string;
  walkway?: boolean;
  length_miles: number;
  ele?: number;
}

export interface SectionProps {
  id: string;
  name: string;
  way_name: string | null;
  official: boolean | null;
  length_m: number;
  // null where the section leaves the elevation map
  climb_m: number | null;
}

export type Sections = FeatureCollection<LineString, SectionProps>;

export interface SpotProps {
  date?: string;
  accuracy_m: number;
  trail_ft: number;
  link?: string;
}

interface SourceData {
  trails: FeatureCollection<Geometry, TrailProps>;
  gps_traces: FeatureCollection;
  visits: FeatureCollection<Geometry, SpotProps>;
  fires: { features: Feature<Geometry | null, { name?: string; acres?: number | null }>[] };
  weather: {
    alerts: { event: string; ends?: string }[];
    hours: { time: string; end: string; temp_f: number; forecast: string; rain_percent: number | null }[];
  };
  daylight: { sunrise: string; sunset: string; civil_dusk: string };
  water: { name: string; cfs: number; time: string };
  photos: { page?: string; thumb?: string; title: string; author: string; licence: string }[];
}

export type SourceKey = keyof SourceData;

export interface SourceResult<K extends SourceKey = SourceKey> {
  key: K;
  status: "ok" | "empty" | "failed";
  data: SourceData[K] | null;
  summary?: string;
  error?: string;
  stale?: boolean;
  fetched_at: string;
  source_url?: string;
}

export type Results = { [K in SourceKey]?: SourceResult<K> };

async function fetchTrails(): Promise<Trail[] | null> {
  try {
    const response = await fetch(`${API}/api/trails`);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export const trailList = fetchTrails();

const CONDITIONS_MS = 5 * 60 * 1000;

export function useTrailLoad(trail: Trail | null) {
  const [results, setResults] = useState<Results>({});
  const [done, setDone] = useState(false);
  const [lost, setLost] = useState(false);

  // Everything but the slow visits is enough to put the panel up.
  const isReady = (keys: Partial<Record<SourceKey, unknown>>) =>
    !!trail && !!keys.trails && trail.sources.every(({ key }) => key === "visits" || keys[key]);

  useEffect(() => {
    if (!trail) return;
    const received: Results = {};
    const stream = new EventSource(`${API}/api/trails/${encodeURIComponent(trail.slug)}/load`);
    stream.addEventListener("source", (event) => {
      const result = JSON.parse(event.data) as SourceResult;
      Object.assign(received, { [result.key]: result });
      setResults({ ...received });
    });
    stream.addEventListener("done", () => {
      stream.close();
      setDone(true);
    });
    stream.onerror = () => {
      stream.close();
      if (!isReady(received)) setLost(true);
      received.visits ??= {
        key: "visits", status: "failed", summary: "Off-trail visits didn't load",
        error: "Lost the connection", data: null, fetched_at: "",
      };
      setResults({ ...received });
      setDone(true);
    };
    return () => stream.close();
  }, [trail]);

  // A search can last all night, so what changes by the hour is asked for again.
  useEffect(() => {
    if (!trail || !done) return;
    let gone = false;
    const timer = setInterval(() => {
      fetch(`${API}/api/trails/${encodeURIComponent(trail.slug)}/conditions`)
        .then((response) => (response.ok ? response.json() : {}))
        // On failure the last answer stays, with its age.
        .then((latest: Results) => !gone && setResults((held) => ({ ...held, ...latest })))
        .catch(() => {});
    }, CONDITIONS_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [trail, done]);

  return { results, panelUp: done || isReady(results), lost };
}

// Without sections the map works as it did before them, so a failure is only an empty answer.
export function useSections(trail: Trail | null, trailsLoaded: boolean) {
  const [sections, setSections] = useState<Sections | null>(null);

  useEffect(() => {
    if (!trail || !trailsLoaded) return;
    let gone = false;
    fetch(`${API}/api/v1/trails/${encodeURIComponent(trail.slug)}/sections`)
      .then((response) => (response.ok ? response.json() : null))
      .then((found) => !gone && setSections(found))
      .catch(() => {});
    return () => {
      gone = true;
      setSections(null);
    };
  }, [trail, trailsLoaded]);

  return sections;
}
