// Sends what has been recorded. A point counts as sent only once the service says so.
// With the screen locked, timers don't run, so each new position is what calls this.

import { post } from "./api";
import { activeSession, allSessions, forget, markSent, readToken, unsentCount, unsentPoints, updateSession,
  type Point, type Session } from "./db";
import { stopRecording } from "./recorder";

const EVERY_MS = 15_000;
const LONGEST_WAIT_MS = 60_000;
const BATCH = 500;

let running: Promise<void> | null = null;
let failures = 0;
let nextAt = 0;

/** now: don't wait for the next turn, because signal is back or someone is leaving. */
export function flush(now = false): Promise<void> {
  if (running) return now ? running.then(() => flush(true)) : running;
  if (!now && Date.now() < nextAt) return Promise.resolve();
  running = sendAll()
    .then((reached) => {
      failures = reached ? 0 : failures + 1;
      // A second early, so a 15 s timer doesn't just miss its turn.
      nextAt = Date.now() - 1000
        + (reached ? EVERY_MS : Math.min(EVERY_MS * 2 ** (failures - 1), LONGEST_WAIT_MS));
    })
    .catch((error) => console.warn("Sending:", error.message))
    .finally(() => { running = null; });
  return running;
}

async function sendAll(): Promise<boolean> {
  let reached = true;
  for (const session of allSessions()) {
    if (!(await send(session))) reached = false;
  }
  return reached;
}

const wire = (p: Point) => ({
  recorded_at: new Date(p.at).toISOString(), lat: p.lat, lon: p.lon, accuracy_m: p.accuracy,
  altitude_m: p.altitude, speed_ms: p.speed, bearing: p.bearing,
});

/** False when the service couldn't be reached. */
async function send(session: Session): Promise<boolean> {
  const { rescuer } = session;
  const token = readToken(rescuer);
  if (!token || session.refused) return finish(rescuer);
  // While recording, an empty batch still asks whether the search is over.
  let ask = activeSession()?.rescuer === rescuer;
  while (ask || unsentCount(rescuer) > 0) {
    const points = unsentPoints(rescuer, BATCH);
    const reply = await post<{ search_ended: boolean }>("/api/v1/track", { points: points.map(wire) }, token);
    if (reply.status === 401) {
      updateSession(rescuer, { ended: 1, refused: 1 });
      await stopRecording();
      return true;
    }
    if (!reply.data) {
      updateSession(rescuer, { failed: 1 });
      return false;
    }
    markSent(rescuer, points);
    updateSession(rescuer, { failed: 0, last_sent: Date.now() });
    if (reply.data.search_ended) {
      updateSession(rescuer, { ended: 1 });
      if (!activeSession()) await stopRecording();
    }
    ask = false;
  }
  const current = allSessions().find((s) => s.rescuer === rescuer);
  if (current?.left_at && !current.told_left) {
    const reply = await post("/api/v1/leave", { at: new Date(current.left_at).toISOString() }, token);
    // 204: accepted, with nothing to say. 401: the service no longer knows us, so stop trying.
    if (reply.status !== 204 && reply.status !== 401) return false;
    updateSession(rescuer, { told_left: 1 });
  }
  return finish(rescuer);
}

/** Drop a search that is over, sent and read. */
async function finish(rescuer: string): Promise<boolean> {
  const session = allSessions().find((s) => s.rescuer === rescuer);
  if (!session?.dismissed) return true;
  const over = session.refused
    || ((session.left_at ? session.told_left : session.ended) && unsentCount(rescuer) === 0);
  if (over) await forget(rescuer);
  return true;
}

/** Is anything still waiting to go out for a search that is over? */
export const waiting = (session: Session) =>
  !session.refused && (unsentCount(session.rescuer) > 0 || (!!session.left_at && !session.told_left));
