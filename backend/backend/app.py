"""RouteRelief FastAPI server.

Preserves the exact M0 regression endpoint POST /api/demo (plus exported
Scenario & simulate symbols required by tests/test_demo.py) alongside the full
manifest-driven API (M1-M6) backed by SQLite, bounded worker execution,
immutable snapshots, stress isolation, and PDF/CSV/GeoJSON exports.
"""
from __future__ import annotations

import asyncio
import heapq
import json
import mimetypes
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from itertools import combinations
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from backend.config import DEFAULT_DATASET_ID, DEMO_JSON_PATH, DERIVED_DIR, RAW_DIR, WEB_DIST_DIR
from backend.dataset import Dataset, DatasetValidationError, ingest_raw_dataset, list_datasets, load_dataset
from backend.earthquake.debris import get_scene_origin_utm
from backend.earthquake.events import (
    DEFAULT_DEMONSTRATOR_IDS,
    EARTHQUAKE_ZONE_PRESETS,
    get_building_spec,
    load_selectable_buildings,
    suggest_collapse_heading_to_road,
)
from backend.events import build_network_mask, find_nearby_features, preview_event
from backend.metrics import compute_metrics, rank_critical_infrastructure
from backend.recovery import evaluate_candidate, optimize_plans, stress_test_plan
from backend.reports import build_report_csv, build_report_pdf, build_snapshot_geojson
from backend.diversion import (
    ROUTE_COLORS,
    compute_alternative_routes,
    redistribute_traffic,
    snap_coord_to_node,
)
from backend.evacuation import (
    INCIDENT_PROFILES,
    build_facility_incident_event,
    plan_facility_evacuation,
)
from backend.response.facilities import FACILITY_STYLE, load_unified_facilities, summarize_facilities_with_fleet
from backend.response.models import DEFAULT_VEHICLE_PROFILES
from backend.response.routing import plan_response_missions
from backend.response.stations import build_default_fleet, load_response_stations, summarize_stations_with_fleet
from backend.routing import _trip_leg_coords, evaluate_all_journeys, expand_timetable, route_out_and_return
from backend.schemas import (
    AlternativeRoutesRequest,
    ClearDebrisRequest,
    CreateScenarioRequest,
    CriticalityRequest,
    DecisionRequest,
    EvacuationPlanRequest,
    EventsRequest,
    FacilityIncidentRequest,
    IngestRequest,
    JourneyRequest,
    NearbyRequest,
    PlanRequest,
    PreviewEventRequest,
    ResetRequest,
    ResponseFleetRequest,
    ResponseMissionActionRequest,
    ResponsePlanRequest,
    ResponseStationUpdateRequest,
    Scenario,
    ScenarioEvent,
    StartEarthquakeRequest,
    StressRequest,
    TrafficRedistributionRequest,
    UndoRequest,
)
from backend.storage import NotFoundError, RevisionConflictError, Storage, new_id

# ---------------------------------------------------------------------------
# Legacy M0 fixture exports (kept intact for tests/test_demo.py)
# ---------------------------------------------------------------------------
ROOT = Path(__file__).resolve().parents[1]
CITY = json.loads(DEMO_JSON_PATH.read_text(encoding="utf8"))


def evaluate(s: Scenario, shuttles: tuple[str, ...]) -> dict[str, Any]:
    graph = {node: [] for node in CITY["nodes"]}
    links = []
    for a, b, cost, kind in CITY["links"]:
        # Pre-mapped fixture flood covers only C-D.
        closed = (
            (s.bridge and kind == "bridge")
            or (s.bus and kind == "bus")
            or (s.flood and (a, b) == ("C", "D"))
        )
        if kind == "shuttle" and a + b not in shuttles:
            continue
        links.append([a, b, "closed" if closed else kind])
        if not closed:
            graph[a].append((b, cost))
            graph[b].append((a, cost))
    trips = {}
    for start in graph:
        dist = {start: 0}
        queue = [(0, start)]
        while queue:
            t, u = heapq.heappop(queue)
            if dist[u] != t:
                continue
            for v, w in graph[u]:
                if t + w < dist.get(v, float("inf")):
                    dist[v] = t + w
                    heapq.heappush(queue, (t + w, v))
        trips[start] = {name: dist.get(end) for name, end in CITY["services"].items()}
    times = [x for row in trips.values() for x in row.values() if x is not None]
    return dict(trips=trips, served=len(times), minutes=sum(times), links=links, shuttles=shuttles)


# ---------------------------------------------------------------------------
# Application & shared services
# ---------------------------------------------------------------------------
_main_loop: asyncio.AbstractEventLoop | None = None


class _RealtimeHub:
    """Thread-safe WebSocket broadcaster for scenario events and group chat."""

    def __init__(self) -> None:
        self.event_clients: set[WebSocket] = set()
        self.chat_clients: dict[WebSocket, str] = {}

    async def broadcast_event(self, payload: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        raw = json.dumps(payload)
        for ws in list(self.event_clients):
            try:
                await ws.send_text(raw)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.event_clients.discard(ws)

    async def broadcast_chat(self, payload: dict[str, Any], exclude: WebSocket | None = None) -> None:
        dead: list[WebSocket] = []
        raw = json.dumps(payload)
        for ws in list(self.chat_clients.keys()):
            if exclude is not None and ws is exclude:
                continue
            try:
                await ws.send_text(raw)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.chat_clients.pop(ws, None)


_hub = _RealtimeHub()


def _notify_scenario_updated(
    event_type: str,
    scenario_id: str,
    revision: int | None = None,
    phase: str | None = None,
    snapshot_id: str | None = None,
) -> None:
    """Record active scenario in SQLite and push a non-blocking WS event."""
    storage.set_active_scenario_id(scenario_id)
    if _main_loop is None or _main_loop.is_closed():
        return
    payload = {
        "type": event_type,
        "scenario_id": scenario_id,
        "active_scenario_id": scenario_id,
        "revision": revision,
        "phase": phase,
        "snapshot_id": snapshot_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    try:
        _main_loop.call_soon_threadsafe(
            lambda p=payload: asyncio.create_task(_hub.broadcast_event(p))
        )
    except RuntimeError:
        pass


def _auto_seed_default_scenario_if_empty() -> None:
    """Optionally seed a baseline Panjim scenario on fresh/ephemeral startup."""
    try:
        if storage.list_scenarios(limit=1):
            return
        ds = load_dataset(DEFAULT_DATASET_ID)
        defaults = ds.manifest.get("defaults", {})
        api_create_scenario(CreateScenarioRequest(
            dataset_id=ds.dataset_id,
            name=f"{ds.manifest.get('name', ds.dataset_id)} showcase scenario",
            service_date=ds.manifest.get("service_date"),
            departure_sec=int(defaults.get("departure_sec", 8 * 3600)),
            visit_duration_sec=int(defaults.get("visit_duration_sec", 30 * 60)),
            return_deadline_sec=int(defaults.get("return_deadline_sec", 12 * 3600)),
            max_outbound_sec=int(defaults.get("max_outbound_sec", 60 * 60)),
            max_walk_sec=int(defaults.get("max_walk_sec", 20 * 60)),
            profile="standard",
            use_demand=bool(ds.manifest.get("has_demand", False)),
        ))
    except Exception as exc:
        print(f"[RouteRelief] auto-seed skipped: {exc}")


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    global _main_loop
    _main_loop = asyncio.get_running_loop()
    auto_seed = os.getenv("ROUTERELIEF_AUTO_SEED", "0").strip().lower() in ("1", "true", "yes")
    if auto_seed:
        asyncio.create_task(asyncio.to_thread(_auto_seed_default_scenario_if_empty))
    yield
    _main_loop = None


_DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
]
_env_cors_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]
_cors_origin_regex = os.getenv("CORS_ORIGIN_REGEX", "").strip() or None

app = FastAPI(title="RouteRelief API", version="1.0.0", lifespan=_lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_env_cors_origins or _DEFAULT_CORS_ORIGINS,
    allow_origin_regex=_cors_origin_regex,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)
storage = Storage()
_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="rr-worker")


@app.exception_handler(DatasetValidationError)
def _handle_validation_error(_req: Request, exc: DatasetValidationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(exc), "errors": exc.errors})


@app.exception_handler(RevisionConflictError)
def _handle_conflict_error(_req: Request, exc: RevisionConflictError) -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": str(exc)})


