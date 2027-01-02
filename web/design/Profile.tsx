// The trail drawn as its real elevation, cut into sections at real junctions.

import { useLayoutEffect, useRef, useState } from "react";
import { LAST_SEEN, RESCUERS, SEARCHED, SECTIONS, type Person, type Section, type SectionId } from "./examples";
import { FEET_PER_METRE, geo, heightAt, LENGTH, level, PLACES, walk } from "./geo";

const feet = (metres: number) => `${Math.round(metres * FEET_PER_METRE).toLocaleString("en-US")} ft`;

interface Props {
  from?: number;
  height: number;
  selected?: SectionId | null;
  hovered?: SectionId | null;
  me?: string; // on the phone: show this rescuer's progress instead of the odds
  onSelect?: (id: SectionId) => void;
  onHover?: (id: SectionId | null) => void;
  list?: Section[];
  people?: Person[];
  searched?: typeof SEARCHED;
  seenAt?: number | null; // along this trail; null when they were last seen elsewhere
}

export function Profile({ from = 0, height, selected, hovered, me, onSelect, onHover,
  list = SECTIONS, people = RESCUERS, searched = SEARCHED, seenAt = LAST_SEEN.at }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const side = 16;
  const top = 20; // room for the names over the line
  const foot = 38; // percentage and section name
  const base = height - foot;
  const left = from === 0 ? 60 : side; // elevation labels need the margin
  const right = width - (from === 0 ? 66 : side);
  const heights = geo.main.profile.filter(([d]) => d >= from).map(([, h]) => h);
  const low = Math.min(...heights);
  const high = Math.max(...heights);
  const x = (d: number) => left + ((d - from) / (LENGTH - from)) * (right - left);
  // The lowest point still stands a third of the way up, so every fill can be seen.
  const y = (h: number) => base - (0.3 + (0.7 * (h - low)) / (high - low)) * (base - top - 4);

  const path = (a: number, b: number) => {
    const inner = geo.main.profile.filter(([d]) => d > a && d < b);
    return [[a, heightAt(a)], ...inner, [b, heightAt(b)]]
      .map(([d, h], i) => `${i ? "L" : "M"}${x(d).toFixed(1)},${y(h).toFixed(1)}`).join("");
  };
  const area = (a: number, b: number, inset = 0) =>
    `${path(a, b)}L${x(b) - inset},${base}L${x(a) + inset},${base}Z`;

  const sections = list.filter((s) => s.id !== "off" && PLACES[s.id].line === "main")
    .map((s) => ({ ...s, ...PLACES[s.id as keyof typeof PLACES] }))
    .filter((s) => s.to > from)
    .sort((a, b) => a.from - b.from);
  const seenX = x(seenAt ?? 0);
  const mine = people.find((r) => r.name === me);

  return (
    <div ref={box} className="profile" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="group"
          aria-label="Elevation profile of Cathedral Rock Trail, split into sections">
          <defs>
            <pattern id="hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect className="hatch-under" width="3" height="7" />
              <rect className="hatch-over" width="1.5" height="7" />
            </pattern>
          </defs>

          {mine && (
            <g className="progress">
              <path className="walked" d={area(from, mine.at)} />
              <path d={area(from, mine.at)} fill="url(#hatch)" />
              <path className="ahead" d={area(mine.at, LENGTH)} />
              <text x={left} y={base + 24}>{walk(mine.at, LENGTH).miles.toFixed(1)} mi to go</text>
              <text x={right} y={base + 24} textAnchor="end">Saddle, {feet(heightAt(LENGTH))}</text>
            </g>
          )}

          {!mine && sections.map((s, i) => {
            const a = Math.max(s.from, from);
            const last = i === sections.length - 1;
            const label = last ? x(s.to) : x(a) + 1;
            const state = s.id === selected ? "selected" : s.id === hovered ? "hovered" : "";
            return (
              <g key={s.id} className={`stretch ${state}`}
                {...(onSelect && {
                  role: "button", tabIndex: 0,
                  "aria-pressed": s.id === selected,
                  "aria-label": `${s.name}, ${s.percent}%`,
                  onClick: () => onSelect(s.id),
                  onKeyDown: (event: React.KeyboardEvent) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onSelect(s.id);
                  },
                  onPointerEnter: () => onHover?.(s.id),
                  onPointerLeave: () => onHover?.(null),
                })}>
                <rect x={x(a)} y={0} width={x(s.to) - x(a)} height={height} fill="transparent" />
                <path className="fill" d={area(a, s.to)} style={{ fill: `var(--like-${level(s.percent)})` }} />
                {searched.filter((r) => r.line === "main" && r.from < s.to && r.to > s.from && r.to > from)
                  .map((r) => [Math.max(r.from, s.from, from), Math.min(r.to, s.to)])
                  .filter(([start, end]) => end - start > 5)
                  .map(([start, end]) => <path key={start} d={area(start, end)} fill="url(#hatch)" />)}
                {!last && <line className="cut" x1={x(s.to)} x2={x(s.to)} y1={y(heightAt(s.to)) - 1} y2={base} />}
                <path className="outline" d={area(a, s.to, 1)} />
                <line className="bar" x1={x(a) + 1} x2={x(s.to) - 1} y1={base + 4} y2={base + 4} />
                <text className="percent" x={label} y={base + 22} textAnchor={last ? "end" : "start"}>
                  {s.percent}%
                </text>
                <text className="section-name" x={label} y={base + 36} textAnchor={last ? "end" : "start"}>
                  {s.short}
                </text>
              </g>
            );
          })}

          <path className="ground" d={path(from, LENGTH)} />

          {from === 0 && (
            <g className="ends">
              <text x={left - 8} y={y(heightAt(0)) + 4} textAnchor="end">{feet(heightAt(0))}</text>
              <text x={right + 8} y={y(heightAt(LENGTH)) + 4}>{feet(heightAt(LENGTH))}</text>
            </g>
          )}

          {seenAt !== null && (
          <g className="seen" aria-label="Last seen point">
            <line x1={seenX} x2={seenX} y1={y(heightAt(seenAt)) - 17} y2={y(heightAt(seenAt)) + 8} />
            {/* The desk has more names over the line, so there it goes under. */}
              <text x={seenX + 5} y={y(heightAt(seenAt)) + (me ? -9 : 22)}>Last seen</text>
          </g>
          )}

          {people.filter((r) => r.going).map((r) => (
            // Where someone just sent still has to walk.
            <path key={r.name} className="sent" d={path(Math.min(r.at, PLACES.upper.from), Math.max(r.at, PLACES.upper.from))} />
          ))}

          {people.filter((r) => r.line === "main" && r.at >= from).map((r) => (
            <g key={r.name} className={r.name === me ? "dot me" : "dot"}>
              <circle cx={x(r.at)} cy={y(heightAt(r.at))} r={r.name === me ? 7 : 5.5} />
              <text x={x(r.at)} y={y(heightAt(r.at)) - 12} textAnchor="middle">
                {r.name === me ? "You" : r.name}
              </text>
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
