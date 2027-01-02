// Leaving a search, and what is said once it is over.

import { useEffect } from "react";
import { BackHandler, View } from "react-native";

import { updateSession, type Session } from "./db";
import { readTeam } from "./duty";
import { foundWords } from "./headline";
import { leave } from "./session";
import { flush, waiting } from "./sync";
import { Button, T, useLook } from "./theme";

interface Props {
  session: Session;
  asking: boolean;
  setAsking: (asking: boolean) => void;
}

const HELD = "Not everything has been sent. It is kept on this phone and goes out when you open Rian with signal.";

export function SearchPanel({ session, asking, setAsking }: Props) {
  const { colors } = useLook();

  useEffect(() => {
    if (!asking) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setAsking(false);
      return true;
    });
    return () => back.remove();
  }, [asking, setAsking]);

  if (session.ended || session.left_at) {
    const { found } = readTeam(session.rescuer);
    return (
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <T size={20} strong>{session.left_at ? "You've left the search." : "The search has ended."}</T>
        {found && <T size={20}>{foundWords(found)}.</T>}
        {waiting(session) && <T color={colors.warn}>{HELD}</T>}
        <Button label="OK" onPress={() => {
          updateSession(session.rescuer, { dismissed: 1 });
          void flush(true);
        }} />
      </View>
    );
  }

  if (!asking) return null;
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
