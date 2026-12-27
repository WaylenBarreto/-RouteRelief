"""Legal walk/vehicle routing, timetable expansion, and out-and-return journeys (M3)."""
from __future__ import annotations

import heapq
import math
from bisect import bisect_left
from dataclasses import dataclass, field
from typing import Any

from backend.config import DEFAULT_NIGHT_UNLIT_PENALTY, DEFAULT_TRANSFER_BUFFER_SEC
from backend.dataset import Dataset
from backend.events import NetworkMask


@dataclass
class WalkReach:
    elapsed_sec: float
    weighted_cost: float
    unlit_m: float
    unknown_step_free: bool
    path_segs: list[str]
    coords: list[list[float]]


@dataclass
class ActiveTimetable:
    """Expanded active transit + shuttle events for a single scenario mask."""

    active_trips: list[dict[str, Any]]
    suspended_trips: list[dict[str, Any]]
    departures_by_stop: dict[str, list[dict[str, Any]]]
    departure_times_by_stop: dict[str, list[int]]
    transfers_map: dict[tuple[str, str], tuple[str, int]]
    service_date: str
    active_service_ids: set[str]


def _seg_allowed_for_profile(seg: dict[str, Any], profile: str) -> tuple[bool, bool, str | None]:
    """Return (allowed, is_unknown_step_free, block_reason)."""
    sf = seg.get("step_free", "unknown")
    if profile == "step_free":
        if sf == "no":
            return False, False, "inaccessible_barrier"
        return True, sf == "unknown", None
    if profile == "step_free_strict":
        if sf == "no":
            return False, False, "inaccessible_barrier"
        if sf == "unknown":
            return False, True, "inaccessible_unknown"
        return True, False, None
    return True, sf == "unknown", None


def _stop_allowed_for_profile(stop: dict[str, Any], profile: str) -> tuple[bool, str | None]:
    wb = stop.get("wheelchair_boarding", "0")
    if profile == "step_free":
        if wb == "2":
            return False, "inaccessible_barrier"
    elif profile == "step_free_strict":
        if wb == "2":
            return False, "inaccessible_barrier"
        if wb != "1":
            return False, "inaccessible_unknown"
    return True, None


def _trip_allowed_for_profile(trip: dict[str, Any], profile: str) -> tuple[bool, str | None]:
    wa = trip.get("wheelchair_accessible", "0")
    if profile == "step_free":
        if wa == "2":
            return False, "inaccessible_barrier"
    elif profile == "step_free_strict":
        if wa == "2":
            return False, "inaccessible_barrier"
        if wa != "1":
            return False, "inaccessible_unknown"
    return True, None


def build_walk_adjacency(
    dataset: Dataset,
    mask: NetworkMask,
    t_start: int,
    t_end: int,
    profile: str = "standard",
) -> tuple[dict[str, list[tuple[str, dict[str, Any], float, float, bool]]], bool]:
    """Build legal open walking graph adjacency for a time window and profile."""
    adj: dict[str, list[tuple[str, dict[str, Any], float, float, bool]]] = {}
    saw_barrier = False
    for seg in dataset.segments:
        if not seg.get("walk_allowed", False):
            continue
        if mask.is_walk_closed(seg["id"], t_start, t_end):
            continue
        ok, is_unk, reason = _seg_allowed_for_profile(seg, profile)
        if not ok:
            if reason in ("inaccessible_barrier", "inaccessible_unknown"):
                saw_barrier = True
            continue
        elapsed = float(seg["walk_sec"])
        weight = elapsed
        lit = seg.get("lit", "unknown")
        if profile == "night_lit" and lit != "yes":
            weight = elapsed * DEFAULT_NIGHT_UNLIT_PENALTY
        unlit_m = float(seg["length_m"]) if lit != "yes" else 0.0
        adj.setdefault(seg["u"], []).append((seg["v"], seg, elapsed, unlit_m, is_unk))
    return adj, saw_barrier


