"""Herd clustering and livestock behavioral kinematics (spec 20)."""

from __future__ import annotations

import math
from collections import Counter
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

from shapely.geometry import MultiPoint, mapping

LIVESTOCK_CLASSES = frozenset({"cow", "horse", "sheep", "calf"})

RESTING = "RESTING"
GRAZING = "GRAZING"
TRANSIT = "TRANSIT"
STAMPEDE_FLIGHT = "STAMPEDE_FLIGHT"


def classify_behavior_state(
    velocity_ms: Optional[float],
    object_class: Optional[str] = None,
) -> str:
    v = 0.0 if velocity_ms is None else float(velocity_ms)
    if v < 0.25:
        return RESTING
    if v <= 1.2:
        return GRAZING
    if v <= 3.0:
        return TRANSIT
    return STAMPEDE_FLIGHT


def _track_class(track: Any) -> str:
    if isinstance(track, dict):
        oc = track.get("object_class")
    else:
        oc = getattr(track, "object_class", None)
    if oc is None:
        return ""
    if hasattr(oc, "value"):
        return str(oc.value).lower()
    return str(oc).lower()


def _track_point(track: Any) -> Tuple[float, float]:
    if isinstance(track, dict):
        lkp = track.get("last_known_point")
        if lkp is not None:
            if isinstance(lkp, (list, tuple)) and len(lkp) >= 2:
                return float(lkp[0]), float(lkp[1])
        lon = track.get("last_lon")
        lat = track.get("last_lat")
        if lon is not None and lat is not None:
            return float(lon), float(lat)
    lkp = getattr(track, "last_known_point", None)
    if lkp is not None:
        if isinstance(lkp, (list, tuple)) and len(lkp) >= 2:
            return float(lkp[0]), float(lkp[1])
    lon = getattr(track, "last_lon", None)
    lat = getattr(track, "last_lat", None)
    if lon is not None and lat is not None:
        return float(lon), float(lat)
    return 0.0, 0.0


def _velocity(track: Any) -> float:
    if isinstance(track, dict):
        v = track.get("estimated_velocity_ms")
    else:
        v = getattr(track, "estimated_velocity_ms", None)
    if v is None:
        return 0.0
    return float(v)


def _track_id(track: Any) -> Any:
    if isinstance(track, dict):
        return track.get("track_id")
    return getattr(track, "track_id", None)


def _track_code(track: Any) -> Any:
    if isinstance(track, dict):
        return track.get("track_code")
    return getattr(track, "track_code", None)


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def _livestock_tracks(tracks: Sequence[Any]) -> List[Any]:
    return [t for t in tracks if _track_class(t) in LIVESTOCK_CLASSES]


def _union_find_clusters(
    indices: List[int],
    points: List[Tuple[float, float]],
    eps_meters: float,
) -> List[List[int]]:
    n = len(indices)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int) -> None:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[rj] = ri

    for i in range(n):
        lon_i, lat_i = points[i]
        for j in range(i + 1, n):
            lon_j, lat_j = points[j]
            if _haversine_m(lon_i, lat_i, lon_j, lat_j) <= eps_meters:
                union(i, j)

    groups: Dict[int, List[int]] = {}
    for i in range(n):
        root = find(i)
        groups.setdefault(root, []).append(indices[i])
    return list(groups.values())


def _cluster_hull_polygon(coords: List[Tuple[float, float]]):
    mp = MultiPoint(coords)
    hull = mp.convex_hull
    buffered = hull.buffer(0.0004)
    if buffered.geom_type != "Polygon":
        buffered = buffered.buffer(0.0004)
    return buffered


def identify_stragglers(
    tracks: Sequence[Any],
    clusters: Sequence[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    clustered_ids = set()
    for cluster in clusters:
        for tid in cluster.get("track_ids", []):
            clustered_ids.add(tid)

    centroids: List[Tuple[float, float]] = []
    for cluster in clusters:
        c = cluster.get("centroid")
        if c and len(c) >= 2:
            centroids.append((float(c[0]), float(c[1])))

    stragglers: List[Dict[str, Any]] = []
    for track in _livestock_tracks(tracks):
        tid = _track_id(track)
        if tid in clustered_ids:
            continue
        lon, lat = _track_point(track)
        dist: Optional[float] = None
        if centroids:
            dist = min(_haversine_m(lon, lat, clon, clat) for clon, clat in centroids)
        stragglers.append(
            {
                "track_id": tid,
                "track_code": _track_code(track),
                "object_class": _track_class(track),
                "last_known_point": [lon, lat],
                "behavior_state": classify_behavior_state(_velocity(track)),
                "distance_to_herd_m": dist,
            }
        )
    return stragglers


def compute_herd_clusters(
    tracks: Sequence[Any],
    eps_meters: float = 120.0,
    min_samples: int = 2,
) -> Dict[str, Any]:
    livestock = _livestock_tracks(tracks)
    if not livestock:
        return {"herd_clusters": [], "stragglers": []}

    indices = list(range(len(livestock)))
    points = [_track_point(t) for t in livestock]
    raw_groups = _union_find_clusters(indices, points, eps_meters)

    herd_clusters: List[Dict[str, Any]] = []
    cluster_num = 0
    for member_indices in raw_groups:
        if len(member_indices) < min_samples:
            continue
        cluster_num += 1
        member_tracks = [livestock[i] for i in member_indices]
        coords = [_track_point(t) for t in member_tracks]
        lons = [c[0] for c in coords]
        lats = [c[1] for c in coords]
        centroid = [sum(lons) / len(lons), sum(lats) / len(lats)]
        velocities = [_velocity(t) for t in member_tracks]
        behaviors = [classify_behavior_state(v) for v in velocities]
        dominant = Counter(behaviors).most_common(1)[0][0]
        poly = _cluster_hull_polygon(coords)
        geom = mapping(poly)
        herd_clusters.append(
            {
                "cluster_id": f"herd-{cluster_num}",
                "headcount": len(member_tracks),
                "dominant_behavior": dominant,
                "average_velocity_ms": sum(velocities) / len(velocities),
                "centroid": centroid,
                "track_ids": [_track_id(t) for t in member_tracks],
                "geometry": geom,
            }
        )

    stragglers = identify_stragglers(tracks, herd_clusters)
    return {"herd_clusters": herd_clusters, "stragglers": stragglers}
