import { useCallback, useEffect, useState } from "react";
import { BackHandler, ScrollView, View } from "react-native";

import { saveTrail } from "./download";
import type { TrailInfo } from "./storage";
import { Button, T, useLook } from "./theme";

interface Props {
  trail: TrailInfo;
  onBack: () => void;
  onOpen: () => void;
  /** In a search, which goes on being recorded meanwhile. */
  recording: boolean;
  onFound?: () => void;
}

export function Saving({ trail, onBack, onOpen, recording, onFound }: Props) {
  const { colors } = useLook();
  const [percent, setPercent] = useState(0);
  const [state, setState] = useState<"saving" | "failed" | "ready">("saving");

  const save = useCallback(() => {
    setState("saving");
    saveTrail(trail, setPercent).then(() => setState("ready"), (error) => {
      console.warn("Saving:", error.message);
      setState("failed");
    });
  }, [trail]);
  useEffect(save, [save]);

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => back.remove();
  }, [onBack]);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16 }}>
        <Button label="Back" kind="link" onPress={onBack} style={{ alignSelf: "flex-start", paddingLeft: 0, alignItems: "flex-start" }} />
        <T size={32} strong accessibilityRole="header" style={{ marginTop: 8, marginBottom: 24 }}>{trail.name}</T>
        <View accessibilityLiveRegion="polite">
          <T size={24} strong color={state === "failed" ? colors.warn : colors.ink}>
            {state === "saving" && `Saving the map, ${percent}%`}
            {state === "failed" && `Saving stopped at ${percent}%`}
            {state === "ready" && "Ready without signal"}
          </T>
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: percent }}
          accessibilityLabel="Saving the map"
          style={{ height: 12, borderRadius: 6, backgroundColor: colors.line, marginVertical: 16, overflow: "hidden" }}
        >
          <View style={{ height: 12, width: `${percent}%`, backgroundColor: colors.trail }} />
        </View>
        <T>
          {state === "saving" && "Keep the app open."}
          {state === "failed" && "Check your signal. What has been saved is kept."}
          {state === "ready" && "The map, trails and your position now work with no signal."}
        </T>
        {recording && <T style={{ marginTop: 12 }}>Your track is already being recorded.</T>}
      </ScrollView>
      <View style={{ flex: 1 }} />
      <View style={{ padding: 20 }}>
        {state === "failed" && <Button label="Try again" kind="go" onPress={save} />}
        {state === "ready" && <Button label="Open the map" kind="go" onPress={onOpen} />}
        {onFound && <Button label="I found them" onPress={onFound} style={{ marginTop: 24 }} />}
      </View>
    </View>
  );
}
