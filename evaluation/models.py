"""Per-case terrain features and the probability models.

Grid: 100 m cells, disc of radius 20 km centred on the last-known point (IPP). Every model gives each
cell a probability; it is piecewise constant, so fitting, scoring and ranking all use cell values.
  cell weight  = lognormal_pdf(v)/v * factors,  v = straight distance (A, C) or walking time (B, D)
  trail factor = 1 + w*exp(-dist_to_way/s)      (averaged over 16 points in each cell)
  junction     = 1 + wj*exp(-dist_to_junction/100 m)
  height       = exp(delta) for ground lower than the IPP, 1 for higher
run: models.py [hikers|others]   builds cached features (8 processes, resumable)
"""
import gzip, json, math, os, sys
from multiprocessing import Pool
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from scipy.special import erf
from common import DATA, HALF_M, M_LAT, load_cases

CELL = 100.0
N = 401                                   # cells per side; cell (200,200) is centred on the IPP
C0 = N // 2
AXIS = (np.arange(N) - C0) * CELL
X, Y = np.meshgrid(AXIS, AXIS)            # row = north, col = east
DISC = (np.hypot(X, Y) <= HALF_M).ravel()
CELLS = np.flatnonzero(DISC)
CELL_KM2 = (CELL / 1000) ** 2
K_GRID = [1, 1.5, 2, 3, 4, 6, 9, 13]      # off-trail walking time / on-trail walking time
S_GRID = [25, 50, 100, 200, 400, 800]     # trail distance scale, m
J_SCALE = 100.0
METRICS = ["dist"] + ["time%g" % k for k in K_GRID]


