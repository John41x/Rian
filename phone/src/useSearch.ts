// The search as the screens see it, and keeping its recording and sending going while
// the app is open.

import * as Location from "expo-location";
import { useNetworkState } from "expo-network";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { activeSession, lastPoint, shownSession, subscribe, track, type Session } from "./db";
import { ago } from "./geo";
import { startRecording, stopRecording } from "./recorder";
import { flush } from "./sync";
import type { Permission } from "./useLocation";
import { walked } from "./walked";

const TURN_MS = 15_000;

let version = 0;
subscribe(() => version++);
/** Reads again whenever something about a search is written. */
export const useStored = () => useSyncExternalStore(subscribe, () => version);

let startFailed = false;

/** While a search is on: recording runs, and what's waiting is sent. */
export function useRecording(enabled: boolean) {
  const { isConnected } = useNetworkState();
  useStored();
  const rescuer = activeSession()?.rescuer;

  const ensure = useCallback(async () => {
    const session = activeSession();
    if (!enabled || AppState.currentState !== "active") return;
    try {
      const { granted, android } = await Location.getForegroundPermissionsAsync();
      if (session && granted && android?.accuracy !== "coarse" && await Location.hasServicesEnabledAsync()) {
        await startRecording(session);
      } else {
        await stopRecording();
      }
      startFailed = false;
    } catch (error) {
      console.warn("Recording:", (error as Error).message);
      startFailed = true;
    }
  }, [enabled]);

  // On opening, on coming back from Settings, and every turn in case Location was just switched on.
  useEffect(() => {
    const turn = () => {
      void ensure();
      void flush();
    };
    turn();
    const timer = setInterval(turn, TURN_MS);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") turn();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [ensure, rescuer]);

  useEffect(() => {
    if (isConnected) void flush(true);
  }, [isConnected]);
}

export interface Status {
  text: string;
  warn: boolean;
}

/** One true line about the track: "sent" is said only after the service has confirmed it. */
export function trackStatus(session: Session, permission: Permission, connected: boolean, now: number): Status {
  const off = { denied: "Location is off for Rian.", ask: "Location is off for Rian.",
    off: "Location is turned off on this phone.", rough: "Rian needs precise location." } as const;
  if (permission === "denied" || permission === "ask" || permission === "off" || permission === "rough") {
    return { text: `Not recording. ${off[permission]}`, warn: true };
  }
  if (startFailed) return { text: "Not recording. Close Rian and open it again.", warn: true };
  const sent = session.last_sent === null ? null : ago(now - session.last_sent);
  const lastSent = sent ? `Last sent ${sent}.` : "Nothing sent yet.";
  if (session.failed || !connected) {
    const why = connected ? "Can't reach the service." : "No signal.";
    return { text: `${why} Your track is being saved. ${lastSent}`, warn: true };
  }
  const point = lastPoint(session.rescuer)?.at ?? null;
  if (point === null || now - point > 45_000) {
    return { text: `Waiting for a good GPS fix. ${lastSent}`, warn: true };
  }
  return { text: sent ? `Recording. Sent ${sent}.` : "Recording. Sending now…", warn: false };
}

/** The search this map shows, if it is for this trail, and the track walked in it. */
export function useSearch(slug: string) {
  const stored = useStored();
  const shown = shownSession();
  const session = shown?.slug === slug ? shown : null;
  const [lines, setLines] = useState<[number, number][][]>([]);
  const recording = !!session && !session.left_at && !session.ended;
  useEffect(() => {
    // A line needs two points.
    setLines(recording ? walked(track(session.rescuer)).filter((line) => line.length > 1) : []);
  }, [stored, recording, session?.rescuer]);
  return { session, recording, lines };
}