def walk_dijkstra(
    dataset: Dataset,
    start_node: str,
    adj: dict[str, list[tuple[str, dict[str, Any], float, float, bool]]],
    max_walk_sec: float,
    profile: str = "standard",
) -> dict[str, WalkReach]:
    """Bounded walking Dijkstra. Uses weighted cost in night_lit mode while keeping exact elapsed seconds."""
    pq: list[tuple[float, float, str]] = [(0.0, 0.0, start_node)]
    best: dict[str, WalkReach] = {
        start_node: WalkReach(
            elapsed_sec=0.0,
            weighted_cost=0.0,
            unlit_m=0.0,
            unknown_step_free=False,
            path_segs=[],
            coords=[[dataset.nodes[start_node]["lon"], dataset.nodes[start_node]["lat"]]],
        )
    }
    while pq:
        wcost, elapsed, u = heapq.heappop(pq)
        cur = best[u]
        if wcost > cur.weighted_cost + 1e-9:
            continue
        for v, seg, seg_sec, unlit_m, is_unk in adj.get(u, []):
            new_elapsed = elapsed + seg_sec
            if new_elapsed > max_walk_sec:
                continue
            step_w = seg_sec * DEFAULT_NIGHT_UNLIT_PENALTY if (profile == "night_lit" and seg.get("lit", "unknown") != "yes") else seg_sec
            new_w = wcost + step_w
            prev = best.get(v)
            if prev is None or new_w < prev.weighted_cost - 1e-9 or (abs(new_w - prev.weighted_cost) <= 1e-9 and new_elapsed < prev.elapsed_sec):
                new_coords = list(cur.coords)
                for c in seg["coords"][1:]:
                    if new_coords[-1] != c:
                        new_coords.append(c)
                best[v] = WalkReach(
                    elapsed_sec=new_elapsed,
                    weighted_cost=new_w,
                    unlit_m=cur.unlit_m + unlit_m,
                    unknown_step_free=cur.unknown_step_free or is_unk,
                    path_segs=[*cur.path_segs, seg["id"]],
                    coords=new_coords,
                )
                heapq.heappush(pq, (new_w, new_elapsed, v))
    return best


def build_bus_adjacency(
    dataset: Dataset,
    mask: NetworkMask,
    t_start: int = 0,
    t_end: int = 172800,
    require_approved_suitability: bool = False,
) -> dict[str, list[tuple[str, dict[str, Any]]]]:
    """Build legal open directed vehicle graph adjacency."""
    adj: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for seg in dataset.segments:
        if not seg.get("bus_allowed", False):
            continue
        if mask.is_bus_closed(seg["id"], t_start, t_end):
            continue
        if require_approved_suitability and seg.get("road_suitability") == "unsuitable":
            continue
        adj.setdefault(seg["u"], []).append((seg["v"], seg))
    return adj


def shortest_bus_path(
    dataset: Dataset,
    u_node: str,
    v_node: str,
    adj: dict[str, list[tuple[str, dict[str, Any]]]],
) -> tuple[float, list[str], list[list[float]]] | None:
    """Shortest legal directed vehicle path between two nodes."""
    if u_node == v_node:
        n = dataset.nodes[u_node]
        return 0.0, [], [[n["lon"], n["lat"]]]
    dist: dict[str, float] = {u_node: 0.0}
    prev: dict[str, tuple[str, dict[str, Any]]] = {}
    pq: list[tuple[float, str]] = [(0.0, u_node)]
    while pq:
        d, cur = heapq.heappop(pq)
        if d > dist.get(cur, float("inf")) + 1e-9:
            continue
        if cur == v_node:
            break
        for nxt, seg in adj.get(cur, []):
            nd = d + float(seg["bus_sec"])
            if nd < dist.get(nxt, float("inf")) - 1e-9:
                dist[nxt] = nd
                prev[nxt] = (cur, seg)
                heapq.heappush(pq, (nd, nxt))
    if v_node not in prev:
        return None
    segs: list[str] = []
    seg_objs: list[dict[str, Any]] = []
    cur = v_node
    while cur != u_node:
        p, seg = prev[cur]
        segs.append(seg["id"])
        seg_objs.append(seg)
        cur = p
    segs.reverse()
    seg_objs.reverse()
    coords: list[list[float]] = []
    for seg in seg_objs:
        for c in seg["coords"]:
            if not coords or coords[-1] != c:
                coords.append(c)
    return dist[v_node], segs, coords


