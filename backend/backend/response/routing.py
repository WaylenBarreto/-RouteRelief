"""Profile-aware emergency routing, staging derivation, fleet matching, and replanning."""
from __future__ import annotations

import hashlib
import heapq
import math
from typing import Any

from shapely.geometry import Point, Polygon, shape

from backend.dataset import Dataset
from backend.events import NetworkMask
from backend.response.models import DEFAULT_INCIDENT_SLOTS, profile_for_type
from backend.schemas import ScenarioEvent


def _deterministic_id(prefix: str, key: str) -> str:
    h = hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}-{h}"


def _edge_width_m(seg: dict[str, Any]) -> float | None:
    for k in ("width_m", "maxwidth_m", "road_width_m"):
        if k in seg and seg[k] is not None:
            try:
                return float(seg[k])
            except (TypeError, ValueError):
                return None
    return None


def _edge_weight_t(seg: dict[str, Any]) -> float | None:
    if "maxweight_t" in seg and seg["maxweight_t"] is not None:
        try:
            return float(seg["maxweight_t"])
        except (TypeError, ValueError):
            return None
    return None


def _edge_height_m(seg: dict[str, Any]) -> float | None:
    if "maxheight_m" in seg and seg["maxheight_m"] is not None:
        try:
            return float(seg["maxheight_m"])
        except (TypeError, ValueError):
            return None
    return None


def build_vehicle_adjacency(
    dataset: Dataset,
    mask: NetworkMask,
    profile: dict[str, Any],
    t_start: int = 0,
    t_end: int = 172800,
    strict_clearance: bool = False,
    traffic_yield: bool = False,
) -> tuple[dict[str, list[tuple[str, dict[str, Any], float, list[str]]]], dict[str, str]]:
    """Build directed legal vehicle adjacency honoring closures, one-ways, and profile limits.

    Never grants emergency vehicles magical access across destroyed bridges, floodwater,
    or collapsed debris. Unknown clearances are flagged for review or excluded under strict mode.
    """
    adj: dict[str, list[tuple[str, dict[str, Any], float, list[str]]]] = {}
    excluded: dict[str, str] = {}
    permitted = set(profile.get("permitted_road_classes", []))
    req_w = float(profile.get("width_m", 2.0))
    req_h = float(profile.get("height_m", 2.5))
    req_t = float(profile.get("max_weight_t", 4.0))
    spd_mult = float(profile.get("speed_multiplier", 1.0))
    if traffic_yield:
        spd_mult *= float(profile.get("yield_speed_bonus", 1.0))
    spd_mult = max(0.3, min(1.8, spd_mult))

    for seg in dataset.segments:
        sid = seg["id"]
        if not seg.get("bus_allowed", False):
            continue
        if mask.is_bus_closed(sid, t_start, t_end):
            excluded[sid] = "blocked_by_closure"
            continue

        hw = str(seg.get("highway") or "").lower()
        if permitted and hw and hw not in permitted:
            excluded[sid] = f"road_class_excluded:{hw}"
            continue

        flags: list[str] = []
        suit = str(seg.get("road_suitability", "unknown")).lower()
        if suit == "unsuitable" and profile.get("vehicle_mode") in ("heavy_emergency", "heavy_works", "bus"):
            excluded[sid] = "road_unsuitable_for_heavy_vehicle"
            continue
        if suit == "unknown":
            if strict_clearance:
                excluded[sid] = "unknown_suitability_strict"
                continue
            flags.append("unknown_suitability")

        w_m = _edge_width_m(seg)
        if w_m is not None:
            if w_m < req_w:
                excluded[sid] = f"width_restricted:{w_m:.1f}m<{req_w:.1f}m"
                continue
        elif profile.get("vehicle_mode") in ("heavy_emergency", "heavy_works"):
            if strict_clearance or profile.get("require_known_width"):
                excluded[sid] = "unknown_width_strict"
                continue
            flags.append("width_unknown_unverified")

        h_m = _edge_height_m(seg)
        if h_m is not None and h_m < req_h:
            excluded[sid] = f"height_restricted:{h_m:.1f}m<{req_h:.1f}m"
            continue

        wt = _edge_weight_t(seg)
        if wt is not None and wt < req_t:
            excluded[sid] = f"weight_restricted:{wt:.1f}t<{req_t:.1f}t"
            continue

        base_sec = float(seg.get("bus_sec", max(1.0, float(seg.get("length_m", 10.0)) / 7.5)))
        dur_sec = max(1.0, base_sec / spd_mult)
        adj.setdefault(seg["u"], []).append((seg["v"], seg, dur_sec, flags))

    return adj, excluded


