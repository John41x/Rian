// What the phone keeps on disk, so a trail opens with no signal:
//   trails/<slug>/pack.json   sections, contours and peaks from our service
//   trails/<slug>/next.json   a newer pack with a bigger box, until its map is saved
//   trails/<slug>/base.json   the base map's style
//   trails/<slug>/saved.json  written only once everything is on the phone
//   dem/<z>/<x>/<y>.webp      terrain tiles for the relief shading
// The base map's own tiles, fonts and sprites are in MapLibre's offline database.

import type { StyleSpecification } from "@maplibre/maplibre-react-native";
import { Directory, File, Paths } from "expo-file-system";

export interface TrailInfo {
  slug: string;
  name: string;
  area: string;
}

export interface Saved extends TrailInfo {
  /** When the trail's data was last got or confirmed, in milliseconds. */
  savedAt: number;
  /** The box the base map and terrain were saved for. Missing on older saves. */
  bbox?: Bounds;
}

export type LngLat = [number, number];
export type Bounds = [number, number, number, number]; // west, south, east, north

export interface SectionProperties {
  id: string;
  name: string;
  way_name: string | null;
  official: boolean | null;
  length_m: number;
  climb_m: number | null;
  drop_m: number | null;
}

export interface Pack {
  version: string;
  slug: string;
  name: string;
  lat: number;
  lon: number;
  bbox: Bounds;
  view: [LngLat, LngLat];
  attribution: string[];
  sections: GeoJSON.FeatureCollection<GeoJSON.LineString, SectionProperties>;
  contours: GeoJSON.FeatureCollection<GeoJSON.MultiLineString, { ele: number; index: boolean }>;
  peaks: GeoJSON.FeatureCollection<GeoJSON.Point, { name: string | null; ele_ft: number | null }>;
}

const trailsFolder = () => new Directory(Paths.document, "trails");
export const demFolder = () => new Directory(Paths.document, "dem");

type Name = "pack" | "next" | "base" | "saved";

function trailFile(slug: string, name: Name): File {
  const folder = new Directory(trailsFolder(), slug);
  folder.create({ intermediates: true, idempotent: true });
  return new File(folder, `${name}.json`);
}

function read<T>(file: File): T | null {
  try {
    return file.exists ? (JSON.parse(file.textSync()) as T) : null;
  } catch {
    return null; // a half-written file counts as not saved
  }
}

export const readPack = (slug: string) => read<Pack>(trailFile(slug, "pack"));
export const readNextPack = (slug: string) => read<Pack>(trailFile(slug, "next"));
export const readBase = (slug: string) => read<StyleSpecification>(trailFile(slug, "base"));
export const readSaved = (slug: string) => read<Saved>(trailFile(slug, "saved"));

/** Written beside the file and then moved over it, so a stop half way loses nothing. */
function write(slug: string, name: Name, value: unknown) {
  const part = new File(trailFile(slug, name).parentDirectory, `${name}.part`);
  part.writeSync(JSON.stringify(value));
  part.moveSync(trailFile(slug, name), { overwrite: true });
}

export function writePack(pack: Pack) {
  write(pack.slug, "pack", pack);
  const next = trailFile(pack.slug, "next");
  if (next.exists) next.delete();
}
export const writeNextPack = (pack: Pack) => write(pack.slug, "next", pack);
export const writeBase = (slug: string, style: StyleSpecification) => write(slug, "base", style);
export const writeSaved = (trail: TrailInfo, bbox: Bounds) => {
  const saved: Saved = { slug: trail.slug, name: trail.name, area: trail.area, savedAt: Date.now(), bbox };
  write(trail.slug, "saved", saved);
};

export const sameBox = (a: Bounds, b: Bounds) => a.every((value, i) => value === b[i]);

/** Every trail that is fully on the phone, the latest first. */
export function savedTrails(): Saved[] {
  const folder = trailsFolder();
  if (!folder.exists) return [];
  return folder.list()
    .flatMap((entry) => (entry instanceof Directory ? [readSaved(entry.name)] : []))
    .filter((saved): saved is Saved => saved !== null)
    .sort((a, b) => b.savedAt - a.savedAt);
}
