"""Metric coordinate conversion and debris-geometry road obstruction solver.

Uses the dataset's projected metric CRS (e.g. UTM 43N / EPSG:32643 for Goa) and
Three.js/Rapier local axes:
  x = easting  - originE   (+X East)
  z = originN  - northing  (+Z South)
  y = height above ground  (+Y Up)

Road closures are ALWAYS computed from the physical debris polygon union
intersected with width-buffered road carriageways via perpendicular cross-section
sampling — never from hardcoded road IDs.
"""
from __future__ import annotations

import math
from typing import Any

from shapely.geometry import LineString, MultiPolygon, Polygon, mapping
from shapely.ops import unary_union
from shapely.validation import explain_validity

from backend.dataset import Dataset, DatasetValidationError

# Illustrative demo road-class carriageway widths (metres) used only when OSM lacks width/lanes
ROAD_CLASS_WIDTH_M: dict[str, float] = {
    "trunk": 10.5,
    "trunk_link": 7.5,
    "primary": 9.0,
    "primary_link": 7.0,
    "secondary": 8.0,
    "secondary_link": 6.5,
    "tertiary": 7.0,
    "tertiary_link": 6.0,
    "unclassified": 6.0,
    "residential": 6.0,
    "service": 4.5,
    "footway": 3.0,
    "steps": 2.5,
    "path": 2.5,
    "bridge": 9.0,
    "road": 7.5,
    "bus": 8.0,
    "walk": 3.0,
}

# Illustrative clearance thresholds (metres) — NOT engineering/traffic safety standards
DEFAULT_BUS_CLEARANCE_M = 3.2
DEFAULT_CAR_CLEARANCE_M = 2.5
DEFAULT_WALK_CLEARANCE_M = 1.2
VEHICLE_HEIGHT_BAND_MAX_M = 4.5
MIN_INTERSECTION_AREA_M2 = 0.25
MAX_DEBRIS_FOOTPRINTS = 200
MAX_TOTAL_DEBRIS_AREA_M2 = 50000.0


def get_scene_origin_utm(dataset: Dataset) -> tuple[float, float, float, float, int]:
    """Return (origin_lon, origin_lat, origin_easting, origin_northing, epsg)."""
    assert dataset.to_utm is not None
    origin_lon, origin_lat = float(dataset.manifest["center"][0]), float(dataset.manifest["center"][1])
    oe, on = dataset.to_utm.transform(origin_lon, origin_lat)
    return origin_lon, origin_lat, float(oe), float(on), int(dataset.manifest["utm_epsg"])


def local_xz_to_utm(x: float, z: float, origin_e: float, origin_n: float) -> tuple[float, float]:
    """Convert Rapier/Three local (x=East, z=South) metres to UTM (easting, northing)."""
    return origin_e + x, origin_n - z


def utm_to_local_xz(easting: float, northing: float, origin_e: float, origin_n: float) -> tuple[float, float]:
    """Convert UTM (easting, northing) metres to Rapier/Three local (x=East, z=South)."""
    return easting - origin_e, origin_n - northing


def _segment_width_m(seg: dict[str, Any]) -> tuple[float, str]:
    raw_w = seg.get("width_m")
    if raw_w is not None:
        try:
            w = float(raw_w)
            if 1.0 <= w <= 40.0:
                return w, "osm_width"
        except (TypeError, ValueError):
            pass
    hw = str(seg.get("highway") or seg.get("kind") or "road").lower()
    return ROAD_CLASS_WIDTH_M.get(hw, 7.0), f"illustrative_class:{hw}"


