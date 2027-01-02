// Joining a search and leaving it.

import * as Crypto from "expo-crypto";
import { PermissionsAndroid, Platform } from "react-native";

import { post } from "./api";
import { activeSession, addSession, keep, kept, updateSession } from "./db";
import { stopRecording } from "./recorder";
import type { TrailInfo } from "./storage";
import { flush } from "./sync";

// The same letters and digits the service makes codes from: none that look alike.
export const CODE_KEYS = "ACDEFGHJKMNPQRTUVWXY34679".split("");
export const CODE_LENGTH = 6;

interface Pending { code: string; id: string; token: string }

export type Joined = { trail: TrailInfo } | { problem: "code" | "signal" | "service" };

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function join(code: string, name: string, connected: boolean): Promise<Joined> {
  // Kept until it succeeds: if the answer gets lost, trying again sends the same id and
  // token, and the service knows it is the same person.
  let pending = kept<Pending>("join");
  if (pending?.code !== code) pending = { code, id: Crypto.randomUUID(), token: hex(Crypto.getRandomBytes(32)) };
  keep("join", pending);
  const reply = await post<{ search: { id: string; trail: TrailInfo } }>(
    "/api/v1/join", { ...pending, name });
  if (reply.data) {
    const { id, trail } = reply.data.search;
    addSession({ rescuer: pending.id, search_id: id, ...trail }, pending.token);
    keep("join", null);
    return { trail };
  }
  if (reply.status === 404) return { problem: "code" };
  if (reply.status === 409) keep("join", null); // the next try gets a new id
  return { problem: !connected && reply.status === 0 ? "signal" : "service" };
}

export async function leave(): Promise<void> {
  const session = activeSession();
  if (!session) return;
  updateSession(session.rescuer, { left_at: Date.now() });
  await stopRecording();
  await flush(true);
}

/** Only for the notification: recording works the same if it is refused. */
export async function askToNotify(): Promise<void> {
  if (Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
}
