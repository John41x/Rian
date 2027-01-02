// Puts one trail on the phone: our pack, the terrain tiles and the base map.
// Anything already saved is kept, so trying again carries on where it stopped.

import { OfflineManager, type OfflinePack, type StyleSpecification } from "@maplibre/maplibre-react-native";
import { Directory, File } from "expo-file-system";

import { get, updatePack } from "./api";
import { demFolder, readPack, readSaved, sameBox, writeBase, writePack, writeSaved, type Bounds, type Pack,
  type TrailInfo } from "./storage";

const BASE_STYLE = "https://tiles.openfreemap.org/styles/positron";
const DEM_URL = "https://tiles.mapterhorn.com";
export const DEM_ZOOM = { min: 10, max: 13 };
const BASE_ZOOM = { min: 10, max: 14 }; // the base map has no detail past 14
export const MIN_CAMERA_ZOOM = 12.5;
// The map's middle stays inside the trail's box. Saved past it on each side, by half
// a screen at the furthest zoom, so there is never a blank edge.
const MARGIN = { lon: 0.035, lat: 0.06 };
const STALL_MS = 30_000;
const TILES_AT_ONCE = 4;
const TILE_TIMEOUT_MS = 20_000;
const TILE_TRIES = 4;
// Rough sizes, to say what a bigger map will cost before fetching it.
const MB_PER_TERRAIN_TILE = 0.15;
const MB_PER_BASE_TILE = 0.04;

export const savedBounds = ([west, south, east, north]: Bounds): Bounds =>
  [west - MARGIN.lon, south - MARGIN.lat, east + MARGIN.lon, north + MARGIN.lat];

const column = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const row = (lat: number, z: number) =>
  Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

function tilesIn([west, south, east, north]: Bounds, zoom: { min: number; max: number }) {
  const tiles: { z: number; x: number; y: number }[] = [];
  for (let z = zoom.min; z <= zoom.max; z++) {
    for (let x = column(west, z); x <= column(east, z); x++) {
      for (let y = row(north, z); y <= row(south, z); y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

const demFile = ({ z, x, y }: { z: number; x: number; y: number }, ending = "webp") =>
  new File(demFolder(), `${z}`, `${x}`, `${y}.${ending}`);

/** One tile, asked for several times: a weak signal often drops or stalls a request. */
async function saveTile(url: string, part: File) {
  for (let attempt = 1; ; attempt++) {
    const giveUp = new AbortController();
    const timer = setTimeout(() => giveUp.abort(), TILE_TIMEOUT_MS);
    try {
      await File.downloadFileAsync(url, part, { idempotent: true, signal: giveUp.signal });
      return;
    } catch (error) {
      if (attempt === TILE_TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    } finally {
      clearTimeout(timer);
    }
  }
}

async function saveTerrain(bounds: Bounds, onDone: (share: number) => void) {
  const tiles = tilesIn(bounds, DEM_ZOOM);
  let next = 0, done = 0, stopped = false;
  const worker = async () => {
    while (!stopped && next < tiles.length) {
      const tile = tiles[next++];
      const { z, x, y } = tile;
      new Directory(demFolder(), `${z}`, `${x}`).create({ intermediates: true, idempotent: true });
      const file = demFile(tile);
      if (!file.exists) {
        // Under another name first, so a broken download is not mistaken for a tile.
        const part = demFile(tile, "part");
        await saveTile(`${DEM_URL}/${z}/${x}/${y}.webp`, part);
        await part.move(file);
      }
      onDone(++done / tiles.length);
    }
  };
  await Promise.all(Array.from({ length: TILES_AT_ONCE }, () => worker().catch((error) => {
    stopped = true;
    throw error;
  })));
}

/** About how much more has to be fetched for the map to cover a bigger box. */
export function extraMegabytes(from: Bounds, to: Bounds): number {
  const held = new Set(tilesIn(savedBounds(from), BASE_ZOOM).map(({ z, x, y }) => `${z}/${x}/${y}`));
  const base = tilesIn(savedBounds(to), BASE_ZOOM).filter(({ z, x, y }) => !held.has(`${z}/${x}/${y}`));
  const terrain = tilesIn(savedBounds(to), DEM_ZOOM).filter((tile) => !demFile(tile).exists);
  return base.length * MB_PER_BASE_TILE + terrain.length * MB_PER_TERRAIN_TILE;
}

/** The base map's style, with its tile address written in so it can't change under us. */
async function baseStyle(): Promise<StyleSpecification> {
  const style: StyleSpecification = await (await get(BASE_STYLE)).json();
  for (const [name, source] of Object.entries(style.sources)) {
    if (source.type !== "vector" || !source.url) continue;
    const { tiles, minzoom, maxzoom, attribution } = await (await get(source.url)).json();
    style.sources[name] = { type: "vector", tiles, minzoom, maxzoom, attribution };
  }
  return style;
}

const mapPacks = async (slug: string): Promise<OfflinePack[]> =>
  (await OfflineManager.getPacks()).filter((pack) => pack.metadata.slug === slug);

/** The trail's MapLibre pack that covers this box. */
async function packFor(slug: string, bbox: Bounds): Promise<OfflinePack | undefined> {
  // Packs saved before the box was noted cover the box of the trail saved then.
  const saved = readSaved(slug);
  const old = saved && (saved.bbox ?? readPack(slug)?.bbox);
  return (await mapPacks(slug)).find(({ metadata }) => (metadata.bounds
    ? metadata.bounds === bbox.join()
    : !!old && sameBox(old, bbox)));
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
      current = await packFor(pack.slug, pack.bbox);
      if (!current) {
        current = await OfflineManager.createPack({
          mapStyle: BASE_STYLE,
          bounds: savedBounds(pack.bbox),
          minZoom: BASE_ZOOM.min,
          maxZoom: BASE_ZOOM.max,
          metadata: { slug: pack.slug, bounds: pack.bbox.join() },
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
  const style = await baseStyle();
  report(10);
  await saveTerrain(savedBounds(pack.bbox), (share) => report(10 + share * 30));
  await saveBaseMap(pack, (share) => report(40 + share * 60));
  // Only now does the map switch: until here the old one still works as it was.
  const keptPack = await packFor(trail.slug, pack.bbox);
  writeBase(trail.slug, style);
  writePack(pack);
  writeSaved(trail, pack.bbox);
  for (const other of await mapPacks(trail.slug)) {
    if (other.id !== keptPack?.id) await OfflineManager.deletePack(other.id);
  }
  report(100);
}
