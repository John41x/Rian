// The team on the map: a dot and a label for each person, and where the hiker was found.
// Labels are moved about so that people close together stay readable and no pin is covered.

import * as maplibregl from "maplibre-gl";
import type { Spot } from "./store";

export interface Dot extends Spot {
  id: string;
  name: string;
  age: string; // empty while the position is fresh
  lost: boolean;
  selected: boolean;
}

interface Box { left: number; top: number; right: number; bottom: number }

const GAP = 11; // from a dot's middle to its label

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

const part = (tag: string, className: string, text = "") => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text; // names are typed by strangers: text only
  return node;
};

export function peopleLayer(map: maplibregl.Map) {
  const markers = new Map<string, maplibregl.Marker>();
  let dots: Dot[] = [];
  let found: maplibregl.Marker | null = null;
  let frame = 0;

  function place() {
    frame = 0;
    const container = map.getContainer();
    const origin = container.getBoundingClientRect();
    const taken: Box[] = [...container.querySelectorAll(".seen i, .seen span, .tag, .found-mark span")]
      .map((node) => {
        const r = node.getBoundingClientRect();
        return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top };
      });
    const points = dots.map((dot) => ({ dot, at: map.project([dot.lon, dot.lat]) }));
    for (const { at } of points) taken.push({ left: at.x - 8, top: at.y - 8, right: at.x + 8, bottom: at.y + 8 });
    // The picked one gets the best place.
    points.sort((a, b) => Number(b.dot.selected) - Number(a.dot.selected));
    for (const { dot, at } of points) {
      const label = markers.get(dot.id)!.getElement().querySelector<HTMLElement>(".who-label")!;
      const { offsetWidth: w, offsetHeight: h } = label;
      const step = h + 2;
      const choices: [number, number][] = [
        [GAP, -h / 2], [-GAP - w, -h / 2], [-w / 2, GAP], [-w / 2, -GAP - h],
        [GAP, -h / 2 + step], [GAP, -h / 2 - step], [-GAP - w, -h / 2 + step], [-GAP - w, -h / 2 - step],
        [-w / 2, GAP + step], [-w / 2, -GAP - h - step], [GAP, -h / 2 + 2 * step], [-GAP - w, -h / 2 + 2 * step],
      ];
      let best = { covered: Infinity, x: 0, y: 0, box: taken[0] };
      for (const [x, y] of choices) {
        const box = { left: at.x + x, top: at.y + y, right: at.x + x + w, bottom: at.y + y + h };
        // Off the edge of the map counts as covered too.
        const outside = w * h - overlap(box, { left: 0, top: 0, right: origin.width, bottom: origin.height });
        const covered = taken.reduce((sum, other) => sum + overlap(box, other), outside);
        if (covered < best.covered) best = { covered, x, y, box };
        if (!covered) break;
      }
      label.style.transform = `translate(${Math.round(best.x)}px, ${Math.round(best.y)}px)`;
      taken.push(best.box);
    }
  }

  // After the other markers have moved too.
  const arrange = () => {
    frame ||= requestAnimationFrame(place);
  };
  map.on("move", arrange);
  map.on("resize", arrange);

  return {
    arrange,

    set(next: Dot[], onPick: (id: string) => void) {
      dots = next;
      for (const [id, marker] of markers) {
        if (next.some((dot) => dot.id === id)) continue;
        marker.remove();
        markers.delete(id);
      }
      for (const dot of next) {
        let marker = markers.get(dot.id);
        if (!marker) {
          const button = part("button", "who-dot") as HTMLButtonElement;
          button.type = "button";
          const label = part("span", "who-label");
          label.append(part("span", "who-name"), part("span", "who-age"));
          label.setAttribute("aria-hidden", "true");
          const element = part("div", "who-mark");
          element.append(button, label);
          marker = new maplibregl.Marker({ element }).setLngLat([dot.lon, dot.lat]).addTo(map);
          markers.set(dot.id, marker);
        }
        marker.setLngLat([dot.lon, dot.lat]);
        const element = marker.getElement();
        element.classList.toggle("lost", dot.lost);
        element.classList.toggle("selected", dot.selected);
        element.querySelector(".who-name")!.textContent = dot.name;
        element.querySelector(".who-age")!.textContent = dot.age && `, ${dot.age}`;
        const button = element.querySelector<HTMLButtonElement>(".who-dot")!;
        button.setAttribute("aria-label",
          [dot.name, dot.age, dot.lost ? "out of contact" : ""].filter(Boolean).join(", "));
        button.onclick = () => onPick(dot.id);
      }
      arrange();
    },

    setFound(spot: Spot | null) {
      found?.remove();
      found = null;
      if (spot) {
        const element = part("div", "found-mark");
        element.append(part("i", ""), part("span", "", "Found here"));
        found = new maplibregl.Marker({ element, anchor: "top", offset: [0, -11] })
          .setLngLat([spot.lon, spot.lat]).addTo(map);
      }
      arrange();
    },

    remove() {
      cancelAnimationFrame(frame);
    },
  };
}
