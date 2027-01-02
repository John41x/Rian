"""Pull the little the design prototype needs out of the cached trail data.

Run from the repo root with the service's Python (rasterio, numpy):
    python -B web/design/extract.py > web/design/geo.json
"""

import json
import math
import sys
from datetime import date

import rasterio
from rasterio.warp import transform

sys.path.insert(0, ".")
from src.sources import daylight  # noqa: E402

CACHE = "data/trails/cathedral-rock"
MAIN, TEMPLETON = 205239308, 174807763
BOX = (-111.806, 34.810, -111.778, 34.833)  # west, south, east, north
TEMPLETON_AT = [-111.789545, 34.82224]  # where Templeton crosses Cathedral Rock Trail
FORK_AT = [-111.7915004, 34.8194251]  # where an informal path leaves the upper trail
TEMPLETON_WEST_END = [-111.7961245, 34.8237513]  # next junction each way along Templeton
TEMPLETON_EAST_END = [-111.7891268, 34.8211109]


def load(name):
    with open(f"{CACHE}/{name}.json") as file:
        return json.load(file)


def metres(a, b):
    scale = math.cos(math.radians(34.82))
    return math.hypot((b[0] - a[0]) * scale * 111320, (b[1] - a[1]) * 110950)


def measured(line):
    total = [0.0]
    for a, b in zip(line, line[1:]):
        total.append(total[-1] + metres(a, b))
    return total


def point_at(line, along, distance):
    for i in range(1, len(line)):
        if along[i] >= distance:
            t = (distance - along[i - 1]) / ((along[i] - along[i - 1]) or 1)
            return [p + t * (q - p) for p, q in zip(line[i - 1], line[i])]
    return line[-1]


def heights(points):
    """Bilinear samples from the 3DEP grid, in metres."""
    with rasterio.open(f"{CACHE}/dem.tif") as dem:
        grid = dem.read(1)
        xs, ys = transform("EPSG:4326", dem.crs, [p[0] for p in points], [p[1] for p in points])
        out = []
        for x, y in zip(xs, ys):
            col, row = ~dem.transform * (x, y)
            col, row = col - 0.5, row - 0.5
            c, r = int(col), int(row)
            dx, dy = col - c, row - r
            top = grid[r, c] * (1 - dx) + grid[r, c + 1] * dx
            bottom = grid[r + 1, c] * (1 - dx) + grid[r + 1, c + 1] * dx
            out.append(float(top * (1 - dy) + bottom * dy))
        return out


def rounded(line):
    return [[round(x, 6), round(y, 6)] for x, y in line]


def inside(point):
    return BOX[0] <= point[0] <= BOX[2] and BOX[1] <= point[1] <= BOX[3]


source = load("trails")
features = source["data"]["features"]
lines = {f["properties"]["id"]: f["geometry"]["coordinates"]
         for f in features if f["geometry"]["type"] == "LineString"}

main = lines[MAIN]
along = measured(main)
length = along[-1]

# Every 6 m, then a light three-point smoothing to take the grid's steps out.
count = math.ceil(length / 6)
at = [length * i / count for i in range(count + 1)]
raw = heights([point_at(main, along, d) for d in at])
smooth = [sum(raw[max(i - 1, 0):i + 2]) / len(raw[max(i - 1, 0):i + 2]) for i in range(len(raw))]
profile = [[round(d, 1), round(h, 1)] for d, h in zip(at, smooth)]


def junction(point):
    return round(along[min(range(len(main)), key=lambda i: metres(main[i], point))], 1)


templeton = lines[TEMPLETON]


def node(point):
    return min(range(len(templeton)), key=lambda i: metres(templeton[i], point))


cross, west, east = node(TEMPLETON_AT), node(TEMPLETON_WEST_END), node(TEMPLETON_EAST_END)

sunrise = daylight.parse(date(2027, 1, 2), 34.82, -111.7932)["sunrise"]
sunset = load("daylight")["data"]["sunset"]

json.dump({
    "attribution": f"{source['attribution']}; elevation USGS 3DEP",
    "fetched_at": source["fetched_at"],
    "sunset": sunset,
    "sunrise": sunrise,
    "junctions": {"templeton": junction(TEMPLETON_AT), "fork": junction(FORK_AT)},
    "main": {"line": rounded(main), "profile": profile},
    "templeton_west": rounded(templeton[cross:west + 1]),
    "templeton_east": rounded(templeton[east:cross + 1][::-1]),
    "features": [
        {"type": "Feature",
         "properties": {k: f["properties"].get(k) for k in ("id", "name", "official", "walkway", "ele")},
         "geometry": f["geometry"] if f["geometry"]["type"] == "Point"
         else {"type": "LineString", "coordinates": rounded(f["geometry"]["coordinates"])}}
        for f in features
        if (inside(f["geometry"]["coordinates"]) if f["geometry"]["type"] == "Point"
            else any(inside(p) for p in f["geometry"]["coordinates"]))
    ],
}, sys.stdout, separators=(",", ":"))
