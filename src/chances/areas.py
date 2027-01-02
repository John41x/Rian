"""Search areas a person can take on, made from trail sections. Pure functions.

Neighbouring sections of a trail are joined into stretches. Every grid cell belongs to the
nearest stretch: within 50 m it is part of the stretch, farther it is off-trail ground.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass
from uuid import NAMESPACE_URL, UUID, uuid5

import numpy as np
import shapely
from rasterio.warp import transform, transform_geom

from src.chances.model import CELL_M, Grid
from src.sources.match import to_metres, utm_epsg

STRETCH_UP_TO_M = 1500
LEFTOVER_M = 400  # shorter than this joins its neighbour even if that makes a long stretch
SHORT_UNNAMED_M = 500
TINY_M = 250  # not worth sending someone to on its own
TINY_REACH_M = 750  # how far a tiny piece may be from the stretch it is added to
ON_TRAIL_M = 50
TRAIL_M_PER_HOUR = 2000
OFF_TRAIL_M2_PER_HOUR = 1000 * 20  # 1 km/h, passes 20 m wide
CELL_M2 = CELL_M ** 2


@dataclass
class Stretch:
    sections: list[dict]  # GeoJSON features, as list_sections returns them
    way_name: str | None
    official: bool | None
    length_m: float
    ends: set
    name: str = ""

    @property
    def key(self) -> str:
        return min(s["properties"]["id"] for s in self.sections)

    def absorb(self, other: "Stretch") -> None:
        self.sections += other.sections
        self.length_m += other.length_m
        self.ends |= other.ends

    def lines(self) -> list:
        return [s["geometry"]["coordinates"] for s in self.sections]

    def identity(self) -> str:
        return ",".join(sorted(s["properties"]["id"] for s in self.sections))


@dataclass
class Area:
    id: UUID
    name: str
    kind: str  # "trail" or "off_trail"
    geometry: dict  # GeoJSON
    official: bool | None
    length_m: float | None  # of trail
    ground_m2: float  # the cells that belong to it
    hours: float  # to search it


def grid_for(bbox: tuple) -> Grid:
    """50 m cells over the trail's box, in its UTM zone."""
    west, south, east, north = bbox
    epsg = utm_epsg((west + east) / 2, (south + north) / 2)
    xs, ys = transform("EPSG:4326", f"EPSG:{epsg}", [west, east, west, east],
                       [south, south, north, north])
    left, bottom = math.floor(min(xs)), math.floor(min(ys))
    return Grid(epsg, left, bottom, math.ceil((max(xs) - left) / CELL_M),
                math.ceil((max(ys) - bottom) / CELL_M))


def _merge(stretches: list[Stretch], may_join) -> list[Stretch]:
    """Join touching stretches, shortest pairs first, until no pair may join."""
    stretches = sorted(stretches, key=lambda s: s.key)
    while True:
        touching = defaultdict(list)
        for index, stretch in enumerate(stretches):
            for end in stretch.ends:
                touching[end].append(index)
        pairs = sorted({(stretches[a].length_m + stretches[b].length_m, a, b)
                        for group in touching.values() for a in group for b in group
                        if a != b and may_join(stretches[a], stretches[b])})
        used = set()
        for _, host, guest in pairs:
            if host not in used and guest not in used:
                stretches[host].absorb(stretches[guest])
                used |= {host, guest}
                stretches[guest] = None
        if not used:
            return stretches
        stretches = [s for s in stretches if s is not None]


def _alike(a: Stretch, b: Stretch) -> bool:
    return (a.way_name, a.official) == (b.way_name, b.official)


def join_sections(sections: list[dict]) -> list[Stretch]:
    """Stretches of about 1 to 1.5 km. Official and unofficial are never joined."""
    stretches = []
    for section in sections:
        properties, line = section["properties"], section["geometry"]["coordinates"]
        stretches.append(Stretch([section], properties["way_name"], properties["official"],
                                 properties["length_m"],
                                 {tuple(line[0]), tuple(line[-1])}))
    stretches = _merge(stretches, lambda a, b: _alike(a, b)
                       and a.length_m + b.length_m <= STRETCH_UP_TO_M)
    stretches = _merge(stretches, lambda a, b: _alike(a, b)
                       and min(a.length_m, b.length_m) < LEFTOVER_M)
    # A short unnamed path goes with the trail it comes off, if that is the same kind.
    stretches = _merge(stretches, lambda a, b: _short_unnamed(b) and a.official == b.official
                       and a.length_m + b.length_m <= STRETCH_UP_TO_M + SHORT_UNNAMED_M
                       and (a.way_name is not None or a.length_m >= b.length_m))
    return _add_tiny(_gather_spurs(stretches))


