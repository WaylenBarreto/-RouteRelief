"""Dynamic K-shortest alternative routing, BPR congestion model, capacity-aware
traffic redistribution, caching, and before/after traffic heatmap analytics.

Reuses Dataset and NetworkMask cleanly without duplicating existing event logic.
"""
from __future__ import annotations

import hashlib
import math
from itertools import islice
from typing import Any

import networkx as nx

from backend.dataset import Dataset
from backend.events import NetworkMask
from backend.response.models import profile_for_type

# Road capacity (simulated vehicles per edge per active window) by highway class
HIGHWAY_CAPACITY: dict[str, float] = {
    "motorway": 28.0,
    "motorway_link": 14.0,
    "trunk": 24.0,
    "trunk_link": 12.0,
    "primary": 20.0,
    "primary_link": 11.0,
    "secondary": 15.0,
    "secondary_link": 9.0,
    "tertiary": 11.0,
    "tertiary_link": 7.0,
    "unclassified": 8.0,
    "residential": 7.0,
    "service": 5.0,
}

ROUTE_COLORS: dict[str, str] = {
    "operational": "#22C55E",  # Green  - Normal operational route
    "blocked": "#EF4444",      # Red    - Blocked or affected road
    "congested": "#F97316",    # Orange - Congested road
    "recommended": "#3B82F6",  # Blue   - Recommended alternative route
    "secondary": "#A855F7",    # Purple - Secondary alternative route
    "evacuation": "#06B6D4",   # Cyan   - Evacuation route
    "emergency": "#EAB308",    # Yellow - Emergency vehicle access corridor
}

# Lightweight cache for NetworkX road graphs keyed by (dataset_id, mask_fingerprint, profile)
_GRAPH_CACHE: dict[str, tuple[nx.DiGraph, nx.DiGraph]] = {}
_MAX_CACHE_ENTRIES = 16


def edge_capacity(seg: dict[str, Any]) -> float:
    hw = str(seg.get("highway") or "unclassified").lower()
    base = HIGHWAY_CAPACITY.get(hw, 8.0)
    # Longer segments can physically hold slightly more queued vehicles
    length_m = max(15.0, float(seg.get("length_m", 50.0)))
    len_factor = max(0.65, min(2.4, length_m / 90.0))
    return round(base * len_factor, 2)


def bpr_travel_time(base_sec: float, flow: float, capacity: float, congestion_mult: float = 1.0) -> float:
    """Standard Bureau of Public Roads (BPR) volume-delay function.

    t = t0 * congestion_mult * (1 + 0.15 * (v / c)^4)
    """
    cap = max(1.0, capacity)
    vc = max(0.0, flow / cap)
    delay = 1.0 + 0.15 * (min(vc, 3.0) ** 4)
    return max(0.5, base_sec * max(1.0, congestion_mult) * delay)


def mask_fingerprint(mask: NetworkMask) -> str:
    payload = "|".join([
        ",".join(sorted(mask.closed_bus_segments.keys())),
        ",".join(sorted(mask.closed_walk_segments.keys())),
        ",".join(f"{k}:{v:.2f}" for k, v in sorted(mask.congested_segments.items())),
    ])
    return hashlib.sha1(payload.encode("utf-8")).hexdigest()[:12]


def _seg_compatible_with_profile(seg: dict[str, Any], profile: dict[str, Any]) -> tuple[bool, float]:
    """Return (allowed, exposure_penalty) for a vehicle profile."""
    if not seg.get("bus_allowed", False):
        return False, 0.0
    hw = str(seg.get("highway") or "").lower()
    permitted = set(profile.get("permitted_road_classes", []))
    if permitted and hw and hw not in permitted:
        return False, 0.0
    suit = str(seg.get("road_suitability", "approved")).lower()
    penalty = 0.0
    if suit == "unsuitable" and profile.get("vehicle_mode") in ("heavy_emergency", "heavy_works", "bus"):
        return False, 0.0
    if suit == "unknown":
        penalty += 0.12
    w_req = float(profile.get("width_m", 2.0))
    for k in ("width_m", "maxwidth_m", "road_width_m"):
        if seg.get(k) is not None:
            try:
                if float(seg[k]) < w_req:
                    return False, 0.0
            except (TypeError, ValueError):
                pass
    return True, penalty


