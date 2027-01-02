import { useNetworkState } from "expo-network";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { fetchTrails } from "./api";
import { savedTrails, type TrailInfo } from "./storage";
import { Button, T, useLook } from "./theme";

interface Props {
  /** Already in a search: the main button goes back to it. */
  searching: boolean;
  onSearch: () => void;
  onOpen: (trail: TrailInfo) => void;
  onSave: (trail: TrailInfo) => void;
}

export function TrailList({ searching, onSearch, onOpen, onSave }: Props) {
  const { colors } = useLook();
  const { isConnected } = useNetworkState();
  const [saved] = useState(savedTrails);
  const [found, setFound] = useState<TrailInfo[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    fetchTrails().then(setFound, (error) => {
      console.warn("Trail list:", error.message);
      setFailed(true);
    });
  }, []);
  // Asked again when signal comes back.
  useEffect(load, [load, isConnected]);

  const isSaved = (slug: string) => saved.some((trail) => trail.slug === slug);
  const trails: TrailInfo[] = [...saved, ...(found ?? []).filter((trail) => !isSaved(trail.slug))];

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 16, flexGrow: 1 }}>
      <Button label={searching ? "Open your search" : "Join a search"} kind="go" onPress={onSearch}
        style={{ marginBottom: 24 }} />
      <T size={24} strong accessibilityRole="header">Choose a trail</T>
      <T color={colors.muted} style={{ marginTop: 8, marginBottom: 16 }}>
        Save it while you have signal. It then works without.
      </T>
      {trails.map((trail) => (
        <Pressable
          key={trail.slug}
          accessibilityRole="button"
          accessibilityLabel={`${trail.name}, ${trail.area}. ${isSaved(trail.slug) ? "Saved. Open" : "Save to phone"}`}
          android_ripple={{ color: colors.line }}
          onPress={() => (isSaved(trail.slug) ? onOpen(trail) : onSave(trail))}
          style={{ minHeight: 88, paddingVertical: 16, borderTopWidth: 1, borderBottomWidth: 1,
            borderColor: colors.line, justifyContent: "center" }}
        >
          <T size={24} strong>{trail.name}</T>
          <T color={colors.muted}>{trail.area}</T>
          <T size={15} strong color={colors.trail}>{isSaved(trail.slug) ? "Saved on this phone" : "Not saved yet"}</T>
        </Pressable>
      ))}
      {found === null && !failed && <T accessibilityLiveRegion="polite">Looking for trails…</T>}
      {failed && (
        <View accessibilityLiveRegion="polite" style={{ gap: 12, marginTop: 16 }}>
          <T strong color={colors.warn}>
            {isConnected !== false ? "Couldn't reach the service."
              : saved.length ? "No signal. Saved trails still open." : "No signal. Connect once to save a trail."}
          </T>
          <Button label="Try again" kind="go" onPress={load} />
        </View>
      )}
      <View style={{ flex: 1 }} />
      <T size={13} color={colors.muted} style={{ marginTop: 24 }}>For practice searches only.</T>
    </ScrollView>
  );
}