def expand_timetable(
    dataset: Dataset,
    mask: NetworkMask,
    service_date: str,
    extra_trips: list[dict[str, Any]] | None = None,
    profile: str = "standard",
) -> ActiveTimetable:
    """Expand GTFS trips (+ optional shuttle trips) for service_date under mask and profile."""
    active_sids = dataset.active_service_ids(service_date)
    all_trips = list(dataset.trips) + list(extra_trips or [])
    active_trips: list[dict[str, Any]] = []
    suspended_trips: list[dict[str, Any]] = []
    departures_by_stop: dict[str, list[dict[str, Any]]] = {}

    for trip in all_trips:
        is_shuttle = bool(trip.get("is_shuttle", False))
        if not is_shuttle and trip["service_id"] not in active_sids:
            continue
        suspended, reason = mask.is_trip_suspended(trip)
        if suspended:
            suspended_trips.append({"trip_id": trip["id"], "route_id": trip["route_id"], "reason": reason})
            continue
        ok, prof_reason = _trip_allowed_for_profile(trip, profile)
        if not ok:
            suspended_trips.append({"trip_id": trip["id"], "route_id": trip["route_id"], "reason": prof_reason})
            continue
        active_trips.append(trip)
        sts = trip["stop_times"]
        for i in range(len(sts) - 1):
            st = sts[i]
            sid = st["stop_id"]
            if st.get("pickup_type", "0") == "1":
                continue
            stop_obj = dataset.stops.get(sid)
            if stop_obj is None:
                continue
            s_ok, _ = _stop_allowed_for_profile(stop_obj, profile)
            if not s_ok:
                continue
            if mask.is_stop_boarding_closed(sid, st["departure_sec"]):
                continue
            departures_by_stop.setdefault(sid, []).append({
                "trip": trip,
                "board_idx": i,
                "dep_sec": st["departure_sec"],
            })

    departure_times_by_stop: dict[str, list[int]] = {}
    for sid in departures_by_stop:
        departures_by_stop[sid].sort(key=lambda d: d["dep_sec"])
        departure_times_by_stop[sid] = [d["dep_sec"] for d in departures_by_stop[sid]]

    transfers_map: dict[tuple[str, str], tuple[str, int]] = {}
    for tr in dataset.transfers:
        tt = tr.get("transfer_type", "0")
        mt = tr.get("min_transfer_time")
        transfers_map[(tr["from_stop_id"], tr["to_stop_id"])] = (
            tt,
            int(mt) if mt is not None else DEFAULT_TRANSFER_BUFFER_SEC,
        )

    return ActiveTimetable(
        active_trips=active_trips,
        suspended_trips=suspended_trips,
        departures_by_stop=departures_by_stop,
        departure_times_by_stop=departure_times_by_stop,
        transfers_map=transfers_map,
        service_date=service_date,
        active_service_ids=active_sids,
    )


def _trip_leg_coords(dataset: Dataset, trip: dict[str, Any], i0: int, i1: int) -> list[list[float]]:
    if trip.get("coords") and i0 == 0 and i1 == len(trip["stop_times"]) - 1:
        return list(trip["coords"])
    coords: list[list[float]] = []
    leg_segs = trip.get("leg_segments", [])
    for k in range(i0, i1):
        segs = leg_segs[k] if k < len(leg_segs) else []
        if segs:
            for sid in segs:
                seg = dataset.segments_by_id.get(sid)
                if not seg:
                    continue
                for c in seg["coords"]:
                    if not coords or coords[-1] != c:
                        coords.append(c)
        else:
            s_a = dataset.stops[trip["stop_times"][k]["stop_id"]]
            s_b = dataset.stops[trip["stop_times"][k + 1]["stop_id"]]
            pa = [s_a["lon"], s_a["lat"]]
            pb = [s_b["lon"], s_b["lat"]]
            if not coords or coords[-1] != pa:
                coords.append(pa)
            coords.append(pb)
    return coords