def build_graphs_cached(
    ds: Dataset,
    mask: NetworkMask,
    vehicle_type: str = "civilian",
    t_start: int = 0,
    t_end: int = 172800,
) -> tuple[nx.DiGraph, nx.DiGraph]:
    """Return (unblocked_baseline_graph, current_open_graph) cached by mask fingerprint."""
    fp = mask_fingerprint(mask)
    key = f"{ds.dataset_id}:{fp}:{vehicle_type}:{t_start}:{t_end}"
    cached = _GRAPH_CACHE.get(key)
    if cached is not None:
        return cached

    prof = (
        {
            "vehicle_mode": "civilian",
            "width_m": 1.9,
            "speed_multiplier": 1.0,
            "permitted_road_classes": [
                "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
                "secondary", "secondary_link", "tertiary", "tertiary_link",
                "residential", "unclassified", "service",
            ],
        }
        if vehicle_type == "civilian"
        else profile_for_type(vehicle_type)
    )
    spd_mult = max(0.4, min(1.6, float(prof.get("speed_multiplier", 1.0))))

    g_base = nx.DiGraph()
    g_open = nx.DiGraph()

    for seg in ds.segments:
        allowed, exp_pen = _seg_compatible_with_profile(seg, prof)
        if not allowed:
            continue
        u, v = seg["u"], seg["v"]
        sid = seg["id"]
        length_m = max(1.0, float(seg.get("length_m", 10.0)))
        base_sec = max(0.8, float(seg.get("bus_sec", length_m / 8.0)) / spd_mult)
        cap = edge_capacity(seg)
        cong = float(mask.congested_segments.get(sid, 1.0))
        closed = mask.is_bus_closed(sid, t_start, t_end)

        edge_attrs = {
            "seg_id": sid,
            "seg": seg,
            "length_m": length_m,
            "base_sec": base_sec,
            "capacity": cap,
            "congestion_mult": cong,
            "closed": closed,
            "exposure_penalty": exp_pen,
            "weight": base_sec,
        }
        # Keep shortest base edge if parallel edges exist between (u, v)
        if not g_base.has_edge(u, v) or base_sec < g_base[u][v]["base_sec"]:
            g_base.add_edge(u, v, **edge_attrs)

        if not closed:
            eff_w = bpr_travel_time(base_sec, 0.0, cap, cong) * (1.0 + exp_pen)
            if not g_open.has_edge(u, v) or eff_w < g_open[u][v]["weight"]:
                g_open.add_edge(u, v, **{**edge_attrs, "weight": eff_w})

    if len(_GRAPH_CACHE) >= _MAX_CACHE_ENTRIES:
        _GRAPH_CACHE.clear()
    _GRAPH_CACHE[key] = (g_base, g_open)
    return g_base, g_open


