"""Shuttle candidate validation, exact subset optimization, capacity checks, and stress testing (M4/M5/M6)."""
from __future__ import annotations

import math
from itertools import combinations
from typing import Any

from backend.config import MAX_CANDIDATE_OPTIONS, MAX_PLAN_RESULTS
from backend.dataset import Dataset
from backend.events import NetworkMask, build_network_mask
from backend.metrics import compute_metrics
from backend.routing import build_bus_adjacency, evaluate_all_journeys, expand_timetable, shortest_bus_path
from backend.schemas import ScenarioEvent, StressScenarioSpec


def evaluate_candidate(
    dataset: Dataset,
    mask: NetworkMask,
    spec: dict[str, Any],
    service_start_sec: int,
    service_end_sec: int,
    bus_capacity: int,
    profile: str = "standard",
) -> dict[str, Any]:
    """Validate one shuttle corridor on the open directed vehicle graph and compute cycle, buses, bus-hours, and timetable."""
    reasons: list[str] = []
    cid = spec["id"]
    o_sid = spec["origin_stop_id"]
    h_sid = spec["hub_stop_id"]

    if o_sid not in dataset.stops or h_sid not in dataset.stops:
        return {
            **spec,
            "valid": False,
            "rejection_reasons": ["Missing origin or hub stop in dataset"],
            "trips": [],
            "vehicles_needed": 0,
            "drivers_needed": 0,
            "bus_hours": 0.0,
        }

    o_stop = dataset.stops[o_sid]
    h_stop = dataset.stops[h_sid]

    if not spec.get("approved", False):
        reasons.append("Corridor not approved by transport authority")
    if spec.get("road_suitability") == "unsuitable":
        reasons.append("Road unsuitable for buses")
    elif spec.get("road_suitability") == "unknown":
        reasons.append("Road suitability unknown — requires authority review")

    if profile in ("step_free", "step_free_strict"):
        if o_stop.get("wheelchair_boarding") == "2" or h_stop.get("wheelchair_boarding") == "2":
            reasons.append("Inaccessible stop boarding (wheelchair_boarding=2)")
        elif profile == "step_free_strict" and (o_stop.get("wheelchair_boarding") != "1" or h_stop.get("wheelchair_boarding") != "1"):
            reasons.append("Unverified stop accessibility in strict step-free mode")
        if spec.get("wheelchair_accessible") == "no":
            reasons.append("Proposed shuttle vehicle is not wheelchair accessible")
        elif profile == "step_free_strict" and spec.get("wheelchair_accessible") != "yes":
            reasons.append("Unverified shuttle accessibility in strict step-free mode")

    if mask.is_stop_through_closed(o_sid, service_start_sec) or mask.is_stop_through_closed(h_sid, service_start_sec):
        reasons.append("Pickup or hub stop is fully closed during operating window")

    # Separate legal outbound and return vehicle paths on the OPEN directed graph
    bus_adj = build_bus_adjacency(dataset, mask, service_start_sec, service_end_sec, require_approved_suitability=True)
    out_path = shortest_bus_path(dataset, o_stop["node_id"], h_stop["node_id"], bus_adj)
    ret_path = shortest_bus_path(dataset, h_stop["node_id"], o_stop["node_id"], bus_adj)

    if out_path is None:
        reasons.append("No legal open outbound vehicle path (blocked by closure, one-way, or unsuitable road)")
    if ret_path is None:
        reasons.append("No legal open return vehicle path (one-way restriction or closed link)")

    if reasons:
        return {
            **spec,
            "valid": False,
            "rejection_reasons": reasons,
            "outbound_sec": round(out_path[0], 1) if out_path else None,
            "return_sec": round(ret_path[0], 1) if ret_path else None,
            "outbound_coords": out_path[2] if out_path else [],
            "return_coords": ret_path[2] if ret_path else [],
            "outbound_segments": out_path[1] if out_path else [],
            "return_segments": ret_path[1] if ret_path else [],
            "cycle_sec": None,
            "vehicles_needed": 0,
            "drivers_needed": 0,
            "bus_hours": 0.0,
            "trips": [],
            "capacity": bus_capacity,
        }

    assert out_path is not None and ret_path is not None
    # Allow legacy demo.json wrapper to honor its exact fixture link minutes if present
    out_sec = float(spec.get("fixed_outbound_sec", out_path[0]))
    ret_sec = float(spec.get("fixed_return_sec", ret_path[0]))
    dwell_sec = float(spec.get("dwell_sec", 240))
    turnaround_sec = float(spec.get("turnaround_sec", 240))
    depot_sec = float(spec.get("depot_access_sec", 0))
    headway_sec = int(spec.get("headway_sec", 900))
    cycle_sec = out_sec + ret_sec + dwell_sec + turnaround_sec

    window_sec = max(0, service_end_sec - service_start_sec)
    if cycle_sec > window_sec:
        return {
            **spec,
            "valid": False,
            "rejection_reasons": [f"Operating window ({window_sec/60:.0f} min) shorter than one cycle ({cycle_sec/60:.1f} min)"],
            "cycle_sec": round(cycle_sec, 1),
            "vehicles_needed": 0,
            "drivers_needed": 0,
            "bus_hours": 0.0,
            "trips": [],
            "capacity": bus_capacity,
        }

    vehicles_needed = max(1, math.ceil(cycle_sec / max(60, headway_sec)))
    drivers_needed = vehicles_needed  # 1 driver per concurrent bus
    bus_hours = round((vehicles_needed * (window_sec + depot_sec)) / 3600.0, 2)

    # Generate two-way shuttle departures fitting inside operating window
    trips: list[dict[str, Any]] = []
    dep = service_start_sec
    k = 0
    while dep + cycle_sec <= service_end_sec + 1e-6:
        arr_hub = dep + out_sec
        dep_ret = arr_hub + dwell_sec
        arr_orig = dep_ret + ret_sec
        wa_flag = "1" if spec.get("wheelchair_accessible") == "yes" else ("2" if spec.get("wheelchair_accessible") == "no" else "0")

        trips.append({
            "id": f"SH-{cid}-OUT-{k}",
            "route_id": f"SH-{cid}",
            "route_name": spec["name"],
            "service_id": "SHUTTLE",
            "direction_id": "0",
            "wheelchair_accessible": wa_flag,
            "is_shuttle": True,
            "candidate_id": cid,
            "capacity": bus_capacity,
            "stop_times": [
                {"stop_id": o_sid, "arrival_sec": int(round(dep)), "departure_sec": int(round(dep)), "stop_sequence": 1, "pickup_type": "0", "drop_off_type": "0"},
                {"stop_id": h_sid, "arrival_sec": int(round(arr_hub)), "departure_sec": int(round(arr_hub)), "stop_sequence": 2, "pickup_type": "0", "drop_off_type": "0"},
            ],
            "leg_segments": [out_path[1]],
            "segment_ids": list(out_path[1]),
            "coords": out_path[2],
            "ambiguous_segments": False,
        })
        trips.append({
            "id": f"SH-{cid}-RET-{k}",
            "route_id": f"SH-{cid}",
            "route_name": spec["name"],
            "service_id": "SHUTTLE",
            "direction_id": "1",
            "wheelchair_accessible": wa_flag,
            "is_shuttle": True,
            "candidate_id": cid,
            "capacity": bus_capacity,
            "stop_times": [
                {"stop_id": h_sid, "arrival_sec": int(round(dep_ret)), "departure_sec": int(round(dep_ret)), "stop_sequence": 1, "pickup_type": "0", "drop_off_type": "0"},
                {"stop_id": o_sid, "arrival_sec": int(round(arr_orig)), "departure_sec": int(round(arr_orig)), "stop_sequence": 2, "pickup_type": "0", "drop_off_type": "0"},
            ],
            "leg_segments": [ret_path[1]],
            "segment_ids": list(ret_path[1]),
            "coords": ret_path[2],
            "ambiguous_segments": False,
        })
        dep += headway_sec
        k += 1

    return {
        **spec,
        "valid": True,
        "rejection_reasons": [],
        "outbound_sec": round(out_sec, 1),
        "return_sec": round(ret_sec, 1),
        "cycle_sec": round(cycle_sec, 1),
        "headway_sec": headway_sec,
        "vehicles_needed": vehicles_needed,
        "drivers_needed": drivers_needed,
        "bus_hours": bus_hours,
        "departure_count": k,
        "outbound_coords": out_path[2],
        "return_coords": ret_path[2],
        "outbound_segments": out_path[1],
        "return_segments": ret_path[1],
        "capacity": bus_capacity,
        "trips": trips,
    }