def shortest_vehicle_path(
    dataset: Dataset,
    start_node: str,
    target_node: str,
    adj: dict[str, list[tuple[str, dict[str, Any], float, list[str]]]],
    depart_sim_s: float = 0.0,
) -> dict[str, Any] | None:
    """Directed shortest-time Dijkstra path returning full concatenated polylines & leg timings."""
    if start_node not in dataset.nodes or target_node not in dataset.nodes:
        return None
    if start_node == target_node:
        n = dataset.nodes[start_node]
        return {
            "duration_s": 0.0,
            "length_m": 0.0,
            "directed_edge_ids": [],
            "route_geometry": {"type": "LineString", "coordinates": [[n["lon"], n["lat"]], [n["lon"], n["lat"]]]},
            "legs": [],
            "review_flags": [],
        }

    dist: dict[str, float] = {start_node: 0.0}
    prev: dict[str, tuple[str, dict[str, Any], float, list[str]]] = {}
    pq: list[tuple[float, str]] = [(0.0, start_node)]

    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, float("inf")) + 1e-9:
            continue
        if u == target_node:
            break
        for v, seg, dur_s, flags in adj.get(u, []):
            nd = d + dur_s
            if nd < dist.get(v, float("inf")) - 1e-9:
                dist[v] = nd
                prev[v] = (u, seg, dur_s, flags)
                heapq.heappush(pq, (nd, v))

    if target_node not in prev:
        return None

    chain: list[tuple[dict[str, Any], float, list[str]]] = []
    cur = target_node
    while cur != start_node:
        p, seg, dur_s, flags = prev[cur]
        chain.append((seg, dur_s, flags))
        cur = p
    chain.reverse()

    coords: list[list[float]] = []
    legs: list[dict[str, Any]] = []
    edge_ids: list[str] = []
    review_flags: set[str] = set()
    t_cursor = float(depart_sim_s)
    total_len = 0.0

    for seg, dur_s, flags in chain:
        edge_ids.append(seg["id"])
        total_len += float(seg.get("length_m", 0.0))
        seg_coords = [list(c) for c in seg["coords"]]
        for c in seg_coords:
            if not coords or coords[-1] != c:
                coords.append(c)
        t_exit = t_cursor + dur_s
        legs.append(
            {
                "edge_id": seg["id"],
                "name": seg.get("name", seg["id"]),
                "highway": seg.get("highway", "road"),
                "bridge_id": seg.get("bridge_id"),
                "layer": int(seg.get("layer", 0)),
                "geometry": {"type": "LineString", "coordinates": seg_coords},
                "length_m": round(float(seg.get("length_m", 0.0)), 2),
                "duration_s": round(dur_s, 2),
                "enter_sim_time": round(t_cursor, 2),
                "exit_sim_time": round(t_exit, 2),
            }
        )
        t_cursor = t_exit
        review_flags.update(flags)

    return {
        "duration_s": round(dist[target_node], 2),
        "length_m": round(total_len, 2),
        "directed_edge_ids": edge_ids,
        "route_geometry": {"type": "LineString", "coordinates": coords},
        "legs": legs,
        "review_flags": sorted(review_flags),
    }


def _hazard_polys_utm(ds: Dataset, polys_wgs84: list[Polygon]) -> list[Polygon]:
    assert ds.to_utm is not None
    out: list[Polygon] = []
    for pg in polys_wgs84:
        try:
            ext = [ds.to_utm.transform(x, y) for x, y in pg.exterior.coords]
            up = Polygon(ext)
            if up.is_valid and up.area > 0.1:
                out.append(up)
        except Exception:
            continue
    return out


def _derive_staging_points(
    ds: Dataset,
    mask: NetworkMask,
    affected_seg_ids: list[str],
    hazard_polys_wgs: list[dict[str, Any]],
    incident_id: str,
) -> list[dict[str, Any]]:
    """Derive safe-side road access/staging nodes on the perimeter of a hazard.

    Strictly excludes nodes inside hazard/debris polygons and requires at least one
    open incoming vehicle edge on the current mask so responders never drive into
    a collapsed building or floodwater.
    """
    shapely_polys_wgs: list[Polygon] = []
    for gp in hazard_polys_wgs:
        try:
            p = shape(gp)
            if isinstance(p, Polygon):
                shapely_polys_wgs.append(p)
        except Exception:
            continue
    hazard_utm = _hazard_polys_utm(ds, shapely_polys_wgs)

    # Nodes with at least one open incoming directed vehicle segment
    open_incoming_count: dict[str, int] = {}
    for seg in ds.segments:
        if not seg.get("bus_allowed", False):
            continue
        if mask.is_bus_closed(seg["id"], 0, 172800):
            continue
        open_incoming_count[seg["v"]] = open_incoming_count.get(seg["v"], 0) + 1

    candidate_nids: set[str] = set()
    for sid in affected_seg_ids:
        seg = ds.segments_by_id.get(sid)
        if not seg:
            continue
        candidate_nids.add(seg["u"])
        candidate_nids.add(seg["v"])

    # Also expand 1 hop along open edges if perimeter nodes sit inside a wide flood/debris polygon
    safe_nids: list[str] = []
    def _is_safe_node(nid: str) -> bool:
        n = ds.nodes.get(nid)
        if not n:
            return False
        pt = Point(n["x"], n["y"])
        for hp in hazard_utm:
            if hp.contains(pt):
                return False
        return open_incoming_count.get(nid, 0) > 0

    for nid in sorted(candidate_nids):
        if _is_safe_node(nid):
            safe_nids.append(nid)

    if not safe_nids and candidate_nids:
        # 1-hop expansion strictly over open vehicle segments
        neighbors: set[str] = set()
        for seg in ds.segments:
            if not seg.get("bus_allowed", False) or mask.is_bus_closed(seg["id"], 0, 172800):
                continue
            if seg["u"] in candidate_nids:
                neighbors.add(seg["v"])
            if seg["v"] in candidate_nids:
                neighbors.add(seg["u"])
        for nid in sorted(neighbors):
            if _is_safe_node(nid):
                safe_nids.append(nid)

    if not safe_nids:
        return []

    # Rank by degree & spatial spread, keeping up to 6 diverse safe perimeter staging points
    centroid_x = sum(ds.nodes[n]["x"] for n in safe_nids) / len(safe_nids)
    centroid_y = sum(ds.nodes[n]["y"] for n in safe_nids) / len(safe_nids)

    def _angle_key(nid: str) -> float:
        n = ds.nodes[nid]
        return math.atan2(n["y"] - centroid_y, n["x"] - centroid_x)

    safe_nids.sort(key=_angle_key)
    picked: list[str] = []
    if len(safe_nids) <= 6:
        picked = safe_nids
    else:
        step = len(safe_nids) / 6.0
        for i in range(6):
            cand = safe_nids[int(i * step)]
            if cand not in picked:
                picked.append(cand)

    compass = ["East", "NE", "North", "West", "SW", "South"]
    staging_points: list[dict[str, Any]] = []
    for idx, nid in enumerate(picked):
        n = ds.nodes[nid]
        ang = math.atan2(n["y"] - centroid_y, n["x"] - centroid_x)
        ci = int(((ang + math.pi) / (2 * math.pi)) * len(compass)) % len(compass)
        staging_points.append(
            {
                "staging_id": f"{incident_id}-stage-{idx + 1}",
                "label": f"Stage {idx + 1} ({compass[ci]})",
                "node_id": nid,
                "location": {"type": "Point", "coordinates": [n["lon"], n["lat"]]},
                "open_incoming_edges": open_incoming_count.get(nid, 0),
                "safe_perimeter": True,
            }
        )
    return staging_points


