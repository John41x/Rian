// Puts one trail on the phone: our pack, the terrain tiles and the base map.
// Anything already saved is kept, so trying again carries on where it stopped.

import { OfflineManager, type OfflinePack, type StyleSpecification } from "@maplibre/maplibre-react-native";
import { Directory, File } from "expo-file-system";

import { get, updatePack } from "./api";
import { demFolder, writeBase, writeSaved, type Pack, type TrailInfo } from "./storage";

const BASE_STYLE = "https://tiles.openfreemap.org/styles/positron";
const DEM_URL = "https://tiles.mapterhorn.com";
export const DEM_ZOOM = { min: 10, max: 13 };
const BASE_ZOOM = { min: 10, max: 14 }; // the base map has no detail past 14
export const MIN_CAMERA_ZOOM = 12.5;
// The map's middle stays inside the trail's box. Saved past it on each side, by half
// a screen at the furthest zoom, so there is never a blank edge.
const MARGIN = { lon: 0.035, lat: 0.06 };
const STALL_MS = 30_000;

export type Bounds = [number, number, number, number]; // west, south, east, north

export const savedBounds = ([west, south, east, north]: Bounds): Bounds =>
  [west - MARGIN.lon, south - MARGIN.lat, east + MARGIN.lon, north + MARGIN.lat];

const column = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const row = (lat: number, z: number) =>
  Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

function demTiles([west, south, east, north]: Bounds) {
  const tiles: { z: number; x: number; y: number }[] = [];
  for (let z = DEM_ZOOM.min; z <= DEM_ZOOM.max; z++) {
    for (let x = column(west, z); x <= column(east, z); x++) {
      for (let y = row(north, z); y <= row(south, z); y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

/** One tile, asked for up to three times: a weak signal often drops a single request. */
async function saveTile(url: string, part: File) {
  for (let attempt = 1; ; attempt++) {
    try {
      await File.downloadFileAsync(url, part, { idempotent: true });
      return;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

async function saveTerrain(bounds: Bounds, onDone: (share: number) => void) {
  const tiles = demTiles(bounds);
  for (const [index, { z, x, y }] of tiles.entries()) {
    const folder = new Directory(demFolder(), `${z}`, `${x}`);
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, `${y}.webp`);
    if (!file.exists) {
      // Under another name first, so a broken download is not mistaken for a tile.
      const part = new File(folder, `${y}.part`);
      await saveTile(`${DEM_URL}/${z}/${x}/${y}.webp`, part);
      await part.move(file);
    }
    onDone((index + 1) / tiles.length);
  }
}

/** The base map's style, with its tile address written in so it can't change under us. */
async function saveBaseStyle(slug: string) {
  const style: StyleSpecification = await (await get(BASE_STYLE)).json();
  for (const [name, source] of Object.entries(style.sources)) {
    if (source.type !== "vector" || !source.url) continue;
    const { tiles, minzoom, maxzoom, attribution } = await (await get(source.url)).json();
    style.sources[name] = { type: "vector", tiles, minzoom, maxzoom, attribution };
  }
  writeBase(slug, style);
}

async function packFor(slug: string): Promise<OfflinePack | undefined> {
  return (await OfflineManager.getPacks()).find((pack) => pack.metadata.slug === slug);
}

/** The base map, fonts and icons, through MapLibre's offline manager. */
function saveBaseMap(pack: Pack, onDone: (share: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let stall: ReturnType<typeof setTimeout>;
    let current: OfflinePack | undefined;
    let finished = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      clearTimeout(stall);
      if (current) OfflineManager.removeListener(current.id);
      if (error) {
        void current?.pause();
        reject(error);
      } else resolve();
    };
    // MapLibre retries by itself, so only a long silence counts as failure.
    const wait = () => {
      clearTimeout(stall);
      stall = setTimeout(() => finish(new Error("The base map stopped downloading")), STALL_MS);
    };
    const progress = (_: OfflinePack, status: { state: string; percentage: number }) => {
      wait();
      onDone(status.percentage / 100);
      if (status.state === "complete") finish();
    };
    const failed = (_: OfflinePack, error: { message: string }) => console.warn("Base map:", error.message);

    const start = async () => {
      wait();
      current = await packFor(pack.slug);
      if (!current) {
        current = await OfflineManager.createPack({
          mapStyle: BASE_STYLE,
          bounds: savedBounds(pack.bbox),
          minZoom: BASE_ZOOM.min,
          maxZoom: BASE_ZOOM.max,
          metadata: { slug: pack.slug },
        }, progress, failed);
      } else {
        await OfflineManager.addListener(current.id, progress, failed);
      }
      if ((await current.status())?.state === "complete") finish();
      else await current.resume();
    };
    start().catch(finish);
  });
}

interface Running { done: Promise<void>; percent: number; watch: (percent: number) => void }
const running = new Map<string, Running>();

/** Save everything for a trail. onProgress gets 0 to 100 and never goes back. Asked again
 *  while it is still saving (after Back, say), it joins the save that is running. */
export function saveTrail(trail: TrailInfo, onProgress: (percent: number) => void): Promise<void> {
  const current = running.get(trail.slug);
  if (current) {
    current.watch = onProgress;
    onProgress(current.percent);
    return current.done;
  }
  const save: Running = { done: Promise.resolve(), percent: 0, watch: onProgress };
  running.set(trail.slug, save);
  save.done = download(trail, (percent) => {
    save.percent = percent;
    save.watch(percent);
  }).finally(() => running.delete(trail.slug));
  return save.done;
}

async function download(trail: TrailInfo, onProgress: (percent: number) => void) {
  let shown = 0;
  const report = (percent: number) => {
    shown = Math.max(shown, Math.floor(percent));
    onProgress(shown);
  };
  report(0);
  const pack = await updatePack(trail.slug);
  report(5);
  await saveBaseStyle(trail.slug);
  report(10);
  await saveTerrain(savedBounds(pack.bbox), (share) => report(10 + share * 30));
  await saveBaseMap(pack, (share) => report(40 + share * 60));
  writeSaved(trail);
  report(100);
}
