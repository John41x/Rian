"""Fetch OSM ways/roads and terrarium elevation tiles for every case. Resumable: cached files are skipped.
usage: fetch.py [hikers|others]"""
import gzip, io, json, math, os, sys, time, urllib.error, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DATA, HALF_M, M_LAT, load_cases

UA = {"User-Agent": "trail-data-client/1.0"}
OVERPASS = "https://overpass-api.de/api/interpreter"
TILE = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/%d/%d.png"
HIGHWAYS = ("path|footway|track|bridleway|steps|cycleway|pedestrian|living_street|residential|unclassified|"
            "tertiary|secondary|primary|trunk|service|road|tertiary_link|secondary_link|primary_link|trunk_link")


def bbox(c, pad=300):
    a = (HALF_M + pad) / M_LAT
    b = a / math.cos(math.radians(c["lat"]))
    return c["lat"] - a, c["lon"] - b, c["lat"] + a, c["lon"] + b


def get(url, data=None, timeout=300):
    for attempt in range(8):
        try:
            rq = urllib.request.Request(url, data, UA)
            return urllib.request.urlopen(rq, timeout=timeout).read()
        except urllib.error.HTTPError as e:
            wait = 90 * (attempt + 1) if e.code == 429 else 30 * (attempt + 1)
            print("  HTTP", e.code, "waiting", wait, flush=True)
        except Exception as e:
            wait = 30 * (attempt + 1)
            print("  ", str(e)[:80], "waiting", wait, flush=True)
        time.sleep(wait)
    return None


def osm(c):
    path = os.path.join(DATA, "osm", c["ipp"] + ".json.gz")
    if os.path.exists(path):
        return True
    q = '[out:json][timeout:240][maxsize:805306368];way["highway"~"^(%s)$"](%.5f,%.5f,%.5f,%.5f);out skel geom qt;' % (
        (HIGHWAYS,) + bbox(c))
    for _ in range(3):
        raw = get(OVERPASS, urllib.parse.urlencode({"data": q}).encode())
        if raw is None:
            return False
        d = json.loads(raw)
        if d.get("remark"):          # partial result: never cache it
            print("  remark", d["remark"][:100], flush=True)
            time.sleep(60)
            continue
        ways = [[(p["lat"], p["lon"]) for p in w["geometry"]] for w in d["elements"]]
        with gzip.open(path + ".tmp", "wt") as f:
            json.dump(ways, f)
        os.replace(path + ".tmp", path)
        print("  osm", c["name"], len(ways), "ways", len(raw) // 10**6, "MB", flush=True)
        time.sleep(5)
        return True
    return False


def tile_xy(lat, lon):
    n = 2 ** 12
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


def dem(c):
    s, w, n, e = bbox(c, 600)
    x0, y0 = tile_xy(n, w)
    x1, y1 = tile_xy(s, e)
    ok = True
    for x in range(int(x0), int(x1) + 1):
        for y in range(int(y0), int(y1) + 1):
            path = os.path.join(DATA, "dem", "%d_%d.png" % (x, y))
            if os.path.exists(path):
                continue
            raw = get(TILE % (x, y), timeout=60)
            if raw is None:
                ok = False
                continue
            with open(path + ".tmp", "wb") as f:
                f.write(raw)
            os.replace(path + ".tmp", path)
            time.sleep(0.1)
    return ok


if __name__ == "__main__":
    kind = sys.argv[1] if len(sys.argv) > 1 else "hikers"
    cases = load_cases(kind == "hikers")[0]
    uniq = list({c["ipp"]: c for c in cases}.values())
    print(len(cases), "cases,", len(uniq), "distinct last-known points", flush=True)
    failed = []
    for i, c in enumerate(uniq):
        print(i + 1, c["name"], flush=True)
        if not (dem(c) and osm(c)):
            failed.append(c["name"])
    print("done; failed:", failed)