def _materialize_path(
    g: nx.DiGraph,
    node_path: list[str],
    live_loads: dict[str, float] | None = None,
    route_id: str = "R-0",
    label: str = "Route",
    role: str = "recommended",
    color: str | None = None,
    mask: NetworkMask | None = None,
) -> dict[str, Any]:
    coords: list[list[float]] = []
    seg_ids: list[str] = []
    legs: list[dict[str, Any]] = []
    total_len = 0.0
    base_time_s = 0.0
    eff_time_s = 0.0
    max_vc = 0.0
    sum_vc = 0.0
    has_closed = False
    congested_count = 0
    exposure_score = 0.0
    min_remaining_cap = float("inf")
    loads = live_loads or {}

    for i in range(len(node_path) - 1):
        u, v = node_path[i], node_path[i + 1]
        data = g[u][v]
        seg = data["seg"]
        sid = data["seg_id"]
        seg_ids.append(sid)
        l_m = float(data["length_m"])
        b_s = float(data["base_sec"])
        cap = float(data["capacity"])
        cong_m = float(data["congestion_mult"])
        flow = float(loads.get(sid, 0.0))
        t_s = bpr_travel_time(b_s, flow, cap, cong_m)
        vc = flow / max(1.0, cap)
        if cong_m > 1.25:
            vc = max(vc, 0.65 + (cong_m - 1.25) * 0.2)
            congested_count += 1
        max_vc = max(max_vc, vc)
        sum_vc += vc
        min_remaining_cap = min(min_remaining_cap, max(0.0, cap - flow))
        if data.get("closed") or (mask and mask.is_bus_closed(sid, 0, 172800)):
            has_closed = True
            exposure_score += 1.0
        exposure_score += float(data.get("exposure_penalty", 0.0))
        total_len += l_m
        base_time_s += b_s
        eff_time_s += t_s

        sc = [list(c) for c in seg["coords"]]
        for c in sc:
            if not coords or coords[-1] != c:
                coords.append(c)
        legs.append({
            "edge_id": sid,
            "name": seg.get("name", sid),
            "highway": seg.get("highway", "road"),
            "length_m": round(l_m, 1),
            "duration_s": round(t_s, 1),
            "capacity": round(cap, 1),
            "vc_ratio": round(vc, 2),
            "closed": bool(data.get("closed") or (mask and mask.is_bus_closed(sid, 0, 172800))),
            "congested": cong_m > 1.25 or vc >= 0.85,
            "geometry": {"type": "LineString", "coordinates": sc},
        })

    n_edges = max(1, len(seg_ids))
    avg_vc = sum_vc / n_edges
    status = (
        "Blocked" if has_closed
        else "Congested" if (congested_count > 0 or avg_vc >= 0.82 or max_vc >= 1.15)
        else "Recommended" if role == "recommended"
        else "Secondary" if role == "secondary"
        else "Available"
    )
    # Multi-factor evaluation score (lower is better; NEVER picks shorter alone!)
    composite_cost = (
        eff_time_s * 1.0
        + avg_vc * 65.0
        + max_vc * 35.0
        + exposure_score * 180.0
        + (total_len / 100.0) * 1.2
    )
    if min_remaining_cap == float("inf"):
        min_remaining_cap = 0.0

    return {
        "route_id": route_id,
        "label": label,
        "role": role,
        "status": status,
        "color": color or ROUTE_COLORS.get(role, ROUTE_COLORS["recommended"]),
        "node_path": node_path,
        "edge_ids": seg_ids,
        "distance_m": round(total_len, 1),
        "distance_km": round(total_len / 1000.0, 2),
        "base_time_s": round(base_time_s, 1),
        "travel_time_s": round(eff_time_s, 1),
        "travel_time_min": round(eff_time_s / 60.0, 1),
        "avg_vc_ratio": round(avg_vc, 2),
        "max_vc_ratio": round(max_vc, 2),
        "remaining_capacity": round(min_remaining_cap, 1),
        "exposure_score": round(exposure_score, 2),
        "congested_edges": congested_count,
        "has_closed_edge": has_closed,
        "composite_score": round(composite_cost, 2),
        "geometry": {"type": "LineString", "coordinates": coords},
        "legs": legs,
    }


def _edge_jaccard(a: list[str], b: list[str]) -> float:
    sa, sb = set(a), set(b)
    if not sa and not sb:
        return 1.0
    return len(sa & sb) / max(1, len(sa | sb))


def _weighted_graph_with_loads(
    g_open: nx.DiGraph,
    live_loads: dict[str, float] | None = None,
    avoid_edges: set[str] | None = None,
    avoid_penalty: float = 3.5,
) -> nx.DiGraph:
    """Return a lightweight weight-updated copy without reconstructing geometry."""
    loads = live_loads or {}
    avoid = avoid_edges or set()
    if not loads and not avoid:
        return g_open
    gw = nx.DiGraph()
    for u, v, data in g_open.edges(data=True):
        sid = data["seg_id"]
        flow = float(loads.get(sid, 0.0))
        w = bpr_travel_time(data["base_sec"], flow, data["capacity"], data["congestion_mult"])
        w *= 1.0 + float(data.get("exposure_penalty", 0.0))
        if sid in avoid:
            w *= avoid_penalty
        gw.add_edge(u, v, **{**data, "weight": w})
    return gw


