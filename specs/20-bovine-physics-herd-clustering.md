# Spec 20: Bovine & Environmental Physics, Herd Clustering & Behavioral Kinematics

## 1. Module Overview & Purpose
Elevates Rian's mathematical state engine from pedestrian hiking assumptions to domain-accurate ungulate/bovine biomechanics, microclimate thermal refuging, piosphere resource attraction, and macro herd clustering.

---

## 2. Mathematical Formulations

### 2.1 Bovine Biomechanical Slope Impedance (`src/spatial/raster.py`, `src/spatial/service.py`)
Cattle avoid steep inclines due to weight distribution and hoof mechanics (Ganskopp & Vavra, 1987):
$$v_{\text{bovine}}(\theta) = v_{\text{base}} \cdot \exp\left(-4.8 \cdot \tan^2(\theta)\right) \quad \text{km/h}$$
Implement this as `bovine_slope_impedance(slope_deg)` (dimensionless multiplier) and `bovine_seconds_per_meter(slope_deg)` (travel-time cost). Strict slope bands:
- $|\theta| \le 18^\circ$: mild penalty from the exponential above.
- $18^\circ < |\theta| \le 30^\circ$: steep-band penalty, still finite.
- $|\theta| > 30^\circ \implies \text{Impedance } S(\theta) = +\infty$
- Base grazing transit speed $v_{\text{base}} = 4.2\text{ km/h}$.

Wire `bovine_slope_impedance` into `compute_friction_surface` only when `entity_class == EntityClass.COW` (and other livestock classes). `SpatialService.get_friction_surface_window` must fall back to synthetic terrain elevation (`elevation_m`) when PostGIS rasters are empty.

### 2.2 Thermal Hillshade & Canyon Refuging (`src/spatial/raster.py`)
Given elevation grid $Z(x,y)$, slope $\theta$, aspect $\alpha$, solar azimuth $\phi_{\text{sun}}$, and solar altitude $\gamma_{\text{sun}}$:
$$I_{\text{solar}}(x,y) = \max\left(0, \sin(\gamma_{\text{sun}})\cos(\theta) + \cos(\gamma_{\text{sun}})\sin(\theta)\cos(\phi_{\text{sun}} - \alpha)\right)$$
During warm daylight hours, shaded draws ($I_{\text{solar}} < 0.4$) receive a friction discount ($0.75\times$), while sun-baked south-facing ridges receive a friction penalty ($1.5\times$).

### 2.3 Piosphere Water Attraction Field (`src/spatial/raster.py`)
Models gravitational attraction toward water troughs and mineral stations:
$$M_{\text{water}}(x,y) = 1.0 - 0.35 \cdot \exp\left(-\frac{d_{\min}(x,y)}{250.0}\right)$$
where $d_{\min}(x,y)$ is distance in meters to the nearest water source.

### 2.4 Herd Clustering & Behavioral Kinematics (`src/tracking/herd_behavior.py`)
1. **Behavioral State Classification (`classify_behavior_state`)**:
   - `RESTING`: $v < 0.25\text{ m/s}$
   - `GRAZING`: $0.25 \le v \le 1.2\text{ m/s}$
   - `TRANSIT`: $1.2 < v \le 3.0\text{ m/s}$
   - `STAMPEDE_FLIGHT`: $v > 3.0\text{ m/s}$
2. **DBSCAN / Proximity Herd Clustering (`compute_herd_clusters`)**:
   - Groups active livestock tracks (`cow`, `horse`, `sheep`, `calf`) within `eps_meters = 120.0` (minimum 2 animals per cluster). Signature: `compute_herd_clusters(tracks, eps_meters=120.0, min_samples=2)`.
   - Computes a smoothed GeoJSON Polygon hull (`shapely.MultiPoint.convex_hull.buffer(...)`) around each herd cluster with centroid, headcount, dominant behavior state, and average velocity.
   - Identifies isolated livestock outside any cluster as **Stragglers** (`identify_stragglers`), returning straggler distance from the nearest herd centroid.

---

## 3. Acceptance Criteria
- [ ] `bovine_seconds_per_meter` penalizes slopes and returns `inf` above $30^\circ$.
- [ ] `compute_thermal_hillshade` and `compute_water_attraction_field` produce valid positive multiplier matrices.
- [ ] `compute_herd_clusters` groups nearby livestock into valid GeoJSON Polygon features and flags isolated stragglers.
- [ ] `compute_friction_surface` uses bovine impedance for livestock and leaves the existing pedestrian/vehicle cost for other classes.
- [ ] `SpatialService.get_friction_surface_window` still returns a valid surface when PostGIS rasters are empty.
- [ ] `TrackAssociator` snaps vehicle and trail-following detections using `RoadMapMatcher.snap_point` when within 75m of a trail edge.
- [ ] 100% test pass rate in `tests/test_tracking/test_herd_behavior.py`.
