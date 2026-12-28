"""Facility-based disaster builder & intelligent multi-destination evacuation router.

Reuses Dataset, NetworkMask, unified facilities, and diversion routing.
All occupant counts, capacities, and evacuation outcomes are simulated for demonstration.
"""
from __future__ import annotations

import hashlib
import math
from typing import Any

from shapely.geometry import Point
from shapely.ops import transform as shapely_transform

from backend.dataset import Dataset
from backend.diversion import ROUTE_COLORS, compute_alternative_routes, edge_capacity
from backend.events import NetworkMask
from backend.response.facilities import load_unified_facilities
from backend.schemas import ScenarioEvent

INCIDENT_PROFILES: dict[str, dict[str, Any]] = {
    "fire": {
        "label": "Building Fire",
        "radius_m": 85.0,
        "severity": 0.9,
        "evac_needed": True,
        "take_offline": True,
        "description": "Simulated structural fire; closes/congests immediate frontage and triggers evacuation + incoming fire/medical units.",
    },
    "earthquake": {
        "label": "Earthquake Damage",
        "radius_m": 115.0,
        "severity": 0.95,
        "evac_needed": True,
        "take_offline": True,
        "description": "Simulated earthquake damage around facility; closes nearby road segments and routes occupants to safe open assembly areas.",
    },
    "flood": {
        "label": "Flooding",
        "radius_m": 120.0,
        "severity": 0.85,
        "evac_needed": True,
        "take_offline": True,
        "description": "Simulated flood zone enveloping facility frontage; blocks low-lying access roads and diverts civilian traffic.",
    },
    "collapse": {
        "label": "Structural Collapse",
        "radius_m": 95.0,
        "severity": 1.0,
        "evac_needed": True,
        "take_offline": True,
        "description": "Simulated partial/full structural collapse blocking adjacent roads and prioritizing rescue, ambulance, and clearance.",
    },
    "evacuation": {
        "label": "Emergency Evacuation",
        "radius_m": 65.0,
        "severity": 0.75,
        "evac_needed": True,
        "take_offline": False,
        "description": "Simulated precautionary evacuation mobilizing buses/ambulances while diverting unrelated traffic.",
    },
    "restricted_access": {
        "label": "Restricted Access",
        "radius_m": 75.0,
        "severity": 0.65,
        "evac_needed": False,
        "take_offline": True,
        "description": "Simulated security/hazard cordon closing vehicle entrances and rerouting traffic onto alternative corridors.",
    },
}

DEFAULT_OCCUPANTS: dict[str, int] = {
    "hospital": 140,
    "school": 240,
    "market": 180,
    "fire_station": 24,
}


def _circle_polygon_wgs84(ds: Dataset, lon: float, lat: float, radius_m: float, steps: int = 20) -> list[list[float]]:
    assert ds.to_utm is not None and ds.to_wgs is not None
    px, py = ds.to_utm.transform(lon, lat)
    ring: list[list[float]] = []
    for i in range(steps):
        ang = (2.0 * math.pi * i) / steps
        ux = px + math.cos(ang) * radius_m
        uy = py + math.sin(ang) * radius_m
        glon, glat = ds.to_wgs.transform(ux, uy)
        ring.append([round(float(glon), 6), round(float(glat), 6)])
    ring.append(list(ring[0]))
    return ring


def _stable_evac_id(fac_id: str, inc_type: str) -> str:
    h = hashlib.sha1(f"{fac_id}:{inc_type}".encode("utf-8")).hexdigest()[:8].upper()
    return f"EVAC-{h}"


