"""Spatial zones and domain profile API."""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, List, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import text

from src.common.auth import User, UserRole, get_current_user, require_role
from src.common.config import settings
from src.common.database import async_session_factory
from src.common.domains import DomainProfile, get_domain_profile
from src.spatial.zones import (
    GeofenceBreachEvent,
    ZoneCreateRequest,
    ZoneManager,
    ZoneUpdateRequest,
)

router = APIRouter(tags=["zones"])

logger = logging.getLogger(__name__)

_zone_manager: ZoneManager | None = None

_VALID_PROFILE_TYPES = frozenset(
    {"ranch_livestock", "industrial_terminal", "critical_infrastructure"}
)
_VALID_CHOKEPOINT_TYPES = frozenset(
    {"gate", "cattle_guard", "water_trough", "intersection"}
)


class DomainProfileSwitchRequest(BaseModel):
    profile_type: str


class ChokepointCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    chokepoint_type: Literal["gate", "cattle_guard", "water_trough", "intersection"]
    lon: float
    lat: float
    is_accessible_to_response: bool = True


class ChokepointLatchRequest(BaseModel):
    is_accessible_to_response: bool


def get_zone_manager() -> ZoneManager:
    global _zone_manager
    if _zone_manager is None:
        _zone_manager = ZoneManager()
    return _zone_manager


def reset_zone_manager() -> None:
    """Reset cached manager (used in tests when OPERATION_PROFILE changes)."""
    global _zone_manager
    _zone_manager = None


async def _fetch_active_tracks() -> List[Dict[str, Any]]:
    sql = text(
        """
        SELECT
            id,
            track_code,
            object_class,
            current_status,
            ST_X(last_known_point) AS lon,
            ST_Y(last_known_point) AS lat
        FROM entity_tracks
        WHERE current_status = 'ACTIVE'
        """
    )
    try:
        async with async_session_factory() as session:
            result = await session.execute(sql)
            rows = result.mappings().all()
    except Exception:
        return []

    tracks: List[Dict[str, Any]] = []
    for row in rows:
        tracks.append(
            {
                "track_id": str(row["id"]),
                "track_code": row["track_code"],
                "object_class": row["object_class"],
                "entity_class": row["object_class"],
                "status": row["current_status"],
                "last_known_point": [float(row["lon"]), float(row["lat"])],
            }
        )
    return tracks


async def _persist_zone_feature(feature: Dict[str, Any]) -> None:
    """Best-effort PostGIS insert/update for a drawn zone."""
    props = feature.get("properties") or {}
    geom_json = json.dumps(feature.get("geometry"))
    extra = {k: v for k, v in props.items() if k not in ("name", "zone_code", "zone_type")}
    try:
        async with async_session_factory() as session:
            await get_zone_manager().ensure_table(session)
            await session.execute(
                text(
                    """
                    INSERT INTO spatial_zones (name, zone_code, zone_type, boundary, properties)
                    VALUES (
                        :name,
                        :zone_code,
                        :zone_type,
                        ST_SetSRID(ST_GeomFromGeoJSON(:geom), 4326),
                        CAST(:props AS jsonb)
                    )
                    ON CONFLICT (zone_code) DO UPDATE SET
                        name = EXCLUDED.name,
                        zone_type = EXCLUDED.zone_type,
                        boundary = EXCLUDED.boundary,
                        properties = EXCLUDED.properties,
                        updated_at = NOW()
                    """
                ),
                {
                    "name": props.get("name"),
                    "zone_code": props.get("zone_code"),
                    "zone_type": props.get("zone_type", "pasture"),
                    "geom": geom_json,
                    "props": json.dumps(extra),
                },
            )
            await session.commit()
    except Exception:
        pass


@router.get("/api/v1/zones")
async def list_zones_endpoint(
    _: User = Depends(get_current_user),
) -> Dict[str, Any]:
    manager = get_zone_manager()
    await manager.load_from_database()
    tracks = await _fetch_active_tracks()
    features = manager.update_zone_headcounts(tracks)
    return {"type": "FeatureCollection", "features": features}


@router.get("/api/v1/zones/breaches", response_model=List[GeofenceBreachEvent])
async def list_geofence_breaches(
    _: User = Depends(get_current_user),
) -> List[GeofenceBreachEvent]:
    manager = get_zone_manager()
    await manager.load_from_database()
    tracks = await _fetch_active_tracks()
    return manager.detect_geofence_breaches(tracks)


@router.post("/api/v1/zones", status_code=status.HTTP_201_CREATED)
async def create_zone_endpoint(
    request: ZoneCreateRequest,
    _: User = Depends(require_role(UserRole.ADMIN, UserRole.OPERATOR)),
) -> Dict[str, Any]:
    manager = get_zone_manager()
    try:
        feature = manager.create_zone(request)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    await _persist_zone_feature(feature)
    from src.web.app import _broadcast_sse

    await _broadcast_sse({"type": "zone_created", "zone": feature})
    return feature


