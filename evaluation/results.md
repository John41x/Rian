# Which simple model best predicts where lost hikers are found? (Arizona, MapScore cases)

**Answer.** No model is convincingly better than circles. The one I would use is **C: circles weighted toward trails and roads**: it points the right way, has one well-supported idea behind it and stays calibrated, but its gain over circles is within noise. **Walking-time models (B, D) are worse than circles.**

**Cases.** 50 hikers of 64. Excluded (fixed before fitting): duplicate positions (Arizona20, 21, 22, 32, 35, 41, 75, 96, 107, 130), find identical to last-known point (38, 94, 95), 278 km entry error (103). All finds were within 9.7 km.

**Method.** 100 m grid over a 20 km disc; OSM ways/roads (today's data) and ~30 m terrarium elevation loaded to 20 km for every case. Leave-one-out. Find blurred by a 50 m Gaussian. Every model has the same outside-20-km probability (circles' tail) and a 0.1 % uniform floor. R = (0.5 − r)/0.5, r = share of map ranked above the find (+1 best, 0 random); not comparable with published MapScore numbers (different map size).

| held out, 50 hikers | mean log density /km² | R | median km² searched | mean km² | found in top 1 / 5 / 10 km² |
|---|---|---|---|---|---|
| A circles | −5.08 | 0.902 | 26.8 | 61.9 | 2 / 16 / 31 % |
| A2 published rings | −5.27 | 0.805 | 55.7 | 122.4 | 0 / 21 / 36 % |
| B walking time | −5.36 | 0.860 | 37.3 | 87.9 | 4 / 15 / 26 % |
| **C circles + trails** | −4.96 | 0.908 | 24.0 | 58.1 | 6 / 21 / 33 % |
| D walking + trails | −5.32 | 0.858 | 29.5 | 89.3 | 7 / 16 / 26 % |
| E = C + junctions + height | −4.88 | 0.915 | 23.6 | 53.2 | 9 / 21 / 30 % |

Difference from A, paired bootstrap 95 % interval:

| | log density | R | mean km² | median km² |
|---|---|---|---|---|
| A2 | −0.19 (−0.40, +0.01) | −0.096 (−0.152, −0.048) | +61 (+30, +96) | +29 (−7, +53) |
| B | **−0.29 (−0.46, −0.13)** | −0.041 (−0.069, −0.020) | +26 (+12, +43) | +10 (−4, +51) |
| C | +0.11 (−0.07, +0.29) | +0.006 (−0.008, +0.021) | −4 (−13, +5) | −3 (−10, +15) |
| D | −0.24 (−0.50, +0.00) | −0.044 (−0.081, −0.012) | +27 (+7, +51) | +3 (−2, +52) |
| E | +0.19 (−0.02, +0.41) | +0.014 (+0.000, +0.029) | −9 (−18, −0.2) | −3 (−13, +10) |

**Comparisons made:** 35 here (5 models × 7 measures), 28 on non-hikers, plus E against C after the fact (log density +0.08, −0.07 to +0.22). E's three "wins" barely exclude zero (R, mean area, top 1 km² +7 points, +0.2 to +16); with this many looks they are not reliable. Resampling by 40 location clusters: C −0.10 to +0.32, E −0.07 to +0.43.

**Calibration** (share of finds inside the area the model gives 25/50/75/90 %): A 24/46/70/90, B 28/48/65/90, C 24/47/69/90, D 23/47/65/88, E 19/44/71/87.

**Non-hiker check** (56 cases, refitted, 7 finds beyond 20 km): log density vs A: B −0.06 (−0.13, +0.01), C +0.02 (−0.07, +0.11), D −0.01 (−0.13, +0.10), E +0.01 (−0.09, +0.11). Nothing beats circles. E's junction and height effects **reverse sign**.

**Fitted on all hikers** (distance median = e^μ; σ of log distance)
- A: 2.72 km, σ 0.85. B: median walking time 70 min, σ 0.75, off-trail 1.5×.
- **C: 2.80 km, σ 0.83, trail factor 1 + 5.0·e^(−d/50 m)** (d = metres to nearest way); cell weight = lognormal_pdf(r)/r × factor, r ≥ 50 m, averaged over the cell, then normalised. Same s in all 50 folds; w 4.4–5.9.
- D: 52 min, σ 0.74, off-trail 1.0× (no slowdown wanted), w 3.4, s 50 m.
- E: 2.91 km, σ 0.84, w 12, s 25 m (edge of search grid), junction factor ×0.28 at a junction, lower ground ×0.35.

**Raw facts (hikers)**
- Find distance quartiles 1.55 / 2.84 / 5.20 km.
- Within 50 m of a way: 44 % of finds, 20 % of ground at the same distance (difference +9 to +38 points). Within 100 m: 56 % vs 32 %. This is the solid signal.
- 34 uphill, 12 downhill, 4 within ±10 m. 30 % of finds lower than the start vs 47 % of ground. Likely why walking time, which penalises climbing, does worse.

**A2 source.** Koester, *Lost Person Behavior* (2008), hiker, dry domain, as coded in github.com/dferguso/IGT4SAR (`IPP_EuclideanDistance2.py`): mountainous 1.6/3.2/6.4/19.2 km, flat 1.3/2.1/6.6/13.0 km (miles in the code; unit inferred from its multiplier). Not checked against the book; its ISRID data may include these cases.

**Weaknesses.** 50 cases from one dry state: effects under about 0.2 log units cannot be detected. Repeated start points and neighbouring incidents. Coordinates are of unknown accuracy, and some finds may have been logged onto a trail. OSM is current, not as of the incident; town streets count as ways. 100 m cells blur a 50 m trail effect. Only one walking-time formulation tried (lognormal(t)/t, Tobler), so B's loss does not rule out every terrain model.

Run: `sh run.sh` (after `fetch.py hikers`, `fetch.py others`). One bug fixed mid-run (elevation lookup for finds off the loaded map, non-hikers only); everything was rebuilt and rerun, hiker numbers unchanged.