def validate_and_project_debris(
    dataset: Dataset,
    footprints: list[dict[str, Any]],
    coordinate_space: str,
) -> tuple[list[Polygon], list[dict[str, Any]]]:
    """Validate debris footprints (finite, closed, area-capped) and project to UTM polygons."""
    if not footprints:
        return [], []
    if len(footprints) > MAX_DEBRIS_FOOTPRINTS:
        raise DatasetValidationError(
            f"Too many debris footprints ({len(footprints)} > {MAX_DEBRIS_FOOTPRINTS})",
            [{"field": "debris_footprints", "message": f"Limit {MAX_DEBRIS_FOOTPRINTS}"}],
        )
    if coordinate_space not in ("district-local-metres-x-east-z-south", "wgs84-lon-lat"):
        raise DatasetValidationError(
            f"Unsupported coordinate_space '{coordinate_space}'",
            [{"field": "coordinate_space", "message": "Use 'district-local-metres-x-east-z-south' or 'wgs84-lon-lat'"}],
        )

    assert dataset.to_utm is not None and dataset.to_wgs is not None
    _, _, origin_e, origin_n, _ = get_scene_origin_utm(dataset)

    utm_polys: list[Polygon] = []
    wgs_polys: list[dict[str, Any]] = []
    total_area = 0.0

    for idx, fp in enumerate(footprints):
        # Optional elevation band metadata: omit floating debris wholly above vehicle band
        min_y = fp.get("min_y", fp.get("minY"))
        max_y = fp.get("max_y", fp.get("maxY"))
        if min_y is not None and float(min_y) >= VEHICLE_HEIGHT_BAND_MAX_M:
            continue
        if max_y is not None and float(max_y) <= 0.05:
            continue

        if fp.get("type") != "Polygon" or not isinstance(fp.get("coordinates"), list) or not fp["coordinates"]:
            raise DatasetValidationError(
                f"Debris footprint {idx} must be a GeoJSON Polygon",
                [{"field": f"debris_footprints[{idx}]", "message": "Expected Polygon with coordinates"}],
            )
        outer = fp["coordinates"][0]
        if not isinstance(outer, list) or len(outer) < 4:
            raise DatasetValidationError(
                f"Debris footprint {idx} requires at least 3 distinct points (closed ring)",
                [{"field": f"debris_footprints[{idx}]", "message": "Need >= 4 ring coordinates"}],
            )

        pts_utm: list[tuple[float, float]] = []
        for p in outer:
            if not isinstance(p, (list, tuple)) or len(p) < 2:
                raise DatasetValidationError(f"Invalid coordinate in debris footprint {idx}")
            a, b = float(p[0]), float(p[1])
            if not (math.isfinite(a) and math.isfinite(b)):
                raise DatasetValidationError(
                    f"Non-finite coordinate in debris footprint {idx}",
                    [{"field": f"debris_footprints[{idx}]", "message": "Coordinates must be finite"}],
                )
            if coordinate_space == "district-local-metres-x-east-z-south":
                # Guard against passing degrees accidentally or absurd offsets
                if abs(a) > 15000.0 or abs(b) > 15000.0:
                    raise DatasetValidationError(
                        f"Debris footprint {idx} exceeds local district bounds (±15 km)",
                        [{"field": f"debris_footprints[{idx}]", "message": "Coordinate outside local district"}],
                    )
                pts_utm.append(local_xz_to_utm(a, b, origin_e, origin_n))
            else:
                if not (-180.0 <= a <= 180.0 and -90.0 <= b <= 90.0):
                    raise DatasetValidationError(f"Invalid WGS84 coord in debris footprint {idx}")
                pts_utm.append(dataset.to_utm.transform(a, b))

        if pts_utm[0] != pts_utm[-1]:
            pts_utm.append(pts_utm[0])

        poly = Polygon(pts_utm)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if not poly.is_valid or poly.is_empty:
            raise DatasetValidationError(
                f"Invalid debris polygon {idx}: {explain_validity(poly)}",
                [{"field": f"debris_footprints[{idx}]", "message": explain_validity(poly)}],
            )
        if poly.area < 0.05:
            continue

        total_area += poly.area
        if total_area > MAX_TOTAL_DEBRIS_AREA_M2:
            raise DatasetValidationError(
                f"Debris union area exceeds limit ({MAX_TOTAL_DEBRIS_AREA_M2} m²)",
                [{"field": "debris_footprints", "message": "Area limit exceeded"}],
            )

        if isinstance(poly, MultiPolygon):
            for sub in poly.geoms:
                if sub.area >= 0.05:
                    utm_polys.append(sub)
        else:
            utm_polys.append(poly)

    if not utm_polys:
        return [], []

    unioned = unary_union(utm_polys)
    geoms = list(unioned.geoms) if isinstance(unioned, MultiPolygon) else [unioned]
    for g in geoms:
        if isinstance(g, Polygon) and not g.is_empty:
            ring_wgs = [list(dataset.to_wgs.transform(x, y)) for x, y in g.exterior.coords]
            wgs_polys.append({"type": "Polygon", "coordinates": [ring_wgs]})

    return utm_polys, wgs_polys


def _widest_clear_interval(cross_line: LineString, debris_union: Any) -> float:
    """Return the widest contiguous unobstructed length (metres) along a road cross-section."""
    total_w = cross_line.length
    if total_w <= 0.01:
        return 0.0
    diff = cross_line.difference(debris_union)
    if diff.is_empty:
        return 0.0
    if diff.geom_type == "LineString":
        return float(diff.length)
    if diff.geom_type == "MultiLineString":
        return max((float(g.length) for g in diff.geoms), default=0.0)
    if hasattr(diff, "geoms"):
        return max((float(g.length) for g in diff.geoms if g.geom_type == "LineString"), default=0.0)
    return total_w


