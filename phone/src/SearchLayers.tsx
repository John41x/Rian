// The search on the map: the area, the others, and where the hiker was found.

import { GeoJSONSource, Layer } from "@maplibre/maplibre-react-native";
import { useMemo } from "react";

import type { Area, Team } from "./duty";
import { ago } from "./geo";
import { EMPTY } from "./MapParts";
import { useLook } from "./theme";

const OLD_MS = 2 * 60_000;
const FONT = ["Noto Sans Regular"];
const UNDER = "casing-unknown"; // the first of our trail layers, in mapStyle
const POINT = { "text-font": FONT, "text-size": 14, "text-anchor": "top" as const, "text-offset": [0, 0.8] as [number, number],
  "text-allow-overlap": true };

export function AreaLayer({ area }: { area: Area | null }) {
  const { colors } = useLook();
  // Read from the phone afresh each time, but the same shape while the id is the same.
  const shape = useMemo((): GeoJSON.GeoJSON => (area
    ? { type: "Feature", properties: {}, geometry: area.geometry } : EMPTY), [area?.id]);
  const ground = !!area && area.geometry.type.endsWith("Polygon");
  return (
    <GeoJSONSource id="area" data={shape}>
      {/* Under the trails, so that they stay readable on it. Solid, because a see-through
          line shows bright patches wherever its pieces overlap. */}
      <Layer id="area-fill" type="fill" beforeId={UNDER} filter={["==", ["geometry-type"], "Polygon"] as never}
        paint={{ "fill-color": colors.focus, "fill-opacity": 0.22 }} />
      <Layer id="area-line" type="line" beforeId={UNDER} layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{ "line-color": colors.focus, "line-width": ground ? 4 : 14 }} />
    </GeoJSONSource>
  );
}

export function TeamLayers({ team, now }: { team: Team; now: number }) {
  const { colors } = useLook();
  const others = useMemo((): GeoJSON.FeatureCollection => ({
    type: "FeatureCollection",
    features: team.teammates.map(({ name, lat, lon, recorded_at }) => {
      const age = now - Date.parse(recorded_at);
      return {
        type: "Feature", properties: { label: age > OLD_MS ? `${name}\n${ago(age)}` : name },
        geometry: { type: "Point", coordinates: [lon, lat] },
      };
    }),
  }), [team, now]);
  const { found } = team;
  const place = useMemo((): GeoJSON.GeoJSON => (found && found.lat !== null && found.lon !== null
    ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [found.lon, found.lat] } }
    : EMPTY), [found?.lat, found?.lon]);
  const label = { "text-color": colors.ink, "text-halo-color": colors.paper, "text-halo-width": 2 };
  return (
    <>
      <GeoJSONSource id="team" data={others}>
        <Layer id="team-dot" type="circle" paint={{ "circle-color": colors.ink, "circle-radius": 7,
          "circle-stroke-color": colors.paper, "circle-stroke-width": 3 }} />
        <Layer id="team-name" type="symbol" layout={{ ...POINT, "text-field": ["get", "label"] }} paint={label} />
      </GeoJSONSource>
      <GeoJSONSource id="found" data={place}>
        <Layer id="found-ring" type="circle" paint={{ "circle-color": colors.paper, "circle-opacity": 0.5,
          "circle-radius": 16, "circle-stroke-color": colors.warn, "circle-stroke-width": 5 }} />
        <Layer id="found-dot" type="circle" paint={{ "circle-color": colors.warn, "circle-radius": 5 }} />
        <Layer id="found-name" type="symbol"
          layout={{ ...POINT, "text-field": "Found", "text-size": 17, "text-offset": [0, 1.2] }} paint={label} />
      </GeoJSONSource>
    </>
  );
}