def derive_incidents_from_mask(
    dataset: Dataset,
    events: list[ScenarioEvent],
    mask: NetworkMask,
    scenario_id: str,
    revision: int,
    default_sim_time: float = 28800.0,
) -> list[dict[str, Any]]:
    """Convert backend-confirmed disruption events + mask outputs into ResponseIncidents."""
    incidents: list[dict[str, Any]] = []
    debris_groups: dict[str, dict[str, Any]] = {}
    summary_items = mask.affected_summary

    for idx, ev in enumerate(events):
        sum_item = summary_items[idx] if idx < len(summary_items) else {}
        affected_segs = list(sum_item.get("affected_segment_ids", []))
        if ev.kind == "earthquake_debris":
            cid = ev.collapse_id or ev.building_id or f"eq-{idx}"
            grp = debris_groups.setdefault(
                cid,
                {
                    "collapse_id": cid,
                    "building_id": ev.building_id,
                    "segs": set(),
                    "polys": [],
                    "sim_time": ev.simulation_time_sec if ev.simulation_time_sec is not None else default_sim_time,
                    "event_ids": [],
                    "label": sum_item.get("label") or f"Earthquake Collapse ({cid})",
                },
            )
            grp["segs"].update(affected_segs)
            if ev.event_id:
                grp["event_ids"].append(ev.event_id)
            for df in mask.debris_footprints:
                if df.get("collapse_id") == cid:
                    grp["polys"].extend(df.get("polygons_wgs84", []))
                    grp["segs"].update(df.get("blocked_bus_segment_ids", []))
                    grp["segs"].update(df.get("blocked_walk_segment_ids", []))
        elif ev.kind == "flood_polygon":
            poly_wgs = {"type": "Polygon", "coordinates": [ev.polygon]} if ev.polygon else None
            inc_id = _deterministic_id("INC-FLD", f"{scenario_id}:{idx}:{sum_item.get('label','')}")
            # Pick matched flood summary entry if available
            f_polys = [poly_wgs] if poly_wgs else []
            for fp in mask.flood_polygons:
                if fp.get("label") == sum_item.get("label") and fp.get("polygon"):
                    f_polys = [{"type": "Polygon", "coordinates": [fp["polygon"]]}]
                    break
            staging = _derive_staging_points(dataset, mask, affected_segs, f_polys, inc_id)
            incidents.append(
                {
                    "incident_id": inc_id,
                    "scenario_id": scenario_id,
                    "event_revision": revision,
                    "kind": "flood_polygon",
                    "title": sum_item.get("label") or "Flood Hazard Zone",
                    "urgency": "high",
                    "urgency_weight": 1.2,
                    "hazard_geometry": f_polys[0] if f_polys else None,
                    "affected_segment_ids": sorted(set(affected_segs)),
                    "required_vehicle_counts": dict(DEFAULT_INCIDENT_SLOTS["flood_polygon"]),
                    "staging_points": staging,
                    "candidate_staging_point_ids": [sp["staging_id"] for sp in staging],
                    "reachable": len(staging) > 0,
                    "creation_sim_time": default_sim_time,
                    "source_event_ids": [ev.event_id] if ev.event_id else [],
                }
            )
        elif ev.kind == "facility_incident":
            inc_type = ev.incident_type or "fire"
            poly_wgs = {"type": "Polygon", "coordinates": [ev.polygon]} if ev.polygon else None
            inc_id = _deterministic_id("INC-FAC", f"{scenario_id}:{ev.facility_id or ev.target}:{inc_type}:{idx}")
            f_polys = [poly_wgs] if (poly_wgs and inc_type in ("flood", "collapse", "earthquake")) else []
            staging = _derive_staging_points(dataset, mask, affected_segs, f_polys, inc_id)
            if inc_type == "fire":
                req = {"ambulance": 1, "fire_engine": 1, "police": 1, "rescue": 1, "clearance_truck": 0, "evac_bus": 1}
                urgency, u_w = "critical", 1.55
            elif inc_type in ("earthquake", "collapse"):
                req = {"ambulance": 2, "fire_engine": 1, "police": 1, "rescue": 1, "clearance_truck": 1, "evac_bus": 1}
                urgency, u_w = "critical", 1.65
            elif inc_type == "flood":
                req = {"ambulance": 1, "fire_engine": 1, "police": 1, "rescue": 1, "clearance_truck": 0, "evac_bus": 1}
                urgency, u_w = "high", 1.3
            elif inc_type == "evacuation":
                req = {"ambulance": 1, "fire_engine": 0, "police": 1, "rescue": 0, "clearance_truck": 0, "evac_bus": 1}
                urgency, u_w = "high", 1.25
            else:
                req = {"ambulance": 0, "fire_engine": 0, "police": 1, "rescue": 0, "clearance_truck": 0, "evac_bus": 0}
                urgency, u_w = "medium", 1.0
            incidents.append(
                {
                    "incident_id": inc_id,
                    "scenario_id": scenario_id,
                    "event_revision": revision,
                    "kind": "facility_incident",
                    "facility_id": ev.facility_id or ev.target,
                    "incident_type": inc_type,
                    "title": sum_item.get("label") or f"Facility {inc_type.replace('_', ' ')}",
                    "urgency": urgency,
                    "urgency_weight": u_w,
                    "hazard_geometry": poly_wgs,
                    "affected_segment_ids": sorted(set(affected_segs)),
                    "required_vehicle_counts": req,
                    "staging_points": staging,
                    "candidate_staging_point_ids": [sp["staging_id"] for sp in staging],
                    "reachable": len(staging) > 0,
                    "creation_sim_time": default_sim_time,
                    "source_event_ids": [ev.event_id] if ev.event_id else [],
                }
            )
        elif ev.kind in ("bridge_close", "link_close", "edge_close"):
            inc_id = _deterministic_id("INC-INF", f"{scenario_id}:{ev.kind}:{ev.target}")
            staging = _derive_staging_points(dataset, mask, affected_segs, [], inc_id)
            req = DEFAULT_INCIDENT_SLOTS["bridge_close" if ev.kind == "bridge_close" else "link_close"]
            incidents.append(
                {
                    "incident_id": inc_id,
                    "scenario_id": scenario_id,
                    "event_revision": revision,
                    "kind": ev.kind,
                    "title": sum_item.get("label") or f"Closure: {ev.target}",
                    "urgency": "high" if ev.kind == "bridge_close" else "medium",
                    "urgency_weight": 1.15 if ev.kind == "bridge_close" else 1.0,
                    "hazard_geometry": None,
                    "affected_segment_ids": sorted(set(affected_segs)),
                    "required_vehicle_counts": dict(req),
                    "staging_points": staging,
                    "candidate_staging_point_ids": [sp["staging_id"] for sp in staging],
                    "reachable": len(staging) > 0,
                    "creation_sim_time": default_sim_time,
                    "source_event_ids": [ev.event_id] if ev.event_id else [],
                }
            )

    for cid, grp in debris_groups.items():
        inc_id = _deterministic_id("INC-EQ", f"{scenario_id}:{cid}")
        segs = sorted(grp["segs"])
        staging = _derive_staging_points(dataset, mask, segs, grp["polys"], inc_id)
        incidents.append(
            {
                "incident_id": inc_id,
                "scenario_id": scenario_id,
                "event_revision": revision,
                "kind": "earthquake_debris",
                "collapse_id": cid,
                "title": grp["label"],
                "urgency": "critical",
                "urgency_weight": 1.6,
                "hazard_geometry": grp["polys"][0] if grp["polys"] else None,
                "affected_segment_ids": segs,
                "required_vehicle_counts": dict(DEFAULT_INCIDENT_SLOTS["earthquake_debris"]),
                "staging_points": staging,
                "candidate_staging_point_ids": [sp["staging_id"] for sp in staging],
                "reachable": len(staging) > 0,
                "creation_sim_time": float(grp["sim_time"]),
                "source_event_ids": grp["event_ids"],
            }
        )

    # Sort critical incidents first so optimal fleet allocation prioritizes earthquakes > floods > closures
    rank = {"critical": 0, "high": 1, "medium": 2, "low": 3}
    incidents.sort(key=lambda inc: (rank.get(inc["urgency"], 9), inc["incident_id"]))
    return incidents