def compute_alternative_routes(
    ds: Dataset,
    mask: NetworkMask,
    start_node: str,
    target_node: str,
    vehicle_type: str = "civilian",
    k: int = 3,
    live_loads: dict[str, float] | None = None,
    avoid_edges: set[str] | None = None,
) -> dict[str, Any]:
    """Calculate the original baseline route plus up to K=3 genuinely distinct feasible
    alternative routes using NetworkX shortest_simple_paths (Yen's K-shortest paths)
    evaluated on multi-factor travel time, density, capacity, exposure, and distance.
    """
    if start_node not in ds.nodes or target_node not in ds.nodes:
        return {
            "start_node": start_node,
            "target_node": target_node,
            "vehicle_type": vehicle_type,
            "isolated": True,
            "status": "NO ROUTE AVAILABLE",
            "reason": "invalid_origin_or_destination_node",
            "original_route": None,
            "alternatives": [],
        }

    if start_node == target_node:
        n = ds.nodes[start_node]
        return {
            "start_node": start_node,
            "target_node": target_node,
            "vehicle_type": vehicle_type,
            "isolated": False,
            "status": "ARRIVED",
            "reason": None,
            "original_route": {
                "route_id": "ORIG",
                "label": "Already at destination",
                "role": "operational",
                "status": "Operational",
                "color": ROUTE_COLORS["operational"],
                "node_path": [start_node],
                "edge_ids": [],
                "distance_m": 0.0,
                "distance_km": 0.0,
                "base_time_s": 0.0,
                "travel_time_s": 0.0,
                "travel_time_min": 0.0,
                "avg_vc_ratio": 0.0,
                "max_vc_ratio": 0.0,
                "remaining_capacity": 0.0,
                "exposure_score": 0.0,
                "congested_edges": 0,
                "has_closed_edge": False,
                "composite_score": 0.0,
                "geometry": {"type": "LineString", "coordinates": [[n["lon"], n["lat"]], [n["lon"], n["lat"]]]},
                "legs": [],
            },
            "alternatives": [],
        }

    g_base, g_open = build_graphs_cached(ds, mask, vehicle_type=vehicle_type)

    # 1. Baseline original route (so user sees WHY they were diverted!)
    original: dict[str, Any] | None = None
    if start_node in g_base and target_node in g_base:
        try:
            orig_nodes = nx.shortest_path(g_base, start_node, target_node, weight="base_sec")
            original = _materialize_path(
                g_base,
                orig_nodes,
                live_loads=live_loads,
                route_id="ORIG",
                label="Original Route",
                role="operational",
                mask=mask,
            )
            if original["has_closed_edge"]:
                original["color"] = ROUTE_COLORS["blocked"]
            elif original["status"] == "Congested":
                original["color"] = ROUTE_COLORS["congested"]
            else:
                original["color"] = ROUTE_COLORS["operational"]
        except nx.NetworkXNoPath:
            original = None

    # 2. Yen's K-shortest feasible open routes (bounded fast scan + Jaccard diversity filter)
    g_search = _weighted_graph_with_loads(g_open, live_loads=live_loads, avoid_edges=avoid_edges)
    candidates: list[dict[str, Any]] = []
    if start_node in g_search and target_node in g_search:
        try:
            # First fast Dijkstra shortest path
            p0 = nx.shortest_path(g_search, start_node, target_node, weight="weight")
            candidates.append(
                _materialize_path(
                    g_search, p0, live_loads=live_loads, route_id="ALT-1", label="Candidate 1", role="recommended", mask=mask
                )
            )
            # Only scan Yen's shortest_simple_paths when more than 1 distinct alternative is requested
            if k > 1:
                penalized = set(candidates[0]["edge_ids"])
                for attempt in range(k * 2):
                    if len(candidates) >= k:
                        break
                    g_pen = _weighted_graph_with_loads(
                        g_open,
                        live_loads=live_loads,
                        avoid_edges=(avoid_edges or set()) | penalized,
                        avoid_penalty=3.2 + attempt * 2.2,
                    )
                    p = nx.shortest_path(g_pen, start_node, target_node, weight="weight")
                    mat = _materialize_path(
                        g_search, p, live_loads=live_loads,
                        route_id=f"ALT-{len(candidates) + 1}",
                        label=f"Alternative {len(candidates) + 1}",
                        role="secondary",
                        mask=mask,
                    )
                    if not any(_edge_jaccard(mat["edge_ids"], c["edge_ids"]) > 0.72 for c in candidates):
                        candidates.append(mat)
                    penalized.update(mat["edge_ids"])
                # Fill remaining slots with NetworkX shortest_simple_paths (Yen's algorithm) if still under k
                if len(candidates) < k:
                    for np_path in islice(nx.shortest_simple_paths(g_search, start_node, target_node, weight="weight"), 4):
                        mat = _materialize_path(
                            g_search, np_path, live_loads=live_loads,
                            route_id=f"ALT-{len(candidates) + 1}",
                            label=f"Alternative {len(candidates) + 1}",
                            role="secondary",
                            mask=mask,
                        )
                        if not any(_edge_jaccard(mat["edge_ids"], c["edge_ids"]) > 0.78 for c in candidates):
                            candidates.append(mat)
                        if len(candidates) >= k:
                            break
        except nx.NetworkXNoPath:
            candidates = []

    # 3. Also run edge-penalized corridor discovery if fewer than K genuinely distinct paths found
    if len(candidates) < k and candidates and start_node in g_search and target_node in g_search:
        penalized_edges = set(candidates[0]["edge_ids"])
        if original:
            penalized_edges.update(original["edge_ids"])
        for attempt in range(3):
            if len(candidates) >= k:
                break
            g_pen = _weighted_graph_with_loads(
                g_open,
                live_loads=live_loads,
                avoid_edges=(avoid_edges or set()) | penalized_edges,
                avoid_penalty=3.8 + attempt * 2.5,
            )
            try:
                p = nx.shortest_path(g_pen, start_node, target_node, weight="weight")
                mat = _materialize_path(
                    g_search,
                    p,
                    live_loads=live_loads,
                    route_id=f"ALT-P{attempt + 1}",
                    label=f"Alternative {len(candidates) + 1}",
                    role="secondary",
                    mask=mask,
                )
                if not any(_edge_jaccard(mat["edge_ids"], c["edge_ids"]) > 0.72 for c in candidates):
                    candidates.append(mat)
                penalized_edges.update(mat["edge_ids"])
            except nx.NetworkXNoPath:
                break

    if not candidates:
        return {
            "start_node": start_node,
            "target_node": target_node,
            "vehicle_type": vehicle_type,
            "isolated": True,
            "status": "NO ROUTE AVAILABLE",
            "reason": "all_routes_blocked_by_disasters_or_disconnected",
            "original_route": original,
            "alternatives": [],
        }

    # Rank by multi-factor composite score (travel time + density + capacity + exposure + distance)
    candidates.sort(key=lambda r: r["composite_score"])
    styled: list[dict[str, Any]] = []
    for i, c in enumerate(candidates[:k]):
        if i == 0:
            role = "recommended"
            label = "Alternative Route 1 (Recommended)"
            color = ROUTE_COLORS["recommended"]
            status = "Recommended"
        elif i == 1:
            role = "secondary"
            label = "Alternative Route 2 (Secondary)"
            color = ROUTE_COLORS["secondary"]
            status = "Secondary"
        else:
            role = "secondary"
            label = f"Alternative Route {i + 1}"
            color = "#8B5CF6"
            status = "Available"
        styled.append({
            **c,
            "route_id": f"ALT-{i + 1}",
            "role": role,
            "label": label,
            "color": color,
            "status": status,
        })

    # Compute honest travel time saved vs original (when original exists and isn't already optimal)
    time_saved_s = 0.0
    if original and not original["has_closed_edge"]:
        time_saved_s = round(max(0.0, original["travel_time_s"] - styled[0]["travel_time_s"]), 1)

    return {
        "start_node": start_node,
        "target_node": target_node,
        "vehicle_type": vehicle_type,
        "isolated": False,
        "status": "DIVERSION_READY" if (original and (original["has_closed_edge"] or original["status"] == "Congested")) else "OPERATIONAL",
        "reason": None,
        "time_saved_s": time_saved_s,
        "original_route": original,
        "alternatives": styled,
    }


