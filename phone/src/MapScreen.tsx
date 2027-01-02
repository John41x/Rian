import {
  Camera, GeoJSONSource, Images, Layer, Map, type CameraRef, type MapRef, type PressEventWithFeatures,
} from "@maplibre/maplibre-react-native";
import { useNetworkState } from "expo-network";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler, Linking, Pressable, ScrollView, Text, useWindowDimensions, View, type NativeSyntheticEvent,
} from "react-native";

import { updatePack } from "./api";
import { MIN_CAMERA_ZOOM } from "./download";
import { ago, circle, metresToLine } from "./geo";
import { byZoom, mapStyle } from "./mapStyle";
import { SectionPanel } from "./SectionPanel";
import { readBase, readPack, readSaved, writeSaved, type LngLat, type Pack, type SectionProperties, type TrailInfo }
  from "./storage";
import { Button, T, useLook } from "./theme";
import { useLocation, type Fix, type Permission } from "./useLocation";

const STALE_MS = 30_000;

interface Props {
  trail: TrailInfo;
  onBack: () => void;
}

/** The current time, so that ages on screen keep up. */
function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function MapScreen({ trail, onBack }: Props) {
  const { look, colors, toggle, setPlace } = useLook();
  const { fontScale } = useWindowDimensions();
  const { isConnected } = useNetworkState();
  const [pack, setPack] = useState<Pack | null>(() => readPack(trail.slug));
  const [base] = useState(() => readBase(trail.slug));
  const [selected, setSelected] = useState<GeoJSON.Feature<GeoJSON.LineString, SectionProperties> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const camera = useRef<CameraRef>(null);
  const map = useRef<MapRef>(null);
  const { permission, fix, request } = useLocation();
  const [notNow, setNotNow] = useState(false);
  const now = useNow();

  useEffect(() => {
    if (pack) setPlace({ lat: pack.lat, lon: pack.lon });
  }, [pack, setPlace]);

  // With signal, quietly bring the trail's data up to date.
  useEffect(() => {
    if (!isConnected) return;
    updatePack(trail.slug).then((latest) => {
      writeSaved(trail);
      setPack((held) => (held?.version === latest.version ? held : latest));
    }, (error) => console.warn("Update:", error.message));
  }, [isConnected, trail]);

  // Back closes the section first, then goes to the list.
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selected) setSelected(null);
      else onBack();
      return true;
    });
    return () => back.remove();
  }, [selected, onBack]);

  const style = useMemo(() => base && pack && mapStyle(base, pack, look, fontScale), [base, pack, look, fontScale]);

  if (!pack || !style) {
    return (
      <View style={{ flex: 1, padding: 20, gap: 16, justifyContent: "center" }}>
        <T>This trail's saved map couldn't be read. Save it again while you have signal.</T>
        <Button label="Back to trails" kind="go" onPress={onBack} />
      </View>
    );
  }

  // Of the sections under the finger, the one closest to where it came down.
  const press = (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
    event.stopPropagation();
    const { features, lngLat } = event.nativeEvent;
    const ids = new Set(features.map((feature) => feature.properties?.id));
    const near = pack.sections.features
      .filter((section) => ids.has(section.properties.id))
      .map((section) => ({ section, metres: metresToLine(lngLat, section.geometry.coordinates as LngLat[]) }))
      .sort((a, b) => a.metres - b.metres);
    setSelected(near[0]?.section ?? null);
  };

  const centre = () => {
    if (!fix) {
      setNotice(permission === "granted" || permission === "rough"
        ? "Still finding you. Stand in the open." : "Location is off for Rian.");
      return;
    }
    const [west, south, east, north] = pack.bbox;
    if (fix.lon < west || fix.lon > east || fix.lat < south || fix.lat > north) {
      setNotice("You're outside this trail's map.");
      return;
    }
    setNotice(null);
    camera.current?.easeTo({ center: [fix.lon, fix.lat], zoom: 15.5, duration: 400 });
  };

  const saved = readSaved(trail.slug);
  const [[west, south], [east, north]] = pack.view;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 20, paddingRight: 8, paddingVertical: 4, gap: 4 }}>
        <T size={24} strong accessibilityRole="header" style={{ flex: 1 }}>{pack.name}</T>
        <Button label={look === "day" ? "Night" : "Day"} kind="link" onPress={toggle}
          hint={`Switches to the ${look === "day" ? "night" : "day"} look`} />
        <Button label="Trails" kind="link" onPress={onBack} hint="Back to the list of trails" />
      </View>
      {isConnected === false && saved && (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
          <T size={15}>
            <T size={15} strong color={colors.warn}>No signal. </T>
            Using the map saved {ago(now - saved.savedAt)}.
          </T>
        </View>
      )}

      <View style={{ flex: 1, minHeight: 120 }}>
        <Map
          ref={map}
          style={{ flex: 1, backgroundColor: colors.paper }}
          mapStyle={style}
          logo={false}
          touchRotate={false}
          touchPitch={false}
          attribution={false} // MapLibre's own button is too small; ours is below
          onPress={() => setSelected(null)}
        >
          <Camera ref={camera} minZoom={MIN_CAMERA_ZOOM} maxZoom={17} maxBounds={pack.bbox}
            initialViewState={{ bounds: [west, south, east, north] }} />
          <Images images={{ peak: require("../assets/peak.png") }} />
          {/* Only for taps: the trails themselves are part of the style. Not quite
              transparent, because MapLibre Native can't tap what it doesn't draw. */}
          <GeoJSONSource id="taps" data={pack.sections} onPress={press} hitbox={{ top: 24, bottom: 24, left: 24, right: 24 }}>
            <Layer id="taps" type="line" paint={{ "line-width": 16, "line-opacity": 0.01 }} />
          </GeoJSONSource>
          <GeoJSONSource id="selected" data={selected ?? EMPTY}>
            <Layer id="selected-edge" type="line" layout={{ "line-cap": "round" }}
              paint={{ "line-color": colors.paper, "line-width": byZoom(10) }} />
            <Layer id="selected" type="line" layout={{ "line-cap": "round" }}
              paint={{ "line-color": colors.focus, "line-width": byZoom(6) }} />
          </GeoJSONSource>
          <Position fix={fix} stale={!!fix && now - fix.at > STALE_MS} />
        </Map>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Map credits"
          onPress={() => void map.current?.showAttribution()}
          style={{ position: "absolute", top: 4, right: 4, width: 48, height: 48, alignItems: "center", justifyContent: "center" }}
        >
          <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.muted,
            backgroundColor: colors.paper, alignItems: "center", justifyContent: "center" }}>
            <Text allowFontScaling={false} style={{ fontFamily: "Inter", fontWeight: "600", fontSize: 13, lineHeight: 16, color: colors.muted }}>i</Text>
          </View>
        </Pressable>
      </View>

      <ScrollView
        style={{ flexGrow: 0, flexShrink: 1, maxHeight: "55%", borderTopWidth: 1, borderColor: colors.line }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 12, gap: 8 }}
      >
        {selected
          ? <SectionPanel section={selected.properties} onClose={() => setSelected(null)} />
          : <LocationWords permission={permission} fix={fix} now={now} notice={notice}
              notNow={notNow} onAllow={request} onNotNow={() => setNotNow(true)} />}
      </ScrollView>
      {!(permission === "ask" && !notNow) && (
        <View style={{ paddingHorizontal: 20, paddingBottom: 16, paddingTop: 4 }}>
          <Button label="Center on me" kind="go" onPress={permission === "ask" ? () => setNotNow(false) : centre} />
        </View>
      )}
    </View>
  );
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** The dot and the ring the phone is sure of. Grey once the position is old. */
function Position({ fix, stale }: { fix: Fix | null; stale: boolean }) {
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
  onAllow: () => void;
  onNotNow: () => void;
}

/** One short thing about where you are, above the main button. */
function LocationWords({ permission, fix, now, notice, notNow, onAllow, onNotNow }: WordsProps) {
  const { colors } = useLook();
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
