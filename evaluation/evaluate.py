"""Leave-one-out fit and held-out scoring of models A, A2, B, C, D, E. Writes results_<kind>.json.
usage: evaluate.py [hikers|others]   (run models.py first)

Fitting: maximum likelihood plus weak normal priors, training cases only. The grid-valued parameters
(k, s) are picked by the same penalised likelihood; E's base model (A-D) is picked by training AIC.
MapScore R = (0.5 - r)/0.5, r = share of the map ranked above the find cell (ties count half); +1 best, 0 random.
"""
import json, math, os, sys
from multiprocessing import Pool
for v in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
    os.environ[v] = "1"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from scipy.optimize import minimize
from scipy.stats import norm
from common import DATA, HALF_M, load_cases
from models import CELL_KM2, K_GRID, S_GRID, CELLS, X, Y, feature_path

NB = 1000
LO, HI = math.log(25), math.log(4e6)
LNB = LO + (np.arange(NB) + .5) * (HI - LO) / NB
EPS = 0.001                      # fixed uniform floor, identical in every model
DISC_KM2 = len(CELLS) * CELL_KM2
MILE = 1.6093472
# Koester, Lost Person Behavior (2008), hiker, dry domain, 25/50/75/95 % distances in miles, as coded in
# github.com/dferguso/IGT4SAR IPP_EuclideanDistance2.py
KOESTER = {"Mountainous": [1.0, 2.0, 4.0, 11.9], "Flat": [0.8, 1.3, 4.1, 8.1]}
PRIORS = {"lnsig": (0.0, 0.7), "beta": (0.0, 2.0), "betaj": (0.0, 2.0), "delta": (0.0, 1.0)}
MU_PRIOR = {"dist": (math.log(2000), 2.0), "time": (math.log(1800), 2.0)}
BOUNDS = {"mu": (3, 13), "lnsig": (-2, 1.5), "beta": (-3, 6), "betaj": (-3, 6), "delta": (-3, 3)}


class Case:
    def __init__(self, meta):
        self.meta = meta
        f = dict(np.load(feature_path(meta)))
        self.f = f
        idx, self.w = f["find_idx"].astype(int), f["find_w"].astype(float)
        self.out = 1 - self.w.sum() if self.w.sum() < .99 else 0.0
        low = f["low"].astype(float)
        self.H, self.find = {}, {}
        for m in ["dist"] + ["time%g" % k for k in K_GRID]:
            b = np.clip(((np.log(f[m]) - LO) / (HI - LO) * NB).astype(int), 0, NB - 1)
            H = np.zeros((len(S_GRID), 2, 4, NB))          # [s][high, low][1, g, gj, g*gj][bin]
            for i in range(len(S_GRID)):
                for t, col in enumerate((None, f["gs"][i], f["gj"], f["gsj"][i])):
                    col = np.ones_like(low) if col is None else col
                    H[i, 0, t] = np.bincount(b, col * (1 - low), NB)
                    H[i, 1, t] = np.bincount(b, col * low, NB)
            self.H[m] = H
            self.find[m] = LNB[b[idx]]
        self.terms = [np.stack([np.ones(len(idx)), f["gs"][i][idx], f["gj"][idx], f["gsj"][i][idx]])
                      for i in range(len(S_GRID))]
        self.low = low[idx]


