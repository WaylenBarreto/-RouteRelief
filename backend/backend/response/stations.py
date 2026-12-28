"""Station discovery, graph snapping, entrance connectors, and editable synthetic emergency fleet."""
from __future__ import annotations

import math
from typing import Any

from backend.dataset import Dataset
from backend.response.facilities import find_vehicle_entrance, load_unified_facilities
from backend.response.models import DEFAULT_FLEET_COUNTS, VEHICLE_TYPES


def _snap_to_vehicle_node(ds: Dataset, lon: float, lat: float) -> tuple[str, float]:
    assert ds.to_utm is not None
    px, py = ds.to_utm.transform(lon, lat)
    bus_nodes = {s["u"] for s in ds.segments if s.get("bus_allowed")} | {
        s["v"] for s in ds.segments if s.get("bus_allowed")
    }
    pool = bus_nodes or set(ds.nodes.keys())
    best_id = min(pool, key=lambda nid: math.hypot(ds.nodes[nid]["x"] - px, ds.nodes[nid]["y"] - py))
    dist_m = math.hypot(ds.nodes[best_id]["x"] - px, ds.nodes[best_id]["y"] - py)
    return best_id, round(dist_m, 1)


def _make_station(
    ds: Dataset,
    station_id: str,
    name: str,
    station_type: str,
    lon: float,
    lat: float,
    provenance: str,
    supported_types: list[str],
    facility_id: str | None = None,
    source: str = "synthetic",
    overrides: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    access = find_vehicle_entrance(ds, lon, lat)
    node_id = access["graph_access_node_id"] or _snap_to_vehicle_node(ds, lon, lat)[0]
    snap_m = access["snap_distance_m"]
    ov = (overrides or {}).get(station_id) or (overrides or {}).get(facility_id or "") or {}
    operational = bool(ov.get("operational", True))
    entrance_open = bool(ov.get("entrance_open", True))
    access_valid = bool(access["access_valid"]) and entrance_open
    access_reason = None if access_valid else ("entrance_closed_by_operator" if not entrance_open else access["access_reason"])
    return {
        "station_id": station_id,
        "facility_id": facility_id or station_id,
        "name": name,
        "station_type": station_type,
        "category": station_type,
        "source": source,
        "location": {"type": "Point", "coordinates": [round(float(lon), 6), round(float(lat), 6)]},
        "entrance_coord": access["entrance_coord"],
        "access_coord": access["access_coord"],
        "graph_access_node_id": node_id,
        "access_edge_id": access["access_edge_id"],
        "snap_distance_m": snap_m,
        "driveway_connector": {
            **access["driveway_connector"],
            "valid": access_valid,
            "reason": access_reason,
        },
        "parking_slots": access["parking_slots"],
        "access_valid": access_valid,
        "access_reason": access_reason,
        "entrance_open": entrance_open,
        "operational": operational,
        "provenance": provenance,
        "supported_vehicle_types": supported_types,
    }


def load_response_stations(
    ds: Dataset,
    station_overrides: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Return local emergency stations snapped to directed vehicle graph nodes with
    verified driveway connectors and distinct parking slots.

    Ambulance bases bind directly to marked hospitals from load_unified_facilities().
    Fire engine bases bind directly to marked fire stations from load_unified_facilities().
    """
    overrides = station_overrides or {}
    unified = load_unified_facilities(ds, station_overrides=overrides)
    stations: list[dict[str, Any]] = []
    used_ids: set[str] = set()

    # Bind ALL marked hospitals & fire stations from the unified facility registry first
    hosp_list = [f for f in unified if f["category"] == "hospital"]
    fire_list = [f for f in unified if f["category"] == "fire_station"]

    # Prefer well-known Panjim hospitals first so default fleet spawns cleanly
    def _hosp_rank(f: dict[str, Any]) -> tuple[int, str]:
        if f["station_id"] == "ST-HOSP-CMM":
            return (0, f["name"])
        if f["station_id"] == "ST-HOSP-RAJ":
            return (1, f["name"])
        return (2, f["name"])

    hosp_list.sort(key=_hosp_rank)
    for f in hosp_list:
        sid = f["station_id"]
        if sid in used_ids:
            continue
        used_ids.add(sid)
        stations.append({
            "station_id": sid,
            "facility_id": f["facility_id"],
            "name": f["name"] if f["name"].endswith("Base") else f"{f['name']} Base",
            "station_type": "hospital",
            "category": "hospital",
            "source": f["source"],
            "location": f["location"],
            "entrance_coord": f["entrance_coord"],
            "access_coord": f["access_coord"],
            "graph_access_node_id": f["graph_access_node_id"],
            "access_edge_id": f["access_edge_id"],
            "snap_distance_m": f["snap_distance_m"],
            "driveway_connector": f["driveway_connector"],
            "parking_slots": f["parking_slots"],
            "access_valid": f["access_valid"],
            "access_reason": f["access_reason"],
            "entrance_open": f["entrance_open"],
            "operational": f["operational"],
            "provenance": f"{f['source_label']} (vehicle inventory synthetic)",
            "supported_vehicle_types": ["ambulance"],
        })

    for f in fire_list:
        sid = f["station_id"]
        if sid in used_ids:
            continue
        used_ids.add(sid)
        stations.append({
            "station_id": sid,
            "facility_id": f["facility_id"],
            "name": f["name"],
            "station_type": "fire_station",
            "category": "fire_station",
            "source": f["source"],
            "location": f["location"],
            "entrance_coord": f["entrance_coord"],
            "access_coord": f["access_coord"],
            "graph_access_node_id": f["graph_access_node_id"],
            "access_edge_id": f["access_edge_id"],
            "snap_distance_m": f["snap_distance_m"],
            "driveway_connector": f["driveway_connector"],
            "parking_slots": f["parking_slots"],
            "access_valid": f["access_valid"],
            "access_reason": f["access_reason"],
            "entrance_open": f["entrance_open"],
            "operational": f["operational"],
            "provenance": f"{f['source_label']} (vehicle inventory synthetic)",
            "supported_vehicle_types": ["fire_engine"],
        })

    if ds.dataset_id == "panjim-osm":
        stations.extend([
            _make_station(
                ds, "ST-POL-CHURCH", "Church Square Police Base", "police_station",
                73.82995, 15.49798, "synthetic_depot", ["police"], source="synthetic", overrides=overrides,
            ),
            _make_station(
                ds, "ST-RES-ALTI", "Altinho Search & Rescue Depot", "rescue_depot",
                73.82396, 15.49238, "synthetic_depot", ["rescue"], source="synthetic", overrides=overrides,
            ),
            _make_station(
                ds, "ST-CLR-PATTO", "Patto Works & Debris Depot", "works_depot",
                73.83438, 15.49679, "synthetic_depot", ["clearance_truck"], source="synthetic", overrides=overrides,
            ),
            _make_station(
                ds, "ST-BUS-KTC", "Panaji KTC Transit Depot", "transit_depot",
                73.83713, 15.49385, "ktcl_stop_location (evac allocation synthetic)", ["evac_bus"], source="organizer", overrides=overrides,
            ),
        ])
        return stations

    # Generic fallback depots for non-Panjim datasets
    w, s, e, n = ds.manifest["bounds"]
    cx, cy = (w + e) * 0.5, (s + n) * 0.5
    dx, dy = (e - w) * 0.3, (n - s) * 0.3
    stations.extend([
        _make_station(ds, "ST-POL-1", "Police Base (Synthetic)", "police_station", cx + dx * 0.2, cy + dy * 0.6, "synthetic_depot", ["police"], source="synthetic", overrides=overrides),
        _make_station(ds, "ST-RES-1", "Rescue Depot (Synthetic)", "rescue_depot", cx - dx * 0.2, cy + dy * 0.7, "synthetic_depot", ["rescue"], source="synthetic", overrides=overrides),
        _make_station(ds, "ST-CLR-1", "Works Depot (Synthetic)", "works_depot", cx + dx * 0.8, cy - dy * 0.5, "synthetic_depot", ["clearance_truck"], source="synthetic", overrides=overrides),
        _make_station(ds, "ST-BUS-1", "Transit Depot (Synthetic)", "transit_depot", cx + dx * 0.7, cy + dy * 0.4, "synthetic_depot", ["evac_bus"], source="synthetic", overrides=overrides),
    ])
    return stations


def build_default_fleet(
    stations: list[dict[str, Any]],
    counts: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """Create a deterministic, editable synthetic vehicle fleet placed at distinct parking
    positions beside matching operational station entrances.

    Strict bindings:
      - ambulance -> hospital
      - fire_engine -> fire_station
    """
    target_counts = dict(DEFAULT_FLEET_COUNTS)
    if counts:
        for k, v in counts.items():
            if k in VEHICLE_TYPES:
                target_counts[k] = max(0, min(10, int(v)))

    prefix_map = {
        "ambulance": "AMB",
        "fire_engine": "FIRE",
        "police": "POL",
        "rescue": "RES",
        "clearance_truck": "CLR",
        "evac_bus": "EVAC",
    }

    required_category = {
        "ambulance": "hospital",
        "fire_engine": "fire_station",
    }

    slot_cursor: dict[str, int] = {}
    fleet: list[dict[str, Any]] = []
    for vtype in VEHICLE_TYPES:
        n = target_counts.get(vtype, 0)
        if n <= 0:
            continue
        req_cat = required_category.get(vtype)
        matching_stations = [
            st for st in stations
            if vtype in st["supported_vehicle_types"]
            and (req_cat is None or st.get("station_type") == req_cat)
        ]
        # Prefer primary bases first (e.g. CMM + Rajadhyaksha before secondary clinics)
        if not matching_stations:
            # Never bind ambulance to a non-hospital or fire engine to a non-fire-station
            if req_cat is not None:
                continue
            matching_stations = [stations[0]] if stations else []
        if not matching_stations:
            continue

        # Distribute round-robin across up to 2 primary operational stations when available
        pool = [st for st in matching_stations if st.get("operational", True) and st.get("access_valid", True)]
        if not pool:
            pool = matching_stations
        spread = pool[:2] if vtype == "ambulance" else pool[:1]

        pref = prefix_map[vtype]
        for idx in range(n):
            st = spread[idx % len(spread)]
            sid = st["station_id"]
            slot_idx = slot_cursor.get(sid, 0)
            slot_cursor[sid] = slot_idx + 1
            slots = st.get("parking_slots") or [st["entrance_coord"]]
            parking_coord = slots[slot_idx % len(slots)]
            vid = f"{pref}-{idx + 1:02d}"
            fleet.append(
                {
                    "vehicle_id": vid,
                    "callsign": f"{pref} {idx + 1}",
                    "type": vtype,
                    "station_id": sid,
                    "home_station_id": sid,
                    "homeStationId": sid,
                    "home_facility_id": st.get("facility_id", sid),
                    "station_name": st["name"],
                    "initial_node_id": st["graph_access_node_id"],
                    "current_node_id": st["graph_access_node_id"],
                    "parking_slot_index": slot_idx,
                    "parking_coord": parking_coord,
                    "entrance_coord": st.get("entrance_coord") or st["access_coord"],
                    "status": "available",
                    "profile_id": vtype,
                    "available_at_sim_time": 0,
                    "asset_key": vtype,
                    "active_mission_id": None,
                    "provenance": "synthetic_scenario_inventory",
                }
            )
    return fleet


def summarize_stations_with_fleet(
    stations: list[dict[str, Any]],
    fleet: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_st: dict[str, list[dict[str, Any]]] = {}
    for v in fleet:
        sid = v.get("home_station_id") or v.get("station_id")
        by_st.setdefault(sid, []).append(v)
    out = []
    for st in stations:
        vehicles = by_st.get(st["station_id"], [])
        avail = sum(1 for v in vehicles if v["status"] == "available")
        busy = sum(1 for v in vehicles if v["status"] not in ("available", "out_of_service"))
        out.append(
            {
                **st,
                "vehicle_count": len(vehicles),
                "available_count": avail,
                "busy_count": busy,
                "vehicles": [v["vehicle_id"] for v in vehicles],
            }
        )
    return out