def assign_capacity_loads(
    dataset: Dataset,
    journeys: list[dict[str, Any]],
    extra_trips: list[dict[str, Any]],
    bus_capacity: int,
    use_demand: bool = True,
) -> dict[str, Any]:
    """Greedy deterministic passenger assignment to detect per-leg overloads and stranded demand."""
    if not use_demand or not dataset.demand:
        return {
            "modeled": False,
            "synthetic": False,
            "total_demand": 0,
            "boarded": 0,
            "stranded": 0,
            "overloaded_legs": [],
            "peak_load_by_route": {},
        }

    # Index demand by (origin_id, service_type)
    j_map = {(j["origin_id"], j["service_type"]): j for j in journeys}
    trip_loads: dict[str, int] = {}
    stranded_total = 0
    boarded_total = 0
    total_demand = 0
    overloaded_legs: list[dict[str, Any]] = []
    peak_by_route: dict[str, int] = {}

    for rec in sorted(dataset.demand, key=lambda r: (r.get("departure_bucket_sec", 0), r["origin_id"], r["service_type"])):
        pax = int(rec.get("passengers", 0))
        total_demand += pax
        j = j_map.get((rec["origin_id"], rec["service_type"]))
        if not j or not j["outward_ok"]:
            stranded_total += pax
            continue
        transit_legs = [lg for lg in j["outbound_legs"] if lg["mode"] in ("ride", "shuttle")]
        if not transit_legs:
            # Walk-only journey has no vehicle capacity bottleneck
            boarded_total += pax
            continue
        first_leg = transit_legs[0]
        tid = first_leg.get("trip_id", "unknown")
        rid = first_leg.get("route_id", "unknown")
        cap = bus_capacity
        cur_load = trip_loads.get(tid, 0)
        avail = max(0, cap - cur_load)
        can_board = min(pax, avail)
        left_behind = pax - can_board
        trip_loads[tid] = cur_load + can_board
        boarded_total += can_board
        stranded_total += left_behind
        peak_by_route[rid] = max(peak_by_route.get(rid, 0), trip_loads[tid])
        if left_behind > 0:
            overloaded_legs.append({
                "origin_id": rec["origin_id"],
                "service_type": rec["service_type"],
                "trip_id": tid,
                "route_id": rid,
                "capacity": cap,
                "boarded": can_board,
                "stranded": left_behind,
            })

    return {
        "modeled": True,
        "synthetic": any(d.get("synthetic", False) for d in dataset.demand),
        "note": "Greedy deterministic assignment onto earliest feasible departure (estimate only).",
        "total_demand": total_demand,
        "boarded": boarded_total,
        "stranded": stranded_total,
        "overloaded_legs": overloaded_legs,
        "peak_load_by_route": peak_by_route,
    }


