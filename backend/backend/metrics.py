"""Accessibility metrics, consistent comparisons, and infrastructure criticality ranking (M3/M6)."""
from __future__ import annotations

from statistics import median
from typing import Any

import networkx as nx

from backend.dataset import Dataset
from backend.events import NetworkMask, build_network_mask
from backend.routing import evaluate_all_journeys, expand_timetable
from backend.schemas import ScenarioEvent


def compute_metrics(
    dataset: Dataset,
    journeys: list[dict[str, Any]],
    baseline_journeys: list[dict[str, Any]] | None = None,
    disrupted_journeys: list[dict[str, Any]] | None = None,
    added_bus_hours: float = 0.0,
) -> dict[str, Any]:
    """Compute SC-1 metrics with frozen eligible denominator. Never averages unreachable trips as 0."""
    eligible = len(dataset.eligible_pairs)
    outward_served = sum(1 for j in journeys if j["outward_ok"])
    within_thresh = sum(1 for j in journeys if j["within_threshold"])
    complete_served = sum(1 for j in journeys if j["complete_ok"])
    partial_only = sum(1 for j in journeys if j["outward_ok"] and not j["complete_ok"])
    unreachable = eligible - outward_served

    # By service type
    by_service: dict[str, dict[str, Any]] = {}
    for stype in dataset.service_types:
        rows = [j for j in journeys if j["service_type"] == stype]
        denom = len(rows)
        out_c = sum(1 for j in rows if j["outward_ok"])
        comp_c = sum(1 for j in rows if j["complete_ok"])
        thr_c = sum(1 for j in rows if j["within_threshold"])
        out_times = [j["outbound_sec"] for j in rows if j["outbound_sec"] is not None]
        by_service[stype] = {
            "eligible": denom,
            "outward_served": out_c,
            "outward_pct": round(100.0 * out_c / denom, 1) if denom else None,
            "within_threshold": thr_c,
            "within_threshold_pct": round(100.0 * thr_c / denom, 1) if denom else None,
            "complete_served": comp_c,
            "complete_pct": round(100.0 * comp_c / denom, 1) if denom else None,
            "avg_outbound_min": round(sum(out_times) / len(out_times) / 60.0, 1) if out_times else None,
            "unreachable_count": denom - out_c,
        }

    # Isolated zones vs missing-one-service zones
    isolated_zones: list[str] = []
    missing_service_zones: list[str] = []
    for orig in dataset.origins:
        rows = [j for j in journeys if j["origin_id"] == orig["id"]]
        if not any(j["outward_ok"] for j in rows):
            isolated_zones.append(orig["id"])
        elif any(not j["complete_ok"] for j in rows):
            missing_service_zones.append(orig["id"])

    out_times_all = [j["outbound_sec"] for j in journeys if j["outbound_sec"] is not None]
    total_times_all = [j["total_travel_sec"] for j in journeys if j["total_travel_sec"] is not None]
    unlit_total = sum(j.get("unlit_walk_m", 0.0) for j in journeys if j["outward_ok"])
    unknown_sf_count = sum(1 for j in journeys if j["outward_ok"] and j.get("unknown_step_free"))

    failure_reasons: dict[str, int] = {}
    for j in journeys:
        if not j["complete_ok"]:
            r = j.get("failure_reason", "unknown")
            failure_reasons[r] = failure_reasons.get(r, 0) + 1

    complete_pct = round(100.0 * complete_served / eligible, 1) if eligible else 0.0
    outward_pct = round(100.0 * outward_served / eligible, 1) if eligible else 0.0

    # Same-pair travel time comparison (only pairs reachable in BOTH scenarios!)
    comparison: dict[str, Any] = {
        "gain_pp_vs_disrupted": None,
        "loss_restored_pct": None,
        "same_pair_sample_size": 0,
        "same_pair_delta_min": None,
        "resource_efficiency": "existing service only" if added_bus_hours <= 0 else None,
    }

    if baseline_journeys is not None:
        b_map = {(j["origin_id"], j["service_type"]): j for j in baseline_journeys}
        cur_map = {(j["origin_id"], j["service_type"]): j for j in journeys}
        shared_deltas = []
        for k, bj in b_map.items():
            cj = cur_map.get(k)
            if bj["outward_ok"] and cj and cj["outward_ok"] and bj["outbound_sec"] is not None and cj["outbound_sec"] is not None:
                shared_deltas.append((cj["outbound_sec"] - bj["outbound_sec"]) / 60.0)
        comparison["baseline_complete_served"] = sum(1 for j in baseline_journeys if j["complete_ok"])
        comparison["baseline_complete_pct"] = round(100.0 * comparison["baseline_complete_served"] / eligible, 1) if eligible else 0.0
        comparison["same_pair_sample_size"] = len(shared_deltas)
        comparison["same_pair_delta_min"] = round(sum(shared_deltas) / len(shared_deltas), 1) if shared_deltas else None
        comparison["same_pair_unreachable_count"] = eligible - len(shared_deltas)

    if disrupted_journeys is not None:
        d_comp = sum(1 for j in disrupted_journeys if j["complete_ok"])
        d_pct = round(100.0 * d_comp / eligible, 1) if eligible else 0.0
        gain_pairs = complete_served - d_comp
        comparison["disrupted_complete_served"] = d_comp
        comparison["disrupted_complete_pct"] = d_pct
        comparison["gain_pairs_vs_disrupted"] = gain_pairs
        comparison["gain_pp_vs_disrupted"] = round(complete_pct - d_pct, 1)
        if added_bus_hours > 0:
            comparison["resource_efficiency"] = round(gain_pairs / added_bus_hours, 2)
        if baseline_journeys is not None:
            b_comp = sum(1 for j in baseline_journeys if j["complete_ok"])
            loss = b_comp - d_comp
            if loss > 0:
                b_set = {(j["origin_id"], j["service_type"]) for j in baseline_journeys if j["complete_ok"]}
                d_set = {(j["origin_id"], j["service_type"]) for j in disrupted_journeys if j["complete_ok"]}
                r_set = {(j["origin_id"], j["service_type"]) for j in journeys if j["complete_ok"]}
                lost_set = b_set - d_set
                restored_from_lost = len(lost_set & r_set)
                comparison["lost_pairs"] = loss
                comparison["restored_from_lost"] = restored_from_lost
                comparison["loss_restored_pct"] = round(100.0 * restored_from_lost / loss, 1)
            else:
                comparison["lost_pairs"] = 0
                comparison["restored_from_lost"] = 0
                comparison["loss_restored_pct"] = None  # N/A when no positive loss

    return {
        "eligible_pairs": eligible,
        "outward_served": outward_served,
        "outward_pct": outward_pct,
        "within_threshold": within_thresh,
        "within_threshold_pct": round(100.0 * within_thresh / eligible, 1) if eligible else 0.0,
        "complete_served": complete_served,
        "complete_pct": complete_pct,
        "partial_only": partial_only,
        "unreachable_count": unreachable,
        "isolated_zone_count": len(isolated_zones),
        "isolated_zones": isolated_zones,
        "missing_service_zones": missing_service_zones,
        "avg_outbound_min": round(sum(out_times_all) / len(out_times_all) / 60.0, 1) if out_times_all else None,
        "median_outbound_min": round(median(out_times_all) / 60.0, 1) if out_times_all else None,
        "avg_roundtrip_travel_min": round(sum(total_times_all) / len(total_times_all) / 60.0, 1) if total_times_all else None,
        "sample_size_outbound": len(out_times_all),
        "sample_size_complete": len(total_times_all),
        "unlit_walk_m_total": round(unlit_total, 1),
        "unknown_step_free_pairs": unknown_sf_count,
        "failure_reasons": failure_reasons,
        "by_service": by_service,
        "comparison": comparison,
    }


