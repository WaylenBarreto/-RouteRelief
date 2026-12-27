"""Station discovery, graph snapping, and editable synthetic emergency fleet."""
from __future__ import annotations

import math
from typing import Any

from backend.dataset import Dataset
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
) -> dict[str, Any]:
    node_id, snap_m = _snap_to_vehicle_node(ds, lon, lat)
    sn = ds.nodes[node_id]
    return {
        "station_id": station_id,
        "name": name,
        "station_type": station_type,
        "location": {"type": "Point", "coordinates": [lon, lat]},
        "access_coord": [sn["lon"], sn["lat"]],
        "graph_access_node_id": node_id,
        "snap_distance_m": snap_m,
        "operational": True,
        "provenance": provenance,
        "supported_vehicle_types": supported_types,
    }


def load_response_stations(ds: Dataset) -> list[dict[str, Any]]:
    """Return local emergency stations snapped to directed vehicle graph nodes.

    Uses real hospital/transit locations where mapped in panjim-osm and clearly
    labels fictional/synthetic fire, police, rescue, and works depots.
    """
    if ds.dataset_id == "panjim-osm":
        return [
            _make_station(
                ds,
                "ST-HOSP-CMM",
                "CMM Hospital Base",
                "hospital",
                73.82662,
                15.49355,
                "osm_facility_location (vehicle inventory synthetic)",
                ["ambulance"],
            ),
            _make_station(
                ds,
                "ST-HOSP-RAJ",
                "Dr. Rajadhyaksha Hospital Base",
                "hospital",
                73.828703,
                15.500421,
                "osm_facility_location (vehicle inventory synthetic)",
                ["ambulance"],
            ),
            _make_station(
                ds,
                "ST-FIRE-STINEZ",
                "St. Inez Fire Station",
                "fire_station",
                73.81923,
                15.49129,
                "synthetic_depot",
                ["fire_engine"],
            ),
            _make_station(
                ds,
                "ST-POL-CHURCH",
                "Church Square Police Base",
                "police_station",
                73.82995,
                15.49798,
                "synthetic_depot",
                ["police"],
            ),
            _make_station(
                ds,
                "ST-RES-ALTI",
                "Altinho Search & Rescue Depot",
                "rescue_depot",
                73.82396,
                15.49238,
                "synthetic_depot",
                ["rescue"],
            ),
            _make_station(
                ds,
                "ST-CLR-PATTO",
                "Patto Works & Debris Depot",
                "works_depot",
                73.83438,
                15.49679,
                "synthetic_depot",
                ["clearance_truck"],
            ),
            _make_station(
                ds,
                "ST-BUS-KTC",
                "Panaji KTC Transit Depot",
                "transit_depot",
                73.83713,
                15.49385,
                "ktcl_stop_location (evac allocation synthetic)",
                ["evac_bus"],
            ),
        ]

    # Generic fallback for harbor-synthetic, panjim-synthetic, or any organizer dataset
    w, s, e, n = ds.manifest["bounds"]
    cx, cy = (w + e) * 0.5, (s + n) * 0.5
    dx, dy = (e - w) * 0.3, (n - s) * 0.3

    stations: list[dict[str, Any]] = []
    # Reuse any mapped hospital/clinic first
    med_facs = [f for f in ds.facilities if f.get("service_type") in ("hospital", "clinic")]
    if med_facs:
        for i, mf in enumerate(med_facs[:2]):
            stations.append(
                _make_station(
                    ds,
                    f"ST-MED-{i+1}",
                    f"{mf['name']} Base",
                    "hospital",
                    mf["lon"],
                    mf["lat"],
                    "dataset_facility (vehicle inventory synthetic)",
                    ["ambulance"],
                )
            )
    else:
        stations.append(
            _make_station(ds, "ST-MED-1", "Central Medical Base", "hospital", cx - dx, cy, "synthetic_depot", ["ambulance"])
        )

    stations.extend(
        [
            _make_station(ds, "ST-FIRE-1", "Fire Station (Synthetic)", "fire_station", cx - dx * 0.8, cy - dy * 0.6, "synthetic_depot", ["fire_engine"]),
            _make_station(ds, "ST-POL-1", "Police Base (Synthetic)", "police_station", cx + dx * 0.2, cy + dy * 0.6, "synthetic_depot", ["police"]),
            _make_station(ds, "ST-RES-1", "Rescue Depot (Synthetic)", "rescue_depot", cx - dx * 0.2, cy + dy * 0.7, "synthetic_depot", ["rescue"]),
            _make_station(ds, "ST-CLR-1", "Works Depot (Synthetic)", "works_depot", cx + dx * 0.8, cy - dy * 0.5, "synthetic_depot", ["clearance_truck"]),
            _make_station(ds, "ST-BUS-1", "Transit Depot (Synthetic)", "transit_depot", cx + dx * 0.7, cy + dy * 0.4, "synthetic_depot", ["evac_bus"]),
        ]
    )
    return stations


def build_default_fleet(
    stations: list[dict[str, Any]],
    counts: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """Create a deterministic, editable synthetic vehicle fleet placed at matching stations."""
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

    fleet: list[dict[str, Any]] = []
    for vtype in VEHICLE_TYPES:
        n = target_counts.get(vtype, 0)
        if n <= 0:
            continue
        matching_stations = [st for st in stations if vtype in st["supported_vehicle_types"]]
        if not matching_stations:
            matching_stations = [stations[0]] if stations else []
        if not matching_stations:
            continue
        pref = prefix_map[vtype]
        for idx in range(n):
            st = matching_stations[idx % len(matching_stations)]
            vid = f"{pref}-{idx + 1:02d}"
            fleet.append(
                {
                    "vehicle_id": vid,
                    "callsign": f"{pref} {idx + 1}",
                    "type": vtype,
                    "station_id": st["station_id"],
                    "station_name": st["name"],
                    "initial_node_id": st["graph_access_node_id"],
                    "current_node_id": st["graph_access_node_id"],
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
        by_st.setdefault(v["station_id"], []).append(v)
    out = []
    for st in stations:
        vehicles = by_st.get(st["station_id"], [])
        avail = sum(1 for v in vehicles if v["status"] == "available")
        out.append(
            {
                **st,
                "vehicle_count": len(vehicles),
                "available_count": avail,
                "vehicles": [v["vehicle_id"] for v in vehicles],
            }
        )
    return out
