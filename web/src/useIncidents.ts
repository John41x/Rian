// The signed-in person's view of one trail's log, kept current while the tab is visible.

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, store, type Incident, type User } from "./store";

const EVERY_MS = 15000;

export function useIncidents(user: User | null, trail: string | undefined, onExpired: () => void) {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [updated, setUpdated] = useState<number | null>(null); // last good load
  const [failed, setFailed] = useState<number | null>(null); // last bad one, if newer
  // Only the latest request may write: not a slow one, nor one from before signing out.
  const latest = useRef(0);
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });

  const refresh = useCallback(async () => {
    if (!user || !trail) return;
    const request = ++latest.current;
    try {
      const list = await store.listIncidents(trail);
      if (request !== latest.current) return;
      setIncidents(list);
      setUpdated(Date.now());
      setFailed(null);
    } catch (error) {
      if (request !== latest.current) return;
      if (error instanceof ApiError && error.status === 401) expired.current();
      else setFailed(Date.now());
    }
  }, [user, trail]);

  useEffect(() => {
    const whenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refresh();
    const timer = setInterval(whenVisible, EVERY_MS);
    document.addEventListener("visibilitychange", whenVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", whenVisible);
    };
  }, [refresh]);

  const clear = useCallback(() => {
    latest.current++;
    setIncidents([]);
    setUpdated(null);
    setFailed(null);
  }, []);

  return { incidents, updated, failed: failed !== null, refresh, clear, setIncidents };
}