def rank_critical_infrastructure(
    dataset: Dataset,
    base_events: list[ScenarioEvent],
    service_date: str,
    departure_sec: int,
    visit_duration_sec: int,
    return_deadline_sec: int,
    max_outbound_sec: int,
    max_walk_sec: int,
    profile: str = "standard",
    max_items: int = 25,
) -> dict[str, Any]:
    """Identify bridge candidates via NetworkX + real physical bridges/corridors, then rank by real rerouted loss."""
    base_mask = build_network_mask(dataset, base_events)
    base_tt = expand_timetable(dataset, base_mask, service_date, profile=profile)
    base_journeys = evaluate_all_journeys(
        dataset, base_mask, base_tt, departure_sec, visit_duration_sec, return_deadline_sec, max_outbound_sec, max_walk_sec, profile
    )
    base_complete = sum(1 for j in base_journeys if j["complete_ok"])
    base_outward = sum(1 for j in base_journeys if j["outward_ok"])
    eligible = len(dataset.eligible_pairs)

    # Undirected simplified graph to find topological bridge candidates
    g = nx.Graph()
    edge_to_phys: dict[tuple[str, str], set[str]] = {}
    for seg in dataset.segments:
        u, v = seg["u"], seg["v"]
        phys = seg.get("physical_id", seg["id"])
        g.add_edge(u, v)
        key = (u, v) if u <= v else (v, u)
        edge_to_phys.setdefault(key, set()).add(phys)

    nx_bridge_phys: set[str] = set()
    for u, v in nx.bridges(g):
        key = (u, v) if u <= v else (v, u)
        nx_bridge_phys.update(edge_to_phys.get(key, set()))

    # Build tested candidate list: all named bridges + nx topological bridges + bus corridor links
    candidates: list[tuple[str, str, str, ScenarioEvent, bool]] = []
    seen_targets: set[str] = set()

    for bid, bridge in dataset.bridges.items():
        if bid in base_mask.closed_bridges:
            continue
        seen_targets.add(bid)
        candidates.append((
            bid,
            bridge["name"],
            "bridge",
            ScenarioEvent(kind="bridge_close", target=bid, modes=["walk", "bus"]),
            True,
        ))

    bus_phys = {seg.get("physical_id", seg["id"]) for trip in dataset.trips for sid in trip.get("segment_ids", []) if (seg := dataset.segments_by_id.get(sid))}
    for phys in sorted(nx_bridge_phys | bus_phys):
        if phys in seen_targets:
            continue
        segs = dataset.segments_by_physical.get(phys, [])
        if not segs or segs[0].get("bridge_id") in seen_targets:
            continue
        seen_targets.add(phys)
        label_kind = "cut_edge" if phys in nx_bridge_phys else "bus_corridor"
        candidates.append((
            phys,
            segs[0]["name"],
            label_kind,
            ScenarioEvent(kind="link_close", target=phys, modes=["walk", "bus"]),
            phys in nx_bridge_phys,
        ))

    ranked: list[dict[str, Any]] = []
    for target_id, name, kind, ev, is_nx_bridge in candidates[:max_items]:
        test_mask = build_network_mask(dataset, [*base_events, ev])
        test_tt = expand_timetable(dataset, test_mask, service_date, profile=profile)
        test_j = evaluate_all_journeys(
            dataset, test_mask, test_tt, departure_sec, visit_duration_sec, return_deadline_sec, max_outbound_sec, max_walk_sec, profile
        )
        comp = sum(1 for j in test_j if j["complete_ok"])
        outw = sum(1 for j in test_j if j["outward_ok"])
        iso = sum(
            1
            for orig in dataset.origins
            if not any(j["outward_ok"] for j in test_j if j["origin_id"] == orig["id"])
        )
        # Same-pair delay
        b_map = {(j["origin_id"], j["service_type"]): j for j in base_journeys}
        t_map = {(j["origin_id"], j["service_type"]): j for j in test_j}
        deltas = [
            (t_map[k]["outbound_sec"] - b_map[k]["outbound_sec"]) / 60.0
            for k in b_map
            if b_map[k]["outward_ok"] and t_map[k]["outward_ok"] and b_map[k]["outbound_sec"] is not None and t_map[k]["outbound_sec"] is not None
        ]
        avg_delay_min = round(sum(deltas) / len(deltas), 1) if deltas else None
        loss_comp = base_complete - comp
        loss_outw = base_outward - outw
        ranked.append({
            "target_id": target_id,
            "name": name,
            "kind": kind,
            "event_kind": ev.kind,
            "is_topological_bridge": is_nx_bridge,
            "lost_complete_pairs": loss_comp,
            "lost_complete_pp": round(100.0 * loss_comp / eligible, 1) if eligible else 0.0,
            "lost_outward_pairs": loss_outw,
            "newly_isolated_zones": iso,
            "avg_added_delay_min": avg_delay_min,
            "remaining_complete_pairs": comp,
            "eligible_pairs": eligible,
        })

    ranked.sort(
        key=lambda r: (
            -r["lost_complete_pairs"],
            -r["lost_outward_pairs"],
            -r["newly_isolated_zones"],
            -(r["avg_added_delay_min"] if r["avg_added_delay_min"] is not None else -1.0),
            r["target_id"],
        )
    )
    for i, item in enumerate(ranked, start=1):
        item["rank"] = i

    return {
        "tested_subset_note": f"Tested {len(ranked)} physical groups (all named bridges, NetworkX topological bridges, and active bus corridors) on the directed network.",
        "baseline_complete_pairs": base_complete,
        "eligible_pairs": eligible,
        "items": ranked,
    }