def _best_assignment_min_weighted_eta(
    slots: list[dict[str, Any]],
    options_per_slot: list[list[dict[str, Any]]],
    vehicle_ids: list[str],
) -> tuple[dict[int, dict[str, Any]], float]:
    """Bounded exact matching assigning at most one mission per vehicle to minimize weighted ETA.

    Prioritizes filling the MAXIMUM number of incident slots (especially critical ones),
    then minimizing total urgency-weighted arrival time.
    """
    n_slots = len(slots)
    if n_slots == 0:
        return {}, 0.0

    # Fast greedy fallback for large scenarios (>14 slots)
    if n_slots > 14:
        used: set[str] = set()
        assigned: dict[int, dict[str, Any]] = {}
        order = sorted(range(n_slots), key=lambda i: (-slots[i]["urgency_weight"], i))
        total_w = 0.0
        for si in order:
            cands = [o for o in options_per_slot[si] if o["vehicle_id"] not in used]
            if not cands:
                continue
            best = min(cands, key=lambda o: o["eta_sim_s"])
            used.add(best["vehicle_id"])
            assigned[si] = best
            total_w += best["eta_sim_s"] * slots[si]["urgency_weight"]
        return assigned, total_w

    # Exact branch-and-bound grouped by vehicle type (since types are disjoint!)
    by_type: dict[str, list[int]] = {}
    for si, sl in enumerate(slots):
        by_type.setdefault(sl["vehicle_type"], []).append(si)

    final_assign: dict[int, dict[str, Any]] = {}
    final_cost = 0.0

    for vtype, idxs in by_type.items():
        # Order slots by urgency descending, then fewest candidates
        idxs_sorted = sorted(idxs, key=lambda i: (-slots[i]["urgency_weight"], len(options_per_slot[i])))
        best_filled = -1
        best_priority = -1.0
        best_cost = float("inf")
        best_map: dict[int, dict[str, Any]] = {}

        # Limit branching per slot to top 6 vehicles for speed
        pruned_opts = {
            i: sorted(options_per_slot[i], key=lambda o: o["eta_sim_s"])[:6]
            for i in idxs_sorted
        }

        def dfs(
            pos: int,
            used_v: set[str],
            cur_map: dict[int, dict[str, Any]],
            filled: int,
            priority_sum: float,
            cost: float,
        ) -> None:
            nonlocal best_filled, best_priority, best_cost, best_map
            rem = len(idxs_sorted) - pos
            if filled + rem < best_filled:
                return
            if pos == len(idxs_sorted):
                better = (
                    filled > best_filled
                    or (filled == best_filled and priority_sum > best_priority + 1e-9)
                    or (
                        filled == best_filled
                        and abs(priority_sum - best_priority) <= 1e-9
                        and cost < best_cost
                    )
                )
                if better:
                    best_filled = filled
                    best_priority = priority_sum
                    best_cost = cost
                    best_map = dict(cur_map)
                return
            si = idxs_sorted[pos]
            w = slots[si]["urgency_weight"]
            tried_any = False
            for opt in pruned_opts[si]:
                vid = opt["vehicle_id"]
                if vid in used_v:
                    continue
                tried_any = True
                used_v.add(vid)
                cur_map[si] = opt
                dfs(pos + 1, used_v, cur_map, filled + 1, priority_sum + w, cost + opt["eta_sim_s"] * w)
                del cur_map[si]
                used_v.remove(vid)
            # Also explore leaving this slot unassigned if alternative leaves higher-priority slot fillable
            if not tried_any or filled + rem - 1 >= best_filled:
                dfs(pos + 1, used_v, cur_map, filled, priority_sum, cost)

        dfs(0, set(), {}, 0, 0.0, 0.0)
        final_assign.update(best_map)
        final_cost += best_cost if best_cost < float("inf") else 0.0

    return final_assign, final_cost


