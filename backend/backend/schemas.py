"""Pydantic v2 contracts for RouteRelief API and persisted snapshots."""
from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator


# ---------------------------------------------------------------------------
# Legacy /api/demo contract (preserved identically for regression tests)
# ---------------------------------------------------------------------------
class Scenario(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bridge: bool = False
    flood: bool = False
    bus: bool = False
    fleet: int = Field(default=2, ge=0, le=2)


# ---------------------------------------------------------------------------
# Profiles & Events
# ---------------------------------------------------------------------------
ProfileMode = Literal["standard", "step_free", "step_free_strict", "night_lit"]
EventKind = Literal[
    "bridge_close",
    "link_close",
    "edge_close",
    "flood_polygon",
    "stop_close",
    "trip_cancel",
    "route_suspend",
    "fleet_override",
    "earthquake_debris",
    "congestion",
    "facility_incident",
]
StopClosureMode = Literal["skip_boarding", "full_close"]


class ScenarioEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: EventKind
    target: str | None = None
    label: str | None = None
    modes: list[Literal["walk", "bus"]] = Field(default_factory=lambda: ["walk", "bus"])
    stop_mode: StopClosureMode = "skip_boarding"
    polygon: list[list[float]] | None = None  # WGS84 [[lon, lat], ...] closed ring
    severity_buffer_m: float = Field(default=0.0, ge=0.0, le=500.0)
    include_elevated: bool = False
    start_sec: int = Field(default=0, ge=0, le=172800)
    end_sec: int = Field(default=172800, ge=0, le=172800)
    fleet_delta: int | None = Field(default=None, ge=-10, le=0)
    removed_vehicle_label: str | None = None
    assumed_closure: bool = False
    # Earthquake debris fields (optional, used only when kind == "earthquake_debris")
    event_id: str | None = None
    collapse_id: str | None = None
    building_id: str | None = None
    eq_phase: Literal["provisional", "settled"] = "settled"
    simulation_time_sec: float | None = None
    debris_footprints: list[dict[str, Any]] | None = None
    coordinate_space: str = "district-local-metres-x-east-z-south"
    severity: float | None = Field(default=None, ge=0.0, le=1.0)
    # Congestion & facility incident fields (optional)
    congestion_factor: float | None = Field(default=None, ge=1.0, le=12.0)
    facility_id: str | None = None
    incident_type: str | None = None

    @field_validator("end_sec")
    @classmethod
    def check_window(cls, v: int, info: Any) -> int:
        start = info.data.get("start_sec", 0)
        if v <= start:
            raise ValueError("end_sec must be greater than start_sec")
        return v


class CreateScenarioRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str
    name: str = Field(default="Untitled scenario", min_length=1, max_length=120)
    service_date: str | None = None
    departure_sec: int = Field(default=8 * 3600, ge=0, le=172800)
    visit_duration_sec: int = Field(default=30 * 60, ge=0, le=28800)
    return_deadline_sec: int = Field(default=12 * 3600, ge=0, le=172800)
    max_outbound_sec: int = Field(default=60 * 60, ge=60, le=28800)
    max_walk_sec: int = Field(default=20 * 60, ge=60, le=7200)
    profile: ProfileMode = "standard"
    use_demand: bool = False

    @field_validator("return_deadline_sec")
    @classmethod
    def check_deadline(cls, v: int, info: Any) -> int:
        dep = info.data.get("departure_sec", 0)
        if v <= dep:
            raise ValueError("return_deadline_sec must be greater than departure_sec")
        return v


class EventsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    events: list[ScenarioEvent] = Field(min_length=1, max_length=50)


class PreviewEventRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event: ScenarioEvent


class UndoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    event_id: str | None = None  # If None, pops the most recent event


class ResetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)


class NearbyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str
    lon: float = Field(ge=-180.0, le=180.0)
    lat: float = Field(ge=-90.0, le=90.0)
    max_distance_m: float = Field(default=150.0, ge=5.0, le=2000.0)


class JourneyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    snapshot_id: str
    origin_id: str
    service_type: str
    departure_sec: int | None = Field(default=None, ge=0, le=172800)
    visit_duration_sec: int | None = Field(default=None, ge=0, le=28800)
    return_deadline_sec: int | None = Field(default=None, ge=0, le=172800)
    profile: ProfileMode | None = None


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    snapshot_id: str
    max_buses: int = Field(default=3, ge=0, le=20)
    max_drivers: int = Field(default=3, ge=0, le=20)
    max_bus_hours: float = Field(default=16.0, ge=0.0, le=200.0)
    operating_hours: float = Field(default=4.0, ge=0.5, le=18.0)
    candidate_ids: list[str] | None = None
    weights: dict[str, float] | None = None
    bus_capacity: int = Field(default=20, ge=1, le=200)
    use_demand: bool = True


class StressScenarioSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    events: list[ScenarioEvent] = Field(min_length=1, max_length=20)


class StressRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_option_rank: int = Field(default=1, ge=1, le=3)
    scenarios: list[StressScenarioSpec] | None = None
    include_default_suite: bool = True


class DecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_revision: int = Field(ge=0)
    plan_option_id: str
    action: Literal["approve", "reject"]
    operator: str = Field(min_length=1, max_length=80)
    notes: str = Field(default="", max_length=1000)


class CriticalityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    snapshot_id: str
    max_items: int = Field(default=25, ge=1, le=200)


class IngestRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_id: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$")
    service_date: str | None = None


class StartEarthquakeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    building_ids: list[str] = Field(min_length=1, max_length=5)
    severity: float = Field(default=0.85, ge=0.0, le=1.0)
    duration_sec: float = Field(default=3.0, ge=1.0, le=10.0)
    seed: int = Field(default=202701)
    simulation_time_sec: float | None = None


class ClearDebrisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    collapse_id: str = Field(min_length=1, max_length=80)


# ---------------------------------------------------------------------------
# Emergency Vehicle Response contracts
# ---------------------------------------------------------------------------
class ResponseFleetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    counts: dict[str, int]


class ResponsePlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    incident_ids: list[str] | None = None
    requested_counts: dict[str, int] | None = None
    auto_response: bool = True
    strict_clearance: bool = False
    traffic_yield: bool = False
    current_sim_time_sec: float | None = Field(default=None, ge=0.0, le=172800.0)
    active_vehicle_positions: dict[str, dict[str, Any]] | None = None


class ResponseMissionActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    reason: str = Field(default="simulated_operator_action", max_length=200)
    available_at_sim_time: float | None = Field(default=None, ge=0.0, le=172800.0)


class ResponseStationUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    operational: bool | None = None
    entrance_open: bool | None = None


# ---------------------------------------------------------------------------
# Dynamic Traffic Diversion, Alternatives & Facility Evacuation contracts
# ---------------------------------------------------------------------------
class AlternativeRoutesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start_node: str | None = None
    target_node: str | None = None
    start_coord: list[float] | None = None
    target_coord: list[float] | None = None
    vehicle_type: str = "civilian"
    k: int = Field(default=3, ge=1, le=5)
    avoid_edges: list[str] | None = None
    live_loads: dict[str, float] | None = None


class TrafficRedistributionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    od_pairs: list[dict[str, Any]] | None = None  # [{start_node, target_node} | {start_coord, target_coord}]
    vehicles_per_od: int = Field(default=12, ge=1, le=60)
    avoid_edges: list[str] | None = None
    base_loads: dict[str, float] | None = None


class FacilityIncidentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=0)
    incident_type: Literal["fire", "earthquake", "flood", "collapse", "evacuation", "restricted_access"] = "fire"
    severity: float | None = Field(default=None, ge=0.1, le=1.0)
    occupants: int | None = Field(default=None, ge=1, le=5000)
    auto_dispatch: bool = True
    current_sim_time_sec: float | None = Field(default=None, ge=0.0, le=172800.0)


class EvacuationPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    facility_id: str
    incident_type: str = "fire"
    occupants: int | None = Field(default=None, ge=1, le=5000)
    emergency_edge_ids: list[str] | None = None
    live_loads: dict[str, float] | None = None
