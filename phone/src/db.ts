// The searches this phone has joined and the track it has recorded, kept in SQLite so
// nothing is lost when the app is closed or the phone restarts.

import * as SecureStore from "expo-secure-store";
import { openDatabaseSync } from "expo-sqlite";

const db = openDatabaseSync("rian.db");
db.execSync(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sessions (
    rescuer TEXT PRIMARY KEY, search_id TEXT NOT NULL,
    slug TEXT NOT NULL, name TEXT NOT NULL, area TEXT NOT NULL,
    joined_at INTEGER NOT NULL, left_at INTEGER,
    ended INTEGER NOT NULL DEFAULT 0,      -- the search is over
    told_left INTEGER NOT NULL DEFAULT 0,  -- the service knows they left
    dismissed INTEGER NOT NULL DEFAULT 0,  -- the "you've left" or "it ended" note is closed
    refused INTEGER NOT NULL DEFAULT 0,    -- the service no longer knows us
    last_sent INTEGER, failed INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS points (
    rescuer TEXT NOT NULL, at INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
    accuracy REAL, altitude REAL, speed REAL, bearing REAL,
    sent INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (rescuer, at)
  );
  CREATE INDEX IF NOT EXISTS unsent ON points (rescuer, at) WHERE sent = 0;
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY, rescuer TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL,
    assignment_id TEXT, lat REAL, lon REAL, accuracy REAL,
    fix_at INTEGER,                        -- when the position was got
    sent INTEGER NOT NULL DEFAULT 0,       -- 1: the service has it. 2: it wouldn't take it
    hold_until INTEGER NOT NULL DEFAULT 0  -- not sent before this, so it can be undone
  );
  CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

export interface Session {
  rescuer: string;
  search_id: string;
  slug: string;
  name: string;
  area: string;
  joined_at: number;
  left_at: number | null;
  ended: number;
  told_left: number;
  dismissed: number;
  refused: number;
  last_sent: number | null;
  failed: number;
}

export interface Point {
  at: number;
  lat: number;
  lon: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  bearing: number | null;
}

// Screens are told when anything here changes.
const listeners = new Set<() => void>();
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const changed = () => listeners.forEach((listener) => listener());

/** The search being recorded now: joined, not left and not over. */
export const activeSession = () =>
  db.getFirstSync<Session>("SELECT * FROM sessions WHERE left_at IS NULL AND ended = 0");

/** The search the map has something to say about: the active one, or one just over. */
export const shownSession = () => db.getFirstSync<Session>(
  "SELECT * FROM sessions WHERE dismissed = 0 ORDER BY joined_at DESC LIMIT 1");

export const allSessions = () => db.getAllSync<Session>("SELECT * FROM sessions ORDER BY joined_at");

export function addSession(session: Pick<Session, "rescuer" | "search_id" | "slug" | "name" | "area">, token: string) {
  SecureStore.setItem(tokenKey(session.rescuer), token);
  db.withTransactionSync(() => {
    db.runSync("UPDATE sessions SET dismissed = 1");
    db.runSync(
      "INSERT OR REPLACE INTO sessions (rescuer, search_id, slug, name, area, joined_at) VALUES (?, ?, ?, ?, ?, ?)",
      session.rescuer, session.search_id, session.slug, session.name, session.area, Date.now());
  });
  changed();
}

const tokenKey = (rescuer: string) => `token.${rescuer}`;
export const readToken = (rescuer: string) => SecureStore.getItem(tokenKey(rescuer));

type Change = Partial<Pick<Session, "left_at" | "ended" | "told_left" | "dismissed" | "refused" | "last_sent" | "failed">>;

export function updateSession(rescuer: string, change: Change) {
  const columns = Object.keys(change);
  db.runSync(`UPDATE sessions SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE rescuer = ?`,
    ...Object.values(change), rescuer);
  changed();
}

/** Forget a search that is over, once nothing is left to send and its note has been read. */
export async function forget(rescuer: string) {
  db.runSync("DELETE FROM points WHERE rescuer = ?", rescuer);
  db.runSync("DELETE FROM reports WHERE rescuer = ?", rescuer);
  db.runSync("DELETE FROM kept WHERE key IN (?, ?)", `duty.${rescuer}`, `team.${rescuer}`);
  db.runSync("DELETE FROM sessions WHERE rescuer = ?", rescuer);
  await SecureStore.deleteItemAsync(tokenKey(rescuer));
}

export function addPoints(rescuer: string, points: Point[]) {
  db.withTransactionSync(() => {
    for (const p of points) {
      db.runSync(
        "INSERT OR IGNORE INTO points (rescuer, at, lat, lon, accuracy, altitude, speed, bearing) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        rescuer, p.at, p.lat, p.lon, p.accuracy, p.altitude, p.speed, p.bearing);
    }
  });
  changed();
}

export const unsentPoints = (rescuer: string, limit: number) => db.getAllSync<Point>(
  "SELECT at, lat, lon, accuracy, altitude, speed, bearing FROM points WHERE rescuer = ? AND sent = 0 ORDER BY at LIMIT ?",
  rescuer, limit);

export const unsentCount = (rescuer: string) =>
  db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM points WHERE rescuer = ? AND sent = 0", rescuer)?.n ?? 0;

export function markSent(rescuer: string, points: Point[]) {
  db.withTransactionSync(() => {
    for (const p of points) db.runSync("UPDATE points SET sent = 1 WHERE rescuer = ? AND at = ?", rescuer, p.at);
  });
  changed();
}

export const lastPoint = (rescuer: string) => db.getFirstSync<Point>(
  "SELECT at, lat, lon, accuracy FROM points WHERE rescuer = ? ORDER BY at DESC LIMIT 1", rescuer);

export const track = (rescuer: string) => db.getAllSync<{ at: number; lat: number; lon: number }>(
  "SELECT at, lat, lon FROM points WHERE rescuer = ? ORDER BY at", rescuer);

export type Kind = "heading" | "arrived" | "searched" | "cant_go" | "found";

/** Something the rescuer said. */
export interface Report {
  id: string;
  kind: Kind;
  at: number;
  assignment_id: string | null;
  lat: number | null;
  lon: number | null;
  accuracy: number | null;
  fix_at: number | null;
  sent: number;
  hold_until: number;
}

export function addReport(rescuer: string, report: Omit<Report, "sent">) {
  db.withTransactionSync(() => {
    // Saying something new settles what came before: it goes out first, and can't be undone.
    db.runSync("UPDATE reports SET hold_until = 0 WHERE rescuer = ?", rescuer);
    db.runSync("INSERT INTO reports (id, rescuer, kind, at, assignment_id, lat, lon, accuracy, fix_at, hold_until)"
      + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", report.id, rescuer, report.kind, report.at, report.assignment_id,
      report.lat, report.lon, report.accuracy, report.fix_at, report.hold_until);
  });
  changed();
}

/** In the order they were said. */
export const reports = (rescuer: string) =>
  db.getAllSync<Report>("SELECT * FROM reports WHERE rescuer = ? ORDER BY rowid", rescuer);

export function markReport(id: string, sent: 1 | 2) {
  db.runSync("UPDATE reports SET sent = ? WHERE id = ?", sent, id);
  changed();
}

/** Take back a report that has not gone out. */
export function dropReport(id: string) {
  db.runSync("DELETE FROM reports WHERE id = ? AND sent = 0", id);
  changed();
}

export function keep(key: string, value: unknown) {
  if (value === null) db.runSync("DELETE FROM kept WHERE key = ?", key);
  else db.runSync("INSERT OR REPLACE INTO kept (key, value) VALUES (?, ?)", key, JSON.stringify(value));
}

export function kept<T>(key: string): T | null {
  const row = db.getFirstSync<{ value: string }>("SELECT value FROM kept WHERE key = ?", key);
  return row ? (JSON.parse(row.value) as T) : null;
}
