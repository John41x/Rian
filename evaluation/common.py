"""Shared case loading. Exclusion rules are fixed here, before any model is fitted."""
import csv, math, os

EVAL = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(EVAL, "data")
CASES = os.path.join(EVAL, "cases.csv")
HALF_M = 20000.0          # every case: OSM + elevation over +/-20 km, models normalised on a 20 km disc
M_LAT = 111200.0


def offset_m(lat0, lon0, lat, lon):
    return ((lon - lon0) * M_LAT * math.cos(math.radians(lat0)), (lat - lat0) * M_LAT)


def load_cases(hikers=True):
    """(kept, excluded). Excluded: IPP == find (missing position), find > 100 km (entry error),
    exact duplicate of an earlier case's two positions (would leak in leave-one-out)."""
    kept, excluded, seen = [], [], {}
    for r in csv.DictReader(open(CASES)):
        cat = r["SubjectCategory"].strip()
        if (cat == "Hiker") != hikers:
            continue
        name = r["Case_Name"]
        try:
            la, lo, fa, fo = (float(r[k]) for k in ("IPP Lat", "IPP Lon", "Find Lat", "Find Lot"))
        except ValueError:
            excluded.append((name, "position missing"))
            continue
        fx, fy = offset_m(la, lo, fa, fo)
        d = math.hypot(fx, fy)
        key = (round(la, 4), round(lo, 4), round(fa, 4), round(fo, 4))
        if d < 1:
            excluded.append((name, "find position identical to last-known point"))
        elif d > 100000:
            excluded.append((name, "find %.0f km away: entry error" % (d / 1000)))
        elif key in seen:
            excluded.append((name, "duplicate positions of " + seen[key]))
        else:
            seen[key] = name
            kept.append(dict(name=name, cat=cat, lat=la, lon=lo, fx=fx, fy=fy, d=d,
                             ipp="%.4f_%.4f" % (la, lo)))
    return kept, excluded