def optimize_plans(
    dataset: Dataset,
    events: list[ScenarioEvent],
    service_date: str,
    departure_sec: int,
    visit_duration_sec: int,
    return_deadline_sec: int,
    max_outbound_sec: int,
    max_walk_sec: int,
    profile: str,
    max_buses: int,
    max_drivers: int,
    max_bus_hours: float,
    operating_hours: float = 4.0,
    candidate_ids: list[str] | None = None,
    weights: dict[str, float] | None = None,
    bus_capacity: int = 20,
    use_demand: bool = True,
    baseline_journeys: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Enumerate 0..6 candidate subsets, reroute full combined timetable, rank top 3 plans honestly."""
    mask = build_network_mask(dataset, events)
    eff_max_buses = max(0, max_buses + mask.fleet_delta)
    eff_max_drivers = max(0, max_drivers + mask.fleet_delta)

    service_start = departure_sec
    service_end = max(return_deadline_sec, int(departure_sec + operating_hours * 3600))

    raw_specs = [
        c for c in dataset.candidates
        if candidate_ids is None or c["id"] in candidate_ids
    ][:MAX_CANDIDATE_OPTIONS]

    evaluated_candidates = [
        evaluate_candidate(dataset, mask, spec, service_start, service_end, bus_capacity, profile)
        for spec in raw_specs
    ]
    valid_cands = [c for c in evaluated_candidates if c["valid"]]
    invalid_cands = [
        {
            "id": c["id"],
            "name": c["name"],
            "origin_stop_id": c["origin_stop_id"],
            "hub_stop_id": c["hub_stop_id"],
            "rejection_reasons": c["rejection_reasons"],
            "road_suitability": c.get("road_suitability", "unknown"),
        }
        for c in evaluated_candidates
        if not c["valid"]
    ]

    # Service category priority weights (default equal = 1.0)
    w_map = {st: float((weights or {}).get(st, 1.0)) for st in dataset.service_types}

    # Evaluate zero-shuttle control first
    disrupted_tt = expand_timetable(dataset, mask, service_date, profile=profile)
    disrupted_journeys = evaluate_all_journeys(
        dataset, mask, disrupted_tt, departure_sec, visit_duration_sec, return_deadline_sec, max_outbound_sec, max_walk_sec, profile
    )

    if baseline_journeys is None:
        base_mask = build_network_mask(dataset, [])
        base_tt = expand_timetable(dataset, base_mask, service_date, profile=profile)
        baseline_journeys = evaluate_all_journeys(
            dataset, base_mask, base_tt, departure_sec, visit_duration_sec, return_deadline_sec, max_outbound_sec, max_walk_sec, profile
        )

    evaluated_subsets: list[dict[str, Any]] = []
    skipped_over_budget = 0
    binding_hits: dict[str, int] = {"buses": 0, "drivers": 0, "bus_hours": 0}

    for r in range(len(valid_cands) + 1):
        for combo in combinations(valid_cands, r):
            buses = sum(c["vehicles_needed"] for c in combo)
            drivers = sum(c["drivers_needed"] for c in combo)
            bh = round(sum(c["bus_hours"] for c in combo), 2)
            over = []
            if buses > eff_max_buses:
                over.append("buses")
                binding_hits["buses"] += 1
            if drivers > eff_max_drivers:
                over.append("drivers")
                binding_hits["drivers"] += 1
            if bh > max_bus_hours + 1e-6:
                over.append("bus_hours")
                binding_hits["bus_hours"] += 1
            if over:
                skipped_over_budget += 1
                continue

            extra_trips = [t for c in combo for t in c["trips"]]
            if not combo:
                journeys = disrupted_journeys
            else:
                tt = expand_timetable(dataset, mask, service_date, extra_trips=extra_trips, profile=profile)
                journeys = evaluate_all_journeys(
                    dataset, mask, tt, departure_sec, visit_duration_sec, return_deadline_sec, max_outbound_sec, max_walk_sec, profile
                )

            metrics = compute_metrics(dataset, journeys, baseline_journeys, disrupted_journeys, added_bus_hours=bh)
            loads = assign_capacity_loads(dataset, journeys, extra_trips, bus_capacity, use_demand=use_demand)

            weighted_served = round(sum(w_map.get(j["service_type"], 1.0) for j in journeys if j["complete_ok"]), 4)
            total_travel_sec = sum(j["total_travel_sec"] for j in journeys if j["complete_ok"] and j["total_travel_sec"] is not None)
            rank_key = (weighted_served, -bh, -buses, -total_travel_sec)

            disrupted_complete = sum(1 for j in disrupted_journeys if j["complete_ok"])
            marginal_gain = metrics["complete_served"] - disrupted_complete
            option_id = "OPT-NONE" if not combo else "OPT-" + "+".join(c["id"] for c in combo)
            evaluated_subsets.append({
                "option_id": option_id,
                "candidate_ids": [c["id"] for c in combo],
                "candidate_names": [c["name"] for c in combo],
                "corridors": [
                    {
                        "id": c["id"],
                        "name": c["name"],
                        "origin_stop_id": c["origin_stop_id"],
                        "hub_stop_id": c["hub_stop_id"],
                        "vehicles_needed": c["vehicles_needed"],
                        "drivers_needed": c["drivers_needed"],
                        "bus_hours": c["bus_hours"],
                        "cycle_sec": c["cycle_sec"],
                        "headway_sec": c["headway_sec"],
                        "departure_count": c["departure_count"],
                        "outbound_coords": c["outbound_coords"],
                        "return_coords": c["return_coords"],
                    }
                    for c in combo
                ],
                "buses_used": buses,
                "drivers_used": drivers,
                "bus_hours": bh,
                "weighted_served": weighted_served,
                "total_travel_sec": round(total_travel_sec, 1),
                "marginal_gain_pairs": marginal_gain,
                "metrics": metrics,
                "capacity_loads": loads,
                "journeys": journeys,
                "rank_key": rank_key,
                "is_control": not combo,
            })

    evaluated_subsets.sort(key=lambda x: x["rank_key"], reverse=True)
    # Keep top 3 distinct options
    top_options = []
    seen_sigs: set[tuple[str, ...]] = set()
    for opt in evaluated_subsets:
        sig = tuple(sorted(opt["candidate_ids"]))
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)
        opt_clean = {k: v for k, v in opt.items() if k != "rank_key"}
        opt_clean["rank"] = len(top_options) + 1
        top_options.append(opt_clean)
        if len(top_options) >= MAX_PLAN_RESULTS:
            break

    # Determine dominant binding constraint
    binding = "none"
    if skipped_over_budget > 0:
        binding = max(binding_hits.items(), key=lambda kv: kv[1])[0]

    # Add explanations to each ranked option
    zero_opt = next((x for x in evaluated_subsets if x["is_control"]), None)
    for opt in top_options:
        rem_gaps = opt["metrics"]["eligible_pairs"] - opt["metrics"]["complete_served"]
        if opt["is_control"]:
            opt["explanation"] = (
                f"Existing transit only (0 shuttles): {opt['metrics']['complete_served']}/{opt['metrics']['eligible_pairs']} complete journeys. "
                "No additional resources spent."
            )
        else:
            opt["explanation"] = (
                f"Adds {len(opt['candidate_ids'])} shuttle(s) ({opt['buses_used']} bus(es), {opt['bus_hours']} bus-hours) "
                f"for {opt['marginal_gain_pairs']:+d} complete journeys vs disrupted "
                f"({opt['metrics']['comparison'].get('gain_pp_vs_disrupted', 0):+.1f} pp); "
                f"{rem_gaps} eligible pair(s) remain incomplete."
            )
        if opt["capacity_loads"]["modeled"] and opt["capacity_loads"]["stranded"] > 0:
            opt["explanation"] += f" Estimated {opt['capacity_loads']['stranded']} stranded rider(s) due to capacity cap {bus_capacity}."
        opt["zero_shuttle_complete_served"] = zero_opt["metrics"]["complete_served"] if zero_opt else 0

    return {
        "weights": w_map,
        "resource_limits": {
            "max_buses": eff_max_buses,
            "max_drivers": eff_max_drivers,
            "max_bus_hours": max_bus_hours,
            "operating_hours": operating_hours,
            "bus_capacity": bus_capacity,
            "fleet_delta_applied": mask.fleet_delta,
        },
        "binding_constraint": binding,
        "evaluated_subset_count": len(evaluated_subsets),
        "skipped_over_budget_count": skipped_over_budget,
        "candidates": [
            {k: v for k, v in c.items() if k != "trips"}
            for c in evaluated_candidates
        ],
        "invalid_candidates": invalid_cands,
        "options": top_options,
        "solver_status": "EXACT_ENUMERATION",
        "optimality_note": "Exact over the shortlisted operator-approved candidates only; not a citywide global optimum.",
    }


def stress_test_plan(
    dataset: Dataset,
    base_events: list[ScenarioEvent],
    plan_option: dict[str, Any],
    service_date: str,
    departure_sec: int,
    visit_duration_sec: int,
    return_deadline_sec: int,
    max_outbound_sec: int,
    max_walk_sec: int,
    profile: str,
    bus_capacity: int,
    operating_hours: float,
    extra_scenarios: list[StressScenarioSpec] | None = None,
    include_default_suite: bool = True,
) -> dict[str, Any]:
    """Clone an approved/proposed plan and apply secondary failures without adding any new resources."""
    orig_complete_pct = plan_option["metrics"]["complete_pct"]
    orig_complete_served = plan_option["metrics"]["complete_served"]
    eligible = plan_option["metrics"]["eligible_pairs"]
    selected_cids = list(plan_option.get("candidate_ids", []))
    service_start = departure_sec
    service_end = max(return_deadline_sec, int(departure_sec + operating_hours * 3600))

    suite: list[StressScenarioSpec] = list(extra_scenarios or [])
    if include_default_suite:
        # 1) Secondary bridge closure (pick first bridge not already closed)
        base_mask = build_network_mask(dataset, base_events)
        open_bridges = [bid for bid in dataset.bridges if bid not in base_mask.closed_bridges]
        if open_bridges:
            bid = open_bridges[0]
            suite.append(StressScenarioSpec(
                name=f"Secondary bridge failure ({dataset.bridges[bid]['name']})",
                events=[ScenarioEvent(kind="bridge_close", target=bid, modes=["walk", "bus"])],
            ))
        # 2) Expanded flood if preset exists
        if dataset.flood_presets:
            fp = dataset.flood_presets[0]
            suite.append(StressScenarioSpec(
                name=f"Expanded flood (+120m buffer on {fp['name']})",
                events=[ScenarioEvent(kind="flood_polygon", polygon=fp["polygon"], severity_buffer_m=120.0, assumed_closure=True)],
            ))
        # 3) Lose 1 bus from the approved fleet (removes one specific assignment honestly)
        if selected_cids:
            suite.append(StressScenarioSpec(
                name="Lose 1 available bus (remove one shuttle assignment)",
                events=[ScenarioEvent(kind="fleet_override", fleet_delta=-1, removed_vehicle_label=selected_cids[-1])],
            ))

    results: list[dict[str, Any]] = []
    for spec in suite:
        combined_events = [*base_events, *spec.events]
        stress_mask = build_network_mask(dataset, combined_events)

        # Keep only approved shuttles whose paths remain legally open AND within remaining fleet
        active_cids = list(selected_cids)
        removed_assignments: list[str] = []
        if stress_mask.fleet_delta < 0:
            drop_n = min(len(active_cids), abs(stress_mask.fleet_delta))
            for _ in range(drop_n):
                removed_assignments.append(active_cids.pop())

        extra_trips: list[dict[str, Any]] = []
        invalidated_by_failure: list[dict[str, Any]] = []
        for cid in active_cids:
            c_spec = dataset.candidates_by_id.get(cid)
            if not c_spec:
                continue
            ev_c = evaluate_candidate(dataset, stress_mask, c_spec, service_start, service_end, bus_capacity, profile)
            if ev_c["valid"]:
                extra_trips.extend(ev_c["trips"])
            else:
                invalidated_by_failure.append({"id": cid, "name": c_spec["name"], "reasons": ev_c["rejection_reasons"]})

        tt = expand_timetable(dataset, stress_mask, service_date, extra_trips=extra_trips, profile=profile)
        journeys = evaluate_all_journeys(
            dataset, stress_mask, tt, departure_sec, visit_duration_sec, return_deadline_sec, max_outbound_sec, max_walk_sec, profile
        )
        m = compute_metrics(dataset, journeys)
        loss_pp = round(m["complete_pct"] - orig_complete_pct, 1)
        results.append({
            "scenario_name": spec.name,
            "events": [e.model_dump() for e in spec.events],
            "complete_served": m["complete_served"],
            "eligible_pairs": eligible,
            "complete_pct": m["complete_pct"],
            "delta_pp_vs_plan": loss_pp,
            "lost_pairs_vs_plan": orig_complete_served - m["complete_served"],
            "isolated_zone_count": m["isolated_zone_count"],
            "removed_bus_assignments": removed_assignments,
            "invalidated_shuttles": invalidated_by_failure,
        })

    if results:
        worst = min(results, key=lambda r: (r["complete_pct"], r["complete_served"]))
        lowest_pct = worst["complete_pct"]
        largest_loss_pp = round(orig_complete_pct - lowest_pct, 1)
        worst_name = worst["scenario_name"]
    else:
        lowest_pct = orig_complete_pct
        largest_loss_pp = 0.0
        worst_name = "None tested"

    return {
        "isolated_branch": True,
        "approved_plan_unchanged": True,
        "tested_option_id": plan_option["option_id"],
        "pre_stress_complete_pct": orig_complete_pct,
        "lowest_post_failure_pct": lowest_pct,
        "largest_loss_pp": largest_loss_pp,
        "worst_case_scenario": worst_name,
        "scenarios": results,
    }
