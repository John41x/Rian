// What the app asks our service for.

import { readNextPack, readPack, readSaved, sameBox, writeNextPack, writePack, type Pack, type TrailInfo }
  from "./storage";

// Put into the app when it is built.
const API = process.env.EXPO_PUBLIC_API_URL ?? "";
const TIMEOUT_MS = 20_000;

/** fetch that gives up, so a weak signal never leaves a screen waiting for ever. */
export async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal: giveUp.signal });
    if (!response.ok && response.status !== 304) throw new Error(`${url}: ${response.status}`);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTrails(): Promise<TrailInfo[]> {
  return (await get(`${API}/api/trails`)).json();
}

/** Get the trail's latest pack, or confirm that the one on the phone is still current. A
 *  pack whose box has changed is held aside until its map is saved too. */
export async function updatePack(slug: string): Promise<Pack> {
  const inUse = readPack(slug);
  const held = readNextPack(slug) ?? inUse;
  const response = await get(`${API}/api/v1/trails/${slug}/pack`,
    held ? { "If-None-Match": `"${held.version}"` } : {});
  if (held && response.status === 304) return held;
  const pack: Pack = await response.json();
  const covered = readSaved(slug) && (readSaved(slug)?.bbox ?? inUse?.bbox);
  if (covered && !sameBox(covered, pack.bbox)) writeNextPack(pack);
  else writePack(pack);
  return pack;
}

export interface Reply<T> {
  /** 0 when the service couldn't be reached. */
  status: number;
  /** What it answered, when it accepted. */
  data: T | null;
}

/** Uses XMLHttpRequest because its timeout is kept by Android itself: JavaScript timers
 *  stop while the screen is locked, and a request must still give up then. */
export function post<T>(path: string, body: unknown, token?: string): Promise<Reply<T>> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    const failed = () => resolve({ status: 0, data: null });
    request.open("POST", `${API}${path}`);
    request.timeout = TIMEOUT_MS;
    request.setRequestHeader("Content-Type", "application/json");
    if (token) request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.onload = () => {
      let data: T | null = null;
      try {
        if (request.status >= 200 && request.status < 300) data = JSON.parse(request.responseText) as T;
      } catch {
        // Something else answered, such as a sign-in page on public Wi-Fi.
      }
      resolve({ status: request.status, data });
    };
    request.onerror = failed;
    request.ontimeout = failed;
    request.send(JSON.stringify(body));
  });
}
