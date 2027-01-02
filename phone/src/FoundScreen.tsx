// "I found them": make sure, then the coordinates to read out.

import { useNetworkState } from "expo-network";
import { useEffect } from "react";
import { BackHandler, ScrollView, View } from "react-native";

import { reports, type Session } from "./db";
import { position, say } from "./duty";
import { ago, latLon } from "./geo";
import { STALE_MS } from "./MapParts";
import { flush } from "./sync";
import { Button, T, useLook } from "./theme";
import { useLocation } from "./useLocation";
import { useNow } from "./useNow";
import { useStored } from "./useSearch";

export function FoundScreen({ session, onClose }: { session: Session; onClose: () => void }) {
  const { colors } = useLook();
  const { isConnected } = useNetworkState();
  const { fix } = useLocation();
  const now = useNow();
  useStored();
  const report = reports(session.rescuer).find((r) => r.kind === "found");

  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  if (!report) {
    return (
      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 24 }}>
          <T size={32} strong accessibilityRole="header">You found the missing hiker?</T>
        </ScrollView>
        <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 16 }}>
          <Button label="Yes, I found them" kind="go" onPress={() => {
            say(session.rescuer, "found", fix);
            void flush(true);
          }} />
          <Button label="Not yet, go back" onPress={onClose} />
        </View>
      </View>
    );
  }

  // The place as it was when they said so, if it was a fresh one; else the newest since.
  const said = report.lat !== null && report.fix_at !== null
    ? { lat: report.lat, lon: report.lon!, accuracy: report.accuracy ?? 0, at: report.fix_at } : null;
  const latest = position(session.rescuer, fix);
  const here = said && (report.at - said.at < STALE_MS || !latest || latest.at <= said.at) ? said : latest;
  const old = !!here && here !== said && now - here.at > STALE_MS;
  const staleWhenSaid = here === said && !!said && report.at - said.at >= STALE_MS;
  const sent = report.sent === 1;

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24, gap: 12 }}>
      <View accessibilityLiveRegion="assertive" style={{ gap: 12 }}>
        <T size={32} strong accessibilityRole="header">
          {sent ? "Sent to the leader" : report.sent === 2 ? "Not taken by the service" : "Saved, not sent yet"}
        </T>
        <T size={20}>
          {sent ? "Stay with them."
            : report.sent === 2 ? "Call the leader on the radio and stay with them."
            : isConnected === false || session.failed
              ? "Will send when there's signal. Keep this app open and stay with them."
              : "Sending now. Keep this app open and stay with them."}
        </T>
      </View>
      <View style={{ borderWidth: 3, borderColor: colors.warn, borderRadius: 12, padding: 16 }}>
        <T size={24} strong>If you have signal, call 911 now.</T>
      </View>
      {here ? (
        <>
          <T size={20}>Read these out over the radio.</T>
          <View accessible accessibilityLabel={`Your coordinates: ${latLon([here.lon, here.lat]).join(", ")}`}>
            {latLon([here.lon, here.lat]).map((words) => (
              <T key={words} size={32} strong numberOfLines={1} adjustsFontSizeToFit
                style={{ fontSize: 48, lineHeight: 60 }} maxFontSizeMultiplier={1.2}>{words}</T>
            ))}
          </View>
          <T size={20} color={old || staleWhenSaid ? colors.warn : colors.ink}>
            GPS accurate to {Math.round(here.accuracy)} m.
            {(old || staleWhenSaid) && ` This position is from ${ago(now - here.at)}.`}
          </T>
        </>
      ) : (
        <T size={24} strong color={colors.warn}>No position yet. Stand in the open and it will show here.</T>
      )}
      <Button label="Show the map" onPress={onClose} />
    </ScrollView>
  );
}