def compute_debris_obstructions(
    dataset: Dataset,
    footprints: list[dict[str, Any]],
    coordinate_space: str = "district-local-metres-x-east-z-south",
    clearance_bus_m: float = DEFAULT_BUS_CLEARANCE_M,
    clearance_car_m: float = DEFAULT_CAR_CLEARANCE_M,
    clearance_walk_m: float = DEFAULT_WALK_CLEARANCE_M,
) -> dict[str, Any]:
    """Compute road & mode closures strictly from physical debris polygon geometry."""
    utm_polys, wgs_polys = validate_and_project_debris(dataset, footprints, coordinate_space)
    if not utm_polys or dataset.segment_tree is None:
        return {
            "debris_wgs84": [],
            "debris_area_m2": 0.0,
            "blocked_walk_segment_ids": [],
            "blocked_bus_segment_ids": [],
            "blocked_car_segment_ids": [],
            "affected_physical_ids": [],
            "kept_open_elevated_ids": [],
            "segment_details": [],
            "clearance_thresholds_m": {
                "bus": clearance_bus_m,
                "car": clearance_car_m,
                "walk": clearance_walk_m,
            },
        }

    debris_union = unary_union(utm_polys)
    debris_area = round(float(debris_union.area), 2)

    # Broad phase via STRtree with a small search buffer to catch road width edges
    candidates = dataset.segment_tree.query(debris_union.buffer(12.0), predicate="intersects")
    blocked_walk: set[str] = set()
    blocked_bus: set[str] = set()
    blocked_car: set[str] = set()
    kept_open_elevated: set[str] = set()
    affected_phys: set[str] = set()
    details: list[dict[str, Any]] = []

    for idx in candidates:
        seg = dataset.segments[int(idx)]
        geom = dataset.segment_geoms_utm[int(idx)]
        if geom.length < 0.2:
            continue
        width_m, width_src = _segment_width_m(seg)
        half_w = width_m * 0.5
        carriageway = geom.buffer(half_w, cap_style=2)  # flat-cap corridor polygon

        inter = carriageway.intersection(debris_union)
        if inter.is_empty or inter.area < MIN_INTERSECTION_AREA_M2:
            continue

        # Grade separation: ground-level rubble beneath an elevated bridge deck (layer >= 1) does NOT close the bridge!
        layer = int(seg.get("layer", 0) or 0)
        if layer >= 1 and seg.get("bridge_id"):
            kept_open_elevated.add(seg["id"])
            continue

        # Narrow phase: sample perpendicular cross-sections at ~1.0 m intervals along segment
        n_samples = max(3, min(80, int(math.ceil(geom.length))))
        min_clear_w = width_m
        for s_i in range(n_samples + 1):
            frac = s_i / n_samples
            dist_along = frac * geom.length
            pt = geom.interpolate(dist_along)
            # Tangent via tiny delta
            p0 = geom.interpolate(max(0.0, dist_along - 0.5))
            p1 = geom.interpolate(min(geom.length, dist_along + 0.5))
            tx = p1.x - p0.x
            ty = p1.y - p0.y
            tlen = math.hypot(tx, ty)
            if tlen < 1e-6:
                continue
            # Perpendicular normal
            nx = -ty / tlen
            ny = tx / tlen
            cross = LineString([(pt.x - nx * half_w, pt.y - ny * half_w), (pt.x + nx * half_w, pt.y + ny * half_w)])
            if not cross.intersects(debris_union):
                continue
            cw = _widest_clear_interval(cross, debris_union)
            if cw < min_clear_w:
                min_clear_w = cw

        bus_closed = seg.get("bus_allowed", False) and (min_clear_w < clearance_bus_m)
        car_closed = seg.get("bus_allowed", False) and (min_clear_w < clearance_car_m)
        walk_closed = seg.get("walk_allowed", False) and (min_clear_w < clearance_walk_m)

        # Conservative physical closure rule: if debris blocks bus width on a street,
        # mask BOTH directions of that physical segment so oncoming vehicles cannot pass over rubble.
        phys = seg.get("physical_id", seg["id"])
        if bus_closed or car_closed or walk_closed:
            affected_phys.add(phys)
            sibling_segs = dataset.segments_by_physical.get(phys, [seg])
            for sib in sibling_segs:
                if bus_closed:
                    blocked_bus.add(sib["id"])
                if car_closed:
                    blocked_car.add(sib["id"])
                if walk_closed:
                    blocked_walk.add(sib["id"])
            details.append({
                "segment_id": seg["id"],
                "physical_id": phys,
                "name": seg.get("name", seg["id"]),
                "width_m": width_m,
                "width_source": width_src,
                "overlap_area_m2": round(float(inter.area), 2),
                "min_clear_width_m": round(min_clear_w, 2),
                "bus_closed": bus_closed,
                "car_closed": car_closed,
                "walk_closed": walk_closed,
                "reason": (
                    f"Debris leaves {min_clear_w:.1f} m clear on {width_m:.1f} m road "
                    f"(thresholds: bus {clearance_bus_m} m, walk {clearance_walk_m} m)"
                ),
            })

    return {
        "debris_wgs84": wgs_polys,
        "debris_area_m2": debris_area,
        "blocked_walk_segment_ids": sorted(blocked_walk),
        "blocked_bus_segment_ids": sorted(blocked_bus),
        "blocked_car_segment_ids": sorted(blocked_car),
        "affected_physical_ids": sorted(affected_phys),
        "kept_open_elevated_ids": sorted(kept_open_elevated),
        "segment_details": details,
        "clearance_thresholds_m": {
            "bus": clearance_bus_m,
            "car": clearance_car_m,
            "walk": clearance_walk_m,
        },
    }