def _add_tiny(stretches: list[Stretch]) -> list[Stretch]:
    """What is left too short to search alone goes with the nearest stretch of its kind.

    Touching or not, named or not, but never official with unofficial.
    """
    if not stretches:
        return stretches
    epsg = utm_epsg(*stretches[0].lines()[0][0][:2])
    shapes = {s.key: shapely.MultiLineString([list(to_metres(line, epsg).coords)
                                              for line in s.lines()]) for s in stretches}
    stretches = sorted(stretches, key=lambda s: (s.length_m, s.key))
    for tiny in list(stretches):
        if tiny.length_m >= TINY_M:
            continue
        shape = shapes[tiny.key]
        near = [(round(shape.distance(shapes[s.key])), s.length_m, s.key, s) for s in stretches
                if s is not tiny and s.official == tiny.official]
        if not near or min(near)[0] > TINY_REACH_M:
            continue
        host = min(near)[3]
        joined = shapely.MultiLineString([*shapes[host.key].geoms, *shape.geoms])
        stretches.remove(tiny)
        host.absorb(tiny)  # may change its key
        shapes[host.key] = joined
    return stretches


def _short_unnamed(stretch: Stretch) -> bool:
    return stretch.way_name is None and stretch.length_m < SHORT_UNNAMED_M


def _names_met(stretches: list[Stretch]) -> dict:
    """Each point where a named trail runs, to the names there."""
    met = defaultdict(set)
    for stretch in stretches:
        for section in stretch.sections:
            name, line = section["properties"]["way_name"], section["geometry"]["coordinates"]
            if name:
                for point in (line[0], line[-1]):
                    met[tuple(point)].add(name)
    return met


def _gather_spurs(stretches: list[Stretch]) -> list[Stretch]:
    """The short spurs off one trail are searched together, though they don't touch.

    This is for spurs of the other kind from their trail, such as unofficial paths off an
    official one, which are never joined to it.
    """
    met = _names_met(stretches)
    spurs, kept = defaultdict(list), []
    for stretch in stretches:
        beside = sorted(set().union(*(met.get(end, set()) for end in stretch.ends)))
        if _short_unnamed(stretch) and beside:
            spurs[beside[0], str(stretch.official)].append(stretch)
        else:
            kept.append(stretch)
    for _, group in sorted(spurs.items()):
        group.sort(key=lambda s: (_middle(s), s.key))  # west to east, so neighbours go together
        host = group[0]
        for spur in group[1:]:
            if host.length_m + spur.length_m <= STRETCH_UP_TO_M:
                host.absorb(spur)
            else:
                kept.append(host)
                host = spur
        kept.append(host)
    return kept


def _middle(stretch: Stretch) -> tuple[float, float]:
    points = [p for line in stretch.lines() for p in line]
    return sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)


def _side(point: tuple, centre: tuple) -> str:
    east = (point[0] - centre[0]) * math.cos(math.radians(centre[1]))
    north = point[1] - centre[1]
    if abs(north) > abs(east):
        return "north" if north > 0 else "south"
    return "east" if east > 0 else "west"


def _qualify(group: list[Stretch], words: list[list[str]]) -> None:
    """Add to each name the first of its words that no other in the group has."""
    taken = Counter(word for options in words for word in dict.fromkeys(options))
    for stretch, options in zip(group, words):
        stretch.name += next((word for word in options if taken[word] == 1), "")


def _closest_named(stretches: list[Stretch]) -> dict:
    """Each unnamed stretch's key to the named trail that comes nearest to it."""
    points, names = [], []
    for stretch in stretches:
        for section in stretch.sections:
            if name := section["properties"]["way_name"]:
                points += section["geometry"]["coordinates"]
                names += [name] * len(section["geometry"]["coordinates"])
    unnamed = [s for s in stretches if s.way_name is None]
    if not points or not unnamed:
        return {}
    tree = shapely.STRtree(shapely.points(points))
    nearest = tree.query_nearest([shapely.MultiPoint([p for line in s.lines() for p in line])
                                  for s in unnamed], all_matches=False)
    return {unnamed[i].key: names[j] for i, j in zip(*nearest)}


def name_stretches(stretches: list[Stretch]) -> None:
    """Plain names, each used once: the trail, then what it meets or which side it is."""
    met, closest = _names_met(stretches), _closest_named(stretches)
    for stretch in stretches:
        if stretch.way_name:
            stretch.name = stretch.way_name
            continue
        beside = sorted(set().union(*(met.get(end, set()) for end in stretch.ends)))
        word = "path" if len(stretch.sections) == 1 else "paths"
        if beside:
            where = f" off {beside[0]}"
        else:
            where = f" by {closest[stretch.key]}" if stretch.key in closest else ""
        stretch.name = f"Unnamed {word}{where}"

    groups = defaultdict(list)
    for stretch in stretches:
        groups[stretch.name].append(stretch)
    for name, group in groups.items():
        if len(group) < 2:
            continue
        middles = [_middle(s) for s in group]
        centre = (sum(m[0] for m in middles) / len(group), sum(m[1] for m in middles) / len(group))
        words = []
        for stretch, middle in zip(group, middles):
            others = sorted({n for end in stretch.ends for n in met.get(end, ()) if n not in name})
            words.append([f" near {other}" for other in others]
                         + [f", {_side(middle, centre)} end"])
        _qualify(group, words)

    totals, seen = Counter(s.name for s in stretches), Counter()
    for stretch in sorted(stretches, key=lambda s: (_middle(s), s.key)):
        name = stretch.name
        if totals[name] > 1:
            seen[name] += 1
            stretch.name = f"{name}, {seen[name]}"


