"""Failure masks, spatial flood polygon validation, event preview, and picking (M2).

Every scenario stores an ordered list of edits. Masks are ALWAYS rebuilt from
the immutable baseline and the active ordered event list so removing/undoing
one overlapping failure keeps all other closures intact.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from shapely.geometry import Point, Polygon
from shapely.validation import explain_validity

from backend.dataset import Dataset, DatasetValidationError
from backend.earthquake.debris import compute_debris_obstructions
from backend.schemas import ScenarioEvent


@dataclass
class NetworkMask:
    """Active time-aware closures computed from an ordered list of events."""

    closed_walk_segments: dict[str, list[tuple[int, int]]] = field(default_factory=dict)
    closed_bus_segments: dict[str, list[tuple[int, int]]] = field(default_factory=dict)
    closed_bridges: set[str] = field(default_factory=set)
    skipped_boarding_stops: dict[str, list[tuple[int, int]]] = field(default_factory=dict)
    fully_closed_stops: dict[str, list[tuple[int, int]]] = field(default_factory=dict)
    cancelled_trips: set[str] = field(default_factory=set)
    suspended_routes: set[str] = field(default_factory=set)
    flood_polygons: list[dict[str, Any]] = field(default_factory=list)
    debris_footprints: list[dict[str, Any]] = field(default_factory=list)
    fleet_delta: int = 0
    removed_vehicles: list[str] = field(default_factory=list)
    affected_summary: list[dict[str, Any]] = field(default_factory=list)
    kept_open_underpasses: list[str] = field(default_factory=list)
    congested_segments: dict[str, float] = field(default_factory=dict)  # seg_id -> delay multiplier >= 1.0
    facility_incidents: list[dict[str, Any]] = field(default_factory=list)

    def _add_interval(self, store: dict[str, list[tuple[int, int]]], key: str, start: int, end: int) -> None:
        store.setdefault(key, []).append((start, end))

    def is_walk_closed(self, seg_id: str, t_start: int, t_end: int | None = None) -> bool:
        intervals = self.closed_walk_segments.get(seg_id)
        if not intervals:
            return False
        te = t_start if t_end is None else t_end
        return any(s <= te and e >= t_start for s, e in intervals)

    def is_bus_closed(self, seg_id: str, t_start: int, t_end: int | None = None) -> bool:
        intervals = self.closed_bus_segments.get(seg_id)
        if not intervals:
            return False
        te = t_start if t_end is None else t_end
        return any(s <= te and e >= t_start for s, e in intervals)

    def is_stop_boarding_closed(self, stop_id: str, t: int) -> bool:
        for store in (self.skipped_boarding_stops, self.fully_closed_stops):
            intervals = store.get(stop_id)
            if intervals and any(s <= t <= e for s, e in intervals):
                return True
        return False

    def is_stop_through_closed(self, stop_id: str, t: int) -> bool:
        intervals = self.fully_closed_stops.get(stop_id)
        return bool(intervals and any(s <= t <= e for s, e in intervals))

    def is_trip_suspended(self, trip: dict[str, Any]) -> tuple[bool, str | None]:
        if trip["id"] in self.cancelled_trips:
            return True, "trip_cancelled"
        if trip["route_id"] in self.suspended_routes:
            return True, "route_suspended"
        sts = trip["stop_times"]
        t0 = sts[0]["departure_sec"]
        t1 = sts[-1]["arrival_sec"]
        # Check if any traversed vehicle segment is closed during the trip window
        for idx, leg_segs in enumerate(trip.get("leg_segments", [])):
            lt0 = sts[idx]["departure_sec"]
            lt1 = sts[idx + 1]["arrival_sec"]
            for sid in leg_segs:
                if self.is_bus_closed(sid, lt0, lt1):
                    return True, f"segment_closed:{sid}"
        # Check fully closed stops (skip_boarding stops still allow through-riding!)
        for st in sts:
            if self.is_stop_through_closed(st["stop_id"], st["arrival_sec"]):
                return True, f"stop_closed:{st['stop_id']}"
        # Fallback if trip lacks leg_segments
        if not trip.get("leg_segments"):
            for sid in trip.get("segment_ids", []):
                if self.is_bus_closed(sid, t0, t1):
                    return True, f"segment_closed:{sid}"
        return False, None

    def to_summary(self) -> dict[str, Any]:
        return {
            "closed_walk_segment_ids": sorted(self.closed_walk_segments.keys()),
            "closed_bus_segment_ids": sorted(self.closed_bus_segments.keys()),
            "closed_bridge_ids": sorted(self.closed_bridges),
            "skipped_boarding_stop_ids": sorted(self.skipped_boarding_stops.keys()),
            "fully_closed_stop_ids": sorted(self.fully_closed_stops.keys()),
            "cancelled_trip_ids": sorted(self.cancelled_trips),
            "suspended_route_ids": sorted(self.suspended_routes),
            "flood_polygons": self.flood_polygons,
            "debris_footprints": self.debris_footprints,
            "fleet_delta": self.fleet_delta,
            "removed_vehicles": self.removed_vehicles,
            "kept_open_underpasses": sorted(set(self.kept_open_underpasses)),
            "congested_segment_ids": sorted(self.congested_segments.keys()),
            "congested_factors": {k: round(v, 2) for k, v in self.congested_segments.items()},
            "facility_incidents": self.facility_incidents,
            "events_applied": self.affected_summary,
        }


def validate_flood_polygon(dataset: Dataset, coords: list[list[float]] | None, buffer_m: float = 0.0) -> tuple[Polygon, list[list[float]]]:
    """Validate WGS84 polygon ring and project to UTM for STRtree intersection."""
    if not coords or len(coords) < 4:
        raise DatasetValidationError(
            "Flood polygon requires at least 3 distinct points and a closed ring (>= 4 coordinates)",
            [{"field": "polygon", "message": "Need at least 3 distinct vertices with first == last"}],
        )
    ring: list[list[float]] = []
    for i, pt in enumerate(coords):
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            raise DatasetValidationError(
                f"Invalid polygon vertex at index {i}",
                [{"field": f"polygon[{i}]", "message": "Expected [lon, lat]"}],
            )
        lon, lat = float(pt[0]), float(pt[1])
        if not (math.isfinite(lon) and math.isfinite(lat)):
            raise DatasetValidationError(
                f"Non-finite vertex at index {i}",
                [{"field": f"polygon[{i}]", "message": "Coordinates must be finite"}],
            )
        if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
            raise DatasetValidationError(
                f"Polygon vertex out of WGS84 bounds at index {i}",
                [{"field": f"polygon[{i}]", "message": f"[{lon}, {lat}] out of bounds"}],
            )
        ring.append([lon, lat])

    if ring[0] != ring[-1]:
        ring.append(list(ring[0]))

    distinct = {(p[0], p[1]) for p in ring[:-1]}
    if len(distinct) < 3:
        raise DatasetValidationError(
            "Flood polygon must have at least 3 distinct vertices",
            [{"field": "polygon", "message": "Fewer than 3 distinct points"}],
        )

    assert dataset.to_utm is not None and dataset.to_wgs is not None
    utm_ring = [dataset.to_utm.transform(p[0], p[1]) for p in ring]
    poly_utm = Polygon(utm_ring)
    if not poly_utm.is_valid:
        reason = explain_validity(poly_utm)
        raise DatasetValidationError(
            f"Invalid/self-intersecting flood polygon: {reason}",
            [{"field": "polygon", "message": reason}],
        )
    if poly_utm.area < 1.0:
        raise DatasetValidationError(
            "Flood polygon area is empty/negligible",
            [{"field": "polygon", "message": "Polygon area must be >= 1 m²"}],
        )

    # Check bounds overlap (with generous 2 km margin around district)
    w, s, e, n = dataset.manifest["bounds"]
    wx, sy = dataset.to_utm.transform(w, s)
    ex, ny = dataset.to_utm.transform(e, n)
    dist_box = Polygon([(wx - 2000, sy - 2000), (ex + 2000, sy - 2000), (ex + 2000, ny + 2000), (wx - 2000, ny + 2000)])
    if not poly_utm.intersects(dist_box):
        raise DatasetValidationError(
            "Flood polygon lies outside the district bounds",
            [{"field": "polygon", "message": "Polygon must intersect the loaded district"}],
        )

    if buffer_m > 0:
        poly_utm = poly_utm.buffer(buffer_m)
        ring = [[lon, lat] for lon, lat in (dataset.to_wgs.transform(x, y) for x, y in poly_utm.exterior.coords)]

    return poly_utm, ring


def validate_event(dataset: Dataset, event: ScenarioEvent) -> dict[str, Any]:
    """Validate a single ScenarioEvent against the dataset and resolve its direct targets."""
    kind = event.kind
    resolved: dict[str, Any] = {"kind": kind, "target": event.target, "modes": list(event.modes)}

    if kind == "bridge_close":
        if not event.target or event.target not in dataset.bridges:
            raise DatasetValidationError(
                f"Unknown bridge target '{event.target}'",
                [{"field": "target", "message": f"Bridge '{event.target}' not found in dataset"}],
            )
        bridge = dataset.bridges[event.target]
        resolved["segment_ids"] = list(bridge["segment_ids"])
        resolved["label"] = event.label or f"Close bridge {bridge['name']}"

    elif kind in ("link_close", "edge_close"):
        target = event.target or ""
        if target in dataset.segments_by_physical:
            segs = dataset.segments_by_physical[target]
            resolved["segment_ids"] = [s["id"] for s in segs]
            resolved["label"] = event.label or f"Close {segs[0]['name']}"
        elif target in dataset.segments_by_id:
            seg = dataset.segments_by_id[target]
            # Two-way closure by default masks physical group if edge_close isn't strictly directed
            if kind == "link_close":
                phys = seg.get("physical_id", seg["id"])
                resolved["segment_ids"] = [s["id"] for s in dataset.segments_by_physical[phys]]
            else:
                resolved["segment_ids"] = [seg["id"]]
            resolved["label"] = event.label or f"Close {seg['name']}"
        else:
            raise DatasetValidationError(
                f"Unknown link/segment target '{target}'",
                [{"field": "target", "message": f"Segment '{target}' not found"}],
            )

    elif kind == "flood_polygon":
        poly_utm, ring = validate_flood_polygon(dataset, event.polygon, event.severity_buffer_m)
        hit_segs: list[str] = []
        skipped_elevated: list[str] = []
        if dataset.segment_tree is not None:
            idxs = dataset.segment_tree.query(poly_utm, predicate="intersects")
            for idx in idxs:
                seg = dataset.segments[int(idx)]
                geom = dataset.segment_geoms_utm[int(idx)]
                # Exclude boundary-only touches: require positive interior intersection length!
                inter = geom.intersection(poly_utm)
                inter_len = inter.length if hasattr(inter, "length") else 0.0
                if inter_len <= 0.5:
                    continue
                if seg.get("bridge_id") and seg.get("layer", 0) > 0 and not event.include_elevated:
                    skipped_elevated.append(seg["id"])
                    continue
                hit_segs.append(seg["id"])
        resolved["segment_ids"] = sorted(set(hit_segs))
        resolved["skipped_elevated_ids"] = sorted(set(skipped_elevated))
        resolved["polygon"] = ring
        resolved["assumed_closure"] = True
        resolved["label"] = event.label or (
            f"Flood polygon (+{event.severity_buffer_m:.0f}m assumed buffer)"
            if event.severity_buffer_m > 0
            else "Flood polygon (assumed closure)"
        )

    elif kind == "stop_close":
        if not event.target or event.target not in dataset.stops:
            raise DatasetValidationError(
                f"Unknown stop target '{event.target}'",
                [{"field": "target", "message": f"Stop '{event.target}' not found"}],
            )
        resolved["stop_id"] = event.target
        resolved["stop_mode"] = event.stop_mode
        resolved["label"] = event.label or f"Stop {dataset.stops[event.target]['name']} ({event.stop_mode})"

    elif kind == "trip_cancel":
        if not event.target or event.target not in dataset.trips_by_id:
            raise DatasetValidationError(
                f"Unknown trip target '{event.target}'",
                [{"field": "target", "message": f"Trip '{event.target}' not found"}],
            )
        resolved["trip_id"] = event.target
        resolved["label"] = event.label or f"Cancel trip {event.target}"

    elif kind == "route_suspend":
        if not event.target or event.target not in dataset.routes:
            raise DatasetValidationError(
                f"Unknown route target '{event.target}'",
                [{"field": "target", "message": f"Route '{event.target}' not found"}],
            )
        resolved["route_id"] = event.target
        resolved["label"] = event.label or f"Suspend route {dataset.routes[event.target]['short_name']}"

    elif kind == "fleet_override":
        if event.fleet_delta is None:
            raise DatasetValidationError(
                "fleet_override requires fleet_delta <= 0",
                [{"field": "fleet_delta", "message": "Provide a negative integer fleet_delta"}],
            )
        resolved["fleet_delta"] = event.fleet_delta
        resolved["label"] = event.label or f"Fleet reduction ({event.fleet_delta} bus)"

    elif kind == "earthquake_debris":
        if not event.debris_footprints:
            raise DatasetValidationError(
                "earthquake_debris requires non-empty debris_footprints",
                [{"field": "debris_footprints", "message": "Provide at least one GeoJSON Polygon footprint"}],
            )
        obs = compute_debris_obstructions(dataset, event.debris_footprints, event.coordinate_space)
        resolved["obstructions"] = obs
        resolved["segment_ids"] = sorted(
            set(obs["blocked_walk_segment_ids"]) | set(obs["blocked_bus_segment_ids"])
        )
        resolved["assumed_closure"] = True
        resolved["label"] = event.label or (
            f"Earthquake debris ({event.building_id or event.collapse_id or 'building'}, {event.eq_phase})"
        )

    elif kind == "congestion":
        target = event.target or ""
        factor = float(event.congestion_factor or (1.5 + (event.severity or 0.7) * 5.0))
        if target in dataset.segments_by_physical:
            segs = dataset.segments_by_physical[target]
            resolved["segment_ids"] = [s["id"] for s in segs]
            resolved["label"] = event.label or f"Congestion on {segs[0]['name']} ({factor:.1f}× delay)"
        elif target in dataset.segments_by_id:
            seg = dataset.segments_by_id[target]
            phys = seg.get("physical_id", seg["id"])
            resolved["segment_ids"] = [s["id"] for s in dataset.segments_by_physical.get(phys, [seg])]
            resolved["label"] = event.label or f"Congestion on {seg['name']} ({factor:.1f}× delay)"
        elif event.polygon:
            poly_utm, ring = validate_flood_polygon(dataset, event.polygon, event.severity_buffer_m)
            hit_segs = []
            if dataset.segment_tree is not None:
                for idx in dataset.segment_tree.query(poly_utm, predicate="intersects"):
                    seg = dataset.segments[int(idx)]
                    if seg.get("bus_allowed"):
                        hit_segs.append(seg["id"])
            resolved["segment_ids"] = sorted(set(hit_segs))
            resolved["polygon"] = ring
            resolved["label"] = event.label or f"Congestion zone ({factor:.1f}× delay)"
        else:
            raise DatasetValidationError(
                f"Unknown congestion target '{target}'",
                [{"field": "target", "message": f"Segment '{target}' or polygon required"}],
            )
        resolved["congestion_factor"] = round(max(1.2, min(12.0, factor)), 2)

    elif kind == "facility_incident":
        resolved["facility_id"] = event.facility_id or event.target
        resolved["incident_type"] = event.incident_type or "fire"
        resolved["severity"] = float(event.severity if event.severity is not None else 0.85)
        resolved["segment_ids"] = []
        if event.polygon:
            poly_utm, ring = validate_flood_polygon(dataset, event.polygon, event.severity_buffer_m)
            resolved["polygon"] = ring
            if dataset.segment_tree is not None:
                for idx in dataset.segment_tree.query(poly_utm, predicate="intersects"):
                    seg = dataset.segments[int(idx)]
                    if seg.get("bridge_id") and seg.get("layer", 0) > 0 and not event.include_elevated:
                        continue
                    resolved["segment_ids"].append(seg["id"])
            resolved["segment_ids"] = sorted(set(resolved["segment_ids"]))
        resolved["label"] = event.label or f"{resolved['incident_type'].replace('_', ' ').title()} at {resolved['facility_id']}"

    return resolved


def build_network_mask(dataset: Dataset, events: list[ScenarioEvent]) -> NetworkMask:
    """Rebuild active masks cleanly from baseline + ordered event list."""
    mask = NetworkMask()

    for ev in events:
        res = validate_event(dataset, ev)
        t0, t1 = ev.start_sec, ev.end_sec
        affected_trips_here: list[str] = []

        if ev.kind == "bridge_close":
            bid = str(ev.target)
            mask.closed_bridges.add(bid)
            b_layer = dataset.bridges[bid].get("layer", 1)
            for sid in res["segment_ids"]:
                if "walk" in ev.modes:
                    mask._add_interval(mask.closed_walk_segments, sid, t0, t1)
                if "bus" in ev.modes:
                    mask._add_interval(mask.closed_bus_segments, sid, t0, t1)
            # Explicitly detect TRUE crossing lower-layer roads/underpasses that remain OPEN
            # (exclude segments that merely share an endpoint node via touches())
            bridge_geoms = [
                dataset.segment_geoms_utm[i]
                for i, s in enumerate(dataset.segments)
                if s["id"] in res["segment_ids"]
            ]
            if bridge_geoms and dataset.segment_tree is not None:
                for bg in bridge_geoms:
                    for idx in dataset.segment_tree.query(bg, predicate="crosses"):
                        other = dataset.segments[int(idx)]
                        if other.get("bridge_id") != bid and other.get("layer", 0) < b_layer:
                            if other["id"] not in res["segment_ids"]:
                                mask.kept_open_underpasses.append(other["id"])

        elif ev.kind in ("link_close", "edge_close"):
            for sid in res["segment_ids"]:
                if "walk" in ev.modes:
                    mask._add_interval(mask.closed_walk_segments, sid, t0, t1)
                if "bus" in ev.modes:
                    mask._add_interval(mask.closed_bus_segments, sid, t0, t1)

        elif ev.kind == "flood_polygon":
            for sid in res["segment_ids"]:
                if "walk" in ev.modes:
                    mask._add_interval(mask.closed_walk_segments, sid, t0, t1)
                if "bus" in ev.modes:
                    mask._add_interval(mask.closed_bus_segments, sid, t0, t1)
            mask.flood_polygons.append({
                "label": res["label"],
                "polygon": res["polygon"],
                "severity_buffer_m": ev.severity_buffer_m,
                "assumed_closure": True,
                "affected_segment_ids": res["segment_ids"],
                "skipped_elevated_ids": res.get("skipped_elevated_ids", []),
            })

        elif ev.kind == "stop_close":
            sid = str(ev.target)
            if ev.stop_mode == "full_close":
                mask._add_interval(mask.fully_closed_stops, sid, t0, t1)
            else:
                mask._add_interval(mask.skipped_boarding_stops, sid, t0, t1)

        elif ev.kind == "trip_cancel":
            mask.cancelled_trips.add(str(ev.target))
            affected_trips_here.append(str(ev.target))

        elif ev.kind == "route_suspend":
            rid = str(ev.target)
            mask.suspended_routes.add(rid)
            affected_trips_here.extend([t["id"] for t in dataset.trips if t["route_id"] == rid])

        elif ev.kind == "fleet_override":
            mask.fleet_delta += int(ev.fleet_delta or 0)
            if ev.removed_vehicle_label:
                mask.removed_vehicles.append(ev.removed_vehicle_label)

        elif ev.kind == "earthquake_debris":
            obs = res["obstructions"]
            for sid in obs["blocked_walk_segment_ids"]:
                mask._add_interval(mask.closed_walk_segments, sid, t0, t1)
            for sid in obs["blocked_bus_segment_ids"]:
                mask._add_interval(mask.closed_bus_segments, sid, t0, t1)
            mask.kept_open_underpasses.extend(obs["kept_open_elevated_ids"])
            mask.debris_footprints.append({
                "collapse_id": ev.collapse_id,
                "building_id": ev.building_id,
                "eq_phase": ev.eq_phase,
                "label": res["label"],
                "polygons_wgs84": obs["debris_wgs84"],
                "debris_area_m2": obs["debris_area_m2"],
                "blocked_bus_segment_ids": obs["blocked_bus_segment_ids"],
                "blocked_walk_segment_ids": obs["blocked_walk_segment_ids"],
                "kept_open_elevated_ids": obs["kept_open_elevated_ids"],
                "segment_details": obs["segment_details"],
                "clearance_thresholds_m": obs["clearance_thresholds_m"],
                "hypothetical": True,
            })

        elif ev.kind == "congestion":
            factor = float(res.get("congestion_factor", 2.5))
            for sid in res.get("segment_ids", []):
                mask.congested_segments[sid] = max(mask.congested_segments.get(sid, 1.0), factor)

        elif ev.kind == "facility_incident":
            inc_type = res.get("incident_type", "fire")
            fac_id = res.get("facility_id")
            seg_ids = res.get("segment_ids", [])
            # Closures depend on incident type: restricted_access / collapse / flood / earthquake close impacted road segments
            if inc_type in ("flood", "collapse", "earthquake", "restricted_access"):
                for sid in seg_ids:
                    if inc_type != "restricted_access" and "walk" in ev.modes:
                        mask._add_interval(mask.closed_walk_segments, sid, t0, t1)
                    if "bus" in ev.modes:
                        mask._add_interval(mask.closed_bus_segments, sid, t0, t1)
            else:
                # Fire / emergency evacuation congests surrounding access roads heavily rather than erasing the street
                for sid in seg_ids:
                    mask.congested_segments[sid] = max(mask.congested_segments.get(sid, 1.0), 3.8)
            if res.get("polygon") and inc_type == "flood":
                mask.flood_polygons.append({
                    "label": res["label"],
                    "polygon": res["polygon"],
                    "severity_buffer_m": ev.severity_buffer_m,
                    "assumed_closure": True,
                    "affected_segment_ids": seg_ids,
                    "skipped_elevated_ids": [],
                })
            mask.facility_incidents.append({
                "facility_id": fac_id,
                "incident_type": inc_type,
                "label": res["label"],
                "severity": res.get("severity", 0.85),
                "polygon": res.get("polygon"),
                "affected_segment_ids": seg_ids,
                "event_id": ev.event_id,
            })

        mask.affected_summary.append({
            "kind": ev.kind,
            "target": ev.target,
            "label": res["label"],
            "modes": list(ev.modes),
            "start_sec": t0,
            "end_sec": t1,
            "affected_segment_ids": res.get("segment_ids", []),
            "affected_trip_ids": affected_trips_here,
            "assumed_closure": res.get("assumed_closure", False),
        })

    return mask


def preview_event(dataset: Dataset, existing_events: list[ScenarioEvent], candidate: ScenarioEvent) -> dict[str, Any]:
    """Preview affected segments, directions, routes, trips, and open underpasses without committing."""
    res = validate_event(dataset, candidate)
    temp_mask = build_network_mask(dataset, [candidate])
    affected_trips = []
    affected_routes: set[str] = set()
    for trip in dataset.trips:
        suspended, reason = temp_mask.is_trip_suspended(trip)
        if suspended:
            affected_trips.append({"trip_id": trip["id"], "route_id": trip["route_id"], "reason": reason})
            affected_routes.add(trip["route_id"])

    seg_details = [
        {
            "id": sid,
            "physical_id": dataset.segments_by_id[sid].get("physical_id", sid),
            "name": dataset.segments_by_id[sid]["name"],
            "direction": dataset.segments_by_id[sid]["key"],
            "layer": dataset.segments_by_id[sid].get("layer", 0),
            "kind": dataset.segments_by_id[sid]["kind"],
        }
        for sid in res.get("segment_ids", [])
        if sid in dataset.segments_by_id
    ]
    return {
        "valid": True,
        "label": res["label"],
        "kind": candidate.kind,
        "target": candidate.target,
        "modes": list(candidate.modes),
        "assumed_closure": res.get("assumed_closure", False),
        "affected_segments": seg_details,
        "affected_route_ids": sorted(affected_routes),
        "affected_trip_count": len(affected_trips),
        "affected_trips_sample": affected_trips[:12],
        "kept_open_underpasses": [
            {"id": sid, "name": dataset.segments_by_id[sid]["name"], "layer": dataset.segments_by_id[sid].get("layer", 0)}
            for sid in sorted(set(temp_mask.kept_open_underpasses))
            if sid in dataset.segments_by_id
        ],
        "skipped_elevated_ids": res.get("skipped_elevated_ids", []),
    }


def find_nearby_features(dataset: Dataset, lon: float, lat: float, max_distance_m: float = 150.0) -> list[dict[str, Any]]:
    """Return nearby selectable physical segments, bridges, and stops for click/tap picking."""
    assert dataset.to_utm is not None
    px, py = dataset.to_utm.transform(lon, lat)
    pt = Point(px, py)
    results: list[dict[str, Any]] = []
    seen_phys: set[str] = set()

    if dataset.segment_tree is not None:
        buf = pt.buffer(max_distance_m)
        idxs = dataset.segment_tree.query(buf, predicate="intersects")
        ranked = sorted(
            ((pt.distance(dataset.segment_geoms_utm[int(i)]), dataset.segments[int(i)]) for i in idxs),
            key=lambda x: x[0],
        )
        for dist, seg in ranked:
            if dist > max_distance_m:
                continue
            phys = seg.get("physical_id", seg["id"])
            if seg.get("bridge_id"):
                bid = seg["bridge_id"]
                if bid in seen_phys:
                    continue
                seen_phys.add(bid)
                results.append({
                    "feature_kind": "bridge",
                    "target": bid,
                    "name": dataset.bridges[bid]["name"],
                    "distance_m": round(dist, 1),
                    "layer": seg.get("layer", 1),
                    "segment_ids": dataset.bridges[bid]["segment_ids"],
                })
            else:
                if phys in seen_phys:
                    continue
                seen_phys.add(phys)
                results.append({
                    "feature_kind": "link",
                    "target": phys,
                    "name": seg["name"],
                    "distance_m": round(dist, 1),
                    "layer": seg.get("layer", 0),
                    "walk_allowed": seg["walk_allowed"],
                    "bus_allowed": seg["bus_allowed"],
                    "oneway": seg["oneway"],
                })

    if dataset.stop_tree is not None:
        buf = pt.buffer(max_distance_m)
        for idx in dataset.stop_tree.query(buf, predicate="intersects"):
            sid = dataset.stop_tree_ids[int(idx)]
            dist = pt.distance(dataset.stop_geoms_utm[int(idx)])
            if dist <= max_distance_m:
                stop = dataset.stops[sid]
                results.append({
                    "feature_kind": "stop",
                    "target": sid,
                    "name": stop["name"],
                    "distance_m": round(dist, 1),
                    "wheelchair_boarding": stop.get("wheelchair_boarding", "0"),
                })

    results.sort(key=lambda r: r["distance_m"])
    return results[:10]