class Train:
    """Stacked training arrays for one metric and one s."""
    def __init__(self, cases, metric, si):
        cases = [c for c in cases if c.out == 0]
        self.H = np.stack([c.H[metric][si] for c in cases])          # n,2,4,NB
        width = max(len(c.w) for c in cases)
        pad = lambda a: np.pad(a, [(0, 0)] * (a.ndim - 1) + [(0, width - a.shape[-1])])
        self.w = np.stack([pad(c.w) for c in cases])
        self.lnv = np.stack([pad(c.find[metric]) for c in cases])
        self.terms = np.stack([pad(c.terms[si]) for c in cases])     # n,4,width
        self.low = np.stack([pad(c.low) for c in cases])

    def loglik(self, p):
        mu, sig = p["mu"], math.exp(p["lnsig"])
        wt, wj = math.expm1(p.get("beta", 0)), math.expm1(p.get("betaj", 0))
        ed = math.exp(p.get("delta", 0))
        coef = np.array([1, wt, wj, wt * wj])
        lr = lambda x: -(x - mu) ** 2 / (2 * sig * sig) - 2 * x
        ring = lr(LNB)
        top = ring.max()
        Z = ((self.H[:, 0] + ed * self.H[:, 1]).transpose(0, 2, 1) @ coef) @ np.exp(ring - top)
        fac = np.einsum("ntq,t->nq", self.terms, coef) * (1 + (ed - 1) * self.low)
        P = (self.w * np.exp(lr(self.lnv) - top) * fac).sum(1)
        return float(np.sum(np.log(P + 1e-300) - np.log(Z + 1e-300)))


def logprior(p, metric):
    m, s = MU_PRIOR["dist" if metric == "dist" else "time"]
    total = -(p["mu"] - m) ** 2 / (2 * s * s)
    for k, (m, s) in PRIORS.items():
        if k in p:
            total -= (p[k] - m) ** 2 / (2 * s * s)
    return total


def fit_one(train, metric, names):
    x0 = [math.log(2500) if metric == "dist" else math.log(3000)] + [0.0] * (len(names) - 1)

    def loss(x):
        p = dict(zip(names, x))
        return -(train.loglik(p) + logprior(p, metric))

    r = minimize(loss, x0, method="L-BFGS-B", bounds=[BOUNDS[n] for n in names])
    p = {n: float(v) for n, v in zip(names, r.x)}
    return r.fun, p, train.loglik(p)


def fit(cases, model, cache):
    """Best parameters over the (k, s) grid for one of A, B, C, D, or 'X+' = X plus junction and height."""
    base, extra = model[0], model.endswith("+")
    names = ["mu", "lnsig"] + (["beta"] if base in "CD" else []) + (["betaj", "delta"] if extra else [])
    metrics = ["time%g" % k for k in K_GRID] if base in "BD" else ["dist"]
    sis = range(len(S_GRID)) if base in "CD" else [0]
    best = None
    for m in metrics:
        for si in sis:
            if (m, si) not in cache:
                cache[m, si] = Train(cases, m, si)
            loss, p, ll = fit_one(cache[m, si], m, names)
            if best is None or loss < best[0]:
                best = (loss, dict(p, metric=m, si=si), ll)
    npar = len(names) + (base in "BD") + (base in "CD")
    return dict(best[1], base=base, extra=extra, aic=2 * npar - 2 * best[2])


def fit_all(cases):
    cache = {}
    fits = {m: fit(cases, m, cache) for m in "ABCD"}
    base = min(fits, key=lambda m: fits[m]["aic"])
    fits["E"] = fit(cases, base + "+", cache)
    return fits


def density(case, p):
    """Probability of each disc cell given the find is inside the disc (uniform floor not yet added)."""
    f = case.f
    lnv = np.log(f[p["metric"]].astype(float))
    q = -(lnv - p["mu"]) ** 2 / (2 * math.exp(2 * p["lnsig"])) - 2 * lnv
    out = np.exp(q - q.max())
    i = p["si"]
    wt = math.expm1(p.get("beta", 0)) if p["base"] in "CD" else 0.0
    wj = math.expm1(p.get("betaj", 0))
    out *= 1 + wt * f["gs"][i] + wj * f["gj"] + wt * wj * f["gsj"][i]
    out *= 1 + math.expm1(p.get("delta", 0)) * f["low"]
    return out / out.sum()


