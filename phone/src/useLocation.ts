// The phone's position while the map is open. Nothing is recorded or sent (that is T-09).

import * as Location from "expo-location";
import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";

export interface Fix {
  lon: number;
  lat: number;
  /** The phone is this sure, in metres. */
  accuracy: number;
  at: number;
}

/** ask: we haven't asked yet. off: location is switched off for the whole phone.
 *  rough: only Android's "approximate" location was allowed, good to a kilometre or two. */
export type Permission = "checking" | "ask" | "granted" | "rough" | "denied" | "off";

export function useLocation() {
  const [permission, setPermission] = useState<Permission>("checking");
  const [fix, setFix] = useState<Fix | null>(null);

  const check = useCallback(async () => {
    const { granted, status, canAskAgain, android } = await Location.getForegroundPermissionsAsync();
    if (granted && android?.accuracy === "coarse") setPermission("rough");
    else if (granted) setPermission((await Location.hasServicesEnabledAsync()) ? "granted" : "off");
    // Android reports "undetermined" until it has been asked, and after "only this time".
    else setPermission(status === "undetermined" && canAskAgain ? "ask" : "denied");
  }, []);

  // Checked again on coming back, for someone who has just been to Settings.
  useEffect(() => {
    void check();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => listener.remove();
  }, [check]);

  const request = useCallback(async () => {
    const { granted } = await Location.requestForegroundPermissionsAsync();
    if (granted) await check();
    else setPermission("denied");
  }, [check]);

  useEffect(() => {
    if (permission !== "granted" && permission !== "rough") return;
    let stopped = false;
    let watch: Location.LocationSubscription | null = null;
    const show = ({ coords, timestamp }: Location.LocationObject) => setFix({
      lon: coords.longitude, lat: coords.latitude, accuracy: coords.accuracy ?? 0, at: timestamp,
    });
    Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0,
        // Works from GPS alone; no Google dialog about network location.
        mayShowUserSettingsDialog: false },
      show,
    ).then((subscription) => {
      if (stopped) subscription.remove();
      else watch = subscription;
    }, (error) => console.warn("Location:", error.message));
    return () => {
      stopped = true;
      watch?.remove();
    };
  }, [permission]);

  const watching = permission === "granted" || permission === "rough";
  return { permission, fix: watching ? fix : null, request };
}