def _off_trail_shape(grid: Grid, cells: np.ndarray) -> dict:
    """The outline of a set of cells, as GeoJSON in lon/lat."""
    rows, columns = np.divmod(cells, grid.columns)
    # Neighbours in a row become one box first, which makes the union quick.
    first = np.flatnonzero(np.diff(cells, prepend=-9) != 1)
    first = np.union1d(first, np.flatnonzero(np.diff(rows, prepend=-9) != 0))
    last = np.append(first[1:], len(cells)) - 1
    boxes = shapely.box(grid.west + columns[first] * CELL_M, grid.south + rows[first] * CELL_M,
                        grid.west + (columns[last] + 1) * CELL_M,
                        grid.south + (rows[first] + 1) * CELL_M)
    outline = shapely.union_all(boxes).simplify(0)
    return transform_geom(f"EPSG:{grid.epsg}", "EPSG:4326",
                          shapely.geometry.mapping(outline), precision=6)


def _off_trail_name(stretch: Stretch) -> str:
    name = stretch.name if stretch.way_name else "u" + stretch.name[1:]  # "unnamed paths"
    return f"Off trail near {name}"


def build_areas(sections: list[dict], grid: Grid) -> tuple[list[Area], np.ndarray, np.ndarray]:
    """The areas, which of them each cell belongs to, and each cell's distance to a trail."""
    stretches = join_sections(sections)
    name_stretches(stretches)
    stretches.sort(key=lambda s: s.name)

    segments, owners = [], []
    for number, stretch in enumerate(stretches):
        for line in stretch.lines():
            points = np.array(to_metres(line, grid.epsg).coords)
            segments.append(np.stack([points[:-1], points[1:]], axis=1))
            owners += [number] * (len(points) - 1)
    tree = shapely.STRtree(shapely.linestrings(np.concatenate(segments)))
    found, distance = tree.query_nearest(shapely.points(*grid.centres()),
                                         all_matches=False, return_distance=True)
    trail_m = np.empty(grid.size)
    trail_m[found[0]] = distance
    nearest = np.empty(grid.size, dtype=int)
    nearest[found[0]] = np.array(owners)[found[1]]

    areas, cells = [], np.empty(grid.size, dtype=np.int32)
    on_trail = trail_m <= ON_TRAIL_M
    for number, stretch in enumerate(stretches):
        mine = np.flatnonzero(on_trail & (nearest == number))
        cells[mine] = len(areas)
        areas.append(Area(
            uuid5(NAMESPACE_URL, f"rian:area:{stretch.identity()}"), stretch.name, "trail",
            {"type": "MultiLineString", "coordinates": stretch.lines()}, stretch.official,
            stretch.length_m, len(mine) * CELL_M2, stretch.length_m / TRAIL_M_PER_HOUR))
    for number, stretch in enumerate(stretches):
        mine = np.flatnonzero(~on_trail & (nearest == number))
        if not len(mine):
            continue
        cells[mine] = len(areas)
        ground = len(mine) * CELL_M2
        areas.append(Area(
            uuid5(NAMESPACE_URL, f"rian:area:off:{stretch.identity()}"),
            _off_trail_name(stretch), "off_trail", _off_trail_shape(grid, mine),
            None, None, ground, ground / OFF_TRAIL_M2_PER_HOUR))
    return areas, cells, trail_m


def distance_facts(grid: Grid, seen: tuple[float, float], cells: np.ndarray, areas: list[Area],
                   limit: float) -> list[dict]:
    """For each area, what its chance rests on, all measured from the cells.

    `ring_share` is the area's part of all ground that far from where they were last seen.
    An area with no cells of its own has none.
    """
    x, y = grid.centres()
    distance = np.hypot(x - seen[0], y - seen[1])
    order = np.argsort(cells, kind="stable")
    starts = np.searchsorted(cells[order], np.arange(len(areas) + 1))
    facts = []
    for number, area in enumerate(areas):
        mine = distance[order[starts[number]:starts[number + 1]]]
        if not len(mine):
            facts.append({})
            continue
        near, far = float(mine.min()), float(mine.max())
        inner, outer = max(0.0, near - CELL_M / 2), far + CELL_M / 2
        facts.append({
            "near_m": round(near), "far_m": round(far),
            "reachable_share": round(float(np.mean(mine <= limit)), 3),
            "ring_share": min(1.0, area.ground_m2 / (math.pi * (outer ** 2 - inner ** 2))),
        })
    return facts
