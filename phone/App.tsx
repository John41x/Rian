// The screens and which one shows. There is no navigation library: the phone's back
// button is handled by the screen that is showing.

import * as Location from "expo-location";
import { StatusBar } from "expo-status-bar";
import { setBackgroundColorAsync } from "expo-system-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { activeSession, reports, shownSession, type Session } from "./src/db";
import { readDuty } from "./src/duty";
import { FoundScreen } from "./src/FoundScreen";
import { CodeStep, LocationStep, NameStep } from "./src/Join";
import { MapScreen } from "./src/MapScreen";
import { isRecording } from "./src/recorder";
import { Saving } from "./src/Saving";
import { askToNotify } from "./src/session";
import { readSaved, type TrailInfo } from "./src/storage";
import { LookProvider, useLook } from "./src/theme";
import { TrailList } from "./src/TrailList";
import { useRecording, useStored } from "./src/useSearch";

type Screen =
  | { name: "list" }
  | { name: "saving"; trail: TrailInfo }
  | { name: "map"; trail: TrailInfo }
  | { name: "code" }
  | { name: "name" }
  | { name: "location"; trail: TrailInfo };

const trailOf = ({ slug, name, area }: Session): TrailInfo => ({ slug, name, area });
/** The map if it is on the phone, otherwise saving it first. */
const open = (trail: TrailInfo): Screen => ({ name: readSaved(trail.slug) ? "map" : "saving", trail });

function Screens() {
  const { colors, look } = useLook();
  // A search opens straight away, signal or not. Otherwise the way in is the first screen.
  const [screen, setScreen] = useState<Screen>(() => {
    const session = shownSession();
    return session ? open(trailOf(session)) : { name: "list" };
  });
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [refused, setRefused] = useState(false);
  useStored();
  const session = activeSession();
  const shown = shownSession();
  // "I found them": asking, then the coordinates. Back there on opening, after a find.
  const [finding, setFinding] = useState(
    () => !!session && reports(session.rescuer).some((r) => r.kind === "found"));
  // A new area brings its map up, whatever was showing.
  const areaId = session ? readDuty(session.rescuer).area?.id : undefined;
  const openedFor = useRef(areaId);
  useEffect(() => {
    if (!session || !areaId || areaId === openedFor.current) return;
    openedFor.current = areaId;
    if (screen.name === "location" || screen.name === "saving") return;
    if (screen.name !== "map" || screen.trail.slug !== session.slug) setScreen(open(trailOf(session)));
  }, [areaId]);
  // Not while the join flow is still asking for permissions.
  useRecording(screen.name !== "location");

  const toList = useCallback(() => setScreen({ name: "list" }), []);
  const found = useCallback(() => setFinding(true), []);
  const unfound = useCallback(() => setFinding(false), []);
  const toCode = useCallback(() => setScreen({ name: "code" }), []);

  const joined = async (trail: TrailInfo) => {
    setCode("");
    const { granted, android } = await Location.getForegroundPermissionsAsync();
    if (!granted || android?.accuracy === "coarse") return setScreen({ name: "location", trail });
    await askToNotify();
    setScreen(open(trail));
  };

  useEffect(() => { void setBackgroundColorAsync(colors.paper); }, [colors.paper]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style={look === "night" ? "light" : "dark"} />
      {finding && shown ? <FoundScreen session={shown} onClose={unfound} /> : (
        <>
        {screen.name === "list" && (
          <TrailList
            searching={!!session}
            onSearch={() => (session ? setScreen(open(trailOf(session))) : toCode())}
            onOpen={(trail) => setScreen({ name: "map", trail })}
            onSave={(trail) => setScreen({ name: "saving", trail })}
          />
        )}
        {screen.name === "code" && (
          <CodeStep code={code} refused={refused} onBack={toList}
            setCode={(next) => { setCode(next); setRefused(false); }}
            onNext={() => setScreen({ name: "name" })} />
        )}
        {screen.name === "name" && (
          <NameStep code={code} name={name} setName={setName} onBack={toCode}
            onRefused={() => { setRefused(true); toCode(); }}
            onJoined={(trail) => void joined(trail)} />
        )}
        {screen.name === "location" && <LocationStep onDone={() => setScreen(open(screen.trail))} />}
        {screen.name === "saving" && (
          <Saving trail={screen.trail} recording={session?.slug === screen.trail.slug && isRecording()}
            onFound={session?.slug === screen.trail.slug ? found : undefined}
            onBack={session?.slug === screen.trail.slug ? () => setScreen({ name: "map", trail: screen.trail }) : toList}
            onOpen={() => setScreen({ name: "map", trail: screen.trail })} />
        )}
        {screen.name === "map" && (
          <MapScreen key={screen.trail.slug} trail={screen.trail} onBack={toList} onFound={found}
            onSave={() => setScreen({ name: "saving", trail: screen.trail })} />
        )}
        </>
      )}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <LookProvider>
        <Screens />
      </LookProvider>
    </SafeAreaProvider>
  );
}