@app.exception_handler(NotFoundError)
def _handle_not_found(_req: Request, exc: NotFoundError) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": str(exc)})


@app.post("/api/demo")
def simulate(s: Scenario) -> dict[str, Any]:
    options = [a + b for a, b, _, kind in CITY["links"] if kind == "shuttle"]
    plans = [evaluate(s, p) for n in range(s.fleet + 1) for p in combinations(options, n)]
    best = max(plans, key=lambda x: (x["served"], -len(x["shuttles"]), -x["minutes"]))
    return dict(city=CITY, baseline=evaluate(Scenario(), ()), disrupted=plans[0], recovered=best)


# ---------------------------------------------------------------------------
# Internal snapshot computation helper
# ---------------------------------------------------------------------------
def _compute_and_save_snapshot(
    dataset: Dataset,
    scenario: dict[str, Any],
    revision: int,
    phase: str,
    events: list[ScenarioEvent],
    baseline_journeys: list[dict[str, Any]] | None = None,
    disrupted_journeys: list[dict[str, Any]] | None = None,
    active_shuttles: list[dict[str, Any]] | None = None,
    extra_trips: list[dict[str, Any]] | None = None,
    decision: dict[str, Any] | None = None,
) -> dict[str, Any]:
    mask = build_network_mask(dataset, events)
    tt = expand_timetable(dataset, mask, scenario["service_date"], extra_trips=extra_trips, profile=scenario["profile"])
    journeys = evaluate_all_journeys(
        dataset,
        mask,
        tt,
        scenario["departure_sec"],
        scenario["visit_duration_sec"],
        scenario["return_deadline_sec"],
        scenario["max_outbound_sec"],
        scenario["max_walk_sec"],
        profile=scenario["profile"],
    )
    added_bh = sum(float(s.get("bus_hours", 0.0)) for s in (active_shuttles or []))
    metrics = compute_metrics(
        dataset,
        journeys,
        baseline_journeys=baseline_journeys,
        disrupted_journeys=disrupted_journeys,
        added_bus_hours=added_bh,
    )
    # Build featured_routes from real computed timetable trips (both active & suspended)
    # so the 3D city animates buses strictly along backend-computed road geometry.
    featured_routes: list[dict[str, Any]] = []
    seen_routes: set[str] = set()
    for trip in tt.active_trips:
        rid = trip["route_id"]
        if rid in seen_routes:
            continue
        seen_routes.add(rid)
        sts = trip["stop_times"]
        coords = _trip_leg_coords(dataset, trip, 0, len(sts) - 1)
        if len(coords) >= 2:
            r_meta = dataset.routes.get(rid, {})
            featured_routes.append({
                "route_id": rid,
                "route_name": trip.get("route_name") or r_meta.get("short_name", rid),
                "route_color": r_meta.get("color", "00E676"),
                "trip_id": trip["id"],
                "is_shuttle": bool(trip.get("is_shuttle", False)),
                "status": "active",
                "start_sec": sts[0]["departure_sec"],
                "end_sec": sts[-1]["arrival_sec"],
                "duration_sec": max(60, sts[-1]["arrival_sec"] - sts[0]["departure_sec"]),
                "coords": coords,
            })
    # Include one suspended route trace per blocked route so the 3D view can stop the bus at the closure
    susp_ids = {s["trip_id"] for s in tt.suspended_trips}
    for trip in dataset.trips:
        rid = trip["route_id"]
        if rid in seen_routes or trip["id"] not in susp_ids:
            continue
        seen_routes.add(rid)
        sts = trip["stop_times"]
        coords = _trip_leg_coords(dataset, trip, 0, len(sts) - 1)
        if len(coords) >= 2:
            r_meta = dataset.routes.get(rid, {})
            featured_routes.append({
                "route_id": rid,
                "route_name": r_meta.get("short_name", rid),
                "route_color": r_meta.get("color", "FF4545"),
                "trip_id": trip["id"],
                "is_shuttle": False,
                "status": "suspended",
                "start_sec": sts[0]["departure_sec"],
                "end_sec": sts[-1]["arrival_sec"],
                "duration_sec": max(60, sts[-1]["arrival_sec"] - sts[0]["departure_sec"]),
                "coords": coords,
            })

    payload: dict[str, Any] = {
        "service_date": scenario["service_date"],
        "departure_sec": scenario["departure_sec"],
        "visit_duration_sec": scenario["visit_duration_sec"],
        "return_deadline_sec": scenario["return_deadline_sec"],
        "max_outbound_sec": scenario["max_outbound_sec"],
        "max_walk_sec": scenario["max_walk_sec"],
        "profile": scenario["profile"],
        "mask_summary": mask.to_summary(),
        "active_trip_count": len(tt.active_trips),
        "suspended_trip_count": len(tt.suspended_trips),
        "suspended_trips_sample": tt.suspended_trips[:30],
        "active_shuttles": active_shuttles or [],
        "featured_routes": featured_routes,
        "metrics": metrics,
        "journeys": journeys,
    }
    if decision is not None:
        payload["decision"] = decision
    snap = storage.save_snapshot(scenario["scenario_id"], dataset.dataset_id, revision, phase, payload)
    if phase == "baseline":
        storage.set_scenario_snapshot(scenario["scenario_id"], snap["snapshot_id"], is_baseline=True)
    else:
        storage.set_scenario_snapshot(scenario["scenario_id"], snap["snapshot_id"], is_baseline=False)
    return snap


def _load_scenario_events(scenario: dict[str, Any]) -> list[ScenarioEvent]:
    return [ScenarioEvent(**item["event"]) for item in scenario.get("events", [])]


# ---------------------------------------------------------------------------
# Health & Datasets (M1)
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "RouteRelief",
        "local_only": not bool(_env_cors_origins or _cors_origin_regex),
    }


@app.get("/api/datasets")
def api_list_datasets() -> dict[str, Any]:
    items = list_datasets()
    return {"default_dataset_id": DEFAULT_DATASET_ID, "datasets": items}


@app.get("/api/dataset")
def api_get_dataset(dataset_id: str | None = Query(default=None)) -> dict[str, Any]:
    did = dataset_id or DEFAULT_DATASET_ID
    try:
        ds = load_dataset(did)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    storage.upsert_dataset(ds.dataset_id, ds.manifest)
    return ds.public_manifest()


@app.post("/api/datasets/ingest")
def api_ingest_dataset(req: IngestRequest) -> dict[str, Any]:
    # Strictly restrict ingestion to subdirectories directly under data/raw/
    raw_target = (RAW_DIR / req.dataset_id).resolve()
    if raw_target.parent != RAW_DIR.resolve():
        raise HTTPException(status_code=422, detail="Invalid dataset_id path")
    derived_target = (DERIVED_DIR / req.dataset_id).resolve()
    ds = ingest_raw_dataset(raw_target, derived_target, req.dataset_id, service_date=req.service_date)
    storage.upsert_dataset(ds.dataset_id, ds.manifest)
    return ds.public_manifest()


@app.get("/api/features")
def api_get_features(
    dataset_id: str | None = Query(default=None),
    bbox: str | None = Query(default=None),
    kind: str | None = Query(default=None),
) -> dict[str, Any]:
    did = dataset_id or DEFAULT_DATASET_ID
    try:
        ds = load_dataset(did)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    parsed_bbox = None
    if bbox:
        parts = [float(x) for x in bbox.split(",")]
        if len(parts) != 4:
            raise HTTPException(status_code=422, detail="bbox must be W,S,E,N")
        parsed_bbox = (parts[0], parts[1], parts[2], parts[3])
    return ds.features_geojson(bbox=parsed_bbox, kind=kind)


@app.post("/api/features/nearby")
def api_nearby_features(req: NearbyRequest) -> dict[str, Any]:
    ds = load_dataset(req.dataset_id)
    hits = find_nearby_features(ds, req.lon, req.lat, req.max_distance_m)
    return {"dataset_id": ds.dataset_id, "lon": req.lon, "lat": req.lat, "candidates": hits}


