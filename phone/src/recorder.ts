// Records the track with the screen locked: a foreground service with a notification,
// which hands positions to the task below.

import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

import { activeSession, addPoints, changed, type Session } from "./db";
import { flush } from "./sync";

const TASK = "rian-track";
const EVERY_MS = 5000;
export const WORST_ACCURACY_M = 50;
// A position the phone had lying about from long before they joined is not part of the track.
const OLD_MS = 10 * 60_000;

const known = (value: number | null) => (value !== null && value >= 0 ? value : null);

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (error) {
    console.warn("Recording:", error.message);
    return;
  }
  const session = activeSession();
  if (!session) {
    await stopRecording();
    return;
  }
  addPoints(session.rescuer, data.locations
    .filter(({ coords, timestamp }) => (coords.accuracy ?? Infinity) <= WORST_ACCURACY_M
      && timestamp > session.joined_at - OLD_MS)
    .map(({ coords, timestamp }) => ({
      at: Math.round(timestamp), // the GPS's own time
      lat: coords.latitude,
      lon: coords.longitude,
      accuracy: coords.accuracy,
      altitude: coords.altitude,
      speed: known(coords.speed),
      bearing: known(coords.heading),
    })));
  // Not waited for: Android limits how long it will run a task, and the points are safe.
  void flush();
});

let startedHere = false;
/** Has Android taken the recording on in this run of the app? */
export const isRecording = () => startedHere;
function setStarted(started: boolean) {
  if (startedHere === started) return;
  startedHere = started;
  changed();
}

/** Start, or carry on after the app was closed. Android only allows this with the app open. */
export async function startRecording(session: Session): Promise<void> {
  // After a restart the task can still be listed with no service behind it, so the
  // first time in each run it is started whatever the list says.
  if (startedHere && await Location.hasStartedLocationUpdatesAsync(TASK)) return;
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: EVERY_MS,
    distanceInterval: 0,
    foregroundService: {
      notificationTitle: "Rian is recording your track",
      notificationBody: session.name,
      killServiceOnDestroy: false,
    },
  });
  setStarted(true);
}

export async function stopRecording(): Promise<void> {
  setStarted(false);
  if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
}