def koester(case):
    """Ring model: equal density within each ring; the last 5 % is spread from r95 to 40 km."""
    r = np.hypot(X.ravel()[CELLS], Y.ravel()[CELLS])
    edges = [0] + [d * MILE * 1000 for d in KOESTER[case.meta["terrain"]]] + [40000]
    out = np.zeros(len(r))
    for lo, hi, mass in zip(edges[:-1], edges[1:], (.25, .25, .25, .20, .05)):
        inring = (r >= lo) & (r < hi)
        out[inring] = mass / (math.pi * (hi ** 2 - lo ** 2) / 1e6) * CELL_KM2
    return out / out.sum(), 1 - out.sum()


def score(case, dens, p_out):
    p = (1 - p_out) * ((1 - EPS) * dens + EPS / len(dens))
    idx, w = case.f["find_idx"].astype(int), case.w
    srt = np.sort(p)
    cum = np.concatenate([[0], np.cumsum(srt)])
    above, mass = [], []
    for v in p[idx]:
        lo, hi = np.searchsorted(srt, v, "left"), np.searchsorted(srt, v, "right")
        above.append((len(p) - hi + .5 * (hi - lo)) * CELL_KM2)
        mass.append(cum[-1] - cum[hi] + .5 * (cum[hi] - cum[lo]))
    above = np.append(above, DISC_KM2); mass = np.append(mass, 1.0)
    weight = np.append(w, case.out)
    weight = weight / weight.sum()
    density_at = (w * p[idx]).sum() / CELL_KM2 + case.out * p_out / DISC_KM2
    res = dict(logdens=math.log(density_at / (w.sum() + case.out)),
               R=float(weight @ ((.5 - above / DISC_KM2) / .5)), area=float(weight @ above),
               top1=float(weight @ (above <= 1)), top5=float(weight @ (above <= 5)),
               top10=float(weight @ (above <= 10)), p_out=float(p_out))
    for level in (25, 50, 75, 90):
        res["cal%d" % level] = float(weight @ (mass <= level / 100))
    return res


_cases = None


def fold(i):
    train = _cases[:i] + _cases[i + 1:]
    test = _cases[i]
    fits = fit_all(train)
    a = fits["A"]
    p_out = float(norm.sf((math.log(HALF_M) - a["mu"]) / math.exp(a["lnsig"])))
    res = {m: score(test, density(test, p), p_out) for m, p in fits.items()}
    if test.meta["cat"] == "Hiker":
        res["A2"] = score(test, *koester(test))
    return test.meta["name"], res, fits


def clusters(metas, within=2000):
    parent = list(range(len(metas)))
    def root(i):
        while parent[i] != i:
            i = parent[i]
        return i
    for i, a in enumerate(metas):
        for j, b in enumerate(metas[:i]):
            if math.hypot((a["lat"] - b["lat"]) * 111200, (a["lon"] - b["lon"]) * 93000) < within:
                parent[root(i)] = root(j)
    ids = [root(i) for i in range(len(metas))]
    return [np.flatnonzero(np.array(ids) == k) for k in sorted(set(ids))]


STATS = dict(logdens=("logdens", np.mean), R=("R", np.mean), area_median=("area", np.median),
             area_mean=("area", np.mean), top1=("top1", np.mean), top5=("top5", np.mean), top10=("top10", np.mean))