# ---------------------------------------------------------------------------
# Scenarios, Events & Jobs (M2)
# ---------------------------------------------------------------------------
@app.post("/api/scenarios", status_code=202)
def api_create_scenario(req: CreateScenarioRequest) -> dict[str, Any]:
    try:
        ds = load_dataset(req.dataset_id)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    service_date = req.service_date or ds.manifest["service_date"]
    # Validate service date format immediately
    ds.active_service_ids(service_date)
    storage.upsert_dataset(ds.dataset_id, ds.manifest)

    scenario = storage.create_scenario({
        "dataset_id": ds.dataset_id,
        "name": req.name,
        "service_date": service_date,
        "departure_sec": req.departure_sec,
        "visit_duration_sec": req.visit_duration_sec,
        "return_deadline_sec": req.return_deadline_sec,
        "max_outbound_sec": req.max_outbound_sec,
        "max_walk_sec": req.max_walk_sec,
        "profile": req.profile,
        "use_demand": req.use_demand,
    })
    job_id = storage.create_job("baseline", scenario["scenario_id"])

    # Compute baseline snapshot synchronously in worker executor and wait briefly if fast,
    # while still returning job_id cleanly per API contract.
    def _run() -> None:
        storage.update_job(job_id, "running", 25)
        try:
            snap = _compute_and_save_snapshot(ds, scenario, 0, "baseline", [])
            storage.update_job(job_id, "complete", 100, result_url=f"/api/snapshots/{snap['snapshot_id']}", result_id=snap["snapshot_id"])
        except Exception as exc:
            storage.update_job(job_id, "failed", 100, error_message=str(exc))

    fut = _executor.submit(_run)
    fut.result(timeout=30)
    updated_job = storage.get_job(job_id)
    updated_scn = storage.get_scenario(scenario["scenario_id"])
    _notify_scenario_updated(
        "scenario_created",
        updated_scn["scenario_id"],
        revision=updated_scn["revision"],
        phase="baseline",
        snapshot_id=updated_job.get("result_id"),
    )
    return {
        "scenario_id": updated_scn["scenario_id"],
        "dataset_id": ds.dataset_id,
        "revision": updated_scn["revision"],
        "job_id": job_id,
        "job": updated_job,
        "snapshot_id": updated_job.get("result_id"),
    }


