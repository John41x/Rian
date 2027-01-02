// The three screens and which one shows. There is no navigation library: the phone's
// back button is handled by the screen that is showing.

import { StatusBar } from "expo-status-bar";
import { setBackgroundColorAsync } from "expo-system-ui";
import { useEffect, useState } from "react";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { lastSaved, type TrailInfo } from "./src/storage";
import { MapScreen } from "./src/MapScreen";
import { Saving } from "./src/Saving";
import { LookProvider, useLook } from "./src/theme";
import { TrailList } from "./src/TrailList";

type Screen =
  | { name: "list" }
  | { name: "saving"; trail: TrailInfo }
  | { name: "map"; trail: TrailInfo };

function Screens() {
  const { colors, look } = useLook();
  // A saved trail opens straight away, signal or not.
  const [screen, setScreen] = useState<Screen>(() => {
    const trail = lastSaved();
    return trail ? { name: "map", trail } : { name: "list" };
  });
  const toList = () => setScreen({ name: "list" });

  useEffect(() => { void setBackgroundColorAsync(colors.paper); }, [colors.paper]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }}>
      <StatusBar style={look === "night" ? "light" : "dark"} />
      {screen.name === "list" && (
        <TrailList
          onOpen={(trail) => setScreen({ name: "map", trail })}
          onSave={(trail) => setScreen({ name: "saving", trail })}
        />
      )}
      {screen.name === "saving" && (
        <Saving trail={screen.trail} onBack={toList}
          onOpen={() => setScreen({ name: "map", trail: screen.trail })} />
      )}
      {screen.name === "map" && <MapScreen trail={screen.trail} onBack={toList} />}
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