def route_one_way(
    dataset: Dataset,
    mask: NetworkMask,
    timetable: ActiveTimetable,
    start_node: str,
    target_nodes: dict[str, Any],
    start_sec: int,
    deadline_sec: int,
    max_walk_sec: int,
    profile: str = "standard",
    transfer_buffer_sec: int = DEFAULT_TRANSFER_BUFFER_SEC,
    max_transfers: int = 2,
    walk_adj_cache: dict[str, list[tuple[str, dict[str, Any], float, float, bool]]] | None = None,
    walk_node_cache: dict[str, dict[str, WalkReach]] | None = None,
) -> tuple[dict[str, Any] | None, str]:
    """Time-dependent Dijkstra from start_node at start_sec to the earliest arrival at any target_node.

    Returns (best_result_or_None, failure_reason_code).
    """
    if start_node in target_nodes:
        n = dataset.nodes[start_node]
        return {
            "target_node": start_node,
            "arrival_sec": float(start_sec),
            "elapsed_sec": 0.0,
            "walk_sec": 0.0,
            "ride_sec": 0.0,
            "wait_sec": 0.0,
            "transfers": 0,
            "unlit_walk_m": 0.0,
            "unknown_step_free": False,
            "legs": [],
            "coords": [[n["lon"], n["lat"]]],
        }, "ok"

    if walk_adj_cache is None:
        walk_adj, saw_barrier = build_walk_adjacency(dataset, mask, start_sec, deadline_sec, profile)
    else:
        walk_adj, saw_barrier = walk_adj_cache, False

    walk_cache_from_stop: dict[str, dict[str, WalkReach]] = walk_node_cache if walk_node_cache is not None else {}
    if start_node in walk_cache_from_stop:
        walk_from_start = walk_cache_from_stop[start_node]
    else:
        walk_from_start = walk_dijkstra(dataset, start_node, walk_adj, max_walk_sec, profile)
        walk_cache_from_stop[start_node] = walk_from_start
    # Index stops by node
    stops_at_node: dict[str, list[str]] = {}
    for sid, stop in dataset.stops.items():
        stops_at_node.setdefault(stop["node_id"], []).append(sid)

    # Reverse walk lookup: precompute walking reach from each target node? No, small district -> walk from start + after alighting
    # Use a label-setting Dijkstra over (arrival_time, transfers, stop_id)
    best_walk_direct: dict[str, Any] | None = None
    for tnode in target_nodes:
        wr = walk_from_start.get(tnode)
        if wr is not None:
            arr = start_sec + wr.elapsed_sec
            if arr <= deadline_sec:
                cand = {
                    "target_node": tnode,
                    "arrival_sec": arr,
                    "elapsed_sec": wr.elapsed_sec,
                    "walk_sec": wr.elapsed_sec,
                    "ride_sec": 0.0,
                    "wait_sec": 0.0,
                    "transfers": 0,
                    "unlit_walk_m": wr.unlit_m,
                    "unknown_step_free": wr.unknown_step_free,
                    "legs": [
                        {
                            "mode": "walk",
                            "from_id": start_node,
                            "to_id": tnode,
                            "from_label": dataset.nodes[start_node]["name"],
                            "to_label": dataset.nodes[tnode]["name"],
                            "start_sec": float(start_sec),
                            "end_sec": arr,
                            "duration_sec": wr.elapsed_sec,
                            "unlit_m": round(wr.unlit_m, 1),
                            "coords": wr.coords,
                        }
                    ],
                    "coords": wr.coords,
                }
                if best_walk_direct is None or cand["arrival_sec"] < best_walk_direct["arrival_sec"]:
                    best_walk_direct = cand

    # Priority queue items: (arrival_sec, weighted_tie, transfers, stop_id, legs_tuple_idx, unlit_m, unk_sf, walk_s, ride_s, wait_s, last_trip_id, last_stop_id)
    # Track predecessors for memory efficiency
    states: list[tuple[int | None, dict[str, Any]]] = []
    # Keep best arrival per stop_id (with <= transfers)
    best_stop_arr: dict[str, float] = {}
    pq: list[tuple[float, float, int, str, int, float, bool, float, float, float, str | None]] = []

    saw_any_stop = False
    saw_late_departure = False
    saw_trip_on_time = False

    # Seed reachable boarding stops from initial walk
    for node_id, wr in walk_from_start.items():
        for sid in stops_at_node.get(node_id, []):
            stop_obj = dataset.stops[sid]
            s_ok, _ = _stop_allowed_for_profile(stop_obj, profile)
            if not s_ok:
                saw_barrier = True
                continue
            saw_any_stop = True
            ready_t = start_sec + wr.elapsed_sec
            if ready_t > deadline_sec:
                continue
            if mask.is_stop_boarding_closed(sid, int(round(ready_t))):
                continue
            idx = len(states)
            leg_info = (
                {
                    "mode": "walk",
                    "from_id": start_node,
                    "to_id": sid,
                    "from_label": dataset.nodes[start_node]["name"],
                    "to_label": stop_obj["name"],
                    "start_sec": float(start_sec),
                    "end_sec": ready_t,
                    "duration_sec": wr.elapsed_sec,
                    "unlit_m": round(wr.unlit_m, 1),
                    "coords": wr.coords,
                }
                if wr.elapsed_sec > 0.01
                else None
            )
            states.append((None, leg_info or {"mode": "noop"}))
            best_stop_arr[sid] = ready_t
            pen = wr.weighted_cost - wr.elapsed_sec if profile == "night_lit" else 0.0
            heapq.heappush(pq, (ready_t, ready_t + pen, 0, sid, idx, wr.unlit_m, wr.unknown_step_free, wr.elapsed_sec, 0.0, 0.0, None))

    best_result = best_walk_direct

    def _reconstruct(state_idx: int) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        cur: int | None = state_idx
        while cur is not None:
            parent, leg = states[cur]
            if leg.get("mode") != "noop":
                out.append(leg)
            cur = parent
        out.reverse()
        return out

    while pq:
        arr_t, tie_t, xfers, sid, st_idx, unlit_m, unk_sf, walk_s, ride_s, wait_s, last_trip = heapq.heappop(pq)
        if best_result is not None and arr_t >= best_result["arrival_sec"] - 1e-9:
            break
        if arr_t > best_stop_arr.get(sid, float("inf")) + 1e-9:
            continue
        if xfers > max_transfers:
            continue

        # Check walking from this stop directly to any target node
        snode = dataset.stops[sid]["node_id"]
        if snode not in walk_cache_from_stop:
            walk_cache_from_stop[snode] = walk_dijkstra(dataset, snode, walk_adj, max_walk_sec, profile)
        wmap = walk_cache_from_stop[snode]
        for tnode in target_nodes:
            wr = wmap.get(tnode)
            if wr is not None:
                final_arr = arr_t + wr.elapsed_sec
                if final_arr <= deadline_sec and (best_result is None or final_arr < best_result["arrival_sec"]):
                    legs = _reconstruct(st_idx)
                    if wr.elapsed_sec > 0.01:
                        legs.append({
                            "mode": "walk",
                            "from_id": sid,
                            "to_id": tnode,
                            "from_label": dataset.stops[sid]["name"],
                            "to_label": dataset.nodes[tnode]["name"],
                            "start_sec": arr_t,
                            "end_sec": final_arr,
                            "duration_sec": wr.elapsed_sec,
                            "unlit_m": round(wr.unlit_m, 1),
                            "coords": wr.coords,
                        })
                    all_coords: list[list[float]] = []
                    for lg in legs:
                        for c in lg.get("coords", []):
                            if not all_coords or all_coords[-1] != c:
                                all_coords.append(c)
                    best_result = {
                        "target_node": tnode,
                        "arrival_sec": final_arr,
                        "elapsed_sec": final_arr - start_sec,
                        "walk_sec": walk_s + wr.elapsed_sec,
                        "ride_sec": ride_s,
                        "wait_sec": wait_s,
                        "transfers": max(0, xfers - 1) if last_trip is not None else 0,
                        "unlit_walk_m": unlit_m + wr.unlit_m,
                        "unknown_step_free": unk_sf or wr.unknown_step_free,
                        "legs": legs,
                        "coords": all_coords,
                    }

        # Explore departures from this stop
        deps = timetable.departures_by_stop.get(sid, [])
        if not deps:
            continue
        min_board_t = arr_t if last_trip is None else (arr_t + transfer_buffer_sec)
        dep_times = timetable.departure_times_by_stop.get(sid, [])
        start_i = bisect_left(dep_times, min_board_t)
        seen_routes_here: set[str] = set()
        for d_i in range(start_i, len(deps)):
            dep = deps[d_i]
            dep_sec = float(dep["dep_sec"])
            if dep_sec > deadline_sec:
                saw_late_departure = True
                break
            saw_trip_on_time = True
            trip = dep["trip"]
            # Only take the earliest feasible departure per route at this stop (massive speedup, preserves optimal FIFO arrival!)
            rkey = f"{trip['route_id']}:{trip.get('direction_id', '0')}"
            if rkey in seen_routes_here:
                continue
            seen_routes_here.add(rkey)
            b_idx = dep["board_idx"]
            if mask.is_stop_boarding_closed(sid, int(dep_sec)):
                continue
            sts = trip["stop_times"]
            wait_here = dep_sec - arr_t
            next_xfers = xfers + (1 if last_trip is not None and trip["id"] != last_trip else (0 if last_trip is not None else 1))
            if next_xfers > max_transfers + 1:
                continue

            # Allow alighting at any downstream stop on this trip (skip_boarding stops still permit through-riding!)
            for a_idx in range(b_idx + 1, len(sts)):
                alight_st = sts[a_idx]
                if alight_st.get("drop_off_type", "0") == "1":
                    continue
                asid = alight_st["stop_id"]
                astop = dataset.stops.get(asid)
                if astop is None:
                    continue
                a_ok, _ = _stop_allowed_for_profile(astop, profile)
                if not a_ok:
                    continue
                a_arr = float(alight_st["arrival_sec"])
                if a_arr > deadline_sec:
                    break
                if mask.is_stop_boarding_closed(asid, int(round(a_arr))):
                    # Cannot alight here — keep riding through to subsequent stops!
                    continue
                if a_arr < best_stop_arr.get(asid, float("inf")) - 1e-9:
                    parent_idx = st_idx
                    if wait_here > 0.5:
                        w_leg = {
                            "mode": "transfer" if last_trip is not None else "wait",
                            "from_id": sid,
                            "to_id": sid,
                            "from_label": dataset.stops[sid]["name"],
                            "to_label": dataset.stops[sid]["name"],
                            "start_sec": arr_t,
                            "end_sec": dep_sec,
                            "duration_sec": wait_here,
                            "coords": [[dataset.stops[sid]["lon"], dataset.stops[sid]["lat"]]],
                        }
                        w_idx = len(states)
                        states.append((parent_idx, w_leg))
                        parent_idx = w_idx

                    ride_here = a_arr - dep_sec
                    r_leg = {
                        "mode": "shuttle" if trip.get("is_shuttle") else "ride",
                        "route_id": trip["route_id"],
                        "route_name": trip.get("route_name") or dataset.routes.get(trip["route_id"], {}).get("short_name", trip["route_id"]),
                        "trip_id": trip["id"],
                        "from_id": sid,
                        "to_id": asid,
                        "from_label": dataset.stops[sid]["name"],
                        "to_label": astop["name"],
                        "start_sec": dep_sec,
                        "end_sec": a_arr,
                        "duration_sec": ride_here,
                        "is_shuttle": bool(trip.get("is_shuttle", False)),
                        "is_estimated_frequency": bool(trip.get("is_estimated_frequency", False)),
                        "coords": _trip_leg_coords(dataset, trip, b_idx, a_idx),
                    }
                    r_idx = len(states)
                    states.append((parent_idx, r_leg))
                    best_stop_arr[asid] = a_arr
                    pen = tie_t - arr_t
                    heapq.heappush(
                        pq,
                        (a_arr, a_arr + pen, next_xfers, asid, r_idx, unlit_m, unk_sf, walk_s, ride_s + ride_here, wait_s + wait_here, trip["id"]),
                    )

            # Check explicit transfers.txt out of this stop (handled via next iteration wait/walk)
            # Only consider the earliest feasible departures per trip/stop efficiently
            break_after = dep_sec - min_board_t > 1800
            if break_after and best_result is not None:
                break

        # Also allow walking from this stop to nearby transfer stops (respecting forbidden transfers)
        if xfers <= max_transfers:
            for (fs, ts), (ttype, min_t) in timetable.transfers_map.items():
                if fs != sid or ttype == "3":
                    continue
                t_stop = dataset.stops.get(ts)
                if not t_stop:
                    continue
                if not _stop_allowed_for_profile(t_stop, profile)[0]:
                    continue
                # Walk distance check via walk_cache
                wr_tr = wmap.get(t_stop["node_id"])
                if wr_tr is None:
                    continue
                t_arr = arr_t + max(wr_tr.elapsed_sec, float(min_t))
                if t_arr <= deadline_sec and t_arr < best_stop_arr.get(ts, float("inf")) - 1e-9:
                    t_leg = {
                        "mode": "walk",
                        "from_id": sid,
                        "to_id": ts,
                        "from_label": dataset.stops[sid]["name"],
                        "to_label": t_stop["name"],
                        "start_sec": arr_t,
                        "end_sec": t_arr,
                        "duration_sec": t_arr - arr_t,
                        "unlit_m": round(wr_tr.unlit_m, 1),
                        "coords": wr_tr.coords,
                    }
                    tr_idx = len(states)
                    states.append((st_idx, t_leg))
                    best_stop_arr[ts] = t_arr
                    heapq.heappush(pq, (t_arr, t_arr, xfers, ts, tr_idx, unlit_m + wr_tr.unlit_m, unk_sf or wr_tr.unknown_step_free, walk_s + wr_tr.elapsed_sec, ride_s, wait_s, last_trip))

    if best_result is not None:
        return best_result, "ok"

    # Determine specific failure reason
    if not saw_any_stop:
        if saw_barrier:
            return None, "inaccessible_barrier" if profile == "step_free" else "inaccessible_unknown"
        return None, "no_walk_access"
    if not timetable.active_trips:
        return None, "all_routes_suspended" if timetable.suspended_trips else "no_service_on_date"
    if saw_late_departure and not saw_trip_on_time:
        return None, "missed_departure"
    if saw_barrier and profile in ("step_free", "step_free_strict"):
        return None, "inaccessible_barrier" if profile == "step_free" else "inaccessible_unknown"
    return None, "exceeds_time_budget"


