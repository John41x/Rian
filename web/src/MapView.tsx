import { useEffect, useRef } from "react";
import { trailList } from "./api";
import { createMap, type MapController } from "./map";

// Creates the map once. Later changes go through the controller, not through rendering.
export function MapView({ onReady }: { onReady: (map: MapController) => void }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let map: MapController | undefined;
    let gone = false;
    const element = document.createElement("div");
    element.className = "map-canvas";
    container.current!.append(element);
    createMap(element, trailList).then((created) => {
      if (gone) return created.remove();
      map = created;
      onReady(created);
    });
    return () => {
      gone = true;
      map?.remove();
      element.remove();
    };
  }, [onReady]);

  return <main id="map" aria-label="Trail map" ref={container} />;
}