def redistribute_traffic(
    ds: Dataset,
    mask: NetworkMask,
    od_pairs: list[tuple[str, str]],
    base_loads: dict[str, float] | None = None,
    vehicles_per_od: int = 12,
    avoid_edges: set[str] | None = None,
) -> dict[str, Any]:
    """Distribute civilian traffic across up to 3 feasible alternative routes per OD pair
    using capacity-weighted Logit assignment so traffic never piles onto a single road!
    """
    loads_before: dict[str, float] = dict(base_loads or {})
    loads_after: dict[str, float] = {}
    plans: list[dict[str, Any]] = []
    rerouted_vehicles = 0
    total_time_before = 0.0
    total_time_after = 0.0
    isolated_ods = 0

    # Baseline un-diverted load (everyone tries shortest base path)
    _, g_open = build_graphs_cached(ds, mask, vehicle_type="civilian")
    for orig, dest in od_pairs:
        res = compute_alternative_routes(
            ds, mask, orig, dest, vehicle_type="civilian", k=3, live_loads=loads_before, avoid_edges=avoid_edges
        )
        orig_r = res["original_route"]
        if orig_r:
            for eid in orig_r["edge_ids"]:
                loads_before[eid] = loads_before.get(eid, 0.0) + vehicles_per_od
            total_time_before += orig_r["travel_time_s"] * vehicles_per_od

        if res["isolated"] or not res["alternatives"]:
            isolated_ods += 1
            plans.append({**res, "assignments": []})
            continue

        alts = res["alternatives"]
        # Capacity-weighted Logit choice across feasible routes:
        #   utility_i = -0.04 * time_s + 0.08 * remaining_cap - 0.8 * avg_vc
        logits: list[float] = []
        for a in alts:
            u = -0.035 * a["travel_time_s"] + 0.09 * min(20.0, a["remaining_capacity"]) - 0.75 * a["avg_vc_ratio"]
            logits.append(u)
        m_log = max(logits)
        exps = [math.exp(max(-12.0, min(0.0, l - m_log))) for l in logits]
        z_sum = sum(exps) or 1.0
        shares = [e / z_sum for e in exps]

        # Integer allocation preserving total vehicles_per_od
        alloc = [int(round(vehicles_per_od * sh)) for sh in shares]
        diff = vehicles_per_od - sum(alloc)
        if alloc:
            alloc[0] += diff

        assignments: list[dict[str, Any]] = []
        for idx, (alt, n_veh) in enumerate(zip(alts, alloc)):
            if n_veh <= 0:
                continue
            for eid in alt["edge_ids"]:
                loads_after[eid] = loads_after.get(eid, 0.0) + n_veh
            total_time_after += alt["travel_time_s"] * n_veh
            if not orig_r or _edge_jaccard(alt["edge_ids"], orig_r["edge_ids"]) < 0.9:
                rerouted_vehicles += n_veh
            assignments.append({
                "route_id": alt["route_id"],
                "label": alt["label"],
                "color": alt["color"],
                "share_pct": round((n_veh / max(1, vehicles_per_od)) * 100.0, 1),
                "vehicles_assigned": n_veh,
                "remaining_capacity": alt["remaining_capacity"],
                "travel_time_min": alt["travel_time_min"],
            })

        plans.append({**res, "assignments": assignments})

    # Compute before/after congestion metrics & GeoJSON heatmaps dynamically from g_open/base
    def _heatmap_summary(loads: dict[str, float]) -> tuple[list[dict[str, Any]], float, int]:
        feats: list[dict[str, Any]] = []
        vc_vals: list[float] = []
        over_cap = 0
        for seg in ds.segments:
            if not seg.get("bus_allowed") or not seg.get("coords"):
                continue
            sid = seg["id"]
            cap = edge_capacity(seg)
            flow = float(loads.get(sid, 0.0))
            cong = float(mask.congested_segments.get(sid, 1.0))
            vc = flow / max(1.0, cap)
            if cong > 1.2:
                vc = max(vc, 0.65 + (cong - 1.2) * 0.25)
            if vc < 0.08 and not mask.is_bus_closed(sid, 0, 172800):
                continue
            vc_vals.append(vc)
            if vc >= 1.0:
                over_cap += 1
            color = (
                ROUTE_COLORS["blocked"] if mask.is_bus_closed(sid, 0, 172800)
                else "#EF4444" if vc >= 1.0
                else ROUTE_COLORS["congested"] if vc >= 0.65
                else "#EAB308" if vc >= 0.4
                else ROUTE_COLORS["operational"]
            )
            feats.append({
                "type": "Feature",
                "id": sid,
                "properties": {
                    "seg_id": sid,
                    "name": seg.get("name", sid),
                    "vc_ratio": round(vc, 2),
                    "flow": round(flow, 1),
                    "capacity": round(cap, 1),
                    "color": color,
                },
                "geometry": {"type": "LineString", "coordinates": seg["coords"]},
            })
        avg_vc = round((sum(vc_vals) / len(vc_vals)) if vc_vals else 0.0, 2)
        return feats, avg_vc, over_cap

    hm_before, avg_vc_before, over_before = _heatmap_summary(loads_before)
    hm_after, avg_vc_after, over_after = _heatmap_summary(loads_after)
    time_saved_total = max(0.0, total_time_before - total_time_after)
    avg_saved_s = round(time_saved_total / max(1, len(od_pairs) * vehicles_per_od), 1)

    return {
        "plans": plans,
        "metrics": {
            "vehicles_rerouted": rerouted_vehicles,
            "isolated_od_pairs": isolated_ods,
            "congestion_before_vc": avg_vc_before,
            "congestion_after_vc": avg_vc_after,
            "roads_above_capacity_before": over_before,
            "roads_above_capacity_after": over_after,
            "total_time_saved_s": round(time_saved_total, 1),
            "avg_time_saved_s": avg_saved_s,
            "alternative_routes_available": sum(len(p["alternatives"]) for p in plans),
        },
        "heatmap_before": {"type": "FeatureCollection", "features": hm_before[:600]},
        "heatmap_after": {"type": "FeatureCollection", "features": hm_after[:600]},
    }