def summarise(per_case, metas, nboot=10000):
    rng = np.random.default_rng(1)
    models = list(per_case[0])
    col = lambda m, k: np.array([r[m][k] for r in per_case])
    n = len(per_case)
    draws = rng.integers(0, n, (nboot, n))
    groups = clusters(metas)
    cdraws = [np.concatenate([groups[g] for g in rng.integers(0, len(groups), len(groups))]) for _ in range(nboot)]
    out = {}
    for m in models:
        row = {name: float(fn(col(m, key))) for name, (key, fn) in STATS.items()}
        row.update({"cal%d" % l: float(col(m, "cal%d" % l).mean()) for l in (25, 50, 75, 90)})
        if m != "A":
            row["diff_vs_A"] = {}
            for name, (key, fn) in STATS.items():
                x, a = col(m, key), col("A", key)
                boot = fn(x[draws], axis=1) - fn(a[draws], axis=1)
                row["diff_vs_A"][name] = [float(fn(x) - fn(a)), float(np.percentile(boot, 2.5)),
                                          float(np.percentile(boot, 97.5))]
            d = col(m, "logdens") - col("A", "logdens")
            cb = [d[i].mean() for i in cdraws]
            row["logdens_cluster_ci"] = [float(np.percentile(cb, 2.5)), float(np.percentile(cb, 97.5))]
            row["cases_better_logdens"] = int((d > 0).sum())
        out[m] = row
    return out, len(groups)


def facts(cases):
    d = np.array([c.meta["d"] for c in cases]) / 1000
    way = np.array([float(c.f["find_way_m"]) for c in cases])
    dz = np.array([float(c.f["find_dz"]) for c in cases])
    r = np.hypot(X.ravel()[CELLS], Y.ravel()[CELLS])
    g50, g100, glow = [], [], []
    for c in cases:                       # ground in a ring at the same distance as the find
        ring = np.abs(r - min(c.meta["d"], HALF_M - 200)) <= max(100, .1 * c.meta["d"])
        g50.append(c.f["near50"][ring].mean()); g100.append(c.f["near100"][ring].mean())
        glow.append(c.f["low"][ring].mean())
    return dict(find_km_quartiles=[float(v) for v in np.percentile(d, [25, 50, 75])], find_km_max=float(d.max()),
                finds_within_50m_of_way=float((way <= 50).mean()), ground_same_distance_within_50m=float(np.mean(g50)),
                finds_within_100m_of_way=float((way <= 100).mean()), ground_same_distance_within_100m=float(np.mean(g100)),
                median_find_to_way_m=float(np.median(way)),
                downhill=int((dz < -10).sum()), level_within_10m=int((np.abs(dz) <= 10).sum()), uphill=int((dz > 10).sum()),
                share_lower=float((dz < 0).mean()), ground_same_distance_share_lower=float(np.mean(glow)),
                median_height_change_m=float(np.median(dz)))


if __name__ == "__main__":
    import csv
    from common import CASES
    kind = (sys.argv[1:] or ["hikers"])[0]
    kept, excluded = load_cases(kind == "hikers")
    terrain = {r["Case_Name"]: r["Terrain"].strip() for r in csv.DictReader(open(CASES))}
    for c in kept:
        c["terrain"] = terrain[c["name"]]
    missing = [c["name"] for c in kept if not os.path.exists(feature_path(c))]
    assert not missing, "no features for %s" % missing
    _cases = [Case(c) for c in kept]
    import multiprocessing
    with multiprocessing.get_context("fork").Pool(7) as pool:
        folds = pool.map(fold, range(len(_cases)), chunksize=1)
    per_case = [f[1] for f in folds]
    summary, ncl = summarise(per_case, kept)
    full = fit_all(_cases)
    for p in list(full.values()) + [q for f in folds for q in f[2].values()]:
        p["s_m"] = S_GRID[p["si"]] if p["base"] in "CD" else None
        p["k"] = float(p["metric"][4:]) if p["base"] in "BD" else None
        p["trail_strength_w"] = math.expm1(p["beta"]) if "beta" in p else None
    out = dict(kind=kind, n=len(kept), location_clusters_2km=ncl, excluded=excluded,
               cases=[c["name"] for c in kept], summary=summary, facts=facts(_cases),
               params_all_data=full, params_by_fold={f[0]: f[2] for f in folds},
               per_case={f[0]: f[1] for f in folds})
    json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "results_%s.json" % kind), "w"), indent=1)
    print(json.dumps({k: out[k] for k in ("n", "location_clusters_2km", "summary", "facts", "params_all_data")}, indent=1))
