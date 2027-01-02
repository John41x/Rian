"""Cut the trail map into sections. Pure functions: no files, network or database.

Ways join only where they share a vertex. Lines are clipped to the map and cut at
junctions and dead ends, stubs are merged into a neighbour and long pieces are cut into
equal parts.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from uuid import NAMESPACE_URL, uuid5

from shapely import clip_by_rect
from shapely.geometry import LineString

from src.sources.match import to_metres, utm_epsg

MAX_METRES = 500
MIN_METRES = 30
SAMPLE_METRES = 10
WIGGLE_METRES = 2
TOP_END_METRES = 10  # a dead end is "the top end" if the trail climbs this much to reach it

Vertex = tuple[float, float]  # lon, lat
Heights = Callable[[list], list]  # UTM points to ground heights in metres


@dataclass
class Piece:
    line: list[Vertex]
    name: str | None
    official: bool | None


def _clip(a: Vertex, b: Vertex, box: tuple) -> tuple | None:
    """The part of a stretch inside the box (west, south, east, north), if there is one."""
    west, south, east, north = box
    if all(west <= x <= east and south <= y <= north for x, y in (a, b)):
        return a, b
    # Clipped in one fixed order, so that the same stretch drawn backwards meets exactly.
    ends = sorted((a, b))
    clipped = clip_by_rect(LineString(ends), *box)
    # Outside the box, or only touching it, leaves no line.
    if clipped.is_empty or clipped.geom_type != "LineString":
        return None
    inside = list(clipped.coords)
    first, last = inside[0], inside[-1]
    return (first, last) if ends[0] == a else (last, first)


def _segments(features: list, box: tuple | None = None) -> tuple[dict, set]:
    """Every stretch between two vertices, once, with its trail's (name, official).

    Also the vertices made by clipping the stretches to the box.
    """
    found, edges = {}, set()
    # Where two ways cover the same stretch, the official and then the named one wins.
    ranked = sorted(features, key=lambda f: (f["properties"].get("official") is not True,
                                             f["properties"].get("name") is None,
                                             f["properties"].get("name") or ""))
    for feature in ranked:
        properties = feature["properties"]
        if feature["geometry"]["type"] != "LineString" or properties.get("walkway"):
            continue
        line = [tuple(point) for point in feature["geometry"]["coordinates"]]
        for a, b in zip(line, line[1:]):
            ends = (a, b) if box is None else _clip(a, b, box)
            if ends and ends[0] != ends[1]:
                edges.update(set(ends) - {a, b})
                found.setdefault(frozenset(ends),
                                 (properties.get("name"), properties.get("official")))
    return found, edges


def _chains(segments: dict, neighbours: dict) -> list[Piece]:
    """Join segments through vertices where nothing else meets and nothing changes."""
    def kind(a, b):
        return segments[frozenset((a, b))]

    def is_end(v):
        around = neighbours[v]
        return len(around) != 2 or len({kind(v, n) for n in around}) > 1

    used, pieces = set(), []
    ordered = sorted(neighbours)
    # Ends first. What is left over is loops with no junction on them.
    for start in [v for v in ordered if is_end(v)] + ordered:
        for step in sorted(neighbours[start]):
            if frozenset((start, step)) in used:
                continue
            line = [start, step]
            used.add(frozenset((start, step)))
            while not is_end(line[-1]) and line[-1] != start:
                step = next(n for n in neighbours[line[-1]] if n != line[-2])
                used.add(frozenset((line[-1], step)))
                line.append(step)
            # The same way round however it was drawn.
            pieces.append(Piece(min(line, line[::-1]), *kind(line[0], line[1])))
    return pieces


def _length(line: list) -> float:
    return to_metres(line).length


def _join(a: list, b: list) -> list:
    """Two lines that share an end, as one."""
    if a[-1] not in (b[0], b[-1]):
        a = a[::-1]
    if b[0] != a[-1]:
        b = b[::-1]
    return a + b[1:]


def _merge_stubs(pieces: list[Piece]) -> list[Piece]:
    """Merge each short piece into a neighbour of the same name and official status."""
    pieces = sorted(pieces, key=lambda p: (_length(p.line), p.line))
    for stub in list(pieces):
        if _length(stub.line) >= MIN_METRES:
            continue
        ends = {stub.line[0], stub.line[-1]}
        beside = [p for p in pieces if p is not stub
                  and (p.name, p.official) == (stub.name, stub.official)
                  and ends & {p.line[0], p.line[-1]}]
        if not beside:
            continue
        host = max(beside, key=lambda p: (_length(p.line), p.line))
        joined = _join(host.line, stub.line)
        host.line = min(joined, joined[::-1])
        pieces.remove(stub)
    return pieces


def _cut(line: list) -> list[list]:
    """Equal parts no longer than MAX_METRES."""
    metres = list(to_metres(line).coords)
    along = [0.0]
    for a, b in zip(metres, metres[1:]):
        along.append(along[-1] + math.dist(a, b))
    count = max(1, math.ceil(along[-1] / MAX_METRES))
    parts, current, index = [], [line[0]], 1
    for number in range(1, count):
        target = along[-1] * number / count
        while along[index] < target:
            current.append(line[index])
            index += 1
        share = (target - along[index - 1]) / (along[index] - along[index - 1])
        a, b = line[index - 1], line[index]
        point = (a[0] + share * (b[0] - a[0]), a[1] + share * (b[1] - a[1]))
        parts.append(current + [point])
        current = [point]
    parts.append(current + line[index:])
    return parts


def climb_and_drop(line: list, heights: Heights,
                   epsg: int | None = None) -> tuple[float | None, float | None]:
    """Metres up and down along the line, ignoring wiggles under WIGGLE_METRES.

    Both are None when any of the line is off the elevation grid: unknown, not flat.
    """
    path: LineString = to_metres(line, epsg)
    distances = [*range(0, math.ceil(path.length), SAMPLE_METRES), path.length]
    samples = heights([path.interpolate(d).coords[0] for d in distances])
    if any(math.isnan(h) for h in samples):
        return None, None
    climb = drop = 0.0
    level = samples[0]
    for height in samples:
        change = height - level
        if abs(change) >= WIGGLE_METRES:
            climb += max(change, 0)
            drop += max(-change, 0)
            level = height
    return climb, drop


def _uphill(line: list, heights: Heights,
            epsg: int | None) -> tuple[list, float | None, float | None]:
    """The line turned so that it climbs more than it drops, with both figures."""
    climb, drop = climb_and_drop(line, heights, epsg)
    if climb is not None and drop > climb:
        return line[::-1], drop, climb
    return line, climb, drop


def _end_name(vertex, piece: Piece, neighbours, segments, edges, roads, top: bool) -> str:
    if vertex in edges:
        return "the edge of the map"
    around = [segments[frozenset((vertex, n))] for n in neighbours[vertex]]
    others = sorted({name for name, _ in around if name and name != piece.name})
    if others:
        return f"{' and '.join(others)} junction"
    road = roads.get((round(vertex[0], 5), round(vertex[1], 5)))
    if road:
        return road
    if len(around) == 1:
        return "the top end" if top else "a dead end"
    if piece.name and any(name is None for name, _ in around):
        return "an unnamed path junction"
    return "a fork" if len(around) > 2 else "the edge of the official map"


def _piece_name(piece: Piece, climb, drop, neighbours, segments, edges, roads) -> str:
    """Plain words from what is really at each end. The line runs uphill."""
    start, end = piece.line[0], piece.line[-1]
    if piece.name is None:
        touching = [segments[frozenset((v, n))][0] for v in (start, end) for n in neighbours[v]]
        named = next((name for name in touching if name), None)
        return f"Unnamed path off {named}" if named else "Unnamed path"
    if start == end and len(neighbours[start]) == 2:
        return f"{piece.name} loop"
    low = _end_name(start, piece, neighbours, segments, edges, roads, False)
    high = _end_name(end, piece, neighbours, segments, edges, roads, climb is not None and climb - drop >= TOP_END_METRES)
    if start == end:
        return f"{piece.name}, loop from {low}"
    return f"{piece.name}, {low} to {high}"


def _middle(section: dict) -> Vertex:
    point = LineString(section["coordinates"]).interpolate(0.5, normalized=True)
    return point.x, point.y


def _make_names_unique(sections: list[dict]) -> None:
    """Add a compass side to repeated names, and a number where that is not enough."""
    groups = defaultdict(list)
    for section in sections:
        groups[section["name"]].append(section)
    for group in groups.values():
        if len(group) < 2:
            continue
        middles = [_middle(s) for s in group]
        x = sum(m[0] for m in middles) / len(group)
        y = sum(m[1] for m in middles) / len(group)
        for section, (lon, lat) in zip(group, middles):
            east, north = (lon - x) * math.cos(math.radians(y)), lat - y
            if abs(north) > abs(east):
                side = "north" if north > 0 else "south"
            else:
                side = "east" if east > 0 else "west"
            section["name"] += f", {side} side"
    totals = Counter(s["name"] for s in sections)
    seen = Counter()
    for section in sorted(sections, key=_middle):
        name = section["name"]
        if totals[name] > 1:
            seen[name] += 1
            section["name"] = f"{name} {seen[name]}"


def _section_id(slug: str, line: list, length: float, extra: str = ""):
    first, last = sorted((line[0], line[-1]))
    key = (f"rian:{slug}:{first[0]:.6f},{first[1]:.6f}:{last[0]:.6f},{last[1]:.6f}:"
           f"{round(length)}{extra}")
    return uuid5(NAMESPACE_URL, key)


def split(slug: str, features: list, heights: Heights, roads: dict | None = None,
          box: tuple | None = None) -> list[dict]:
    """Sections of the trail features inside the box (west, south, east, north).

    `roads` maps a vertex to 5 places to a road name. Heights are asked for in the UTM
    zone of the middle of the box.
    """
    epsg = box and utm_epsg((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
    segments, edges = _segments(features, box)
    neighbours = defaultdict(set)
    for a, b in (tuple(s) for s in segments):
        neighbours[a].add(b)
        neighbours[b].add(a)

    sections = []
    for piece in _merge_stubs(_chains(segments, neighbours)):
        piece.line, climb, drop = _uphill(piece.line, heights, epsg)
        name = _piece_name(piece, climb, drop, neighbours, segments, edges, roads or {})
        parts = _cut(piece.line)
        for number, part in enumerate(parts, start=1):
            line, up, down = _uphill(part, heights, epsg)
            length = _length(line)
            sections.append({
                "id": _section_id(slug, line, length),
                "name": name if len(parts) == 1 else f"{name}, part {number} of {len(parts)}",
                "way_name": piece.name,
                "official": piece.official,
                "coordinates": [list(point) for point in line],
                "length_m": round(length, 1),
                "climb_m": None if up is None else round(up, 1),
                "drop_m": None if down is None else round(down, 1),
            })

    # Two ways round between the same two points can be equally long, as the halves of
    # a cut loop are. Only then does the middle of the line go into the id as well.
    repeats = Counter(s["id"] for s in sections)
    for section in sections:
        if repeats[section["id"]] > 1:
            lon, lat = _middle(section)
            section["id"] = _section_id(slug, section["coordinates"], section["length_m"],
                                        f":{lon:.6f},{lat:.6f}")
    _make_names_unique(sections)
    return sections