@router.put("/api/v1/zones/{zone_id}")
async def update_zone_endpoint(
    zone_id: str,
    update: ZoneUpdateRequest,
    _: User = Depends(require_role(UserRole.ADMIN, UserRole.OPERATOR)),
) -> Dict[str, Any]:
    manager = get_zone_manager()
    updated = manager.update_zone(zone_id, update)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Zone not found")
    await _persist_zone_feature(updated)
    from src.web.app import _broadcast_sse

    await _broadcast_sse({"type": "zone_updated", "zone": updated})
    return updated


@router.delete("/api/v1/zones/{zone_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_zone_endpoint(
    zone_id: str,
    _: User = Depends(require_role(UserRole.ADMIN, UserRole.OPERATOR)),
) -> None:
    manager = get_zone_manager()
    if not manager.delete_zone(zone_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Zone not found")
    try:
        async with async_session_factory() as session:
            await session.execute(
                text(
                    """
                    DELETE FROM spatial_zones
                    WHERE zone_code = :id OR id::text = :id
                    """
                ),
                {"id": zone_id},
            )
            await session.commit()
    except Exception as exc:
        logger.warning("spatial_zones delete failed for zone %s: %s", zone_id, exc)

    from src.web.app import _broadcast_sse

    await _broadcast_sse({"type": "zone_deleted", "zone_id": zone_id})


@router.get("/api/v1/domain-profile", response_model=DomainProfile)
async def domain_profile_endpoint(
    _: User = Depends(get_current_user),
) -> DomainProfile:
    return get_domain_profile()


@router.post("/api/v1/domain-profile", response_model=DomainProfile)
async def set_domain_profile_endpoint(
    body: DomainProfileSwitchRequest,
    _: User = Depends(require_role(UserRole.ADMIN)),
) -> DomainProfile:
    profile_type = body.profile_type.strip()
    if profile_type not in _VALID_PROFILE_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"profile_type must be one of: {', '.join(sorted(_VALID_PROFILE_TYPES))}",
        )
    object.__setattr__(settings, "OPERATION_PROFILE", profile_type)
    reset_zone_manager()
    from src.web.app import _broadcast_sse

    await _broadcast_sse({"type": "domain_profile_changed", "profile_type": profile_type})
    return get_domain_profile(profile_type)


@router.post("/api/v1/chokepoints", status_code=status.HTTP_201_CREATED)
async def create_chokepoint_endpoint(
    body: ChokepointCreateRequest,
    _: User = Depends(require_role(UserRole.ADMIN, UserRole.OPERATOR)),
) -> Dict[str, Any]:
    if body.chokepoint_type not in _VALID_CHOKEPOINT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid chokepoint_type",
        )
    async with async_session_factory() as session:
        result = await session.execute(
            text(
                """
                INSERT INTO strategic_chokepoints (
                    name, chokepoint_type, location, is_accessible_to_response
                )
                VALUES (
                    :name, :chokepoint_type,
                    ST_SetSRID(ST_MakePoint(:lon, :lat), 4326),
                    :accessible
                )
                RETURNING id, ST_X(location) AS lon, ST_Y(location) AS lat
                """
            ),
            {
                "name": body.name,
                "chokepoint_type": body.chokepoint_type,
                "lon": body.lon,
                "lat": body.lat,
                "accessible": body.is_accessible_to_response,
            },
        )
        row = dict(result.mappings().one())
        await session.commit()

    payload = {
        "id": str(row["id"]),
        "name": body.name,
        "chokepoint_type": body.chokepoint_type,
        "location": [float(row["lon"]), float(row["lat"])],
        "is_accessible_to_response": body.is_accessible_to_response,
    }
    from src.web.app import _broadcast_sse

    await _broadcast_sse({"type": "chokepoint_created", **payload})
    return payload


@router.patch("/api/v1/chokepoints/{chokepoint_id}/latch")
async def latch_chokepoint_endpoint(
    chokepoint_id: UUID,
    body: ChokepointLatchRequest,
    _: User = Depends(require_role(UserRole.ADMIN, UserRole.OPERATOR)),
) -> Dict[str, Any]:
    async with async_session_factory() as session:
        result = await session.execute(
            text(
                """
                UPDATE strategic_chokepoints
                SET is_accessible_to_response = :flag
                WHERE id = :id
                RETURNING
                    id,
                    name,
                    chokepoint_type,
                    is_accessible_to_response,
                    ST_X(location) AS lon,
                    ST_Y(location) AS lat
                """
            ),
            {"id": str(chokepoint_id), "flag": body.is_accessible_to_response},
        )
        row = result.mappings().first()
        if row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Chokepoint not found",
            )
        await session.commit()

    payload = {
        "id": str(row["id"]),
        "name": row["name"],
        "chokepoint_type": row["chokepoint_type"],
        "location": [float(row["lon"]), float(row["lat"])],
        "is_accessible_to_response": bool(row["is_accessible_to_response"]),
    }
    from src.web.app import _broadcast_sse

    await _broadcast_sse(
        {
            "type": "chokepoint_latched",
            "chokepoint_id": str(chokepoint_id),
            "is_accessible_to_response": body.is_accessible_to_response,
        }
    )
    return payload
