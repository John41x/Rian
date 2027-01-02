import {
  Camera, GeoJSONSource, Images, Layer, Map, type CameraRef, type MapRef, type PressEventWithFeatures,
} from "@maplibre/maplibre-react-native";
import { useNetworkState } from "expo-network";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler, ScrollView, useWindowDimensions, View, type NativeSyntheticEvent,
} from "react-native";

import { updatePack } from "./api";
import { extraMegabytes, MIN_CAMERA_ZOOM, saveTrail } from "./download";
import { position } from "./duty";
import { ago, metresToLine } from "./geo";
import { headline } from "./headline";
import { Credits, EMPTY, LocationWords, Position, STALE_MS } from "./MapParts";
import { byZoom, mapStyle } from "./mapStyle";
import { CantGo, FoundAction, MainAction } from "./SearchActions";
import { AreaLayer, TeamLayers } from "./SearchLayers";
import { SearchPanel } from "./SearchPanel";
import { reportStatus, SearchWords } from "./SearchWords";
import { SectionPanel } from "./SectionPanel";
import { readBase, readPack, readSaved, sameBox, writeSaved, type LngLat, type Pack, type SectionProperties,
  type TrailInfo } from "./storage";
import { Button, T, useLook } from "./theme";
import { useDuty } from "./useDuty";
import { useFraming } from "./useFraming";
import { useLocation } from "./useLocation";
import { useNow } from "./useNow";
import { trackStatus, useSearch } from "./useSearch";

// A bigger map costing more than this is fetched only when asked for.
const ASK_OVER_MB = 3;

interface Props {
  trail: TrailInfo;
  onBack: () => void;
  /** Fetch the whole map, when what was saved can't be read. */
  onSave: () => void;
  /** "I found them", or its coordinates again. */
  onFound: () => void;
}

