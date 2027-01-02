// Frames a new area, or the place of a find, with you in view. Once each, and again when
// the first position arrives.

import type { CameraRef } from "@maplibre/maplibre-react-native";
import { useEffect, useRef, useState, type RefObject } from "react";
import { AppState } from "react-native";

import { boundsOf } from "./geo";
import type { Bounds, LngLat } from "./storage";

// The panel grows or shrinks at the same moment, and the map must be its new size first.
const SETTLE_MS = 500;

interface Props {
  camera: RefObject<CameraRef | null>;
  /** Names what is being framed, "" for nothing. */
  target: string;
  shape: GeoJSON.Geometry | null;
  you: { lat: number; lon: number } | null;
  /** The trail's box. A position outside it is left out. */
  box: Bounds | undefined;
  /** The map's height on screen, 0 until it has loaded. */
  height: number;
}

export function useFraming({ camera, target, shape, you, box, height }: Props) {
  const framed = useRef("");
  // Not while the screen is off: the map has no size to fit into then.
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => listener.remove();
  }, []);

  const me: LngLat | null = box && you && you.lon > box[0] && you.lon < box[2] && you.lat > box[1] && you.lat < box[3]
    ? [you.lon, you.lat] : null;
  useEffect(() => {
    const key = `${target}:${!!me}`;
    if (!active || !height || !target || !shape || framed.current === key || framed.current === `${target}:true`) return;
    const timer = setTimeout(() => {
      framed.current = key;
      camera.current?.fitBounds(boundsOf(shape, ...(me ? [me] : [])),
        { padding: { top: 56, right: 48, bottom: 72, left: 48 }, duration: 600 });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [active, height, target, !!me]);
}
