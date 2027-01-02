// The search's part of the map screen: how the track is doing, and leaving.

import { useNetworkState } from "expo-network";
import { useEffect } from "react";
import { BackHandler, View } from "react-native";

import { updateSession, type Session } from "./db";
import { leave } from "./session";
import { flush, waiting } from "./sync";
import { Button, T, useLook } from "./theme";
import type { Permission } from "./useLocation";
import { trackStatus } from "./useSearch";

interface Props {
  session: Session;
  permission: Permission;
  now: number;
  asking: boolean;
  setAsking: (asking: boolean) => void;
}

const HELD = "Not everything has been sent. It is kept on this phone and goes out when you open Rian with signal.";

export function SearchPanel({ session, permission, now, asking, setAsking }: Props) {
  const { colors } = useLook();
  const { isConnected } = useNetworkState();

  useEffect(() => {
    if (!asking) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setAsking(false);
      return true;
    });
    return () => back.remove();
  }, [asking, setAsking]);

  if (session.ended || session.left_at) {
    return (
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <T size={20} strong>{session.left_at ? "You've left the search." : "The search has ended."}</T>
        {waiting(session) && <T color={colors.warn}>{HELD}</T>}
        <Button label="OK" onPress={() => {
          updateSession(session.rescuer, { dismissed: 1 });
          void flush(true);
        }} />
      </View>
    );
  }

  if (asking) {
    return (
      <View style={{ gap: 8 }}>
        <T size={20} strong accessibilityLiveRegion="polite">Leave this search? Your track stops recording.</T>
        <Button label="Leave search" kind="go" onPress={() => {
          setAsking(false);
          void leave();
        }} />
        <Button label="Stay" onPress={() => setAsking(false)} />
      </View>
    );
  }

  const status = trackStatus(session, permission, isConnected !== false, now);
  return (
    <T size={17} strong accessibilityLiveRegion="polite" color={status.warn ? colors.warn : colors.ink}>
      {status.text}
    </T>
  );
}