def _designation_assembly_points(ds: Dataset, facs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Designated simulated assembly areas & shelters derived from real Panjim parks/open hubs."""
    if ds.dataset_id == "panjim-osm":
        raw_areas = [
            ("ASM-CAMPAL", "Campal Grounds Assembly Area", "assembly_area", 73.8169, 15.4906, 320, True),
            ("ASM-AZAD", "Azad Maidan Open Shelter", "shelter", 73.8284, 15.4969, 260, True),
            ("ASM-JARDIM", "Jardim Garcia d'Orta Assembly", "assembly_area", 73.8299, 15.4986, 200, True),
            ("ASM-KTC", "Panaji KTC Bus Evacuation Hub", "bus_pickup", 73.8371, 15.4938, 220, True),
            ("ASM-MIRAMAR", "Miramar Open Evacuation Zone", "shelter", 73.8136, 15.4864, 300, True),
        ]
    else:
        w, s, e, n = ds.manifest["bounds"]
        cx, cy = (w + e) * 0.5, (s + n) * 0.5
        dx, dy = (e - w) * 0.28, (n - s) * 0.28
        raw_areas = [
            ("ASM-N", "North Open Assembly Area", "assembly_area", cx, cy + dy, 250, True),
            ("ASM-S", "South Evacuation Shelter", "shelter", cx, cy - dy, 250, True),
            ("ASM-E", "East Bus Pickup Hub", "bus_pickup", cx + dx, cy, 200, True),
        ]

    out: list[dict[str, Any]] = []
    assert ds.to_utm is not None
    bus_nodes = {s["u"] for s in ds.segments if s.get("bus_allowed")} | {
        s["v"] for s in ds.segments if s.get("bus_allowed")
    }
    pool = bus_nodes or set(ds.nodes.keys())
    for aid, name, dtype, lon, lat, cap, wc in raw_areas:
        px, py = ds.to_utm.transform(lon, lat)
        nid = min(pool, key=lambda k: math.hypot(ds.nodes[k]["x"] - px, ds.nodes[k]["y"] - py))
        out.append({
            "destination_id": aid,
            "name": name,
            "destination_type": dtype,
            "lon": lon,
            "lat": lat,
            "location": {"type": "Point", "coordinates": [lon, lat]},
            "node_id": nid,
            "capacity": cap,
            "wheelchair_accessible": wc,
            "source": "simulated_assembly_designation",
        })
    return out


def _candidate_exit_nodes(ds: Dataset, fac: dict[str, Any], mask: NetworkMask) -> list[dict[str, Any]]:
    """Find up to 4 distinct nearby exit nodes (primary entrance + secondary side roads)
    so evacuation routing does NOT blindly pick the nearest congested main road!
    """
    assert ds.to_utm is not None
    px, py = ds.to_utm.transform(fac["lon"], fac["lat"])
    scored: list[tuple[float, str, str, str]] = []
    seen: set[str] = set()
    primary = fac.get("graph_access_node_id")
    if primary and primary in ds.nodes:
        scored.append((0.0, primary, "Primary Entrance", "primary"))
        seen.add(primary)

    for seg in ds.segments:
        if not seg.get("bus_allowed"):
            continue
        if mask.is_bus_closed(seg["id"], 0, 172800):
            continue
        for nid in (seg["u"], seg["v"]):
            if nid in seen or nid not in ds.nodes:
                continue
            d = math.hypot(ds.nodes[nid]["x"] - px, ds.nodes[nid]["y"] - py)
            if d <= 220.0:
                hw = str(seg.get("highway") or "road")
                cong = float(mask.congested_segments.get(seg["id"], 1.0))
                # Favor open, low-congestion side roads and secondary exits slightly
                side_bonus = -18.0 if hw in ("residential", "tertiary", "unclassified", "service") else 0.0
                score = d + (cong - 1.0) * 65.0 + side_bonus
                label = f"Side Exit ({seg.get('name', hw)})" if hw in ("residential", "tertiary", "unclassified", "service") else f"Exit ({seg.get('name', hw)})"
                scored.append((score, nid, label, hw))
                seen.add(nid)

    scored.sort(key=lambda x: x[0])
    out = []
    for _, nid, label, hw in scored[:4]:
        n = ds.nodes[nid]
        out.append({"node_id": nid, "label": label, "highway": hw, "coord": [n["lon"], n["lat"]]})
    return out


def build_facility_incident_event(
    ds: Dataset,
    fac: dict[str, Any],
    incident_type: str,
    severity: float | None = None,
    event_id: str | None = None,
) -> ScenarioEvent:
    prof = INCIDENT_PROFILES.get(incident_type, INCIDENT_PROFILES["fire"])
    sev = float(severity if severity is not None else prof["severity"])
    radius_m = prof["radius_m"] * (0.75 + sev * 0.45)
    ring = _circle_polygon_wgs84(ds, fac["lon"], fac["lat"], radius_m)
    return ScenarioEvent(
        kind="facility_incident",
        event_id=event_id,
        target=fac["facility_id"],
        facility_id=fac["facility_id"],
        incident_type=incident_type,
        severity=sev,
        polygon=ring,
        assumed_closure=True,
        label=f"{prof['label']} — {fac['name']}",
    )


def plan_facility_evacuation(
    ds: Dataset,
    mask: NetworkMask,
    facility_id: str,
    incident_type: str = "fire",
    occupants: int | None = None,
    station_overrides: dict[str, dict[str, Any]] | None = None,
    live_loads: dict[str, float] | None = None,
    emergency_edge_ids: set[str] | None = None,
) -> dict[str, Any]:
    """Generate an intelligent multi-destination evacuation plan comparing multiple
    exits/side roads, capacities, wheelchair access, congestion, and emergency conflicts.
    """
    facs = load_unified_facilities(ds, station_overrides=station_overrides)
    fac = next((f for f in facs if f["facility_id"] == facility_id or f["station_id"] == facility_id), None)
    if fac is None:
        return {"error": f"Facility '{facility_id}' not found", "isolated": True}

    cat = fac["category"]
    total_occ = int(occupants if occupants is not None else DEFAULT_OCCUPANTS.get(cat, 150))
    exits = _candidate_exit_nodes(ds, fac, mask)
    assemblies = _designation_assembly_points(ds, facs)

    # Eligible destination pools tailored per facility type!
    destinations: list[dict[str, Any]] = []
    if cat == "hospital":
        # Other operational hospitals with simulated available bed capacity + ambulance pickup + assembly areas
        for other in facs:
            if other["category"] != "hospital" or other["facility_id"] == fac["facility_id"]:
                continue
            if not other.get("operational", True) or not other.get("access_valid", True):
                continue
            if not other.get("graph_access_node_id"):
                continue
            destinations.append({
                "destination_id": other["facility_id"],
                "name": other["name"],
                "destination_type": "hospital",
                "lon": other["lon"],
                "lat": other["lat"],
                "location": other["location"],
                "node_id": other["graph_access_node_id"],
                "capacity": 85,  # simulated surge bed capacity
                "wheelchair_accessible": True,
                "source": other["source_label"],
            })
        destinations.extend([a for a in assemblies if a["destination_type"] in ("assembly_area", "bus_pickup")])
    elif cat == "school":
        destinations.extend(assemblies)
    else:
        # Market: open assembly areas, accessible shelters, pickup hubs
        destinations.extend(assemblies)

    # Evaluate (exit × destination) pairs balancing congestion, side-road exits & emergency conflicts
    em_edges = emergency_edge_ids or set()
    evaluated_options: list[dict[str, Any]] = []
    for dest in destinations:
        if not dest.get("node_id"):
            continue
        best_opt: dict[str, Any] | None = None
        for ex in exits:
            res = compute_alternative_routes(
                ds,
                mask,
                ex["node_id"],
                dest["node_id"],
                vehicle_type="evac_bus" if dest["destination_type"] == "bus_pickup" else "civilian",
                k=1,
                live_loads=live_loads,
            )
            if res["isolated"] or not res["alternatives"]:
                continue
            r = res["alternatives"][0]
            overlap_edges = set(r["edge_ids"]) & em_edges
            conflict_penalty = len(overlap_edges) * 38.0
            total_score = r["composite_score"] + conflict_penalty + (0 if dest["wheelchair_accessible"] else 60.0)
            if best_opt is None or total_score < best_opt["score"]:
                best_opt = {
                    "score": total_score,
                    "destination": dest,
                    "exit": ex,
                    "route": {
                        **r,
                        "role": "evacuation",
                        "color": ROUTE_COLORS["evacuation"],
                        "status": "Evacuation",
                        "label": f"Evacuate → {dest['name']}",
                    },
                    "emergency_overlap_edges": sorted(overlap_edges),
                    "conflict_count": len(overlap_edges),
                }
        if best_opt is not None:
            evaluated_options.append(best_opt)

    evaluated_options.sort(key=lambda o: o["score"])

    # Capacity-constrained multi-destination occupant allocation!
    remaining = total_occ
    routes_out: list[dict[str, Any]] = []
    evac_time_max = 0.0
    assigned_total = 0

    for idx, opt in enumerate(evaluated_options):
        if remaining <= 0:
            break
        dest = opt["destination"]
        cap = int(dest["capacity"])
        alloc = min(remaining, cap)
        remaining -= alloc
        assigned_total += alloc
        # Transport throughput estimate (~35 people per evac shuttle wave + travel time)
        waves = max(1, math.ceil(alloc / 38.0))
        dur_s = float(opt["route"]["travel_time_s"]) + (waves - 1) * 145.0
        evac_time_max = max(evac_time_max, dur_s)
        buses_needed = max(1, math.ceil(alloc / 40.0)) if cat != "hospital" else max(1, math.ceil(alloc / 12.0))
        routes_out.append({
            "evac_route_id": f"{_stable_evac_id(fac['facility_id'], incident_type)}-{idx + 1}",
            "destination_id": dest["destination_id"],
            "destination_name": dest["name"],
            "destination_type": dest["destination_type"],
            "destination_coord": [dest["lon"], dest["lat"]],
            "exit_label": opt["exit"]["label"],
            "exit_node_id": opt["exit"]["node_id"],
            "wheelchair_accessible": bool(dest["wheelchair_accessible"]),
            "occupants_assigned": alloc,
            "destination_capacity": cap,
            "remaining_destination_capacity": max(0, cap - alloc),
            "estimated_duration_s": round(dur_s, 1),
            "recommended_mode": "ambulance" if (cat == "hospital" and dest["destination_type"] == "hospital") else "evac_bus",
            "vehicles_needed": buses_needed,
            "conflict_edges_with_emergency": opt["emergency_overlap_edges"],
            "conflict_count": opt["conflict_count"],
            "route": opt["route"],
        })

    # Determine status honestly (simulated, pending operator approval)
    if not routes_out:
        status = "NO ROUTE AVAILABLE"
    elif remaining > 0:
        status = "partial_capacity_warning"
    else:
        status = "recommended_pending_approval"

    return {
        "evacuation_id": _stable_evac_id(fac["facility_id"], incident_type),
        "facility_id": fac["facility_id"],
        "facility_name": fac["name"],
        "facility_category": cat,
        "facility_coord": fac["location"]["coordinates"],
        "incident_type": incident_type,
        "incident_label": INCIDENT_PROFILES.get(incident_type, INCIDENT_PROFILES["fire"])["label"],
        "status": status,
        "approval_required": True,
        "total_occupants": total_occ,
        "people_assigned_to_routes": assigned_total,
        "people_evacuated": 0,  # Advances live with simulation clock on frontend
        "people_awaiting": total_occ,
        "occupants_without_route": remaining,
        "remaining_total_capacity": sum(r["remaining_destination_capacity"] for r in routes_out),
        "estimated_completion_sec": round(evac_time_max, 1),
        "exits_evaluated": len(exits),
        "emergency_conflicts_total": sum(r["conflict_count"] for r in routes_out),
        "routes": routes_out,
        "isolated": len(routes_out) == 0,
        "disclaimer": "Simulated evacuation recommendation only — requires operator approval and is not a real emergency procedure.",
    }