export function MapScreen({ trail, onBack, onSave, onFound }: Props) {
  const { look, colors, toggle, setPlace } = useLook();
  const { fontScale, height } = useWindowDimensions();
  const { isConnected } = useNetworkState();
  const [pack, setPack] = useState<Pack | null>(() => readPack(trail.slug));
  const [base, setBase] = useState(() => readBase(trail.slug));
  // The megabytes still to fetch for a bigger map, and how far that has got.
  const [more, setMore] = useState<{ size: number; percent: number | null } | null>(null);
  const { session, recording, lines } = useSearch(trail.slug);
  const view = useDuty(session);
  const [ready, setReady] = useState(false);
  const [mapHeight, setMapHeight] = useState(0);
  const [asking, setAsking] = useState(false);
  const [selected, setSelected] = useState<GeoJSON.Feature<GeoJSON.LineString, SectionProperties> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const camera = useRef<CameraRef>(null);
  const map = useRef<MapRef>(null);
  const { permission, fix, request } = useLocation();
  const [notNow, setNotNow] = useState(false);
  // So that "Undo" goes when it can no longer be done.
  const now = useNow(Math.max(0, ...(view?.said.map((r) => r.hold_until) ?? [])));

  useEffect(() => {
    if (pack) setPlace({ lat: pack.lat, lon: pack.lon });
  }, [pack, setPlace]);

  // The base map and terrain too, when the trail's box has grown. The old map stays until then.
  const saveRest = useCallback((size: number) => {
    setMore({ size, percent: 0 });
    saveTrail(trail, (percent) => setMore({ size, percent })).then(() => {
      setBase(readBase(trail.slug));
      setPack(readPack(trail.slug));
      setMore(null);
    }, (error) => {
      console.warn("Saving:", error.message);
      setMore({ size, percent: null });
    });
  }, [trail]);

  // With signal, quietly bring the trail's data up to date.
  useEffect(() => {
    if (!isConnected) return;
    updatePack(trail.slug).then((latest) => {
      const covered = readSaved(trail.slug)?.bbox ?? readPack(trail.slug)?.bbox;
      if (!covered || sameBox(covered, latest.bbox)) {
        writeSaved(trail, latest.bbox);
        setPack((held) => (held?.version === latest.version ? held : latest));
        return;
      }
      const size = extraMegabytes(covered, latest.bbox);
      if (size > ASK_OVER_MB) setMore({ size, percent: null });
      else saveRest(size);
    }, (error) => console.warn("Update:", error.message));
  }, [isConnected, trail, saveRest]);

  // Back closes the section first, then goes to the list.
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selected) setSelected(null);
      else if (recording) return false; // leaves the app; recording carries on
      else onBack();
      return true;
    });
    return () => back.remove();
  }, [selected, recording, onBack]);

  const area = recording ? view?.duty.area ?? null : null;
  const found = recording ? view?.team.found ?? null : null;
  const place = found && found.lat !== null && found.lon !== null ? [found.lon, found.lat] : null;
  const open = view?.phase !== "waiting" ? area : null;
  useFraming({
    camera, box: pack?.bbox, height: ready ? mapHeight : 0, you: session && position(session.rescuer, fix),
    // An area to go to comes before where someone was found.
    target: open ? open.id : place ? `found:${place}` : "",
    shape: open ? open.geometry : place ? { type: "LineString", coordinates: [place] } : null,
  });

  const style = useMemo(() => base && pack && mapStyle(base, pack, look, fontScale), [base, pack, look, fontScale]);

  const online = isConnected !== false && !session?.failed;
  const searching = recording && view ? view : null;
  // At the larger font sizes "I can't go" scrolls with the words, to leave them room.
  const roomy = fontScale <= 1.3;
  const title = searching ? headline(searching, fix, now) : null;
  const status = searching
    ? reportStatus(searching, online, now) ?? trackStatus(session!, permission, isConnected !== false, now) : null;
  const statusLine = status && (
    <T size={15} strong accessibilityLiveRegion="polite" color={status.warn ? colors.warn : colors.ink}>{status.text}</T>
  );
  const links = (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Button label={look === "day" ? "Night" : "Day"} kind="link" onPress={toggle}
        hint={`Switches to the ${look === "day" ? "night" : "day"} look`} />
      <Button label="Trails" kind="link" onPress={onBack} hint="Back to the list of trails" />
      {searching && <Button label="Leave search" kind="link" onPress={() => { setSelected(null); setAsking(true); }} />}
    </View>
  );

  if (!pack || !style) {
    return (
      <View style={{ flex: 1, padding: 20, gap: 16, justifyContent: "center" }}>
        <T>This trail's saved map couldn't be read. Save it again while you have signal.</T>
        {session && <SearchPanel session={session} asking={asking} setAsking={setAsking} />}
        {recording && view && !asking && (
          <>
            <T size={24} strong>{headline(view, fix, now).title}</T>
            <SearchWords view={view} fix={fix} now={now} online={online} />
            <MainAction view={view} fix={fix} onFound={onFound} />
            <CantGo view={view} fix={fix} />
            <FoundAction view={view} onFound={onFound} />
          </>
        )}
        <Button label="Save the map" kind={recording ? "plain" : "go"} onPress={onSave} />
        <Button label="Back to trails" onPress={onBack} />
        {recording && !asking && <Button label="Leave search" onPress={() => setAsking(true)} />}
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
      {title ? (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 20, paddingVertical: 8, gap: 2 }}>
          <T size={24} strong accessibilityRole="header" maxFontSizeMultiplier={1.6}>{title.title}</T>
          {title.sub && <T size={20} maxFontSizeMultiplier={1.6}>{title.sub}</T>}
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 20, paddingRight: 8, paddingVertical: 4 }}>
          <T size={24} strong accessibilityRole="header" style={{ flex: 1 }}>{pack.name}</T>
          {links}
        </View>
      )}
      {/* In a search the status line says it, so that it is said once. */}
      {!searching && isConnected === false && saved && (
        <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
          <T size={15}>
            <T size={15} strong color={colors.warn}>No signal. </T>
            Using the map saved {ago(now - saved.savedAt)}.
          </T>
        </View>
      )}

      {/* At least a third of the screen at the usual font size. */}
      <View style={{ flex: 1, minHeight: roomy ? height / 3 : 140 }}
        onLayout={(event) => setMapHeight(Math.round(event.nativeEvent.layout.height))}>
        <Map
          ref={map}
          style={{ flex: 1, backgroundColor: colors.paper }}
          mapStyle={style}
          logo={false}
          touchRotate={false}
          touchPitch={false}
          attribution={false} // MapLibre's own button is too small; ours is below
          onPress={() => setSelected(null)}
          onDidFinishLoadingMap={() => setReady(true)}
        >
          <Camera ref={camera} minZoom={MIN_CAMERA_ZOOM} maxZoom={17} maxBounds={pack.bbox}
            initialViewState={{ bounds: [west, south, east, north] }} />
          <Images images={{ peak: require("../assets/peak.png") }} />
          {/* Only for taps: the trails themselves are part of the style. Not quite
              transparent, because MapLibre Native can't tap what it doesn't draw. */}
          <GeoJSONSource id="taps" data={pack.sections} onPress={press} hitbox={{ top: 24, bottom: 24, left: 24, right: 24 }}>
            <Layer id="taps" type="line" paint={{ "line-width": 16, "line-opacity": 0.01 }} />
          </GeoJSONSource>
          <AreaLayer area={open} />
          <GeoJSONSource id="selected" data={selected ?? EMPTY}>
            <Layer id="selected-edge" type="line" layout={{ "line-cap": "round" }}
              paint={{ "line-color": colors.paper, "line-width": byZoom(10) }} />
            <Layer id="selected" type="line" layout={{ "line-cap": "round" }}
              paint={{ "line-color": colors.focus, "line-width": byZoom(6) }} />
          </GeoJSONSource>
          {lines.length > 0 && (
            <GeoJSONSource id="track" data={{ type: "MultiLineString", coordinates: lines }}>
              <Layer id="track" type="line" layout={{ "line-cap": "round", "line-join": "round" }}
                paint={{ "line-color": colors.focus, "line-width": 4, "line-opacity": 0.8 }} />
            </GeoJSONSource>
          )}
          {searching && <TeamLayers team={searching.team} now={now} />}
          <Position fix={fix} stale={!!fix && now - fix.at > STALE_MS} />
        </Map>
        <Credits onPress={() => void map.current?.showAttribution()} />
        {searching && (
          <Button label="Center on me" onPress={centre}
            style={{ position: "absolute", left: 8, bottom: 8, minHeight: 48, backgroundColor: colors.paper }} />
        )}
      </View>

      <ScrollView
        style={{ flexGrow: 0, flexShrink: 1, maxHeight: "55%", borderTopWidth: 1, borderColor: colors.line }}
        contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 12, gap: 8 }}
      >
        {more && (
          <View style={{ gap: 8 }}>
            <T size={15}>
              {more.percent === null ? `This trail's map got bigger. Save the rest (about ${Math.ceil(more.size)} MB).`
                : `Saving the rest of the map, ${more.percent}%`}
            </T>
            {more.percent === null && <Button label="Save the rest" onPress={() => saveRest(more.size)} />}
          </View>
        )}
        {selected && <SectionPanel section={selected.properties} onClose={() => setSelected(null)} />}
        {/* In the scrolling part, which has room for "Leave this search?" at any font size. */}
        {session && <SearchPanel session={session} asking={asking} setAsking={setAsking} />}
        {searching && !selected && !asking && <SearchWords view={searching} fix={fix} now={now} online={online} />}
        {!selected && !asking && (
          <LocationWords permission={permission} fix={fix} now={now} notice={notice} searching={!!session}
            notNow={notNow} onAllow={request} onNotNow={() => setNotNow(true)} />
        )}
        {searching && !asking && (
          <>
            {statusLine}
            {!roomy && <CantGo view={searching} fix={fix} />}
            {links}
          </>
        )}
      </ScrollView>
      {searching ? (
        <View style={{ paddingHorizontal: 20, paddingBottom: 12, paddingTop: 8, gap: 8 }}>
          {/* Only "I found them" stays while asking about leaving: the question has its own buttons. */}
          {!asking && <MainAction view={searching} fix={fix} onFound={onFound} />}
          {!asking && roomy && <CantGo view={searching} fix={fix} />}
          <FoundAction view={searching} onFound={onFound} />
        </View>
      ) : !(permission === "ask" && !notNow && !session) && !asking && (
        <View style={{ paddingHorizontal: 20, paddingBottom: 16, paddingTop: 4 }}>
          <Button label="Center on me" kind="go" onPress={permission === "ask" ? () => setNotNow(false) : centre} />
        </View>
      )}
    </View>
  );
}
