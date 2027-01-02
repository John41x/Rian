"""Where to walk, worked out from the service's trail lines. No phone or network here.

A point is (longitude, latitude), as in GeoJSON.
"""

from heapq import heappop, heappush
from math import cos, hypot, radians


def metres(a: tuple, b: tuple) -> float:
    """Flat-earth metres, which is close enough over a few kilometres."""
    return hypot((a[0] - b[0]) * cos(radians(a[1])) * 111_320, (a[1] - b[1]) * 110_950)


def corners(geometry: dict) -> list[list[tuple]]:
    """The lines of a LineString or MultiLineString."""
    lines = geometry["coordinates"]
    if geometry["type"] == "LineString":
        lines = [lines]
    return [[tuple(point) for point in line] for line in lines]


def graph(lines: list[list[tuple]]) -> dict:
    """Each corner of the trails to its neighbours and how far they are."""
    near: dict = {}
    for line in lines:
        for a, b in zip(line, line[1:]):
            if a != b:
                near.setdefault(a, {})[b] = near.setdefault(b, {})[a] = metres(a, b)
    return near


def nearest(points, spot: tuple) -> tuple:
    return min(points, key=lambda point: metres(point, spot))


def path(near: dict, start: tuple, goals: set) -> list[tuple] | None:
    """The shortest way along the trails from start to whichever goal is closest."""
    queue, came, best = [(0.0, start)], {start: None}, {start: 0.0}
    while queue:
        so_far, here = heappop(queue)
        if so_far > best[here]:
            continue
        if here in goals:
            way = [here]
            while came[way[-1]] is not None:
                way.append(came[way[-1]])
            return way[::-1]
        for there, step in near[here].items():
            if so_far + step < best.get(there, float("inf")):
                best[there], came[there] = so_far + step, here
                heappush(queue, (so_far + step, there))
    return None


def cover(near: dict, start: tuple, lines: list[list[tuple]]) -> list[tuple]:
    """A walk from start that goes along every part of these lines that can be reached."""
    left = {frozenset(pair) for line in lines for pair in zip(line, line[1:]) if pair[0] != pair[1]}
    way = [start]
    while left:
        ends = {point for edge in left for point in edge}
        to_edge = path(near, way[-1], ends)
        if to_edge is None:
            break
        way += to_edge[1:]
        here = way[-1]
        # Carry straight on while the next part hasn't been walked.
        while onward := [p for p in near[here] if frozenset((here, p)) in left]:
            left.remove(frozenset((here, onward[0])))
            here = onward[0]
            way.append(here)
    return way


def spaced(way: list[tuple], step: float) -> list[tuple]:
    """Points every `step` metres along the way, ending where it ends."""
    points, short = [], step
    for a, b in zip(way, way[1:]):
        length = metres(a, b)
        while short <= length:
            share = short / length
            points.append((a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share))
            short += step
        short -= length
    if not points or points[-1] != way[-1]:
        points.append(way[-1])
    return points


def choose(areas: list[dict], near: dict, start: tuple, taken: set) -> tuple[dict | None, list[str]]:
    """The first area in the service's order that can be walked to and isn't taken, and the
    names passed over to get to it. `areas` are GeoJSON features; the order is the website's:
    chance found for each hour of searching."""
    passed = []
    for area in sorted(areas, key=lambda a: -a["properties"]["chance"] / a["properties"]["hours"]):
        about = area["properties"]
        if about["id"] in taken:
            continue
        if about["kind"] == "trail":
            goals = {point for line in corners(area["geometry"]) for point in line}
            if path(near, start, goals):
                return area, passed
        passed.append(about["name"])
    return None, passed