def snap_coord_to_node(ds: Dataset, lon: float, lat: float) -> str | None:
    if not ds.nodes or ds.to_utm is None:
        return None
    px, py = ds.to_utm.transform(lon, lat)
    bus_nodes = {s["u"] for s in ds.segments if s.get("bus_allowed")} | {
        s["v"] for s in ds.segments if s.get("bus_allowed")
    }
    pool = bus_nodes or set(ds.nodes.keys())
    return min(pool, key=lambda nid: math.hypot(ds.nodes[nid]["x"] - px, ds.nodes[nid]["y"] - py))


def nearest_segment_id(ds: Dataset, lon: float, lat: float) -> str | None:
    if not ds.segments or ds.to_utm is None:
        return None
    px, py = ds.to_utm.transform(lon, lat)
    best_id: str | None = None
    best_d = float("inf")
    for seg in ds.segments:
        if not seg.get("bus_allowed") or not seg.get("coords"):
            continue
        mx = (seg["coords"][0][0] + seg["coords"][-1][0]) * 0.5
        my = (seg["coords"][0][1] + seg["coords"][-1][1]) * 0.5
        sx, sy = ds.to_utm.transform(mx, my)
        d = math.hypot(sx - px, sy - py)
        if d < best_d:
            best_d = d
            best_id = seg["id"]
    return best_id