@app.get("/api/scenarios")
def api_list_scenarios(
    dataset_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    active_id = storage.get_active_scenario_id()
    items = storage.list_scenarios(dataset_id=dataset_id, limit=limit)
    for item in items:
        item["is_active"] = item["scenario_id"] == active_id
    return {"active_scenario_id": active_id, "scenarios": items}


@app.get("/api/active-scenario")
def api_get_active_scenario() -> dict[str, Any]:
    active_id = storage.get_active_scenario_id()
    if not active_id:
        return {"active_scenario_id": None, "scenario": None}
    try:
        scn = storage.get_scenario(active_id)
        scn["snapshots"] = storage.list_scenario_snapshots(active_id)
        return {"active_scenario_id": active_id, "scenario": scn}
    except NotFoundError:
        return {"active_scenario_id": None, "scenario": None}


@app.get("/api/scenarios/{scenario_id}")
def api_get_scenario(scenario_id: str) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    scn["snapshots"] = storage.list_scenario_snapshots(scenario_id)
    return scn


@app.post("/api/scenarios/{scenario_id}/events/preview")
def api_preview_event(scenario_id: str, req: PreviewEventRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    existing = _load_scenario_events(scn)
    return preview_event(ds, existing, req.event)


@app.post("/api/scenarios/{scenario_id}/events", status_code=202)
def api_commit_events(scenario_id: str, req: EventsRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])

    # Validate ALL events atomically before mutating revision
    # Support idempotent earthquake_debris event_id AND atomic provisional->settled replacement per collapse_id
    raw_existing = list(scn.get("events", []))
    existing_event_ids = {
        e["event"].get("event_id") for e in raw_existing if isinstance(e.get("event"), dict) and e["event"].get("event_id")
    }
    filtered_existing = list(raw_existing)
    to_append_raw: list[dict[str, Any]] = []
    skipped_idempotent = True
    for ev in req.events:
        if ev.kind == "earthquake_debris" and ev.event_id and ev.event_id in existing_event_ids:
            continue
        skipped_idempotent = False
        if ev.kind == "earthquake_debris" and ev.collapse_id:
            # Replace prior provisional/settled debris for the SAME collapse_id atomically
            filtered_existing = [
                e for e in filtered_existing
                if not (e["event"].get("kind") == "earthquake_debris" and e["event"].get("collapse_id") == ev.collapse_id)
            ]
        to_append_raw.append(ev.model_dump())

    if skipped_idempotent and scn.get("latest_snapshot_id"):
        return {
            "scenario_id": scenario_id,
            "revision": scn["revision"],
            "snapshot_id": scn["latest_snapshot_id"],
            "idempotent": True,
        }

    combined_dicts = [*filtered_existing, *to_append_raw]
    combined = [ScenarioEvent(**(d["event"] if "event" in d else d)) for d in combined_dicts]
    # Throws DatasetValidationError (422) if any event is invalid
    mask_preview = build_network_mask(ds, combined)

    new_rev = storage.commit_events_revision(
        scenario_id,
        req.expected_revision,
        combined_dicts,
    )
    updated_scn = storage.get_scenario(scenario_id)
    job_id = storage.create_job("events", scenario_id)

    base_journeys = None
    if scn.get("baseline_snapshot_id"):
        try:
            base_journeys = storage.get_snapshot(scn["baseline_snapshot_id"]).get("journeys")
        except NotFoundError:
            base_journeys = None

    def _run() -> None:
        storage.update_job(job_id, "running", 25)
        try:
            snap = _compute_and_save_snapshot(
                ds, updated_scn, new_rev, "disrupted", combined, baseline_journeys=base_journeys
            )
            storage.update_job(job_id, "complete", 100, result_url=f"/api/snapshots/{snap['snapshot_id']}", result_id=snap["snapshot_id"])
        except Exception as exc:
            storage.update_job(job_id, "failed", 100, error_message=str(exc))

    fut = _executor.submit(_run)
    fut.result(timeout=30)
    updated_job = storage.get_job(job_id)
    _notify_scenario_updated(
        "scenario_updated",
        scenario_id,
        revision=new_rev,
        phase="disrupted",
        snapshot_id=updated_job.get("result_id"),
    )
    return {
        "scenario_id": scenario_id,
        "revision": new_rev,
        "job_id": job_id,
        "job": updated_job,
        "snapshot_id": updated_job.get("result_id"),
        "affected_summary": mask_preview.to_summary(),
    }


@app.post("/api/scenarios/{scenario_id}/undo", status_code=202)
def api_undo_event(scenario_id: str, req: UndoRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    ev_list = list(scn.get("events", []))
    if not ev_list:
        raise HTTPException(status_code=422, detail="No events to undo")

    if req.event_id:
        remaining = [e for e in ev_list if e["event_id"] != req.event_id]
        if len(remaining) == len(ev_list):
            raise NotFoundError(f"Event '{req.event_id}' not found in scenario")
    else:
        remaining = ev_list[:-1]

    new_rev = storage.commit_events_revision(scenario_id, req.expected_revision, remaining)
    updated_scn = storage.get_scenario(scenario_id)
    combined = [ScenarioEvent(**e["event"]) for e in remaining]
    phase = "disrupted" if combined else "baseline"
    base_journeys = None
    if scn.get("baseline_snapshot_id"):
        try:
            base_journeys = storage.get_snapshot(scn["baseline_snapshot_id"]).get("journeys")
        except NotFoundError:
            base_journeys = None

    job_id = storage.create_job("undo", scenario_id)

    def _run() -> None:
        storage.update_job(job_id, "running", 25)
        try:
            snap = _compute_and_save_snapshot(ds, updated_scn, new_rev, phase, combined, baseline_journeys=base_journeys)
            storage.update_job(job_id, "complete", 100, result_url=f"/api/snapshots/{snap['snapshot_id']}", result_id=snap["snapshot_id"])
        except Exception as exc:
            storage.update_job(job_id, "failed", 100, error_message=str(exc))

    fut = _executor.submit(_run)
    fut.result(timeout=30)
    updated_job = storage.get_job(job_id)
    _notify_scenario_updated(
        "scenario_updated",
        scenario_id,
        revision=new_rev,
        phase=phase,
        snapshot_id=updated_job.get("result_id"),
    )
    return {
        "scenario_id": scenario_id,
        "revision": new_rev,
        "job_id": job_id,
        "job": updated_job,
        "snapshot_id": updated_job.get("result_id"),
    }


@app.post("/api/scenarios/{scenario_id}/reset", status_code=202)
def api_reset_scenario(scenario_id: str, req: ResetRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    new_rev = storage.commit_events_revision(scenario_id, req.expected_revision, [])
    updated_scn = storage.get_scenario(scenario_id)
    job_id = storage.create_job("reset", scenario_id)

    def _run() -> None:
        storage.update_job(job_id, "running", 25)
        try:
            snap = _compute_and_save_snapshot(ds, updated_scn, new_rev, "baseline", [])
            storage.update_job(job_id, "complete", 100, result_url=f"/api/snapshots/{snap['snapshot_id']}", result_id=snap["snapshot_id"])
        except Exception as exc:
            storage.update_job(job_id, "failed", 100, error_message=str(exc))

    fut = _executor.submit(_run)
    fut.result(timeout=30)
    updated_job = storage.get_job(job_id)
    _notify_scenario_updated(
        "scenario_updated",
        scenario_id,
        revision=new_rev,
        phase="baseline",
        snapshot_id=updated_job.get("result_id"),
    )
    return {
        "scenario_id": scenario_id,
        "revision": new_rev,
        "job_id": job_id,
        "job": updated_job,
        "snapshot_id": updated_job.get("result_id"),
    }


# ---------------------------------------------------------------------------
# Earthquake Buildings, Trigger & Explicit Debris Clearance
# ---------------------------------------------------------------------------
@app.get("/api/buildings")
def api_get_buildings(dataset_id: str | None = Query(default=None), demonstrators_only: bool = Query(default=False)) -> dict[str, Any]:
    did = dataset_id or DEFAULT_DATASET_ID
    try:
        ds = load_dataset(did)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    all_b = load_selectable_buildings(ds)
    origin_lon, origin_lat, origin_e, origin_n, epsg = get_scene_origin_utm(ds)
    if demonstrators_only:
        all_b = [b for b in all_b if b.get("isDemonstrator")]
    return {
        "dataset_id": ds.dataset_id,
        "origin": [origin_lon, origin_lat],
        "origin_utm": [origin_e, origin_n],
        "utm_epsg": epsg,
        "coordinate_space": "district-local-metres-x-east-z-south",
        "demonstrator_ids": [str(x) for x in DEFAULT_DEMONSTRATOR_IDS],
        "zone_presets": EARTHQUAKE_ZONE_PRESETS,
        "buildings": all_b,
        "disclaimer": "Hypothetical illustrative demo only; not a structural assessment or earthquake damage forecast.",
    }


@app.post("/api/scenarios/{scenario_id}/earthquakes")
def api_start_earthquake(scenario_id: str, req: StartEarthquakeRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    if scn["revision"] != req.expected_revision:
        raise RevisionConflictError(f"Revision conflict: expected {req.expected_revision}, current is {scn['revision']}")
    ds = load_dataset(scn["dataset_id"])
    origin_lon, origin_lat, origin_e, origin_n, epsg = get_scene_origin_utm(ds)

    selected_specs = []
    for bid in req.building_ids:
        spec = get_building_spec(ds, bid)
        if spec is None:
            raise HTTPException(status_code=404, detail=f"Building '{bid}' not found in dataset '{ds.dataset_id}'")
        spec["suggestedCollapseHeadingRad"] = suggest_collapse_heading_to_road(ds, spec)
        selected_specs.append(spec)

    collapse_id = new_id("EQ")
    return {
        "collapse_id": collapse_id,
        "scenario_id": scenario_id,
        "dataset_id": ds.dataset_id,
        "revision": scn["revision"],
        "origin": [origin_lon, origin_lat],
        "origin_utm": [origin_e, origin_n],
        "utm_epsg": epsg,
        "coordinate_space": "district-local-metres-x-east-z-south",
        "severity": req.severity,
        "duration_sec": req.duration_sec,
        "seed": req.seed,
        "simulation_time_sec": req.simulation_time_sec,
        "buildings": selected_specs,
        "disclaimer": "Hypothetical scripted collapse simulation; direction and damage severity are NOT engineering predictions.",
    }


@app.post("/api/scenarios/{scenario_id}/clear-debris", status_code=202)
def api_clear_debris(scenario_id: str, req: ClearDebrisRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    ev_list = list(scn.get("events", []))
    remaining = [
        e for e in ev_list
        if not (e["event"].get("kind") == "earthquake_debris" and e["event"].get("collapse_id") == req.collapse_id)
    ]
    if len(remaining) == len(ev_list):
        raise NotFoundError(f"No debris events found for collapse_id '{req.collapse_id}'")

    new_rev = storage.commit_events_revision(scenario_id, req.expected_revision, remaining)
    updated_scn = storage.get_scenario(scenario_id)
    combined = [ScenarioEvent(**e["event"]) for e in remaining]
    phase = "disrupted" if combined else "baseline"
    base_journeys = None
    if scn.get("baseline_snapshot_id"):
        try:
            base_journeys = storage.get_snapshot(scn["baseline_snapshot_id"]).get("journeys")
        except NotFoundError:
            base_journeys = None

    job_id = storage.create_job("clear_debris", scenario_id)

    def _run() -> None:
        storage.update_job(job_id, "running", 25)
        try:
            snap = _compute_and_save_snapshot(ds, updated_scn, new_rev, phase, combined, baseline_journeys=base_journeys)
            storage.update_job(job_id, "complete", 100, result_url=f"/api/snapshots/{snap['snapshot_id']}", result_id=snap["snapshot_id"])
        except Exception as exc:
            storage.update_job(job_id, "failed", 100, error_message=str(exc))

    fut = _executor.submit(_run)
    fut.result(timeout=30)
    updated_job = storage.get_job(job_id)
    _notify_scenario_updated(
        "scenario_updated",
        scenario_id,
        revision=new_rev,
        phase=phase,
        snapshot_id=updated_job.get("result_id"),
    )
    return {
        "scenario_id": scenario_id,
        "collapse_id": req.collapse_id,
        "revision": new_rev,
        "job_id": job_id,
        "job": updated_job,
        "snapshot_id": updated_job.get("result_id"),
        "note": "Debris restrictions removed for this collapse only. Overlapping closures remain active. Ruined building remains absent until full reset.",
    }


@app.get("/api/jobs/{job_id}")
def api_get_job(job_id: str) -> dict[str, Any]:
    return storage.get_job(job_id)


# ---------------------------------------------------------------------------
# Snapshots & Journeys (M3)
# ---------------------------------------------------------------------------
@app.get("/api/snapshots/{snapshot_id}")
def api_get_snapshot(snapshot_id: str) -> dict[str, Any]:
    return storage.get_snapshot(snapshot_id)


@app.get("/api/snapshots/{snapshot_id}/geojson")
def api_get_snapshot_geojson(snapshot_id: str) -> dict[str, Any]:
    snap = storage.get_snapshot(snapshot_id)
    ds = load_dataset(snap["dataset_id"])
    return build_snapshot_geojson(ds, snap)


@app.post("/api/journeys")
def api_query_journey(req: JourneyRequest) -> dict[str, Any]:
    snap = storage.get_snapshot(req.snapshot_id)
    scn = storage.get_scenario(snap["scenario_id"])
    ds = load_dataset(snap["dataset_id"])
    if req.origin_id not in ds.origins_by_id:
        raise HTTPException(status_code=404, detail=f"Origin '{req.origin_id}' not found")
    events = _load_scenario_events(scn)
    mask = build_network_mask(ds, events)
    dep = req.departure_sec if req.departure_sec is not None else snap["departure_sec"]
    visit = req.visit_duration_sec if req.visit_duration_sec is not None else snap["visit_duration_sec"]
    ret_dl = req.return_deadline_sec if req.return_deadline_sec is not None else snap["return_deadline_sec"]
    prof = req.profile or snap["profile"]
    # Re-include active shuttle trips if querying a recovered snapshot
    extra_trips: list[dict[str, Any]] = []
    for sh in snap.get("active_shuttles", []):
        spec = ds.candidates_by_id.get(sh["id"])
        if spec:
            ev_c = evaluate_candidate(ds, mask, spec, dep, ret_dl, sh.get("capacity", 20), prof)
            if ev_c["valid"]:
                extra_trips.extend(ev_c["trips"])
    tt = expand_timetable(ds, mask, snap["service_date"], extra_trips=extra_trips, profile=prof)
    j = route_out_and_return(
        ds, mask, tt, req.origin_id, req.service_type, dep, visit, ret_dl, snap["max_outbound_sec"], snap["max_walk_sec"], profile=prof
    )
    return {"snapshot_id": req.snapshot_id, "dataset_id": ds.dataset_id, "journey": j}


# ---------------------------------------------------------------------------
# Recovery Plans, Decisions, Stress Testing & Criticality (M4/M5/M6)
# ---------------------------------------------------------------------------
@app.post("/api/plans", status_code=202)
def api_create_plan(req: PlanRequest) -> dict[str, Any]:
    snap = storage.get_snapshot(req.snapshot_id)
    scn = storage.get_scenario(snap["scenario_id"])
    ds = load_dataset(snap["dataset_id"])
    events = _load_scenario_events(scn)
    base_journeys = None
    if scn.get("baseline_snapshot_id"):
        try:
            base_journeys = storage.get_snapshot(scn["baseline_snapshot_id"]).get("journeys")
        except NotFoundError:
            base_journeys = None

    job_id = storage.create_job("plan", scn["scenario_id"])

    def _run() -> None:
        storage.update_job(job_id, "running", 25)
        try:
            result = optimize_plans(
                ds,
                events,
                service_date=snap["service_date"],
                departure_sec=snap["departure_sec"],
                visit_duration_sec=snap["visit_duration_sec"],
                return_deadline_sec=snap["return_deadline_sec"],
                max_outbound_sec=snap["max_outbound_sec"],
                max_walk_sec=snap["max_walk_sec"],
                profile=snap["profile"],
                max_buses=req.max_buses,
                max_drivers=req.max_drivers,
                max_bus_hours=req.max_bus_hours,
                operating_hours=req.operating_hours,
                candidate_ids=req.candidate_ids,
                weights=req.weights,
                bus_capacity=req.bus_capacity,
                use_demand=req.use_demand,
                baseline_journeys=base_journeys,
            )
            plan = storage.save_plan(scn["scenario_id"], ds.dataset_id, snap["snapshot_id"], result)
            storage.update_job(job_id, "complete", 100, result_url=f"/api/plans/{plan['plan_id']}", result_id=plan["plan_id"])
        except Exception as exc:
            storage.update_job(job_id, "failed", 100, error_message=str(exc))

    fut = _executor.submit(_run)
    fut.result(timeout=60)
    updated_job = storage.get_job(job_id)
    plan_data = storage.get_plan(updated_job["result_id"]) if updated_job.get("result_id") else None
    return {"job_id": job_id, "job": updated_job, "plan_id": updated_job.get("result_id"), "plan": plan_data}


@app.get("/api/plans/{plan_id}")
def api_get_plan(plan_id: str) -> dict[str, Any]:
    return storage.get_plan(plan_id)


@app.post("/api/plans/{plan_id}/stress")
def api_stress_plan(plan_id: str, req: StressRequest) -> dict[str, Any]:
    plan = storage.get_plan(plan_id)
    scn = storage.get_scenario(plan["scenario_id"])
    snap = storage.get_snapshot(plan["disrupted_snapshot_id"])
    ds = load_dataset(plan["dataset_id"])
    events = _load_scenario_events(scn)
    options = plan.get("options", [])
    opt = next((o for o in options if o["rank"] == req.plan_option_rank), options[0] if options else None)
    if opt is None:
        raise HTTPException(status_code=422, detail="Plan has no feasible options to stress test")
    limits = plan.get("resource_limits", {})
    return stress_test_plan(
        ds,
        events,
        opt,
        service_date=snap["service_date"],
        departure_sec=snap["departure_sec"],
        visit_duration_sec=snap["visit_duration_sec"],
        return_deadline_sec=snap["return_deadline_sec"],
        max_outbound_sec=snap["max_outbound_sec"],
        max_walk_sec=snap["max_walk_sec"],
        profile=snap["profile"],
        bus_capacity=int(limits.get("bus_capacity", 20)),
        operating_hours=float(limits.get("operating_hours", 4.0)),
        extra_scenarios=req.scenarios,
        include_default_suite=req.include_default_suite,
    )


@app.post("/api/plans/{plan_id}/decision")
def api_decide_plan(plan_id: str, req: DecisionRequest) -> dict[str, Any]:
    plan = storage.get_plan(plan_id)
    scn = storage.get_scenario(plan["scenario_id"])
    snap = storage.get_snapshot(plan["disrupted_snapshot_id"])
    ds = load_dataset(plan["dataset_id"])
    opt = next((o for o in plan.get("options", []) if o["option_id"] == req.plan_option_id), None)
    if opt is None:
        raise HTTPException(status_code=404, detail=f"Plan option '{req.plan_option_id}' not found")

    recovered_snap_id: str | None = None
    if req.action == "approve":
        events = _load_scenario_events(scn)
        mask = build_network_mask(ds, events)
        limits = plan.get("resource_limits", {})
        dep = snap["departure_sec"]
        end_sec = max(snap["return_deadline_sec"], int(dep + float(limits.get("operating_hours", 4.0)) * 3600))
        extra_trips: list[dict[str, Any]] = []
        active_shuttles: list[dict[str, Any]] = []
        for cid in opt["candidate_ids"]:
            spec = ds.candidates_by_id.get(cid)
            if not spec:
                continue
            ev_c = evaluate_candidate(ds, mask, spec, dep, end_sec, int(limits.get("bus_capacity", 20)), snap["profile"])
            if not ev_c["valid"]:
                raise HTTPException(status_code=422, detail=f"Candidate {cid} no longer valid: {ev_c['rejection_reasons']}")
            extra_trips.extend(ev_c["trips"])
            active_shuttles.append({k: v for k, v in ev_c.items() if k != "trips"})

        base_journeys = None
        if scn.get("baseline_snapshot_id"):
            try:
                base_journeys = storage.get_snapshot(scn["baseline_snapshot_id"]).get("journeys")
            except NotFoundError:
                base_journeys = None

        dec_meta = {"action": "approve", "operator": req.operator, "notes": req.notes, "plan_id": plan_id, "plan_option_id": req.plan_option_id}
        rec_snap = _compute_and_save_snapshot(
            ds,
            scn,
            snap["revision"],
            "recovered",
            events,
            baseline_journeys=base_journeys,
            disrupted_journeys=snap.get("journeys"),
            active_shuttles=active_shuttles,
            extra_trips=extra_trips,
            decision=dec_meta,
        )
        recovered_snap_id = rec_snap["snapshot_id"]

    decision = storage.record_decision(
        plan_id,
        req.plan_revision,
        req.plan_option_id,
        req.action,
        req.operator,
        req.notes,
        recovered_snap_id,
    )
    if req.action == "approve" and recovered_snap_id:
        _notify_scenario_updated(
            "scenario_updated",
            scn["scenario_id"],
            revision=snap["revision"],
            phase="recovered",
            snapshot_id=recovered_snap_id,
        )
    return {"decision": decision, "recovered_snapshot_id": recovered_snap_id}


@app.post("/api/criticality")
def api_criticality(req: CriticalityRequest) -> dict[str, Any]:
    snap = storage.get_snapshot(req.snapshot_id)
    scn = storage.get_scenario(snap["scenario_id"])
    ds = load_dataset(snap["dataset_id"])
    events = _load_scenario_events(scn)
    return rank_critical_infrastructure(
        ds,
        events,
        service_date=snap["service_date"],
        departure_sec=snap["departure_sec"],
        visit_duration_sec=snap["visit_duration_sec"],
        return_deadline_sec=snap["return_deadline_sec"],
        max_outbound_sec=snap["max_outbound_sec"],
        max_walk_sec=snap["max_walk_sec"],
        profile=snap["profile"],
        max_items=req.max_items,
    )


# ---------------------------------------------------------------------------
# Emergency Vehicle Response & Live 3D Routing
# ---------------------------------------------------------------------------
def _get_or_init_fleet(ds: Dataset, scenario_id: str | None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    overrides = storage.get_response_station_overrides(scenario_id) if scenario_id else {}
    stations = load_response_stations(ds, station_overrides=overrides)
    if scenario_id:
        existing = storage.get_response_fleet(scenario_id)
        if existing is not None:
            return stations, existing
        fleet = build_default_fleet(stations)
        storage.save_response_fleet(scenario_id, fleet)
        return stations, fleet
    return stations, build_default_fleet(stations)


@app.get("/api/facilities")
def api_get_facilities(
    dataset_id: str | None = Query(default=None),
    scenario_id: str | None = Query(default=None),
) -> dict[str, Any]:
    did = dataset_id or DEFAULT_DATASET_ID
    try:
        ds = load_dataset(did)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    overrides = storage.get_response_station_overrides(scenario_id) if scenario_id else {}
    _, fleet = _get_or_init_fleet(ds, scenario_id)
    facs = summarize_facilities_with_fleet(load_unified_facilities(ds, station_overrides=overrides), fleet)
    counts: dict[str, int] = {}
    for f in facs:
        counts[f["category"]] = counts.get(f["category"], 0) + 1
    return {
        "dataset_id": ds.dataset_id,
        "scenario_id": scenario_id,
        "categories": FACILITY_STYLE,
        "counts": counts,
        "facilities": facs,
        "disclaimer": "Unified organizer + local OSM facilities (fire station synthetic if absent from OSM snapshot). Simulated vehicle counts only.",
    }


@app.get("/api/response/stations")
def api_response_stations(
    dataset_id: str | None = Query(default=None),
    scenario_id: str | None = Query(default=None),
) -> dict[str, Any]:
    did = dataset_id or DEFAULT_DATASET_ID
    try:
        ds = load_dataset(did)
    except DatasetValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    overrides = storage.get_response_station_overrides(scenario_id) if scenario_id else {}
    stations, fleet = _get_or_init_fleet(ds, scenario_id)
    facs = summarize_facilities_with_fleet(load_unified_facilities(ds, station_overrides=overrides), fleet)
    return {
        "dataset_id": ds.dataset_id,
        "scenario_id": scenario_id,
        "stations": summarize_stations_with_fleet(stations, fleet),
        "facilities": facs,
        "facility_categories": FACILITY_STYLE,
        "fleet": fleet,
        "profiles": DEFAULT_VEHICLE_PROFILES,
        "disclaimer": "Vehicle inventories, depots marked synthetic, and response speeds are hypothetical exercise parameters — not real availability or live dispatch.",
    }


@app.post("/api/scenarios/{scenario_id}/response/stations/{station_id}")
def api_response_update_station(scenario_id: str, station_id: str, req: ResponseStationUpdateRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    overrides = dict(storage.get_response_station_overrides(scenario_id))
    cur = dict(overrides.get(station_id, {}))
    if req.operational is not None:
        cur["operational"] = bool(req.operational)
    if req.entrance_open is not None:
        cur["entrance_open"] = bool(req.entrance_open)
    overrides[station_id] = cur
    storage.save_response_station_overrides(scenario_id, overrides)
    stations, fleet = _get_or_init_fleet(ds, scenario_id)
    facs = summarize_facilities_with_fleet(load_unified_facilities(ds, station_overrides=overrides), fleet)
    return {
        "scenario_id": scenario_id,
        "station_id": station_id,
        "overrides": overrides,
        "stations": summarize_stations_with_fleet(stations, fleet),
        "facilities": facs,
        "fleet": fleet,
    }


@app.post("/api/scenarios/{scenario_id}/response/fleet")
def api_response_update_fleet(scenario_id: str, req: ResponseFleetRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    overrides = storage.get_response_station_overrides(scenario_id)
    stations = load_response_stations(ds, station_overrides=overrides)
    fleet = build_default_fleet(stations, req.counts)
    storage.save_response_fleet(scenario_id, fleet)
    facs = summarize_facilities_with_fleet(load_unified_facilities(ds, station_overrides=overrides), fleet)
    return {
        "scenario_id": scenario_id,
        "stations": summarize_stations_with_fleet(stations, fleet),
        "facilities": facs,
        "fleet": fleet,
    }


@app.post("/api/scenarios/{scenario_id}/response/plan")
def api_response_plan(scenario_id: str, req: ResponsePlanRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    if scn["revision"] != req.expected_revision:
        raise RevisionConflictError(
            f"Revision conflict: expected {req.expected_revision}, current is {scn['revision']}"
        )
    ds = load_dataset(scn["dataset_id"])
    snap_id = scn.get("latest_snapshot_id") or scn.get("baseline_snapshot_id")
    if not snap_id:
        raise HTTPException(status_code=422, detail="Scenario has no computed snapshot yet")
    events = _load_scenario_events(scn)
    mask = build_network_mask(ds, events)
    stations, fleet = _get_or_init_fleet(ds, scenario_id)

    prev_plan = storage.get_latest_response_plan(scenario_id)
    existing_missions = prev_plan.get("missions", []) if prev_plan else []
    sim_time = req.current_sim_time_sec if req.current_sim_time_sec is not None else float(scn["departure_sec"])

    plan = plan_response_missions(
        dataset=ds,
        events=events,
        mask=mask,
        scenario_id=scenario_id,
        snapshot_id=snap_id,
        revision=scn["revision"],
        stations=stations,
        fleet=fleet,
        current_sim_time_sec=sim_time,
        incident_ids=req.incident_ids,
        requested_counts=req.requested_counts,
        auto_response=req.auto_response,
        strict_clearance=req.strict_clearance,
        traffic_yield=req.traffic_yield,
        existing_missions=existing_missions,
        active_vehicle_positions=req.active_vehicle_positions,
    )

    # Persist vehicle active assignments & save plan idempotently
    assigned_by_vid = {
        m["vehicle_id"]: m for m in plan["missions"] if m["status"] in ("assigned", "en_route", "departing", "awaiting_access")
    }
    updated_fleet = []
    for v in fleet:
        vid = v["vehicle_id"]
        if vid in assigned_by_vid:
            m = assigned_by_vid[vid]
            updated_fleet.append({**v, "status": m["status"], "active_mission_id": m["mission_id"]})
        elif v.get("active_mission_id") and not events:
            updated_fleet.append({**v, "status": "available", "active_mission_id": None})
        else:
            updated_fleet.append(v)
    storage.save_response_fleet(scenario_id, updated_fleet)
    saved = storage.save_response_plan(scenario_id, scn["revision"], snap_id, plan)
    saved["stations"] = summarize_stations_with_fleet(stations, updated_fleet)
    saved["facilities"] = summarize_facilities_with_fleet(
        load_unified_facilities(ds, station_overrides=storage.get_response_station_overrides(scenario_id)),
        updated_fleet,
    )
    saved["fleet"] = updated_fleet
    return saved


@app.get("/api/scenarios/{scenario_id}/response/missions")
def api_response_missions(
    scenario_id: str,
    revision: int | None = Query(default=None),
) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    stations, fleet = _get_or_init_fleet(ds, scenario_id)
    plan = storage.get_latest_response_plan(scenario_id, revision=revision)
    history = storage.get_response_mission_history(scenario_id)
    if plan is None:
        return {
            "scenario_id": scenario_id,
            "revision": scn["revision"],
            "status": "idle",
            "incidents": [],
            "missions": [],
            "unassigned_requirements": [],
            "stations": summarize_stations_with_fleet(stations, fleet),
            "fleet": fleet,
            "metrics": None,
            "history": history,
        }
    return {
        **plan,
        "stations": summarize_stations_with_fleet(stations, fleet),
        "facilities": summarize_facilities_with_fleet(
            load_unified_facilities(ds, station_overrides=storage.get_response_station_overrides(scenario_id)),
            fleet,
        ),
        "fleet": fleet,
        "history": history,
    }


@app.post("/api/scenarios/{scenario_id}/response/{mission_id}/start")
def api_response_start_mission(scenario_id: str, mission_id: str, req: ResponseMissionActionRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    if scn["revision"] != req.expected_revision:
        raise RevisionConflictError(
            f"Revision conflict: expected {req.expected_revision}, current is {scn['revision']}"
        )
    updated = storage.update_response_mission_status(scenario_id, mission_id, "en_route", req.reason)
    ds = load_dataset(scn["dataset_id"])
    _, fleet = _get_or_init_fleet(ds, scenario_id)
    for v in fleet:
        if v["vehicle_id"] == updated["vehicle_id"]:
            v["status"] = "en_route"
            v["active_mission_id"] = mission_id
    storage.save_response_fleet(scenario_id, fleet)
    return {"scenario_id": scenario_id, "mission": updated, "simulated_dispatch": True}


@app.post("/api/scenarios/{scenario_id}/response/{mission_id}/release")
def api_response_release_mission(scenario_id: str, mission_id: str, req: ResponseMissionActionRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    if scn["revision"] != req.expected_revision:
        raise RevisionConflictError(
            f"Revision conflict: expected {req.expected_revision}, current is {scn['revision']}"
        )
    updated = storage.update_response_mission_status(scenario_id, mission_id, "cleared", req.reason)
    ds = load_dataset(scn["dataset_id"])
    _, fleet = _get_or_init_fleet(ds, scenario_id)
    for v in fleet:
        if v["vehicle_id"] == updated["vehicle_id"]:
            v["status"] = "available"
            v["active_mission_id"] = None
            if req.available_at_sim_time is not None:
                v["available_at_sim_time"] = req.available_at_sim_time
    storage.save_response_fleet(scenario_id, fleet)
    return {"scenario_id": scenario_id, "mission": updated, "vehicle_released": True}


# ---------------------------------------------------------------------------
# Dynamic Traffic Diversion, K-Shortest Alternatives & Facility Evacuation
# ---------------------------------------------------------------------------
@app.post("/api/scenarios/{scenario_id}/diversion/alternatives")
def api_diversion_alternatives(scenario_id: str, req: AlternativeRoutesRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    events = _load_scenario_events(scn)
    mask = build_network_mask(ds, events)

    start_node = req.start_node
    target_node = req.target_node
    if not start_node and req.start_coord and len(req.start_coord) >= 2:
        start_node = snap_coord_to_node(ds, float(req.start_coord[0]), float(req.start_coord[1]))
    if not target_node and req.target_coord and len(req.target_coord) >= 2:
        target_node = snap_coord_to_node(ds, float(req.target_coord[0]), float(req.target_coord[1]))

    if not start_node or not target_node:
        raise HTTPException(status_code=422, detail="Provide valid start_node/target_node or start_coord/target_coord")

    result = compute_alternative_routes(
        ds=ds,
        mask=mask,
        start_node=start_node,
        target_node=target_node,
        vehicle_type=req.vehicle_type,
        k=req.k,
        live_loads=req.live_loads,
        avoid_edges=set(req.avoid_edges or []),
    )
    return {
        "scenario_id": scenario_id,
        "revision": scn["revision"],
        "palette": ROUTE_COLORS,
        **result,
    }


@app.post("/api/scenarios/{scenario_id}/diversion/redistribute")
def api_diversion_redistribute(scenario_id: str, req: TrafficRedistributionRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    events = _load_scenario_events(scn)
    mask = build_network_mask(ds, events)

    od_pairs: list[tuple[str, str]] = []
    if req.od_pairs:
        for pair in req.od_pairs:
            sn = pair.get("start_node")
            tn = pair.get("target_node")
            if not sn and pair.get("start_coord"):
                sn = snap_coord_to_node(ds, float(pair["start_coord"][0]), float(pair["start_coord"][1]))
            if not tn and pair.get("target_coord"):
                tn = snap_coord_to_node(ds, float(pair["target_coord"][0]), float(pair["target_coord"][1]))
            if sn and tn and sn != tn:
                od_pairs.append((sn, tn))

    # Default representative Panjim cross-town corridors when no OD pairs passed
    if not od_pairs:
        if ds.dataset_id == "panjim-osm":
            anchors = [
                ((73.8165, 15.4882), (73.8371, 15.4939)),  # Campal/TB Cunha -> KTC Hub
                ((73.8222, 15.4995), (73.8344, 15.4968)),  # Panaji Market -> Patto
                ((73.8192, 15.4913), (73.8287, 15.5004)),  # St. Inez -> Dr. Rajadhyaksha
                ((73.8266, 15.4936), (73.8325, 15.4906)),  # CMM Hospital -> East Corridor
            ]
        else:
            w, s, e, n = ds.manifest["bounds"]
            cx, cy = (w + e) * 0.5, (s + n) * 0.5
            dx, dy = (e - w) * 0.28, (n - s) * 0.28
            anchors = [((cx - dx, cy), (cx + dx, cy)), ((cx, cy - dy), (cx, cy + dy))]
        for a, b in anchors:
            sn = snap_coord_to_node(ds, a[0], a[1])
            tn = snap_coord_to_node(ds, b[0], b[1])
            if sn and tn and sn != tn:
                od_pairs.append((sn, tn))

    res = redistribute_traffic(
        ds=ds,
        mask=mask,
        od_pairs=od_pairs,
        base_loads=req.base_loads,
        vehicles_per_od=req.vehicles_per_od,
        avoid_edges=set(req.avoid_edges or []),
    )
    return {
        "scenario_id": scenario_id,
        "revision": scn["revision"],
        "palette": ROUTE_COLORS,
        **res,
    }


@app.post("/api/scenarios/{scenario_id}/facilities/{facility_id}/incident")
def api_trigger_facility_incident(
    scenario_id: str,
    facility_id: str,
    req: FacilityIncidentRequest,
) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    if scn["revision"] != req.expected_revision:
        raise RevisionConflictError(
            f"Revision conflict: expected {req.expected_revision}, current is {scn['revision']}"
        )
    ds = load_dataset(scn["dataset_id"])
    overrides = dict(storage.get_response_station_overrides(scenario_id))
    facs = load_unified_facilities(ds, station_overrides=overrides)
    fac = next((f for f in facs if f["facility_id"] == facility_id or f["station_id"] == facility_id), None)
    if fac is None:
        raise HTTPException(status_code=404, detail=f"Facility '{facility_id}' not found")

    ev_id = new_id("FINC")
    fac_event = build_facility_incident_event(ds, fac, req.incident_type, severity=req.severity, event_id=ev_id)

    existing_events = _load_scenario_events(scn)
    combined_events = existing_events + [fac_event]
    new_rev = storage.commit_events_revision(
        scenario_id,
        req.expected_revision,
        [{"event_id": (e.event_id or new_id("EV")), "event": e.model_dump()} for e in combined_events],
    )
    updated_scn = storage.get_scenario(scenario_id)

    # Mark affected facility offline if incident type disables operations
    prof = INCIDENT_PROFILES.get(req.incident_type, INCIDENT_PROFILES["fire"])
    if prof.get("take_offline"):
        cur = dict(overrides.get(fac["station_id"], {}))
        cur["operational"] = False
        overrides[fac["station_id"]] = cur
        storage.save_response_station_overrides(scenario_id, overrides)

    # Compute snapshot, emergency response plan, diversion redistribution & intelligent evacuation together
    base_journeys = None
    if scn.get("baseline_snapshot_id"):
        try:
            base_journeys = storage.get_snapshot(scn["baseline_snapshot_id"]).get("journeys")
        except NotFoundError:
            base_journeys = None
    snap = _compute_and_save_snapshot(ds, updated_scn, new_rev, "disrupted", combined_events, baseline_journeys=base_journeys)
    mask = build_network_mask(ds, combined_events)

    stations, fleet = _get_or_init_fleet(ds, scenario_id)
    sim_time = req.current_sim_time_sec if req.current_sim_time_sec is not None else float(scn["departure_sec"])
    resp_plan: dict[str, Any] | None = None
    em_edges: set[str] = set()
    if req.auto_dispatch:
        prev_plan = storage.get_latest_response_plan(scenario_id)
        plan_payload = plan_response_missions(
            dataset=ds,
            events=combined_events,
            mask=mask,
            scenario_id=scenario_id,
            snapshot_id=snap["snapshot_id"],
            revision=new_rev,
            stations=stations,
            fleet=fleet,
            current_sim_time_sec=sim_time,
            auto_response=True,
            existing_missions=prev_plan.get("missions", []) if prev_plan else [],
        )
        for m in plan_payload.get("missions", []):
            em_edges.update(m.get("directed_edge_ids", []))
        assigned_by_vid = {
            m["vehicle_id"]: m for m in plan_payload["missions"] if m["status"] in ("assigned", "en_route", "departing", "awaiting_access")
        }
        updated_fleet = [
            {**v, "status": assigned_by_vid[v["vehicle_id"]]["status"], "active_mission_id": assigned_by_vid[v["vehicle_id"]]["mission_id"]}
            if v["vehicle_id"] in assigned_by_vid else v
            for v in fleet
        ]
        storage.save_response_fleet(scenario_id, updated_fleet)
        resp_plan = storage.save_response_plan(scenario_id, new_rev, snap["snapshot_id"], plan_payload)
        resp_plan["stations"] = summarize_stations_with_fleet(stations, updated_fleet)
        resp_plan["fleet"] = updated_fleet
        fleet = updated_fleet

    evacuation = plan_facility_evacuation(
        ds=ds,
        mask=mask,
        facility_id=fac["facility_id"],
        incident_type=req.incident_type,
        occupants=req.occupants,
        station_overrides=overrides,
        emergency_edge_ids=em_edges,
    )

    # Also compute surrounding civilian diversion around the incident hazard & emergency corridors
    diversion = None
    if ds.dataset_id == "panjim-osm":
        anchors = [
            ((73.8165, 15.4882), (73.8371, 15.4939)),
            ((73.8222, 15.4995), (73.8344, 15.4968)),
            ((73.8192, 15.4913), (73.8287, 15.5004)),
        ]
    else:
        w, s, e, n = ds.manifest["bounds"]
        cx, cy = (w + e) * 0.5, (s + n) * 0.5
        dx, dy = (e - w) * 0.28, (n - s) * 0.28
        anchors = [((cx - dx, cy), (cx + dx, cy)), ((cx, cy - dy), (cx, cy + dy))]
    od_pairs = []
    for a, b in anchors:
        sn = snap_coord_to_node(ds, a[0], a[1])
        tn = snap_coord_to_node(ds, b[0], b[1])
        if sn and tn and sn != tn:
            od_pairs.append((sn, tn))
    if od_pairs:
        diversion = redistribute_traffic(ds=ds, mask=mask, od_pairs=od_pairs, vehicles_per_od=10, avoid_edges=em_edges)

    updated_facs = summarize_facilities_with_fleet(load_unified_facilities(ds, station_overrides=overrides), fleet)
    if resp_plan is not None:
        resp_plan["facilities"] = updated_facs

    _notify_scenario_updated(
        "scenario_updated",
        scenario_id,
        revision=new_rev,
        phase="disrupted",
        snapshot_id=snap["snapshot_id"],
    )
    return {
        "scenario_id": scenario_id,
        "revision": new_rev,
        "snapshot_id": snap["snapshot_id"],
        "facility_id": fac["facility_id"],
        "incident_type": req.incident_type,
        "event": fac_event.model_dump(),
        "snapshot": snap,
        "response_plan": resp_plan,
        "evacuation": evacuation,
        "diversion": diversion,
        "facilities": updated_facs,
    }


@app.post("/api/scenarios/{scenario_id}/evacuation/plan")
def api_evacuation_plan(scenario_id: str, req: EvacuationPlanRequest) -> dict[str, Any]:
    scn = storage.get_scenario(scenario_id)
    ds = load_dataset(scn["dataset_id"])
    events = _load_scenario_events(scn)
    mask = build_network_mask(ds, events)
    overrides = storage.get_response_station_overrides(scenario_id)
    evac = plan_facility_evacuation(
        ds=ds,
        mask=mask,
        facility_id=req.facility_id,
        incident_type=req.incident_type,
        occupants=req.occupants,
        station_overrides=overrides,
        live_loads=req.live_loads,
        emergency_edge_ids=set(req.emergency_edge_ids or []),
    )
    return {"scenario_id": scenario_id, "revision": scn["revision"], **evac}


# ---------------------------------------------------------------------------
# Immutable Report Exports (PDF / CSV / GeoJSON)
# ---------------------------------------------------------------------------
@app.get("/api/reports/{snapshot_id}")
def api_export_report(
    snapshot_id: str,
    format: str = Query(default="pdf", pattern="^(pdf|csv|geojson)$"),
) -> Response:
    snap = storage.get_snapshot(snapshot_id)
    ds = load_dataset(snap["dataset_id"])
    resp_plan = storage.get_latest_response_plan(snap["scenario_id"], revision=snap.get("revision"))
    safe_id = "".join(c for c in snapshot_id if c.isalnum() or c in "-_")
    if format == "csv":
        body = build_report_csv(ds, snap, response_plan=resp_plan)
        return Response(
            content=body,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="routerelief-{safe_id}.csv"'},
        )
    if format == "geojson":
        gj = build_snapshot_geojson(ds, snap, response_plan=resp_plan)
        return Response(
            content=json.dumps(gj),
            media_type="application/geo+json; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="routerelief-{safe_id}.geojson"'},
        )
    pdf_bytes = build_report_pdf(ds, snap, response_plan=resp_plan)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="routerelief-{safe_id}.pdf"'},
    )


# ---------------------------------------------------------------------------
# Real-time WebSockets: Scenario discovery/events & Community group chat
# ---------------------------------------------------------------------------
def _sanitize_text(raw: Any, max_len: int, fallback: str = "") -> str:
    cleaned = " ".join(str(raw or "").split())
    return cleaned[:max_len] if cleaned else fallback


@app.websocket("/ws/events")
async def ws_events(websocket: WebSocket) -> None:
    """Broadcast real-time scenario creation, updates, and active scenario ID."""
    global _main_loop
    _main_loop = asyncio.get_running_loop()
    await websocket.accept()
    _hub.event_clients.add(websocket)
    try:
        active_id = storage.get_active_scenario_id()
        await websocket.send_text(json.dumps({
            "type": "connected",
            "active_scenario_id": active_id,
            "scenarios": storage.list_scenarios(limit=50),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }))
        while True:
            raw = await websocket.receive_text()
            try:
                data = json.loads(raw)
            except ValueError:
                continue
            if isinstance(data, dict) and data.get("type") == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
    except WebSocketDisconnect:
        pass
    finally:
        _hub.event_clients.discard(websocket)


@app.websocket("/ws/community")
async def ws_community(websocket: WebSocket) -> None:
    """Multi-user community group chat room backed by SQLite history."""
    global _main_loop
    _main_loop = asyncio.get_running_loop()
    sender = _sanitize_text(
        websocket.query_params.get("display_name"),
        max_len=40,
        fallback="Community member",
    )
    await websocket.accept()
    _hub.chat_clients[websocket] = sender
    try:
        history = storage.list_chat_messages(limit=100)
        await websocket.send_text(json.dumps({
            "type": "history",
            "messages": history,
            "online_count": len(_hub.chat_clients),
        }))
        await _hub.broadcast_chat({
            "type": "presence",
            "online_count": len(_hub.chat_clients),
        })
        while True:
            raw = await websocket.receive_text()
            if len(raw) > 4096:
                continue
            try:
                data = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(data, dict):
                continue
            msg_type = data.get("type")
            if msg_type == "typing":
                await _hub.broadcast_chat(
                    {"type": "typing", "sender": sender},
                    exclude=websocket,
                )
            elif msg_type == "send":
                text = _sanitize_text(data.get("text"), max_len=1000)
                if not text:
                    continue
                saved = storage.save_chat_message(new_id("MSG"), sender, text)
                await _hub.broadcast_chat({
                    "type": "message",
                    **saved,
                })
    except WebSocketDisconnect:
        pass
    finally:
        _hub.chat_clients.pop(websocket, None)
        await _hub.broadcast_chat({
            "type": "presence",
            "online_count": len(_hub.chat_clients),
        })


# ---------------------------------------------------------------------------
# Static frontend & HTTP byte-range PMTiles serving
# ---------------------------------------------------------------------------
@app.get("/maps/{filename}")
def serve_pmtiles(filename: str, request: Request) -> Response:
    """Explicit HTTP 206 byte-range support for local PMTiles archives."""
    safe_name = Path(filename).name
    target = (WEB_DIST_DIR / "maps" / safe_name).resolve()
    if not target.is_file():
        target = (ROOT / "web" / "public" / "maps" / safe_name).resolve()
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Map archive not found")

    size = target.stat().st_size
    range_header = request.headers.get("range")
    if range_header and range_header.startswith("bytes="):
        try:
            spec = range_header.replace("bytes=", "", 1).split(",")[0].strip()
            start_s, end_s = spec.split("-")
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else size - 1
            end = min(end, size - 1)
            if start < 0 or start > end or start >= size:
                return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            length = end - start + 1
            with target.open("rb") as f:
                f.seek(start)
                chunk = f.read(length)
            return Response(
                content=chunk,
                status_code=206,
                media_type="application/octet-stream",
                headers={
                    "Accept-Ranges": "bytes",
                    "Content-Range": f"bytes {start}-{end}/{size}",
                    "Content-Length": str(length),
                },
            )
        except ValueError:
            pass
    return FileResponse(target, media_type="application/octet-stream", headers={"Accept-Ranges": "bytes"})


# Ensure ES module workers (.mjs) and WASM assets are never served as text/plain on Windows.
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/wasm", ".wasm")

if WEB_DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=WEB_DIST_DIR, html=True), name="web")