def elevation_sampler(c):
    """Bilinear heights from cached terrarium zoom-12 tiles. x, y are metres from the IPP."""
    coslat = math.cos(math.radians(c["lat"]))
    n = 2 ** 12 * 256

    def pixel(x, y):
        lat = np.radians(c["lat"] + y / M_LAT)
        lon = c["lon"] + x / (M_LAT * coslat)
        return (lon + 180) / 360 * n - .5, (1 - np.arcsinh(np.tan(lat)) / math.pi) / 2 * n - .5

    px0, py0 = pixel(-HALF_M - 500, HALF_M + 500)
    px1, py1 = pixel(HALF_M + 500, -HALF_M - 500)
    tx0, ty0, tx1, ty1 = int(px0) // 256, int(py0) // 256, int(px1 + 1) // 256, int(py1 + 1) // 256
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            rgb = np.asarray(Image.open(os.path.join(DATA, "dem", "%d_%d.png" % (tx, ty))).convert("RGB"), np.float32)
            mosaic[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = (
                rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768)

    def z(x, y):
        px, py = pixel(x, y)
        px, py = px - tx0 * 256, py - ty0 * 256
        i, j = np.floor(px).astype(int), np.floor(py).astype(int)
        u, v = px - i, py - j
        return ((mosaic[j, i] * (1 - u) + mosaic[j, i + 1] * u) * (1 - v)
                + (mosaic[j + 1, i] * (1 - u) + mosaic[j + 1, i + 1] * u) * v)
    return z


def load_ways(c):
    """Way segments (M,2,2) in metres, and junction points (nodes where 3+ segment ends meet)."""
    with gzip.open(os.path.join(DATA, "osm", c["ipp"] + ".json.gz"), "rt") as f:
        ways = json.load(f)
    coslat = math.cos(math.radians(c["lat"]))
    segs = []
    for w in ways:
        p = np.array(w, float)
        if len(p) < 2:
            continue
        xy = np.c_[(p[:, 1] - c["lon"]) * M_LAT * coslat, (p[:, 0] - c["lat"]) * M_LAT]
        segs.append(np.stack([xy[:-1], xy[1:]], 1))
    segs = np.concatenate(segs)
    nodes, degree = np.unique(np.round(segs.reshape(-1, 2), 1), axis=0, return_counts=True)
    return segs, nodes[degree >= 3]


def densify(segs, step=10.0):
    length = np.hypot(*(segs[:, 1] - segs[:, 0]).T)
    n = np.ceil(length / step).astype(int) + 1          # includes both ends
    owner = np.repeat(np.arange(len(segs)), n)
    t = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / np.repeat(n - 1 + (n == 1), n)
    return segs[owner, 0] + t[:, None] * (segs[owner, 1] - segs[owner, 0]), owner


def walking_times(z, trail_points, owner):
    """Seconds from the IPP to every cell, for each off-trail slowdown k. Tobler, 16 directions."""
    col = np.round(trail_points[:, 0] / CELL).astype(int) + C0
    row = np.round(trail_points[:, 1] / CELL).astype(int) + C0
    inside = (col >= 0) & (col < N) & (row >= 0) & (row < N)
    node = np.where(inside, row * N + col, -1)
    # grid steps that a way actually follows
    step = (owner[1:] == owner[:-1]) & (node[1:] >= 0) & (node[:-1] >= 0) & (node[1:] != node[:-1])
    a, b = node[:-1][step], node[1:][step]
    on_trail = np.unique(np.concatenate([a * N * N + b, b * N * N + a]))

    idx = np.arange(N * N).reshape(N, N)
    src, dst, sec = [], [], []
    moves = [(dr, dc) for dr in (-2, -1, 0, 1, 2) for dc in (-2, -1, 0, 1, 2)
             if (dr or dc) and sorted((abs(dr), abs(dc))) in ([0, 1], [1, 1], [1, 2])]
    for dr, dc in moves:
        s = idx[max(0, -dr):N - max(0, dr), max(0, -dc):N - max(0, dc)].ravel()
        d = s + dr * N + dc
        length = CELL * math.hypot(dr, dc)
        pieces = int(math.ceil(length / 34))
        x0, y0 = X.ravel()[s], Y.ravel()[s]
        total, prev = 0.0, z(x0, y0)
        for i in range(1, pieces + 1):
            cur = z(x0 + dc * CELL * i / pieces, y0 + dr * CELL * i / pieces)
            slope = (cur - prev) / (length / pieces)
            total = total + (length / pieces) * 3.6 / (6.0 * np.exp(-3.5 * np.abs(slope + 0.05)))
            prev = cur
        src.append(s); dst.append(d); sec.append(total)
    src, dst, sec = np.concatenate(src), np.concatenate(dst), np.concatenate(sec)
    trail_edge = np.isin(src.astype(np.int64) * N * N + dst, on_trail)
    out = []
    for k in K_GRID:
        graph = csr_matrix((np.where(trail_edge, sec, sec * k), (src, dst)), shape=(N * N, N * N))
        out.append(dijkstra(graph, indices=C0 * N + C0).astype(np.float32)[CELLS])
    return out


def find_weights(fx, fy, sigma=50.0):
    """Probability mass of the Gaussian-blurred find position in each nearby cell."""
    col, row = int(round(fx / CELL)) + C0, int(round(fy / CELL)) + C0
    where, w = [], []
    cdf = lambda v: .5 * (1 + erf(v / (sigma * math.sqrt(2))))
    for r in range(row - 3, row + 4):
        for c in range(col - 3, col + 4):
            if 0 <= r < N and 0 <= c < N and DISC[r * N + c]:
                m = ((cdf(AXIS[c] + CELL / 2 - fx) - cdf(AXIS[c] - CELL / 2 - fx))
                     * (cdf(AXIS[r] + CELL / 2 - fy) - cdf(AXIS[r] - CELL / 2 - fy)))
                if m > 1e-6:
                    where.append(np.searchsorted(CELLS, r * N + c)); w.append(m)
    return np.array(where), np.array(w)          # weights sum to <1 only if the find is near/over 20 km


def feature_path(c):
    return os.path.join(DATA, "features", c["name"] + ".npz")


def build(c):
    if os.path.exists(feature_path(c)):
        return c["name"]
    z = elevation_sampler(c)
    segs, junctions = load_ways(c)
    pts, owner = densify(segs)
    tree = cKDTree(pts)
    cx, cy = X.ravel()[CELLS], Y.ravel()[CELLS]
    jtree = cKDTree(junctions)
    gs = np.zeros((len(S_GRID), len(CELLS))); gj = np.zeros(len(CELLS)); gsj = np.zeros_like(gs)
    near50 = np.zeros(len(CELLS)); near100 = np.zeros(len(CELLS))
    offsets = (-37.5, -12.5, 12.5, 37.5)
    for ox in offsets:
        for oy in offsets:
            q = np.c_[cx + ox, cy + oy]
            dt = tree.query(q)[0]
            j = np.exp(-jtree.query(q)[0] / J_SCALE)
            gj += j / 16
            near50 += (dt <= 50) / 16; near100 += (dt <= 100) / 16
            for i, s in enumerate(S_GRID):
                e = np.exp(-dt / s)
                gs[i] += e / 16; gsj[i] += e * j / 16
    zc = z(cx, cy)
    z_ipp = float(z(np.array(0.0), np.array(0.0)))
    low = np.where(zc < z_ipp, 1.0, np.where(zc > z_ipp, 0.0, 0.5))
    where, w = find_weights(c["fx"], c["fy"])
    r = np.maximum(np.hypot(cx, cy), 50.0)
    data = dict(dist=r, low=low, gs=gs, gj=gj, gsj=gsj, near50=near50, near100=near100, find_idx=where, find_w=w,
                find_way_m=tree.query([c["fx"], c["fy"]])[0],
                find_dz=float(z(np.clip(c["fx"], -HALF_M, HALF_M), np.clip(c["fy"], -HALF_M, HALF_M))) - z_ipp, n_segments=len(segs))
    for k, t in zip(K_GRID, walking_times(z, pts, owner)):
        data["time%g" % k] = np.maximum(t, 30.0)
    np.savez(feature_path(c) + ".tmp.npz", **{k: np.asarray(v, np.float32) if k != "find_idx" else v
                                              for k, v in data.items()})
    os.replace(feature_path(c) + ".tmp.npz", feature_path(c))
    return c["name"]


if __name__ == "__main__":
    os.makedirs(os.path.join(DATA, "features"), exist_ok=True)
    cases = load_cases((sys.argv[1:] or ["hikers"])[0] == "hikers")[0]
    have = [c for c in cases if os.path.exists(os.path.join(DATA, "osm", c["ipp"] + ".json.gz"))]
    print("building", len(have), "of", len(cases), flush=True)
    with Pool(6) as pool:
        for i, name in enumerate(pool.imap_unordered(build, have)):
            print(i + 1, name, flush=True)
