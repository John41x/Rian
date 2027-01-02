// The two things the app asks our service for.

import { readPack, writePack, type Pack, type TrailInfo } from "./storage";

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

/** Get the trail's pack, or confirm that the one on the phone is still current. */
export async function updatePack(slug: string): Promise<Pack> {
  const held = readPack(slug);
  const response = await get(`${API}/api/v1/trails/${slug}/pack`,
    held ? { "If-None-Match": `"${held.version}"` } : {});
  if (held && response.status === 304) return held;
  const pack: Pack = await response.json();
  writePack(pack);
  return pack;
}