def plan_response_missions(
    dataset: Dataset,
    events: list[ScenarioEvent],
    mask: NetworkMask,
    scenario_id: str,
    snapshot_id: str,
    revision: int,
    stations: list[dict[str, Any]],
    fleet: list[dict[str, Any]],
    current_sim_time_sec: float = 28800.0,
    incident_ids: list[str] | None = None,
    requested_counts: dict[str, int] | None = None,
    auto_response: bool = True,
    strict_clearance: bool = False,
    traffic_yield: bool = False,
    existing_missions: list[dict[str, Any]] | None = None,
    active_vehicle_positions: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Compute optimal simulated emergency missions & unassigned gaps on the current mask."""
    incidents = derive_incidents_from_mask(dataset, events, mask, scenario_id, revision, current_sim_time_sec)
    if incident_ids:
        id_set = set(incident_ids)
        incidents = [i for i in incidents if i["incident_id"] in id_set]

    if requested_counts:
        for inc in incidents:
            merged = dict(inc["required_vehicle_counts"])
            for k, v in requested_counts.items():
                merged[k] = max(0, min(10, int(v)))
            inc["required_vehicle_counts"] = merged

    st_map = {s["station_id"]: s for s in stations}
    veh_map = {v["vehicle_id"]: v for v in fleet}
    existing_by_veh = {
        m["vehicle_id"]: m for m in (existing_missions or []) if m.get("status") in ("assigned", "departing", "en_route", "delayed", "awaiting_access")
    }

    # Build profile-specific directed vehicle graphs ONCE per type
    adj_by_type: dict[str, dict[str, list[tuple[str, dict[str, Any], float, list[str]]]]] = {}
    excluded_by_type: dict[str, dict[str, str]] = {}
    for vtype in {v["type"] for v in fleet}:
        prof = profile_for_type(vtype)
        adj, excl = build_vehicle_adjacency(
            dataset, mask, prof,
            t_start=int(current_sim_time_sec),
            t_end=172800,
            strict_clearance=strict_clearance,
            traffic_yield=traffic_yield,
        )
        adj_by_type[vtype] = adj
        excluded_by_type[vtype] = excl

    # Expand requested slots across all active incidents
    slots: list[dict[str, Any]] = []
    for inc in incidents:
        for vtype, count in inc["required_vehicle_counts"].items():
            for slot_i in range(int(count)):
                slots.append(
                    {
                        "incident": inc,
                        "incident_id": inc["incident_id"],
                        "vehicle_type": vtype,
                        "slot_index": slot_i,
                        "urgency_weight": inc["urgency_weight"],
                    }
                )

    options_per_slot: list[list[dict[str, Any]]] = []
    slot_fail_reasons: dict[int, str] = {}

    # Compute shortest-time feasible vehicle -> staging paths for every slot
    for si, sl in enumerate(slots):
        inc = sl["incident"]
        vtype = sl["vehicle_type"]
        prof = profile_for_type(vtype)
        staging_pts = inc["staging_points"]

        if not staging_pts:
            options_per_slot.append([])
            slot_fail_reasons[si] = "no_reachable_staging_point"
            continue

        compatible = [v for v in fleet if v["type"] == vtype and v.get("status") != "out_of_service"]
        if not compatible:
            options_per_slot.append([])
            slot_fail_reasons[si] = "no_vehicle_of_type_in_fleet"
            continue

        adj = adj_by_type.get(vtype, {})
        excl = excluded_by_type.get(vtype, {})
        slot_opts: list[dict[str, Any]] = []
        had_width_excl = any("width_restricted" in r or "unsuitable" in r for r in excl.values())
        station_reject_reasons: list[str] = []

        # Count open incident edges around each node so closed entrances are caught immediately
        def _has_open_departure(node_id: str) -> bool:
            return len(adj.get(node_id, [])) > 0

        for v in compatible:
            vid = v["vehicle_id"]
            st = st_map.get(v.get("home_station_id") or v["station_id"], {})
            # Enforce ambulance->hospital and fire_engine->fire_station home base binding
            if vtype == "ambulance" and st and st.get("station_type") != "hospital":
                station_reject_reasons.append("missing_hospital_base")
                continue
            if vtype == "fire_engine" and st and st.get("station_type") != "fire_station":
                station_reject_reasons.append("missing_fire_station_base")
                continue

            # Respect active in-flight position when replanning after a secondary disaster!
            pos_override = (active_vehicle_positions or {}).get(vid)
            prev_m = existing_by_veh.get(vid)
            replan_from_node: str | None = None
            replan_count = 0
            depart_base = max(float(current_sim_time_sec), float(v.get("available_at_sim_time", 0.0)))
            prep_s = float(prof["prep_sec"])
            is_in_field = False

            if pos_override and pos_override.get("node_id") in dataset.nodes:
                origin_node = pos_override["node_id"]
                replan_from_node = origin_node
                prep_s = 0.0  # already mobilized in field
                depart_base = float(current_sim_time_sec)
                replan_count = int(prev_m.get("replan_count", 0)) + 1 if prev_m else 1
                is_in_field = True
            elif prev_m and prev_m.get("incident_id") == inc["incident_id"] and prev_m.get("origin_node_id") in dataset.nodes:
                origin_node = prev_m["origin_node_id"]
                depart_base = float(prev_m.get("depart_sim_s", depart_base))
                prep_s = 0.0
                replan_count = int(prev_m.get("replan_count", 0)) + (1 if prev_m.get("route_revision") != revision else 0)
            else:
                # Fresh base dispatch: require operational station + valid vehicle entrance/connector!
                if st and not st.get("operational", True):
                    station_reject_reasons.append("station_offline")
                    continue
                if st and not st.get("access_valid", True):
                    station_reject_reasons.append(st.get("access_reason") or "entrance_closed")
                    continue
                origin_node = v["initial_node_id"]
                if not _has_open_departure(origin_node):
                    station_reject_reasons.append("entrance_closed_by_disruption")
                    continue

            # Add brief driveway exit time when departing from a parked bay at a station
            driveway_coords: list[list[float]] = []
            driveway_len_m = 0.0
            driveway_dur_s = 0.0
            if not is_in_field and st:
                park_c = v.get("parking_coord") or st.get("entrance_coord")
                ent_c = st.get("entrance_coord") or st.get("access_coord")
                acc_c = st.get("access_coord")
                raw_drive = [c for c in (park_c, ent_c, acc_c) if c and len(c) >= 2]
                for c in raw_drive:
                    if not driveway_coords or driveway_coords[-1] != c:
                        driveway_coords.append(list(c))
                if len(driveway_coords) >= 2:
                    for di in range(len(driveway_coords) - 1):
                        c0, c1 = driveway_coords[di], driveway_coords[di + 1]
                        dx = (c1[0] - c0[0]) * 111320.0 * math.cos(math.radians((c0[1] + c1[1]) * 0.5))
                        dy = (c1[1] - c0[1]) * 110540.0
                        driveway_len_m += math.hypot(dx, dy)
                    if driveway_len_m > 1.0:
                        driveway_dur_s = max(2.0, driveway_len_m / 4.2)  # slow safe driveway egress (~15 km/h)

            depart_sim_s = depart_base + prep_s
            road_depart_sim_s = depart_sim_s + driveway_dur_s

            # Evaluate every reachable staging point & choose earliest arrival for this vehicle
            best_for_veh: dict[str, Any] | None = None
            for sp in staging_pts:
                path = shortest_vehicle_path(dataset, origin_node, sp["node_id"], adj, depart_sim_s=road_depart_sim_s)
                if path is None:
                    continue
                eta_sim_s = road_depart_sim_s + path["duration_s"]
                if best_for_veh is None or eta_sim_s < best_for_veh["eta_sim_s"]:
                    best_for_veh = {
                        "vehicle_id": vid,
                        "vehicle_type": vtype,
                        "origin_node_id": origin_node,
                        "staging": sp,
                        "path": path,
                        "depart_sim_s": round(depart_sim_s, 2),
                        "eta_sim_s": round(eta_sim_s, 2),
                        "replan_from_node_id": replan_from_node,
                        "replan_count": replan_count,
                        "prep_sec": prep_s,
                        "driveway_coords": driveway_coords if driveway_len_m > 1.0 else [],
                        "driveway_len_m": round(driveway_len_m, 2),
                        "driveway_dur_s": round(driveway_dur_s, 2),
                    }
            if best_for_veh is not None:
                slot_opts.append(best_for_veh)

        if not slot_opts:
            if station_reject_reasons:
                slot_fail_reasons[si] = station_reject_reasons[0]
            elif had_width_excl:
                slot_fail_reasons[si] = "isolated_or_width_restricted"
            else:
                slot_fail_reasons[si] = "isolated_from_all_bases"
        options_per_slot.append(slot_opts)

    assigned_map, _ = _best_assignment_min_weighted_eta(slots, options_per_slot, [v["vehicle_id"] for v in fleet])

    missions: list[dict[str, Any]] = []
    unassigned: list[dict[str, Any]] = []
    used_vehicle_ids: set[str] = set()

    for si, sl in enumerate(slots):
        inc = sl["incident"]
        vtype = sl["vehicle_type"]
        if si in assigned_map:
            pick = assigned_map[si]
            vid = pick["vehicle_id"]
            used_vehicle_ids.add(vid)
            v = veh_map[vid]
            st = st_map.get(v["station_id"], {})
            prof = profile_for_type(vtype)
            sp = pick["staging"]
            path = pick["path"]
            mission_id = _deterministic_id(
                "RSP",
                f"{scenario_id}:{revision}:{inc['incident_id']}:{vid}",
            )
            status = "en_route" if auto_response else "assigned"
            if pick["replan_count"] > 0 and auto_response:
                status = "en_route"
            origin_node_obj = dataset.nodes.get(pick["origin_node_id"], {})
            drive_coords = pick.get("driveway_coords") or []
            drive_len_m = float(pick.get("driveway_len_m") or 0.0)
            drive_dur_s = float(pick.get("driveway_dur_s") or 0.0)
            full_legs = list(path["legs"])
            full_coords = list(path["route_geometry"]["coordinates"])
            total_len_m = float(path["length_m"])
            if len(drive_coords) >= 2 and drive_len_m > 1.0:
                drive_leg = {
                    "edge_id": f"DRIVEWAY-{v['station_id']}",
                    "name": f"{st.get('name', v['station_id'])} driveway",
                    "highway": "driveway",
                    "bridge_id": None,
                    "layer": 0,
                    "geometry": {"type": "LineString", "coordinates": drive_coords},
                    "length_m": round(drive_len_m, 2),
                    "duration_s": round(drive_dur_s, 2),
                    "enter_sim_time": round(pick["depart_sim_s"], 2),
                    "exit_sim_time": round(pick["depart_sim_s"] + drive_dur_s, 2),
                    "is_driveway": True,
                }
                full_legs = [drive_leg] + full_legs
                merged_coords: list[list[float]] = []
                for c in drive_coords + full_coords:
                    if not merged_coords or merged_coords[-1] != c:
                        merged_coords.append(list(c))
                full_coords = merged_coords
                total_len_m += drive_len_m

            full_duration_s = round(float(path["duration_s"]) + drive_dur_s, 2)
            home_sid = v.get("home_station_id") or v["station_id"]
            missions.append(
                {
                    "mission_id": mission_id,
                    "incident_id": inc["incident_id"],
                    "incident_title": inc["title"],
                    "vehicle_id": vid,
                    "callsign": v.get("callsign", vid),
                    "vehicle_type": vtype,
                    "vehicle_label": prof["label"],
                    "route_color": prof["route_color"],
                    "asset_key": prof["asset_key"],
                    "origin_station_id": home_sid,
                    "home_station_id": home_sid,
                    "homeStationId": home_sid,
                    "origin_station_name": st.get("name", home_sid),
                    "origin_node_id": pick["origin_node_id"],
                    "station_coord": st.get("location", {}).get("coordinates") or [origin_node_obj.get("lon"), origin_node_obj.get("lat")],
                    "entrance_coord": st.get("entrance_coord") or st.get("access_coord") or [origin_node_obj.get("lon"), origin_node_obj.get("lat")],
                    "parking_coord": v.get("parking_coord") or st.get("entrance_coord") or st.get("access_coord") or [origin_node_obj.get("lon"), origin_node_obj.get("lat")],
                    "driveway_geometry": {"type": "LineString", "coordinates": drive_coords} if len(drive_coords) >= 2 else None,
                    "destination_staging_id": sp["staging_id"],
                    "destination_staging_label": sp["label"],
                    "staging_node_id": sp["node_id"],
                    "staging_coord": sp["location"]["coordinates"],
                    "snapshot_id": snapshot_id,
                    "route_revision": revision,
                    "directed_edge_ids": path["directed_edge_ids"],
                    "route_geometry": {"type": "LineString", "coordinates": full_coords},
                    "legs": full_legs,
                    "total_length_m": round(total_len_m, 2),
                    "duration_s": full_duration_s,
                    "prep_sec": pick["prep_sec"],
                    "depart_sim_s": pick["depart_sim_s"],
                    "eta_sim_s": pick["eta_sim_s"],
                    "status": status,
                    "failure_reason": None,
                    "review_flags": path["review_flags"],
                    "replan_from_node_id": pick["replan_from_node_id"],
                    "replan_count": pick["replan_count"],
                    "assumptions": [
                        prof["assumptions"],
                        "Simulated response only — no real emergency unit dispatched or route certified safe.",
                    ] + (["Synthetic traffic-yield priority multiplier enabled."] if traffic_yield else []),
                }
            )
        else:
            reason = slot_fail_reasons.get(si) or "no_available_vehicle_already_assigned"
            unassigned.append(
                {
                    "incident_id": inc["incident_id"],
                    "incident_title": inc["title"],
                    "vehicle_type": vtype,
                    "slot_index": sl["slot_index"],
                    "reason": reason,
                    "status": "awaiting_access" if "isolated" in reason or "staging" in reason else "unassigned",
                }
            )

    # Mark unreachable active vehicles that were previously in-flight with awaiting_access
    for vid, pos in (active_vehicle_positions or {}).items():
        if vid not in used_vehicle_ids and vid in veh_map:
            prev_m = existing_by_veh.get(vid)
            if prev_m and any(u["vehicle_type"] == veh_map[vid]["type"] for u in unassigned):
                missions.append(
                    {
                        **prev_m,
                        "route_revision": revision,
                        "status": "awaiting_access",
                        "failure_reason": "remaining_route_blocked_no_safe_continuation",
                        "directed_edge_ids": [],
                        "legs": [],
                    }
                )

    metrics = compute_response_metrics(incidents, missions, unassigned, strict_clearance, traffic_yield)
    return {
        "scenario_id": scenario_id,
        "snapshot_id": snapshot_id,
        "revision": revision,
        "status": "active" if auto_response else "planned",
        "auto_response": auto_response,
        "strict_clearance": strict_clearance,
        "traffic_yield": traffic_yield,
        "generated_at_sim_time_s": round(current_sim_time_sec, 2),
        "incidents": incidents,
        "missions": missions,
        "unassigned_requirements": unassigned,
        "metrics": metrics,
        "disclaimer": "Hypothetical emergency response exercise only. Vehicle inventories, speeds, and staging points are simulated/synthetic; no actual emergency services have been dispatched.",
    }


def compute_response_metrics(
    incidents: list[dict[str, Any]],
    missions: list[dict[str, Any]],
    unassigned: list[dict[str, Any]],
    strict_clearance: bool = False,
    traffic_yield: bool = False,
) -> dict[str, Any]:
    """Response accessibility metrics kept cleanly separate from public transport accessibility."""
    active_m = [m for m in missions if m.get("status") not in ("awaiting_access", "cancelled", "failed")]
    etas = sorted(max(0.0, float(m.get("eta_sim_s", 0.0)) - float(m.get("depart_sim_s", 0.0)) + float(m.get("prep_sec", 0.0))) for m in active_m)
    median_eta = round(etas[len(etas) // 2], 1) if etas else None
    mean_eta = round(sum(etas) / len(etas), 1) if etas else None
    reachable_incidents = sum(1 for i in incidents if i.get("reachable"))
    delayed_or_replanned = sum(1 for m in missions if int(m.get("replan_count", 0)) > 0)
    awaiting_access = sum(1 for m in missions if m.get("status") == "awaiting_access") + sum(
        1 for u in unassigned if u.get("status") == "awaiting_access"
    )
    arrived_count = sum(1 for m in missions if m.get("status") == "arrived")
    gaps = [
        {
            "incident_id": i["incident_id"],
            "title": i["title"],
            "reason": "no_safe_perimeter_access" if not i.get("reachable") else "unfilled_vehicle_slots",
        }
        for i in incidents
        if not i.get("reachable") or any(u["incident_id"] == i["incident_id"] for u in unassigned)
    ]
    return {
        "total_incidents": len(incidents),
        "reachable_incidents": reachable_incidents,
        "unreachable_incidents": len(incidents) - reachable_incidents,
        "total_missions": len(missions),
        "active_or_planned_missions": len(active_m),
        "arrived_count": arrived_count,
        "unfilled_slots": len(unassigned),
        "delayed_or_replanned": delayed_or_replanned,
        "awaiting_access_count": awaiting_access,
        "median_response_time_s": median_eta,
        "mean_response_time_s": mean_eta,
        "road_access_gaps": gaps,
        "modeled_assumptions": [
            f"strict_clearance={strict_clearance}",
            f"traffic_yield={traffic_yield}",
            "synthetic_station_fleet_inventory",
            "simulated_speeds_not_real_emergency_procedures",
        ],
    }
