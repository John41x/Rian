"""FastAPI Common Operating Picture (COP) dashboard and REST/SSE APIs."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, List, Optional, Tuple
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.common.auth import (
    User,
    UserRole,
    get_current_user,
    require_role,
    require_stream_user,
)
from src.common.config import settings
from src.common.database import async_session_factory
from src.common.schemas import PointLonLat
from src.ingestion.webhook_server import router as webhook_router
from src.web.auth_routes import router as auth_router
from src.spatial.routing import find_shortest_route, RouteResult
from src.spatial.service import SpatialService

logger = logging.getLogger(__name__)

# In-memory interceptor telemetry and directive status overlays (no DDL changes).
_interceptor_position: Optional[PointLonLat] = None
_interceptor_routes: Dict[str, RouteResult] = {}
_directive_status: Dict[str, str] = {}
_sse_subscribers: List[asyncio.Queue] = []


class InterceptorTelemetry(BaseModel):
    lon: float
    lat: float
    unit_id: Optional[str] = "default"


class DirectiveStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(ACKNOWLEDGED|ON_SCENE|RESOLVED|ISSUED)$")


class CopState(BaseModel):
    sensors: List[Dict[str, Any]]
    tracks: List[Dict[str, Any]]
    reachability: List[Dict[str, Any]]
    chokepoints: List[Dict[str, Any]]
    directives: List[Dict[str, Any]]
    herd_clusters: List[Dict[str, Any]] = []
    interceptor: Optional[Dict[str, Any]] = None
    generated_at: datetime


async def _init_auth_storage() -> None:
    from src.common.auth import bootstrap_initial_admin, ensure_users_table

    async with async_session_factory() as session:
        await ensure_users_table(session)
        await bootstrap_initial_admin(session)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await _init_auth_storage()
    try:
        from src.web.zone_routes import get_zone_manager

        manager = get_zone_manager()
        await manager.seed_database_if_empty()
    except Exception as exc:
        logger.warning("Zone seed on startup failed: %s", exc)
    if os.environ.get("RIAN_START_ENGINE", "0") == "1":
        from src.engine import get_engine

        engine = get_engine()
        engine.interceptor_position_provider = lambda: _interceptor_position
        engine.cop_broadcast = _broadcast_sse
        await engine.start()
        try:
            yield
        finally:
            await engine.stop()
    else:
        yield


def create_app() -> FastAPI:
    application = FastAPI(title="Rian COP", version="1.0.0", lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(webhook_router)
    application.include_router(auth_router)
    from src.web.camera_routes import router as camera_router

    application.include_router(camera_router)
    from src.web.sla_service import sla_router

    application.include_router(sla_router)
    from src.web.zone_routes import router as zone_router

    application.include_router(zone_router)
    from src.web.snapshot_routes import router as snapshot_router

    application.include_router(snapshot_router)
    from src.web.predator_routes import router as predator_router

    application.include_router(predator_router)
    from src.web.rollcall_routes import router as rollcall_router

    application.include_router(rollcall_router)

    _COP_HTML_PATH = Path(__file__).resolve().parents[2] / "public" / "index.html"

    @application.get("/")
    @application.get("/cop")
    async def cop_dashboard() -> FileResponse:
        if not _COP_HTML_PATH.is_file():
            raise HTTPException(status_code=503, detail="Dashboard UI file not found")
        return FileResponse(_COP_HTML_PATH, media_type="text/html")

    @application.get("/health")
    async def healthcheck() -> Dict[str, str]:
        return {"status": "ok"}

    @application.get("/api/v1/cop/state", response_model=CopState)
    async def cop_state(
        _: User = Depends(get_current_user),
    ) -> CopState:
        return await build_cop_state()

    @application.get("/api/v1/cop/stream")
    async def cop_stream(
        max_events: Optional[int] = None,
        _: User = Depends(require_stream_user),
    ) -> StreamingResponse:
        queue: asyncio.Queue = asyncio.Queue(maxsize=32)
        _sse_subscribers.append(queue)

        async def event_generator() -> AsyncGenerator[bytes, None]:
            try:
                initial = await build_cop_state()
                yield _sse_pack("cop_state", initial.model_dump(mode="json"))
                emitted = 1
                if max_events is not None and emitted >= max_events:
                    return
                while True:
                    try:
                        payload = await asyncio.wait_for(queue.get(), timeout=15.0)
                        yield _sse_pack("cop_update", payload)
                        emitted += 1
                        if max_events is not None and emitted >= max_events:
                            return
                    except asyncio.TimeoutError:
                        yield b": keepalive\n\n"
            finally:
                if queue in _sse_subscribers:
                    _sse_subscribers.remove(queue)

        return StreamingResponse(
            event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )

    @application.post("/api/v1/interceptor/telemetry")
    async def interceptor_telemetry(
        body: InterceptorTelemetry,
        _: User = Depends(get_current_user),
    ) -> Dict[str, Any]:
        global _interceptor_position
        _interceptor_position = (body.lon, body.lat)
        routes: Dict[str, Any] = {}
        spatial = SpatialService()
        chokepoints = await spatial.get_chokepoints()
        for cp in chokepoints:
            if not cp.get("is_accessible_to_response", True):
                continue
            cp_id = str(cp["id"])
            route = await find_shortest_route(
                _interceptor_position,
                cp["location"],
                travel_mode="vehicle",
            )
            _interceptor_routes[cp_id] = route
            routes[cp_id] = {
                "chokepoint_name": cp["name"],
                "transit_time_s": route.transit_time_s,
                "distance_m": route.distance_m,
                "geojson": {
                    "type": "Feature",
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[c[0], c[1]] for c in route.coordinates],
                    },
                    "properties": {"chokepoint_id": cp_id},
                },
            }
        payload = {
            "interceptor": {"lon": body.lon, "lat": body.lat, "unit_id": body.unit_id},
            "routes": routes,
        }
        await _broadcast_sse(payload)
        return payload

    @application.post("/api/v1/directives/{directive_id}/status")
    async def update_directive_status(
        directive_id: UUID,
        body: DirectiveStatusUpdate,
        _: User = Depends(get_current_user),
    ) -> Dict[str, Any]:
        async with async_session_factory() as session:
            row = await session.execute(
                text(
                    """
                    SELECT dispatch_payload
                    FROM tactical_directives
                    WHERE id = :id
                    """
                ),
                {"id": str(directive_id)},
            )
            found = row.first()
            if not found:
                raise HTTPException(status_code=404, detail="Directive not found")

            payload = found[0] or {}
            if isinstance(payload, str):
                payload = json.loads(payload)
            payload["status"] = body.status
            await session.execute(
                text(
                    """
                    UPDATE tactical_directives
                    SET dispatch_payload = CAST(:payload AS jsonb)
                    WHERE id = :id
                    """
                ),
                {"id": str(directive_id), "payload": json.dumps(payload)},
            )
            await session.commit()

        _directive_status[str(directive_id)] = body.status
        await _broadcast_sse({"directive_id": str(directive_id), "status": body.status})
        return {"directive_id": str(directive_id), "status": body.status}

    @application.post("/api/v1/sim/run-scenario")
    async def run_scenario_endpoint(
        body: Dict[str, Any],
        _: User = Depends(require_role(UserRole.ADMIN)),
    ) -> Dict[str, Any]:
        scenario_name = body.get("name", "vehicle_intrusion")
        from tools.scenarios import SCENARIOS

        if scenario_name not in SCENARIOS:
            raise HTTPException(status_code=400, detail=f"Unknown scenario {scenario_name}")
        res = SCENARIOS[scenario_name](emit_smtp=False)
        updated_state = await build_cop_state()
        await _broadcast_sse(
            {"type": "scenario_executed", "scenario": scenario_name, "state": updated_state.model_dump(mode="json")}
        )
        return {"status": "success", "result": res}

    @application.post("/api/v1/sim/reset")
    async def reset_simulation(
        _: User = Depends(require_role(UserRole.ADMIN)),
    ) -> Dict[str, str]:
        async with async_session_factory() as session:
            try:
                await session.execute(text("DELETE FROM tactical_directives"))
                await session.execute(text("DELETE FROM entity_tracks"))
                await session.commit()
            except Exception as e:
                logger.warning("Error clearing test tracks: %s", e)
        global _interceptor_position, _interceptor_routes, _directive_status
        _interceptor_routes.clear()
        _directive_status.clear()
        updated_state = await build_cop_state()
        await _broadcast_sse({"type": "simulation_reset", "state": updated_state.model_dump(mode="json")})
        return {"status": "reset_complete"}

    @application.post("/api/v1/sim/inject")
    async def inject_detection_endpoint(
        body: Dict[str, Any],
        _: User = Depends(require_role(UserRole.ADMIN)),
    ) -> Dict[str, Any]:
        camera_name = body.get("camera_name", "cam-gate-north")
        entity_class_str = body.get("entity_class", "truck")
        from uuid import uuid4
        from src.engine import get_engine
        from src.common.schemas import BoundingBox, DetectionEventProcessed, DetectionItem, EntityClass
        from src.ingestion.repository import resolve_sensor_by_email
        from tools.synthetic_gis import SENSOR_NODES

        target_email = None
        for cam in SENSOR_NODES:
            if cam.node_name == camera_name:
                target_email = cam.sender_email
                break
        if not target_email:
            target_email = f"{camera_name}@ranch.domain"

        async with async_session_factory() as session:
            sensor = await resolve_sensor_by_email(session, target_email)
        if not sensor:
            raise HTTPException(status_code=404, detail=f"Camera {camera_name} not found in DB")

        try:
            e_class = EntityClass(entity_class_str.lower())
        except ValueError:
            e_class = EntityClass.TRUCK

        now = datetime.now(timezone.utc)
        event = DetectionEventProcessed(
            event_id=uuid4(),
            sensor_id=sensor.id,
            node_name=sensor.node_name,
            sensor_location=sensor.location,
            sensor_azimuth_deg=sensor.azimuth_deg,
            event_timestamp=now,
            detections=[
                DetectionItem(
                    object_class=e_class,
                    confidence=0.94,
                    bounding_box=BoundingBox(ymin=0.1, xmin=0.1, ymax=0.5, xmax=0.5),
                )
            ],
            raw_image_path="simulated_injection.jpg",
            processed_latency_ms=25,
        )

        from src.ingestion.repository import insert_detection_events
        from src.web.camera_routes import _record_probe_snapshot

        async with async_session_factory() as session:
            try:
                event_ids = await insert_detection_events(
                    session,
                    sensor_id=event.sensor_id,
                    event_timestamp=event.event_timestamp,
                    detections=event.detections,
                    raw_image_path=event.raw_image_path,
                    processed_latency_ms=event.processed_latency_ms,
                )
            except Exception as exc:
                logger.exception("sim inject detection insert failed")
                raise HTTPException(
                    status_code=500,
                    detail=f"Failed to persist detection event: {exc}",
                ) from exc

        if event_ids:
            event = event.model_copy(update={"event_id": event_ids[0]})

        try:
            _record_probe_snapshot(
                sensor_id=event.sensor_id,
                camera_name=sensor.node_name,
                event=event,
            )
        except Exception as exc:
            logger.warning("sim inject snapshot recording failed: %s", exc)

        engine = get_engine()
        engine.cop_broadcast = _broadcast_sse
        updated_tracks = await engine.handle_detection_event(event)
        updated_state = await build_cop_state()
        await _broadcast_sse({"type": "sim_injected", "state": updated_state.model_dump(mode="json")})
        return {"status": "injected", "tracks": [t.track_code for t in updated_tracks]}

    @application.post("/api/v1/cop/ai-sitrep")
    async def ai_sitrep_endpoint(
        _: User = Depends(get_current_user),
    ) -> Dict[str, Any]:
        from src.dispatch.llm_copilot import TacticalCopilot
        state = await build_cop_state()
        copilot = TacticalCopilot()
        return await copilot.generate_sitrep(state.model_dump(mode="json"))

    @application.post("/api/v1/cop/ai-query")
    async def ai_query_endpoint(
        body: Dict[str, str],
        _: User = Depends(get_current_user),
    ) -> Dict[str, Any]:
        query = body.get("query", "")
        from src.dispatch.llm_copilot import TacticalCopilot
        state = await build_cop_state()
        copilot = TacticalCopilot()
        answer = await copilot.answer_operator_query(query, state.model_dump(mode="json"))
        return {"query": query, "response": answer, "provider": copilot.provider}

    @application.post("/api/v1/cop/entity/{track_id}/insight")
    async def entity_insight_endpoint(
        track_id: str,
        _: User = Depends(get_current_user),
    ):
        from src.dispatch.llm_copilot import EntityTrackNotFoundError, TacticalCopilot

        state = await build_cop_state()
        copilot = TacticalCopilot()
        try:
            return await copilot.generate_entity_insight(
                track_id, state.model_dump(mode="json")
            )
        except EntityTrackNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    return application


app = create_app()


def _sse_pack(event: str, data: Any) -> bytes:
    body = json.dumps(data, default=str)
    return f"event: {event}\ndata: {body}\n\n".encode("utf-8")


async def _broadcast_sse(payload: Dict[str, Any]) -> None:
    for queue in list(_sse_subscribers):
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass


async def build_cop_state() -> CopState:
    async with async_session_factory() as session:
        sensors = await _fetch_sensors(session)
        tracks, reachability = await _fetch_tracks(session)
        chokepoints = await _fetch_chokepoints(session)
        directives = await _fetch_directives(session)

    interceptor: Optional[Dict[str, Any]] = None
    if _interceptor_position is not None:
        interceptor = {
            "location": list(_interceptor_position),
            "routes": {
                cp_id: {
                    "transit_time_s": r.transit_time_s,
                    "coordinates": r.coordinates,
                }
                for cp_id, r in _interceptor_routes.items()
            },
        }

    herd_clusters: List[Dict[str, Any]] = []
    try:
        from src.tracking.herd_behavior import compute_herd_clusters

        if tracks:
            cluster_result = compute_herd_clusters(tracks)
            herd_clusters = cluster_result.get("herd_clusters", [])
            straggler_ids = {
                str(s.get("track_id"))
                for s in cluster_result.get("stragglers", [])
                if s.get("track_id") is not None
            }
            for track in tracks:
                if str(track.get("track_id")) in straggler_ids:
                    track["is_straggler"] = True
    except ImportError:
        pass
    except Exception:
        logger.debug("Herd clustering failed", exc_info=True)

    return CopState(
        sensors=sensors,
        tracks=tracks,
        reachability=reachability,
        chokepoints=chokepoints,
        directives=directives,
        herd_clusters=herd_clusters,
        interceptor=interceptor,
        generated_at=datetime.now(timezone.utc),
    )


async def _fetch_sensors(session: AsyncSession) -> List[Dict[str, Any]]:
    sql = text(
        """
        SELECT
            id,
            node_name,
            sender_email,
            ST_X(location) AS lon,
            ST_Y(location) AS lat,
            azimuth_deg,
            fov_angle,
            detection_radius_m,
            is_active,
            battery_level,
            solar_charging,
            last_heartbeat,
            created_at
        FROM sensor_nodes
        ORDER BY node_name
        """
    )
    try:
        result = await session.execute(sql)
    except Exception:
        return []
    rows = []
    for row in result.mappings():
        active = bool(row["is_active"])
        radius = float(row.get("detection_radius_m") or 25.0)
        rows.append(
            {
                "id": str(row["id"]),
                "node_name": row["node_name"],
                "sender_email": row["sender_email"],
                "location": [float(row["lon"]), float(row["lat"])],
                "azimuth_deg": float(row["azimuth_deg"]),
                "fov_angle": float(row["fov_angle"] or 85.0),
                "detection_radius_m": radius,
                "status": "active" if active else "offline",
                "battery_level": row["battery_level"],
                "solar_charging": bool(row.get("solar_charging")),
                "fov_wedge": _fov_wedge_geojson(
                    float(row["lon"]),
                    float(row["lat"]),
                    float(row["azimuth_deg"]),
                    float(row["fov_angle"] or 85.0),
                    radius,
                ),
            }
        )
    return rows


def _fov_wedge_geojson(
    lon: float,
    lat: float,
    azimuth_deg: float,
    fov_deg: float,
    radius_m: float,
) -> Dict[str, Any]:
    import math

    points: List[List[float]] = [[lon, lat]]
    half = fov_deg / 2.0
    m_per_deg_lat = 111_320.0
    m_per_deg_lon = m_per_deg_lat * math.cos(math.radians(lat))
    for bearing in (azimuth_deg - half, azimuth_deg + half):
        br = math.radians(bearing)
        east = radius_m * math.sin(br)
        north = radius_m * math.cos(br)
        points.append(
            [
                lon + east / m_per_deg_lon,
                lat + north / m_per_deg_lat,
            ]
        )
    points.append([lon, lat])
    return {"type": "Polygon", "coordinates": [points]}


async def _fetch_tracks(
    session: AsyncSession,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    sql = text(
        """
        SELECT
            t.id,
            t.track_code,
            t.object_class,
            t.current_status,
            ST_X(t.last_known_point) AS lon,
            ST_Y(t.last_known_point) AS lat,
            t.estimated_heading_deg,
            t.estimated_velocity_ms,
            t.confidence_score,
            t.last_detected_at,
            sn.node_name AS last_camera_name,
            ST_AsGeoJSON(t.history_linestring) AS history_json,
            ST_AsGeoJSON(t.reachability_polygon) AS reach_json
        FROM entity_tracks t
        LEFT JOIN sensor_nodes sn ON sn.id = t.last_sensor_id
        WHERE t.current_status = 'ACTIVE'
        """
    )
    try:
        result = await session.execute(sql)
    except Exception:
        return [], []

    tracks: List[Dict[str, Any]] = []
    reachability: List[Dict[str, Any]] = []
    for row in result.mappings():
        tid = str(row["id"])
        history = json.loads(row["history_json"]) if row["history_json"] else None
        tracks.append(
            {
                "track_id": tid,
                "track_code": row["track_code"],
                "object_class": row["object_class"],
                "status": row["current_status"],
                "last_known_point": [float(row["lon"]), float(row["lat"])],
                "estimated_heading_deg": row["estimated_heading_deg"],
                "estimated_velocity_ms": row["estimated_velocity_ms"],
                "confidence_score": row["confidence_score"],
                "last_detected_at": (
                    row["last_detected_at"].isoformat()
                    if row["last_detected_at"] is not None
                    else None
                ),
                "last_camera_name": row["last_camera_name"],
                "history": history,
            }
        )
        if row["reach_json"]:
            reach_geom = json.loads(row["reach_json"])
            reachability.append(
                {
                    "type": "Feature",
                    "geometry": reach_geom,
                    "properties": {
                        "track_id": tid,
                        "track_code": row["track_code"],
                        "target_class": row["object_class"],
                    },
                }
            )

    try:
        from src.tracking.herd_behavior import classify_behavior_state

        for track in tracks:
            track["behavior_state"] = classify_behavior_state(
                track.get("estimated_velocity_ms"),
                track.get("object_class"),
            )
            track["is_straggler"] = False
    except ImportError:
        for track in tracks:
            track["behavior_state"] = None
            track["is_straggler"] = False

    return tracks, reachability


async def _fetch_chokepoints(session: AsyncSession) -> List[Dict[str, Any]]:
    spatial = SpatialService(session)
    cps = await spatial.get_chokepoints()
    return [
        {
            "id": str(cp["id"]),
            "name": cp["name"],
            "chokepoint_type": cp.get("chokepoint_type"),
            "location": list(cp["location"]),
            "is_accessible_to_response": cp.get("is_accessible_to_response", True),
        }
        for cp in cps
    ]


async def _fetch_directives(session: AsyncSession) -> List[Dict[str, Any]]:
    sql = text(
        """
        SELECT
            d.id,
            d.track_id,
            d.chokepoint_id,
            d.target_eta,
            d.interceptor_eta,
            d.tactical_margin_seconds,
            d.notification_dispatched,
            d.dispatch_payload,
            t.track_code,
            c.name AS chokepoint_name,
            ST_X(c.location) AS cp_lon,
            ST_Y(c.location) AS cp_lat
        FROM tactical_directives d
        JOIN entity_tracks t ON t.id = d.track_id
        JOIN strategic_chokepoints c ON c.id = d.chokepoint_id
        ORDER BY d.created_at DESC
        LIMIT 50
        """
    )
    try:
        result = await session.execute(sql)
    except Exception:
        return []

    directives: List[Dict[str, Any]] = []
    for row in result.mappings():
        payload = row["dispatch_payload"] or {}
        if isinstance(payload, str):
            payload = json.loads(payload)
        did = str(row["id"])
        status = _directive_status.get(did) or payload.get("status", "ISSUED")
        directives.append(
            {
                "directive_id": did,
                "track_id": str(row["track_id"]),
                "track_code": row["track_code"],
                "chokepoint_id": str(row["chokepoint_id"]),
                "chokepoint_name": row["chokepoint_name"],
                "chokepoint_location": [float(row["cp_lon"]), float(row["cp_lat"])],
                "target_eta": row["target_eta"].isoformat(),
                "interceptor_eta": row["interceptor_eta"].isoformat(),
                "tactical_margin_seconds": float(row["tactical_margin_seconds"]),
                "notification_dispatched": row["notification_dispatched"],
                "status": status,
                "response_route": payload.get("response_route"),
            }
        )
    return directives

