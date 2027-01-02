// Pieces of the map screen: your position, the credits button and the words about location.

import { GeoJSONSource, Layer } from "@maplibre/maplibre-react-native";
import { useMemo } from "react";
import { Linking, Pressable, Text, View } from "react-native";

import { ago, circle } from "./geo";
import { Button, T, useLook } from "./theme";
import type { Fix, Permission } from "./useLocation";

export const STALE_MS = 30_000;

export const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** The dot and the ring the phone is sure of. Grey once the position is old. */
export function Position({ fix, stale }: { fix: Fix | null; stale: boolean }) {
  const { colors } = useLook();
  const data = useMemo((): GeoJSON.FeatureCollection => (fix ? {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: {}, geometry: circle([fix.lon, fix.lat], fix.accuracy) },
      { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [fix.lon, fix.lat] } },
    ],
  } : EMPTY), [fix]);
  const colour = stale ? colors.muted : colors.focus;
  const ring = ["==", ["geometry-type"], "Polygon"] as never;
  return (
    <GeoJSONSource id="me" data={data}>
      <Layer id="me-ring" type="fill" filter={ring} paint={{ "fill-color": colour, "fill-opacity": 0.18 }} />
      <Layer id="me-ring-edge" type="line" filter={ring} paint={{ "line-color": colour, "line-width": 1.5 }} />
      <Layer id="me-dot" type="circle" filter={["==", ["geometry-type"], "Point"] as never}
        paint={{ "circle-color": colour, "circle-radius": 9, "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 3 }} />
    </GeoJSONSource>
  );
}

interface WordsProps {
  permission: Permission;
  fix: Fix | null;
  now: number;
  notice: string | null;
  notNow: boolean;
  /** In a search the track's status line says what's wrong, and this only how to fix it. */
  searching: boolean;
  onAllow: () => void;
  onNotNow: () => void;
}

/** One short thing about where you are, above the main button. */
export function LocationWords({ permission, fix, now, notice, searching, notNow, onAllow, onNotNow }: WordsProps) {
  const { colors } = useLook();
  if (searching) {
    if (notice) return <T accessibilityLiveRegion="polite" color={colors.warn} strong>{notice}</T>;
    if (permission === "ask") return <Button label="Allow location" onPress={onAllow} />;
    if (permission === "denied" || permission === "rough") {
      return <Button label="Open Settings" onPress={() => void Linking.openSettings()} />;
    }
    return null;
  }
  if (permission === "ask" && !notNow) {
    return (
      <>
        <T size={20}>Rian uses your location to show where you are on the map.</T>
        <Button label="Continue" kind="go" onPress={onAllow} />
        <Button label="Not now" onPress={onNotNow} />
      </>
    );
  }
  if (permission === "denied") {
    return (
      <>
        <T>Location is off for Rian. To see where you are, open Settings, then Permissions, then Location.</T>
        <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
      </>
    );
  }
  if (permission === "rough") {
    return (
      <>
        <T color={colors.warn} strong>Your position is only rough. In Settings, turn on precise location for Rian.</T>
        <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
      </>
    );
  }
  if (permission === "off") return <T>Turn on Location in your phone's quick settings to see where you are.</T>;
  if (notice) return <T accessibilityLiveRegion="polite" color={colors.warn} strong>{notice}</T>;
  if (permission !== "granted") return <T size={15} color={colors.muted}>Tap a trail for details.</T>;
  if (!fix) return <T size={15} color={colors.muted}>Finding where you are…</T>;
  const old = now - fix.at > STALE_MS;
  return (
    <T size={15} color={old ? colors.warn : colors.muted}>
      {old ? `Your position is from ${ago(now - fix.at)}.` : `Your position, to within ${Math.round(fix.accuracy)} m.`} Tap a trail for details.
    </T>
  );
}

export function Credits({ onPress }: { onPress: () => void }) {
  const { colors } = useLook();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Map credits"
      onPress={onPress}
      style={{ position: "absolute", top: 4, right: 4, width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
    >
      <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.muted,
        backgroundColor: colors.paper, alignItems: "center", justifyContent: "center" }}>
        <Text allowFontScaling={false} style={{ fontFamily: "Inter", fontWeight: "600", fontSize: 13, lineHeight: 16, color: colors.muted }}>i</Text>
      </View>
    </Pressable>
  );
}
