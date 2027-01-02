// Joining a search: the code, a name, then leave to use the location.

import * as Location from "expo-location";
import { useNetworkState } from "expo-network";
import { useEffect, useState, type ReactNode } from "react";
import { BackHandler, KeyboardAvoidingView, Linking, Pressable, ScrollView, TextInput, View }
  from "react-native";

import { askToNotify, CODE_KEYS, CODE_LENGTH, join } from "./session";
import type { TrailInfo } from "./storage";
import { Button, T, useLook } from "./theme";

const NO_SIGNAL = "No signal. Joining needs signal.";
const WRONG_CODE = "No search has that code. Check with the leader.";

/** A title, what's under it, and the main buttons at the bottom. */
function Step({ title, onBack, actions, children }:
  { title: string; onBack?: () => void; actions: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!onBack) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => back.remove();
  }, [onBack]);
  return (
    // Keeps the button above the keyboard.
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12 }}>
        {onBack && <Button label="Back" kind="link" onPress={onBack}
          style={{ alignSelf: "flex-start", paddingLeft: 0, alignItems: "flex-start" }} />}
        <T size={32} strong accessibilityRole="header" style={{ marginVertical: 12 }}>{title}</T>
        {children}
      </ScrollView>
      <View style={{ flex: 1 }} />
      <View style={{ paddingHorizontal: 20, paddingVertical: 12, gap: 8 }}>{actions}</View>
    </KeyboardAvoidingView>
  );
}

const Problem = ({ text }: { text: string }) => {
  const { colors } = useLook();
  return <T accessibilityLiveRegion="assertive" strong color={colors.warn} style={{ minHeight: 24, marginVertical: 8 }}>{text}</T>;
};

interface CodeProps {
  code: string;
  setCode: (code: string) => void;
  /** Why the service turned the last try down. */
  refused: boolean;
  onBack: () => void;
  onNext: () => void;
}

export function CodeStep({ code, setCode, refused, onBack, onNext }: CodeProps) {
  const { colors } = useLook();
  const { isConnected } = useNetworkState();
  const [short, setShort] = useState(false);
  const type = (next: string) => {
    setShort(false);
    setCode(next.slice(0, CODE_LENGTH));
  };
  const problem = short ? "The code has six characters."
    : isConnected === false ? NO_SIGNAL : refused ? WRONG_CODE : "";
  return (
    <Step title="Enter the code" onBack={onBack} actions={
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button label="Delete" onPress={() => type(code.slice(0, -1))} style={{ flex: 1, minHeight: 64 }} />
        <Button label="Next" kind="go" onPress={() => (code.length < CODE_LENGTH ? setShort(true) : onNext())} style={{ flex: 2 }} />
      </View>
    }>
      <View accessible accessibilityLabel={code ? `Code so far: ${code.split("").join(" ")}` : "No code yet"}
        style={{ flexDirection: "row", gap: 6 }}>
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <View key={i} style={{ flex: 1, minHeight: 56, borderWidth: i === code.length ? 3 : 1, borderRadius: 8,
            borderColor: i === code.length ? colors.focus : colors.muted, alignItems: "center", justifyContent: "center" }}>
            <T size={32} strong maxFontSizeMultiplier={1.2}>{code[i] ?? ""}</T>
          </View>
        ))}
      </View>
      <Problem text={problem} />
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {CODE_KEYS.map((key) => (
          <View key={key} style={{ width: "20%", padding: 4 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={key} android_ripple={{ color: colors.line }}
              onPress={() => type(code + key)}
              style={{ minHeight: 56, borderWidth: 1, borderRadius: 12, borderColor: colors.muted,
                alignItems: "center", justifyContent: "center" }}>
              <T size={24} strong maxFontSizeMultiplier={1.4}>{key}</T>
            </Pressable>
          </View>
        ))}
      </View>
    </Step>
  );
}

interface NameProps {
  code: string;
  name: string;
  setName: (name: string) => void;
  onBack: () => void;
  onRefused: () => void;
  onJoined: (trail: TrailInfo) => void;
}

const PROBLEMS = {
  signal: `${NO_SIGNAL} Your code and name are kept.`,
  service: "Couldn't reach the service. Your code and name are kept. Try again.",
};

export function NameStep({ code, name, setName, onBack, onRefused, onJoined }: NameProps) {
  const { colors } = useLook();
  const { isConnected } = useNetworkState();
  const [problem, setProblem] = useState("");
  const [joining, setJoining] = useState(false);

  const next = async () => {
    if (joining) return;
    if (!name.trim()) return setProblem("Enter your name so the leader knows who you are.");
    setProblem("");
    setJoining(true);
    const joined = await join(code, name.trim(), isConnected !== false);
    setJoining(false);
    if ("trail" in joined) onJoined(joined.trail);
    else if (joined.problem === "code") onRefused();
    else setProblem(PROBLEMS[joined.problem]);
  };

  return (
    <Step title="Your name" onBack={onBack}
      actions={<Button label={joining ? "Joining…" : "Next"} kind="go" onPress={() => void next()} />}>
      <TextInput
        accessibilityLabel="Your name"
        autoComplete="name"
        autoCapitalize="words"
        autoFocus
        maxLength={40}
        value={name}
        onChangeText={(text) => { setName(text); setProblem(""); }}
        onSubmitEditing={() => void next()}
        style={{ minHeight: 64, borderWidth: 1, borderRadius: 12, borderColor: colors.muted, paddingHorizontal: 16,
          fontFamily: "Inter", fontSize: 24, color: colors.ink }}
      />
      <Problem text={problem || (isConnected === false ? NO_SIGNAL : "")} />
    </Step>
  );
}

/** Asks for location, then for the notification. onDone runs whatever the answers are. */
export function LocationStep({ onDone }: { onDone: () => void }) {
  const [refused, setRefused] = useState(false);
  const allow = async () => {
    const { granted, android } = await Location.requestForegroundPermissionsAsync();
    if (!granted || android?.accuracy === "coarse") return setRefused(true);
    await askToNotify();
    onDone();
  };
  if (refused) {
    return (
      <Step title="Location is off" actions={
        <>
          <Button label="Open Settings" kind="go" onPress={() => void Linking.openSettings()} />
          <Button label="Continue without recording" onPress={onDone} />
        </>
      }>
        <T size={20}>
          Your track can't be recorded. In Settings, open Permissions, then Location, and allow precise location for Rian.
        </T>
      </Step>
    );
  }
  return (
    <Step title="Share your location" actions={<Button label="Allow location" kind="go" onPress={() => void allow()} />}>
      <T size={20}>
        Rian uses your location to show where you are and to record the ground you have searched. It keeps
        recording with the screen locked until you leave the search.
      </T>
    </Step>
  );
}