def route_out_and_return(
    dataset: Dataset,
    mask: NetworkMask,
    timetable: ActiveTimetable,
    origin_id: str,
    service_type: str,
    departure_sec: int,
    visit_duration_sec: int,
    return_deadline_sec: int,
    max_outbound_sec: int,
    max_walk_sec: int,
    profile: str = "standard",
    walk_adj_cache: dict[str, list[tuple[str, dict[str, Any], float, float, bool]]] | None = None,
    walk_node_cache: dict[str, dict[str, WalkReach]] | None = None,
) -> dict[str, Any]:
    """Compute outward + visit + SAME-facility return journey, testing alternate facilities if the first fails."""
    origin = dataset.origins_by_id[origin_id]
    facs = dataset.facilities_by_type.get(service_type, [])
    base = {
        "origin_id": origin_id,
        "origin_name": origin["name"],
        "service_type": service_type,
        "departure_sec": departure_sec,
        "visit_duration_sec": visit_duration_sec,
        "return_deadline_sec": return_deadline_sec,
        "profile": profile,
        "physically_reachable": False,
        "outward_ok": False,
        "complete_ok": False,
        "within_threshold": False,
        "facility_id": None,
        "facility_name": None,
        "outbound_sec": None,
        "return_sec": None,
        "total_travel_sec": None,
        "total_roundtrip_sec": None,
        "outbound_legs": [],
        "return_legs": [],
        "unlit_walk_m": 0.0,
        "unknown_step_free": False,
        "failure_reason": "missing_facility",
    }
    if not facs:
        return base

    if profile == "step_free" and origin.get("step_free") == "no":
        return {**base, "failure_reason": "inaccessible_barrier"}
    if profile == "step_free_strict" and origin.get("step_free") != "yes":
        return {
            **base,
            "failure_reason": "inaccessible_unknown" if origin.get("step_free") == "unknown" else "inaccessible_barrier",
        }

    best_complete: dict[str, Any] | None = None
    best_outward_only: dict[str, Any] | None = None
    last_reason = "no_walk_access"

    for fac in facs:
        if profile == "step_free" and fac.get("step_free") == "no":
            last_reason = "inaccessible_barrier"
            continue
        if profile == "step_free_strict" and fac.get("step_free") != "yes":
            last_reason = "inaccessible_unknown" if fac.get("step_free") == "unknown" else "inaccessible_barrier"
            continue

        out_deadline = min(return_deadline_sec, departure_sec + max_outbound_sec)
        if fac.get("closing_sec") is not None:
            out_deadline = min(out_deadline, int(fac["closing_sec"]))

        out_res, out_reason = route_one_way(
            dataset,
            mask,
            timetable,
            origin["node_id"],
            {fac["node_id"]: fac},
            departure_sec,
            return_deadline_sec,
            max_walk_sec,
            profile=profile,
            walk_adj_cache=walk_adj_cache,
            walk_node_cache=walk_node_cache,
        )
        if out_res is None:
            last_reason = out_reason
            continue

        within_out_thresh = out_res["arrival_sec"] <= out_deadline
        ret_start = int(math.ceil(out_res["arrival_sec"] + visit_duration_sec))
        ret_res, ret_reason = None, "return_past_deadline"
        if fac.get("closing_sec") is not None and ret_start > int(fac["closing_sec"]):
            ret_reason = "facility_closed_before_return"
        elif ret_start <= return_deadline_sec:
            ret_res, ret_reason = route_one_way(
                dataset,
                mask,
                timetable,
                fac["node_id"],
                {origin["node_id"]: origin},
                ret_start,
                return_deadline_sec,
                max_walk_sec,
                profile=profile,
                walk_adj_cache=walk_adj_cache,
                walk_node_cache=walk_node_cache,
            )

        rec = {
            **base,
            "physically_reachable": True,
            "outward_ok": True,
            "within_threshold": within_out_thresh,
            "facility_id": fac["id"],
            "facility_name": fac["name"],
            "outbound_sec": round(out_res["elapsed_sec"], 1),
            "outbound_arrival_sec": round(out_res["arrival_sec"], 1),
            "outbound_legs": out_res["legs"],
            "unlit_walk_m": round(out_res["unlit_walk_m"], 1),
            "unknown_step_free": bool(out_res["unknown_step_free"] or fac.get("step_free") == "unknown"),
        }

        if ret_res is not None:
            rec["complete_ok"] = True
            rec["return_sec"] = round(ret_res["elapsed_sec"], 1)
            rec["return_arrival_sec"] = round(ret_res["arrival_sec"], 1)
            rec["total_travel_sec"] = round(out_res["elapsed_sec"] + ret_res["elapsed_sec"], 1)
            rec["total_roundtrip_sec"] = round(ret_res["arrival_sec"] - departure_sec, 1)
            rec["return_legs"] = ret_res["legs"]
            rec["unlit_walk_m"] = round(out_res["unlit_walk_m"] + ret_res["unlit_walk_m"], 1)
            rec["unknown_step_free"] = bool(rec["unknown_step_free"] or ret_res["unknown_step_free"])
            rec["failure_reason"] = "ok" if within_out_thresh else "slow_outbound_but_complete"
            if best_complete is None or (
                (rec["within_threshold"] and not best_complete["within_threshold"])
                or (rec["within_threshold"] == best_complete["within_threshold"] and rec["total_travel_sec"] < best_complete["total_travel_sec"])
            ):
                best_complete = rec
        else:
            rec["failure_reason"] = "no_return_trip" if ret_reason in ("exceeds_time_budget", "all_routes_suspended", "no_walk_access") else ret_reason
            if best_outward_only is None or rec["outbound_sec"] < best_outward_only["outbound_sec"]:
                best_outward_only = rec

    if best_complete is not None:
        return best_complete
    if best_outward_only is not None:
        return best_outward_only
    return {**base, "failure_reason": last_reason}


def evaluate_all_journeys(
    dataset: Dataset,
    mask: NetworkMask,
    timetable: ActiveTimetable,
    departure_sec: int,
    visit_duration_sec: int,
    return_deadline_sec: int,
    max_outbound_sec: int,
    max_walk_sec: int,
    profile: str = "standard",
) -> list[dict[str, Any]]:
    """Evaluate all frozen eligible (origin, service_type) pairs with shared walk cache."""
    walk_adj, _ = build_walk_adjacency(dataset, mask, departure_sec, return_deadline_sec, profile)
    walk_node_cache: dict[str, dict[str, WalkReach]] = {}
    results: list[dict[str, Any]] = []
    for origin in dataset.origins:
        for stype in dataset.service_types:
            results.append(
                route_out_and_return(
                    dataset,
                    mask,
                    timetable,
                    origin["id"],
                    stype,
                    departure_sec,
                    visit_duration_sec,
                    return_deadline_sec,
                    max_outbound_sec,
                    max_walk_sec,
                    profile=profile,
                    walk_adj_cache=walk_adj,
                    walk_node_cache=walk_node_cache,
                )
            )
    return results
