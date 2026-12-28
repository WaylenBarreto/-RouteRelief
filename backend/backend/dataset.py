"""Dataset ingestion, schema validation, projection, and manifest loading (M1).

Supports:
- Raw organizer directories: district.osm (or .osm.pbf if osmium CLI is installed),
  gtfs.zip, facilities.geojson, origins.geojson, failures.json,
  optional approved_stops.geojson, optional candidates.json, optional demand.json.
- Pre-derived directories written atomically to data/derived/<dataset_id>/.
- Legacy fixture JSON (e.g. data/demo.json) without modifying the fixture.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import shutil
import subprocess
import tempfile
import threading
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pyproj import Transformer
from shapely.geometry import LineString, Point, shape
from shapely.strtree import STRtree

from backend.config import (
    DEFAULT_MAX_SNAP_DISTANCE_M,
    DEFAULT_WALK_SPEED_MPS,
    DEMO_JSON_PATH,
    DERIVED_DIR,
    FIXTURES_DIR,
    RAW_DIR,
)


class DatasetValidationError(ValueError):
    """Raised when a dataset fails schema, coordinate, timezone, or ID checks."""

    def __init__(self, message: str, errors: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.errors = errors or [{"field": "dataset", "message": message}]


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _validate_lon_lat(coord: Any, ctx: str) -> tuple[float, float]:
    if not isinstance(coord, (list, tuple)) or len(coord) < 2:
        raise DatasetValidationError(
            f"Invalid coordinate in {ctx}: expected [lon, lat]",
            [{"field": ctx, "message": "Expected [longitude, latitude] array"}],
        )
    lon, lat = float(coord[0]), float(coord[1])
    if not (math.isfinite(lon) and math.isfinite(lat)):
        raise DatasetValidationError(
            f"Non-finite coordinate in {ctx}",
            [{"field": ctx, "message": "Coordinates must be finite numbers"}],
        )
    if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
        raise DatasetValidationError(
            f"Coordinate out of WGS84 bounds in {ctx}: [{lon}, {lat}]",
            [{"field": ctx, "message": f"Out of range [lon, lat]: [{lon}, {lat}]"}],
        )
    return lon, lat


def _utm_epsg_for_lon_lat(lon: float, lat: float) -> int:
    zone = int((lon + 180.0) // 6.0) + 1
    zone = max(1, min(60, zone))
    return (32600 if lat >= 0 else 32700) + zone


def parse_gtfs_time_sec(value: str, ctx: str = "time") -> int:
    """Parse GTFS HH:MM:SS including overnight times >= 24:00:00."""
    raw = (value or "").strip()
    parts = raw.split(":")
    if len(parts) != 3:
        raise DatasetValidationError(
            f"Invalid GTFS time '{raw}' in {ctx}",
            [{"field": ctx, "message": f"Expected HH:MM:SS, got '{raw}'"}],
        )
    try:
        h, m, s = int(parts[0]), int(parts[1]), int(parts[2])
    except ValueError as exc:
        raise DatasetValidationError(
            f"Non-integer GTFS time '{raw}' in {ctx}",
            [{"field": ctx, "message": f"Non-integer time '{raw}'"}],
        ) from exc
    if h < 0 or not (0 <= m < 60) or not (0 <= s < 60):
        raise DatasetValidationError(
            f"Out-of-range GTFS time '{raw}' in {ctx}",
            [{"field": ctx, "message": f"Out-of-range time '{raw}'"}],
        )
    return h * 3600 + m * 60 + s


def format_sec_hhmm(sec: int | float | None) -> str:
    if sec is None:
        return "N/A"
    total = int(round(sec))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    suffix = " (+1d)" if h >= 24 else ""
    h_disp = h % 24
    return f"{h_disp:02d}:{m:02d}{suffix}" if s == 0 else f"{h_disp:02d}:{m:02d}:{s:02d}{suffix}"


def _parse_bool_tag(val: str | None) -> str:
    if val is None or val.strip() == "":
        return "unknown"
    v = val.strip().lower()
    if v in ("yes", "true", "1", "designated", "official", "permissive"):
        return "yes"
    if v in ("no", "false", "0", "limited", "none", "private"):
        return "no"
    return "unknown"


@dataclass
class Dataset:
    """Loaded, validated, projected dataset ready for event masking and routing."""

    manifest: dict[str, Any]
    nodes: dict[str, dict[str, Any]]
    segments: list[dict[str, Any]]
    bridges: dict[str, dict[str, Any]]
    origins: list[dict[str, Any]]
    facilities: list[dict[str, Any]]
    stops: dict[str, dict[str, Any]]
    routes: dict[str, dict[str, Any]]
    trips: list[dict[str, Any]]
    calendars: dict[str, dict[str, Any]]
    calendar_dates: dict[str, list[dict[str, Any]]]
    shapes: dict[str, list[list[float]]]
    transfers: list[dict[str, Any]]
    candidates: list[dict[str, Any]]
    preset_failures: list[dict[str, Any]]
    demand: list[dict[str, Any]]
    flood_presets: list[dict[str, Any]]
    path: Path | None = None
    # Derived runtime indices (built lazily in __post_init__)
    segments_by_id: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)
    segments_by_physical: dict[str, list[dict[str, Any]]] = field(default_factory=dict, repr=False)
    trips_by_id: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)
    origins_by_id: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)
    facilities_by_id: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)
    facilities_by_type: dict[str, list[dict[str, Any]]] = field(default_factory=dict, repr=False)
    candidates_by_id: dict[str, dict[str, Any]] = field(default_factory=dict, repr=False)
    to_utm: Transformer | None = field(default=None, repr=False)
    to_wgs: Transformer | None = field(default=None, repr=False)
    segment_geoms_utm: list[LineString] = field(default_factory=list, repr=False)
    segment_tree: STRtree | None = field(default=None, repr=False)
    stop_tree_ids: list[str] = field(default_factory=list, repr=False)
    stop_geoms_utm: list[Point] = field(default_factory=list, repr=False)
    stop_tree: STRtree | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        epsg = int(self.manifest["utm_epsg"])
        self.to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{epsg}", always_xy=True)
        self.to_wgs = Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True)

        self.segments_by_id = {}
        self.segments_by_physical = {}
        self.segment_geoms_utm = []
        for seg in self.segments:
            self.segments_by_id[seg["id"]] = seg
            phys = seg.get("physical_id", seg["id"])
            self.segments_by_physical.setdefault(phys, []).append(seg)
            pts = [self.to_utm.transform(lon, lat) for lon, lat in seg["coords"]]
            if len(pts) < 2:
                pts = [pts[0], (pts[0][0] + 0.01, pts[0][1])]
            self.segment_geoms_utm.append(LineString(pts))
        self.segment_tree = STRtree(self.segment_geoms_utm) if self.segment_geoms_utm else None

        self.trips_by_id = {t["id"]: t for t in self.trips}
        self.origins_by_id = {o["id"]: o for o in self.origins}
        self.facilities_by_id = {f["id"]: f for f in self.facilities}
        self.facilities_by_type = {}
        for fac in self.facilities:
            self.facilities_by_type.setdefault(fac["service_type"], []).append(fac)
        self.candidates_by_id = {c["id"]: c for c in self.candidates}

        self.stop_tree_ids = list(self.stops.keys())
        self.stop_geoms_utm = [
            Point(*self.to_utm.transform(self.stops[sid]["lon"], self.stops[sid]["lat"]))
            for sid in self.stop_tree_ids
        ]
        self.stop_tree = STRtree(self.stop_geoms_utm) if self.stop_geoms_utm else None

    @property
    def dataset_id(self) -> str:
        return self.manifest["dataset_id"]

    @property
    def service_types(self) -> list[str]:
        return sorted(self.facilities_by_type.keys())

    @property
    def eligible_pairs(self) -> list[tuple[str, str]]:
        return [
            (orig["id"], stype)
            for orig in self.origins
            for stype in self.service_types
        ]

    def active_service_ids(self, service_date: str) -> set[str]:
        """Determine GTFS active service IDs for YYYY-MM-DD (or YYYYMMDD)."""
        date_str = service_date.replace("-", "")
        if len(date_str) != 8 or not date_str.isdigit():
            raise DatasetValidationError(
                f"Invalid service_date '{service_date}'",
                [{"field": "service_date", "message": "Expected YYYY-MM-DD"}],
            )
        dt = datetime.strptime(date_str, "%Y%m%d")
        weekday_name = dt.strftime("%A").lower()
        active: set[str] = set()
        for sid, cal in self.calendars.items():
            if cal["start_date"] <= date_str <= cal["end_date"] and cal.get(weekday_name, False):
                active.add(sid)
        for sid, exceptions in self.calendar_dates.items():
            for ex in exceptions:
                if ex["date"] == date_str:
                    if ex["exception_type"] == "1":
                        active.add(sid)
                    elif ex["exception_type"] == "2":
                        active.discard(sid)
        return active

    def public_manifest(self) -> dict[str, Any]:
        return {
            **self.manifest,
            "service_types": self.service_types,
            "eligible_pair_count": len(self.eligible_pairs),
            "origin_names": {o["id"]: o["name"] for o in self.origins},
            "facility_names": {f["id"]: f["name"] for f in self.facilities},
            "bridges": [
                {"id": b["id"], "name": b["name"], "layer": b.get("layer", 1), "segment_ids": b["segment_ids"]}
                for b in self.bridges.values()
            ],
            "routes": list(self.routes.values()),
            "stops": [
                {
                    "id": s["id"],
                    "name": s["name"],
                    "wheelchair_boarding": s.get("wheelchair_boarding", "0"),
                    "approved_shuttle": s.get("approved_shuttle", False),
                }
                for s in self.stops.values()
            ],
            "candidates": [
                {
                    "id": c["id"],
                    "name": c["name"],
                    "origin_stop_id": c["origin_stop_id"],
                    "hub_stop_id": c["hub_stop_id"],
                    "headway_sec": c["headway_sec"],
                    "dwell_sec": c["dwell_sec"],
                    "turnaround_sec": c["turnaround_sec"],
                    "wheelchair_accessible": c.get("wheelchair_accessible", "unknown"),
                    "road_suitability": c.get("road_suitability", "unknown"),
                    "approved": c.get("approved", False),
                    "notes": c.get("notes", ""),
                    "synthetic": c.get("synthetic", False),
                }
                for c in self.candidates
            ],
            "preset_failures": self.preset_failures,
            "flood_presets": self.flood_presets,
            "has_demand": bool(self.demand),
            "demand_is_synthetic": any(d.get("synthetic", False) for d in self.demand),
        }

    def features_geojson(self, bbox: tuple[float, float, float, float] | None = None, kind: str | None = None) -> dict[str, Any]:
        """Return GeoJSON FeatureCollection with stable feature IDs."""
        features: list[dict[str, Any]] = []

        def in_bbox(lon: float, lat: float) -> bool:
            if bbox is None:
                return True
            w, s, e, n = bbox
            return w <= lon <= e and s <= lat <= n

        def line_in_bbox(coords: list[list[float]]) -> bool:
            if bbox is None:
                return True
            w, s, e, n = bbox
            lons = [c[0] for c in coords]
            lats = [c[1] for c in coords]
            return not (max(lons) < w or min(lons) > e or max(lats) < s or min(lats) > n)

        if kind in (None, "all", "segments", "roads", "bridges"):
            seen_phys: set[str] = set()
            for seg in self.segments:
                if kind == "bridges" and not seg.get("bridge_id"):
                    continue
                if not line_in_bbox(seg["coords"]):
                    continue
                # Emit one feature per directed segment (UI groups by physical_id for closing)
                phys = seg.get("physical_id", seg["id"])
                features.append({
                    "type": "Feature",
                    "id": seg["id"],
                    "properties": {
                        "feature_kind": "bridge" if seg.get("bridge_id") else "segment",
                        "id": seg["id"],
                        "physical_id": phys,
                        "name": seg.get("name", seg["id"]),
                        "kind": seg.get("kind", "road"),
                        "bridge_id": seg.get("bridge_id"),
                        "layer": seg.get("layer", 0),
                        "walk_allowed": seg.get("walk_allowed", True),
                        "bus_allowed": seg.get("bus_allowed", False),
                        "oneway": seg.get("oneway", False),
                        "length_m": round(seg.get("length_m", 0.0), 1),
                        "lit": seg.get("lit", "unknown"),
                        "step_free": seg.get("step_free", "unknown"),
                        "road_suitability": seg.get("road_suitability", "unknown"),
                        "is_primary_direction": phys not in seen_phys,
                    },
                    "geometry": {"type": "LineString", "coordinates": seg["coords"]},
                })
                seen_phys.add(phys)

        if kind in (None, "all", "origins", "zones"):
            for orig in self.origins:
                if not in_bbox(orig["lon"], orig["lat"]):
                    continue
                features.append({
                    "type": "Feature",
                    "id": orig["id"],
                    "properties": {
                        "feature_kind": "origin",
                        "id": orig["id"],
                        "name": orig["name"],
                        "node_id": orig["node_id"],
                        "snap_distance_m": round(orig.get("snap_distance_m", 0.0), 1),
                        "snap_warning": orig.get("snap_warning", False),
                        "step_free": orig.get("step_free", "unknown"),
                    },
                    "geometry": {"type": "Point", "coordinates": [orig["lon"], orig["lat"]]},
                })

        if kind in (None, "all", "facilities", "pois"):
            for fac in self.facilities:
                if not in_bbox(fac["lon"], fac["lat"]):
                    continue
                features.append({
                    "type": "Feature",
                    "id": fac["id"],
                    "properties": {
                        "feature_kind": "facility",
                        "id": fac["id"],
                        "name": fac["name"],
                        "service_type": fac["service_type"],
                        "node_id": fac["node_id"],
                        "snap_distance_m": round(fac.get("snap_distance_m", 0.0), 1),
                        "step_free": fac.get("step_free", "unknown"),
                        "closing_sec": fac.get("closing_sec"),
                    },
                    "geometry": {"type": "Point", "coordinates": [fac["lon"], fac["lat"]]},
                })

        if kind in (None, "all", "stops"):
            for stop in self.stops.values():
                if not in_bbox(stop["lon"], stop["lat"]):
                    continue
                features.append({
                    "type": "Feature",
                    "id": stop["id"],
                    "properties": {
                        "feature_kind": "stop",
                        "id": stop["id"],
                        "name": stop["name"],
                        "node_id": stop["node_id"],
                        "wheelchair_boarding": stop.get("wheelchair_boarding", "0"),
                        "approved_shuttle": stop.get("approved_shuttle", False),
                    },
                    "geometry": {"type": "Point", "coordinates": [stop["lon"], stop["lat"]]},
                })

        return {"type": "FeatureCollection", "dataset_id": self.dataset_id, "features": features}


# ---------------------------------------------------------------------------
# Snapping & path helpers
# ---------------------------------------------------------------------------
def _snap_point_to_node(
    lon: float,
    lat: float,
    nodes: dict[str, dict[str, Any]],
    allowed_node_ids: set[str],
    to_utm: Transformer,
    max_snap_m: float = DEFAULT_MAX_SNAP_DISTANCE_M,
) -> tuple[str | None, float, bool]:
    if not allowed_node_ids:
        return None, float("inf"), True
    px, py = to_utm.transform(lon, lat)
    best_id: str | None = None
    best_dist = float("inf")
    for nid in allowed_node_ids:
        n = nodes[nid]
        d = math.hypot(n["x"] - px, n["y"] - py)
        if d < best_dist:
            best_dist = d
            best_id = nid
    return best_id, best_dist, best_dist > max_snap_m


def _read_csv_from_zip(zf: zipfile.ZipFile, name: str) -> list[dict[str, str]]:
    if name not in zf.namelist():
        return []
    raw = zf.read(name).decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(raw))
    return [{k.strip(): (v.strip() if v is not None else "") for k, v in row.items() if k is not None} for row in reader]


def _parse_osm_xml(
    osm_path: Path,
    to_utm: Transformer,
    errors: list[dict[str, Any]],
) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]], dict[str, dict[str, Any]]]:
    tree = ET.parse(osm_path)
    root = tree.getroot()
    raw_nodes: dict[str, dict[str, Any]] = {}
    for idx, elem in enumerate(root.findall("node")):
        nid = elem.attrib.get("id")
        if not nid:
            errors.append({"file": osm_path.name, "row": idx + 1, "message": "OSM node missing id"})
            continue
        if nid in raw_nodes:
            errors.append({"file": osm_path.name, "row": idx + 1, "message": f"Duplicate OSM node id {nid}"})
            continue
        try:
            lon, lat = _validate_lon_lat([elem.attrib["lon"], elem.attrib["lat"]], f"osm.node.{nid}")
        except (KeyError, DatasetValidationError) as exc:
            errors.append({"file": osm_path.name, "row": idx + 1, "message": str(exc)})
            continue
        x, y = to_utm.transform(lon, lat)
        tags = {t.attrib["k"]: t.attrib["v"] for t in elem.findall("tag") if "k" in t.attrib and "v" in t.attrib}
        raw_nodes[nid] = {
            "id": nid,
            "lon": lon,
            "lat": lat,
            "x": x,
            "y": y,
            "name": tags.get("name", nid),
            "kind": tags.get("highway", "node"),
            "wheelchair": _parse_bool_tag(tags.get("wheelchair")),
        }

    segments: list[dict[str, Any]] = []
    bridges: dict[str, dict[str, Any]] = {}
    used_nodes: set[str] = set()

    for w_idx, way in enumerate(root.findall("way")):
        wid = way.attrib.get("id", f"way_{w_idx}")
        tags = {t.attrib["k"]: t.attrib["v"] for t in way.findall("tag") if "k" in t.attrib and "v" in t.attrib}
        hw = tags.get("highway")
        if not hw:
            continue
        refs = [nd.attrib.get("ref") for nd in way.findall("nd")]
        refs = [r for r in refs if r in raw_nodes]
        if len(refs) < 2:
            errors.append({"file": osm_path.name, "row": w_idx + 1, "message": f"Way {wid} has fewer than 2 valid nodes"})
            continue

        is_bridge = tags.get("bridge", "no").lower() in ("yes", "true", "1", "viaduct") or bool(tags.get("bridge:id"))
        bridge_id = tags.get("bridge:id") or (f"BR-{wid}" if is_bridge else None)
        try:
            layer = int(tags.get("layer", "1" if is_bridge else "0"))
        except ValueError:
            layer = 1 if is_bridge else 0

        foot_tag = tags.get("foot", "").lower()
        walk_allowed = foot_tag != "no" and hw not in ("motorway", "motorway_link")
        bus_tag = tags.get("bus", "").lower()
        psv_tag = tags.get("psv", "").lower()
        is_steps = hw == "steps"
        if hw in ("footway", "path", "pedestrian", "steps", "cycleway"):
            bus_allowed = bus_tag in ("yes", "designated") or psv_tag in ("yes", "designated")
        else:
            bus_allowed = tags.get("access", "").lower() != "no" and bus_tag != "no"

        oneway_tag = tags.get("oneway", "no").lower()
        oneway = oneway_tag in ("yes", "true", "1", "-1")
        reverse_only = oneway_tag == "-1"
        lit = _parse_bool_tag(tags.get("lit"))
        if is_steps:
            step_free = "no"
        elif "step_free" in tags:
            step_free = _parse_bool_tag(tags.get("step_free"))
        elif "wheelchair" in tags:
            step_free = _parse_bool_tag(tags.get("wheelchair"))
        elif "ramp" in tags and _parse_bool_tag(tags.get("ramp")) == "yes":
            step_free = "yes"
        else:
            step_free = "unknown"

        suit = tags.get("routerelief:suitability", "approved" if bus_allowed else "unsuitable").lower()
        if suit not in ("approved", "unsuitable", "unknown"):
            suit = "unknown"

        seg_kind = "bridge" if is_bridge else ("steps" if is_steps else ("walk" if (walk_allowed and not bus_allowed) else ("underpass" if tags.get("tunnel") == "yes" or tags.get("routerelief:underpass") == "yes" else "road")))
        name = tags.get("name", f"Way {wid}")
        speed_mps = float(tags.get("routerelief:bus_speed_mps", "7.5"))  # 27 km/h urban bus default
        walk_speed = float(tags.get("routerelief:walk_speed_mps", str(DEFAULT_WALK_SPEED_MPS)))
        phys_override = tags.get("routerelief:physical_id")

        # Keep every edge between consecutive way nodes (unsimplified graph)
        for i in range(len(refs) - 1):
            u, v = refs[i], refs[i + 1]
            used_nodes.add(u)
            used_nodes.add(v)
            nu, nv = raw_nodes[u], raw_nodes[v]
            length_m = math.hypot(nv["x"] - nu["x"], nv["y"] - nu["y"])
            if length_m <= 0.01:
                continue
            phys_id = phys_override or f"P-{wid}-{i}"
            walk_sec = max(1.0, length_m / max(0.3, walk_speed))
            bus_sec = max(1.0, length_m / max(1.0, speed_mps))

            def _add_dir(a: str, b: str, dkey: str, w_ok: bool, b_ok: bool) -> None:
                na, nb = raw_nodes[a], raw_nodes[b]
                sid = f"W{wid}-{i}-{dkey}"
                seg = {
                    "id": sid,
                    "physical_id": phys_id,
                    "osm_way_id": wid,
                    "u": a,
                    "v": b,
                    "key": dkey,
                    "coords": [[na["lon"], na["lat"]], [nb["lon"], nb["lat"]]],
                    "length_m": length_m,
                    "walk_sec": walk_sec,
                    "bus_sec": bus_sec,
                    "walk_allowed": w_ok,
                    "bus_allowed": b_ok,
                    "oneway": oneway,
                    "bridge_id": bridge_id,
                    "layer": layer,
                    "name": name,
                    "kind": seg_kind,
                    "highway": hw,
                    "lit": lit,
                    "step_free": step_free,
                    "road_suitability": suit,
                }
                segments.append(seg)
                if bridge_id:
                    bentry = bridges.setdefault(
                        bridge_id,
                        {"id": bridge_id, "name": tags.get("bridge:name", name), "layer": layer, "segment_ids": []},
                    )
                    bentry["segment_ids"].append(sid)

            # Vehicles obey oneway; pedestrians can walk both ways unless foot:oneway=yes
            if reverse_only:
                _add_dir(v, u, "rev", walk_allowed, bus_allowed)
                if walk_allowed:
                    _add_dir(u, v, "fwd_walk", True, False)
            elif oneway:
                _add_dir(u, v, "fwd", walk_allowed, bus_allowed)
                if walk_allowed:
                    _add_dir(v, u, "rev_walk", True, False)
            else:
                _add_dir(u, v, "fwd", walk_allowed, bus_allowed)
                _add_dir(v, u, "rev", walk_allowed, bus_allowed)

    nodes = {nid: raw_nodes[nid] for nid in used_nodes}
    return nodes, segments, bridges


def _map_stop_pair_to_segments(
    u_node: str,
    v_node: str,
    segments: list[dict[str, Any]],
    shape_pts_utm: list[tuple[float, float]] | None = None,
    to_utm: Transformer | None = None,
) -> tuple[list[str], bool]:
    """Find legal vehicle path between two nodes using shortest vehicle graph path (optionally guided by shape)."""
    import heapq

    adj: dict[str, list[tuple[str, str, float]]] = {}
    for seg in segments:
        if not seg["bus_allowed"]:
            continue
        cost = seg["bus_sec"]
        if shape_pts_utm and to_utm and len(shape_pts_utm) >= 2:
            shape_line = LineString(shape_pts_utm)
            mid_lon = (seg["coords"][0][0] + seg["coords"][-1][0]) * 0.5
            mid_lat = (seg["coords"][0][1] + seg["coords"][-1][1]) * 0.5
            mx, my = to_utm.transform(mid_lon, mid_lat)
            dist_to_shape = shape_line.distance(Point(mx, my))
            cost = cost + dist_to_shape * 0.5
        adj.setdefault(seg["u"], []).append((seg["v"], seg["id"], cost))

    if u_node == v_node:
        return [], False

    dist: dict[str, float] = {u_node: 0.0}
    prev: dict[str, tuple[str, str]] = {}
    pq: list[tuple[float, str]] = [(0.0, u_node)]
    while pq:
        d, cur = heapq.heappop(pq)
        if d != dist.get(cur, float("inf")):
            continue
        if cur == v_node:
            break
        for nxt, sid, w in adj.get(cur, []):
            nd = d + w
            if nd < dist.get(nxt, float("inf")):
                dist[nxt] = nd
                prev[nxt] = (cur, sid)
                heapq.heappush(pq, (nd, nxt))

    if v_node not in prev:
        return [], True

    path_segs: list[str] = []
    cur = v_node
    while cur != u_node:
        p, sid = prev[cur]
        path_segs.append(sid)
        cur = p
    path_segs.reverse()
    return path_segs, False


def _parse_gtfs_zip(
    gtfs_path: Path,
    nodes: dict[str, dict[str, Any]],
    segments: list[dict[str, Any]],
    to_utm: Transformer,
    errors: list[dict[str, Any]],
    data_gaps: list[str],
    approved_stop_ids: set[str],
) -> dict[str, Any]:
    required_files = {"agency.txt", "stops.txt", "routes.txt", "trips.txt", "stop_times.txt"}
    with zipfile.ZipFile(gtfs_path, "r") as zf:
        present = set(zf.namelist())
        missing = sorted(required_files - present)
        if missing:
            raise DatasetValidationError(
                f"GTFS archive missing required files: {', '.join(missing)}",
                [{"field": "gtfs.zip", "message": f"Missing required file: {m}"} for m in missing],
            )
        if "calendar.txt" not in present and "calendar_dates.txt" not in present:
            raise DatasetValidationError(
                "GTFS archive must contain calendar.txt or calendar_dates.txt",
                [{"field": "gtfs.zip", "message": "Missing calendar.txt and calendar_dates.txt"}],
            )

        agencies = _read_csv_from_zip(zf, "agency.txt")
        if not agencies:
            raise DatasetValidationError("agency.txt is empty", [{"field": "agency.txt", "message": "No rows"}])
        tz_name = agencies[0].get("agency_timezone", "")
        try:
            ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise DatasetValidationError(
                f"Invalid agency_timezone '{tz_name}'",
                [{"field": "agency.txt:agency_timezone", "message": f"Unknown timezone '{tz_name}'"}],
            ) from exc

        bus_nodes = {s["u"] for s in segments if s["bus_allowed"]} | {s["v"] for s in segments if s["bus_allowed"]}
        walk_nodes = {s["u"] for s in segments if s["walk_allowed"]} | {s["v"] for s in segments if s["walk_allowed"]}
        snap_pool = bus_nodes or walk_nodes

        stops: dict[str, dict[str, Any]] = {}
        for idx, row in enumerate(_read_csv_from_zip(zf, "stops.txt"), start=2):
            sid = row.get("stop_id", "")
            if not sid:
                errors.append({"file": "stops.txt", "row": idx, "message": "Missing stop_id"})
                continue
            if sid in stops:
                raise DatasetValidationError(
                    f"Duplicate stop_id '{sid}' in stops.txt row {idx}",
                    [{"field": f"stops.txt:{idx}", "message": f"Duplicate stop_id '{sid}'"}],
                )
            try:
                lon, lat = _validate_lon_lat([row["stop_lon"], row["stop_lat"]], f"stops.txt:{idx}")
            except (KeyError, ValueError, DatasetValidationError) as exc:
                errors.append({"file": "stops.txt", "row": idx, "message": str(exc)})
                continue
            nid, dist_m, warn = _snap_point_to_node(lon, lat, nodes, snap_pool, to_utm)
            if nid is None:
                errors.append({"file": "stops.txt", "row": idx, "message": f"Stop {sid} could not snap to graph"})
                continue
            if warn:
                data_gaps.append(f"Stop {sid} snap connector is {dist_m:.1f} m (> {DEFAULT_MAX_SNAP_DISTANCE_M:.0f} m)")
            stops[sid] = {
                "id": sid,
                "name": row.get("stop_name", sid),
                "lon": lon,
                "lat": lat,
                "node_id": nid,
                "snap_distance_m": dist_m,
                "snap_warning": warn,
                "wheelchair_boarding": row.get("wheelchair_boarding", "0") or "0",
                "approved_shuttle": sid in approved_stop_ids or row.get("routerelief_approved", "0") == "1",
            }

        routes: dict[str, dict[str, Any]] = {}
        for idx, row in enumerate(_read_csv_from_zip(zf, "routes.txt"), start=2):
            rid = row.get("route_id", "")
            if not rid:
                errors.append({"file": "routes.txt", "row": idx, "message": "Missing route_id"})
                continue
            if rid in routes:
                raise DatasetValidationError(
                    f"Duplicate route_id '{rid}' in routes.txt row {idx}",
                    [{"field": f"routes.txt:{idx}", "message": f"Duplicate route_id '{rid}'"}],
                )
            routes[rid] = {
                "id": rid,
                "short_name": row.get("route_short_name", rid),
                "long_name": row.get("route_long_name", row.get("route_short_name", rid)),
                "route_type": row.get("route_type", "3"),
                "color": row.get("route_color", "006B61"),
            }

        calendars: dict[str, dict[str, Any]] = {}
        for row in _read_csv_from_zip(zf, "calendar.txt"):
            sid = row.get("service_id", "")
            if not sid:
                continue
            calendars[sid] = {
                "start_date": row.get("start_date", "00000101"),
                "end_date": row.get("end_date", "99991231"),
                **{day: row.get(day, "0") == "1" for day in ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")},
            }

        calendar_dates: dict[str, list[dict[str, Any]]] = {}
        for row in _read_csv_from_zip(zf, "calendar_dates.txt"):
            sid = row.get("service_id", "")
            if not sid:
                continue
            calendar_dates.setdefault(sid, []).append({
                "date": row.get("date", ""),
                "exception_type": row.get("exception_type", "1"),
            })

        shapes_raw: dict[str, list[tuple[int, float, float]]] = {}
        for row in _read_csv_from_zip(zf, "shapes.txt"):
            shid = row.get("shape_id", "")
            if not shid:
                continue
            try:
                seq = int(row["shape_pt_sequence"])
                lon, lat = _validate_lon_lat([row["shape_pt_lon"], row["shape_pt_lat"]], f"shapes:{shid}")
                shapes_raw.setdefault(shid, []).append((seq, lon, lat))
            except (KeyError, ValueError, DatasetValidationError):
                continue
        shapes = {
            shid: [[lon, lat] for _, lon, lat in sorted(pts, key=lambda t: t[0])]
            for shid, pts in shapes_raw.items()
        }

        transfers: list[dict[str, Any]] = []
        for row in _read_csv_from_zip(zf, "transfers.txt"):
            fs, ts = row.get("from_stop_id", ""), row.get("to_stop_id", "")
            if fs not in stops or ts not in stops:
                errors.append({"file": "transfers.txt", "message": f"Orphan stop in transfer {fs}->{ts}"})
                continue
            transfers.append({
                "from_stop_id": fs,
                "to_stop_id": ts,
                "transfer_type": row.get("transfer_type", "0") or "0",
                "min_transfer_time": int(row["min_transfer_time"]) if row.get("min_transfer_time") else None,
            })

        trips_meta: dict[str, dict[str, Any]] = {}
        for idx, row in enumerate(_read_csv_from_zip(zf, "trips.txt"), start=2):
            tid = row.get("trip_id", "")
            rid = row.get("route_id", "")
            if not tid:
                errors.append({"file": "trips.txt", "row": idx, "message": "Missing trip_id"})
                continue
            if tid in trips_meta:
                raise DatasetValidationError(
                    f"Duplicate trip_id '{tid}' in trips.txt row {idx}",
                    [{"field": f"trips.txt:{idx}", "message": f"Duplicate trip_id '{tid}'"}],
                )
            if rid not in routes:
                raise DatasetValidationError(
                    f"Orphan route_id '{rid}' in trips.txt row {idx}",
                    [{"field": f"trips.txt:{idx}", "message": f"Unknown route_id '{rid}'"}],
                )
            trips_meta[tid] = {
                "id": tid,
                "route_id": rid,
                "service_id": row.get("service_id", ""),
                "direction_id": row.get("direction_id", "0") or "0",
                "wheelchair_accessible": row.get("wheelchair_accessible", "0") or "0",
                "shape_id": row.get("shape_id", "") or None,
                "stop_times": [],
            }

        for idx, row in enumerate(_read_csv_from_zip(zf, "stop_times.txt"), start=2):
            tid = row.get("trip_id", "")
            sid = row.get("stop_id", "")
            if tid not in trips_meta:
                raise DatasetValidationError(
                    f"Orphan trip_id '{tid}' in stop_times.txt row {idx}",
                    [{"field": f"stop_times.txt:{idx}", "message": f"Unknown trip_id '{tid}'"}],
                )
            if sid not in stops:
                raise DatasetValidationError(
                    f"Orphan stop_id '{sid}' in stop_times.txt row {idx}",
                    [{"field": f"stop_times.txt:{idx}", "message": f"Unknown stop_id '{sid}'"}],
                )
            arr = parse_gtfs_time_sec(row.get("arrival_time", ""), f"stop_times.txt:{idx}:arrival_time")
            dep = parse_gtfs_time_sec(row.get("departure_time", ""), f"stop_times.txt:{idx}:departure_time")
            seq = int(row.get("stop_sequence", idx))
            trips_meta[tid]["stop_times"].append({
                "stop_id": sid,
                "arrival_sec": arr,
                "departure_sec": dep,
                "stop_sequence": seq,
                "pickup_type": row.get("pickup_type", "0") or "0",
                "drop_off_type": row.get("drop_off_type", "0") or "0",
            })

        # Optional frequencies.txt expansion (exact headway expansion)
        frequencies_by_trip: dict[str, list[dict[str, Any]]] = {}
        for row in _read_csv_from_zip(zf, "frequencies.txt"):
            tid = row.get("trip_id", "")
            if tid in trips_meta:
                frequencies_by_trip.setdefault(tid, []).append({
                    "start_sec": parse_gtfs_time_sec(row["start_time"], f"frequencies:{tid}:start"),
                    "end_sec": parse_gtfs_time_sec(row["end_time"], f"frequencies:{tid}:end"),
                    "headway_sec": int(row["headway_secs"]),
                    "exact_times": row.get("exact_times", "0") or "0",
                })

        # Finalize trips, map stop pairs to vehicle road segments
        shape_utm_cache: dict[str, list[tuple[float, float]]] = {
            shid: [to_utm.transform(p[0], p[1]) for p in pts] for shid, pts in shapes.items()
        }
        pair_seg_cache: dict[tuple[str, str, str | None], tuple[list[str], bool]] = {}

        trips: list[dict[str, Any]] = []
        for tid, tm in trips_meta.items():
            sts = sorted(tm["stop_times"], key=lambda x: x["stop_sequence"])
            if len(sts) < 2:
                errors.append({"file": "stop_times.txt", "message": f"Trip {tid} has fewer than 2 stops"})
                continue
            leg_segments: list[list[str]] = []
            all_segs: list[str] = []
            ambiguous = False
            shid = tm["shape_id"]
            for a, b in zip(sts, sts[1:]):
                na = stops[a["stop_id"]]["node_id"]
                nb = stops[b["stop_id"]]["node_id"]
                ckey = (na, nb, shid)
                if ckey not in pair_seg_cache:
                    pair_seg_cache[ckey] = _map_stop_pair_to_segments(
                        na, nb, segments, shape_utm_cache.get(shid) if shid else None, to_utm
                    )
                segs_ab, is_amb = pair_seg_cache[ckey]
                leg_segments.append(segs_ab)
                all_segs.extend(segs_ab)
                if is_amb:
                    ambiguous = True
            if ambiguous:
                data_gaps.append(f"Trip {tid} has stop pair with unmapped road path (flagged for review)")

            base_trip = {
                **tm,
                "stop_times": sts,
                "leg_segments": leg_segments,
                "segment_ids": list(dict.fromkeys(all_segs)),
                "ambiguous_segments": ambiguous,
                "is_estimated_frequency": False,
            }

            if tid in frequencies_by_trip:
                base_dep = sts[0]["departure_sec"]
                for f_idx, freq in enumerate(frequencies_by_trip[tid]):
                    if freq["exact_times"] != "1":
                        data_gaps.append(f"Trip {tid} frequencies.txt exact_times!=1 expanded as estimated headway")
                    cur = freq["start_sec"]
                    k = 0
                    while cur < freq["end_sec"]:
                        offset = cur - base_dep
                        shifted = [
                            {**st, "arrival_sec": st["arrival_sec"] + offset, "departure_sec": st["departure_sec"] + offset}
                            for st in sts
                        ]
                        trips.append({
                            **base_trip,
                            "id": f"{tid}_f{f_idx}_{k}",
                            "stop_times": shifted,
                            "is_estimated_frequency": freq["exact_times"] != "1",
                        })
                        cur += freq["headway_sec"]
                        k += 1
            else:
                trips.append(base_trip)

    return {
        "timezone": tz_name,
        "stops": stops,
        "routes": routes,
        "trips": trips,
        "calendars": calendars,
        "calendar_dates": calendar_dates,
        "shapes": shapes,
        "transfers": transfers,
    }


def ingest_raw_dataset(
    raw_dir: Path,
    derived_dir: Path,
    dataset_id: str,
    service_date: str | None = None,
    metadata_override: dict[str, Any] | None = None,
) -> Dataset:
    """Ingest raw organizer/fixture files into an atomic derived directory."""
    if not raw_dir.is_dir():
        raise DatasetValidationError(f"Raw dataset directory not found: {raw_dir}")

    meta: dict[str, Any] = {}
    meta_path = raw_dir / "metadata.json"
    if meta_path.is_file():
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if metadata_override:
        meta.update(metadata_override)

    osm_path = raw_dir / "district.osm"
    pbf_path = raw_dir / "district.osm.pbf"
    if not osm_path.is_file() and pbf_path.is_file():
        osmium = shutil.which("osmium")
        if not osmium:
            raise DatasetValidationError(
                "district.osm.pbf supplied but 'osmium' CLI is not installed. Convert with: osmium cat district.osm.pbf -o district.osm",
                [{"field": "district.osm.pbf", "message": "osmium CLI unavailable on PATH"}],
            )
        osm_path = raw_dir / "district.osm"
        subprocess.run([osmium, "cat", str(pbf_path), "-o", str(osm_path)], check=True)

    required_raw = {
        "district.osm": osm_path,
        "gtfs.zip": raw_dir / "gtfs.zip",
        "facilities.geojson": raw_dir / "facilities.geojson",
        "origins.geojson": raw_dir / "origins.geojson",
    }
    missing = [k for k, p in required_raw.items() if not p.is_file()]
    if missing:
        raise DatasetValidationError(
            f"Missing required raw files: {', '.join(missing)}",
            [{"field": m, "message": f"Required file not found in {raw_dir.name}/"} for m in missing],
        )

    errors: list[dict[str, Any]] = []
    data_gaps: list[str] = []

    # First pass centroid from origins/facilities to pick UTM zone accurately
    origins_gj = json.loads((raw_dir / "origins.geojson").read_text(encoding="utf-8"))
    fac_gj = json.loads((raw_dir / "facilities.geojson").read_text(encoding="utf-8"))
    sample_pts = [
        _validate_lon_lat(f["geometry"]["coordinates"], f"origins.{i}")
        for i, f in enumerate(origins_gj.get("features", []))
        if f.get("geometry", {}).get("type") == "Point"
    ] + [
        _validate_lon_lat(f["geometry"]["coordinates"], f"facilities.{i}")
        for i, f in enumerate(fac_gj.get("features", []))
        if f.get("geometry", {}).get("type") == "Point"
    ]
    if not sample_pts:
        raise DatasetValidationError("No point features found in origins.geojson or facilities.geojson")

    mean_lon = sum(p[0] for p in sample_pts) / len(sample_pts)
    mean_lat = sum(p[1] for p in sample_pts) / len(sample_pts)
    utm_epsg = _utm_epsg_for_lon_lat(mean_lon, mean_lat)
    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{utm_epsg}", always_xy=True)

    nodes, segments, bridges = _parse_osm_xml(osm_path, to_utm, errors)
    if not segments:
        raise DatasetValidationError("No routable highway ways found in district.osm", errors)

    approved_stop_ids: set[str] = set()
    approved_path = raw_dir / "approved_stops.geojson"
    if approved_path.is_file():
        ap_gj = json.loads(approved_path.read_text(encoding="utf-8"))
        for feat in ap_gj.get("features", []):
            sid = feat.get("properties", {}).get("stop_id") or feat.get("id")
            if sid:
                approved_stop_ids.add(str(sid))

    gtfs = _parse_gtfs_zip(
        raw_dir / "gtfs.zip", nodes, segments, to_utm, errors, data_gaps, approved_stop_ids
    )

    walk_nodes = {s["u"] for s in segments if s["walk_allowed"]} | {s["v"] for s in segments if s["walk_allowed"]}
    if not walk_nodes:
        walk_nodes = set(nodes.keys())

    origins: list[dict[str, Any]] = []
    seen_orig: set[str] = set()
    for idx, feat in enumerate(origins_gj.get("features", [])):
        props = feat.get("properties", {})
        oid = str(props.get("id") or feat.get("id") or f"O-{idx}")
        if oid in seen_orig:
            raise DatasetValidationError(f"Duplicate origin id '{oid}'")
        seen_orig.add(oid)
        lon, lat = _validate_lon_lat(feat["geometry"]["coordinates"], f"origins.geojson:{idx}")
        nid, dist_m, warn = _snap_point_to_node(lon, lat, nodes, walk_nodes, to_utm)
        if nid is None:
            errors.append({"file": "origins.geojson", "row": idx + 1, "message": f"Origin {oid} unsnapped"})
            continue
        if warn:
            data_gaps.append(f"Origin {oid} snap connector is {dist_m:.1f} m (> {DEFAULT_MAX_SNAP_DISTANCE_M:.0f} m)")
        origins.append({
            "id": oid,
            "name": props.get("name", oid),
            "lon": lon,
            "lat": lat,
            "node_id": nid,
            "snap_distance_m": dist_m,
            "snap_warning": warn,
            "step_free": _parse_bool_tag(str(props.get("step_free", "unknown"))),
        })

    facilities: list[dict[str, Any]] = []
    seen_fac: set[str] = set()
    for idx, feat in enumerate(fac_gj.get("features", [])):
        props = feat.get("properties", {})
        fid = str(props.get("id") or feat.get("id") or f"F-{idx}")
        if fid in seen_fac:
            raise DatasetValidationError(f"Duplicate facility id '{fid}'")
        seen_fac.add(fid)
        stype = str(props.get("service_type") or props.get("category") or "").strip().lower()
        if not stype:
            raise DatasetValidationError(f"Facility '{fid}' missing service_type")
        lon, lat = _validate_lon_lat(feat["geometry"]["coordinates"], f"facilities.geojson:{idx}")
        nid, dist_m, warn = _snap_point_to_node(lon, lat, nodes, walk_nodes, to_utm)
        if nid is None:
            errors.append({"file": "facilities.geojson", "row": idx + 1, "message": f"Facility {fid} unsnapped"})
            continue
        if warn:
            data_gaps.append(f"Facility {fid} snap connector is {dist_m:.1f} m (> {DEFAULT_MAX_SNAP_DISTANCE_M:.0f} m)")
        closing = props.get("closing_sec")
        facilities.append({
            "id": fid,
            "name": props.get("name", fid),
            "service_type": stype,
            "lon": lon,
            "lat": lat,
            "node_id": nid,
            "snap_distance_m": dist_m,
            "snap_warning": warn,
            "step_free": _parse_bool_tag(str(props.get("step_free", "unknown"))),
            "closing_sec": int(closing) if closing is not None else None,
        })

    # Optional failures.json
    preset_failures: list[dict[str, Any]] = []
    flood_presets: list[dict[str, Any]] = []
    failures_path = raw_dir / "failures.json"
    if failures_path.is_file():
        f_doc = json.loads(failures_path.read_text(encoding="utf-8"))
        for f_item in f_doc.get("failures", []):
            ev = f_item.get("event", {})
            target = ev.get("target")
            unmapped = False
            if ev.get("kind") == "bridge_close" and target not in bridges:
                unmapped = True
            elif ev.get("kind") == "route_suspend" and target not in gtfs["routes"]:
                unmapped = True
            elif ev.get("kind") == "stop_close" and target not in gtfs["stops"]:
                unmapped = True
            if unmapped:
                data_gaps.append(f"Failure preset '{f_item.get('id')}' target '{target}' could not be mapped")
            preset_failures.append({**f_item, "unmapped": unmapped})
        flood_presets = f_doc.get("flood_presets", [])

    # Optional candidates.json
    candidates: list[dict[str, Any]] = []
    cand_path = raw_dir / "candidates.json"
    if cand_path.is_file():
        candidates = json.loads(cand_path.read_text(encoding="utf-8")).get("candidates", [])

    # Optional demand.json
    demand: list[dict[str, Any]] = []
    demand_path = raw_dir / "demand.json"
    if demand_path.is_file():
        demand = json.loads(demand_path.read_text(encoding="utf-8")).get("records", [])

    # Bounds from all nodes
    lons = [n["lon"] for n in nodes.values()]
    lats = [n["lat"] for n in nodes.values()]
    bounds = [min(lons), min(lats), max(lons), max(lats)]
    center = [(bounds[0] + bounds[2]) * 0.5, (bounds[1] + bounds[3]) * 0.5]

    # Available service dates
    cal_starts = [c["start_date"] for c in gtfs["calendars"].values()]
    cal_ends = [c["end_date"] for c in gtfs["calendars"].values()]
    avail_dates: list[str] = []
    if meta.get("available_dates"):
        avail_dates = list(meta["available_dates"])
    elif cal_starts and cal_ends:
        sd = datetime.strptime(min(cal_starts), "%Y%m%d")
        ed = min(datetime.strptime(max(cal_ends), "%Y%m%d"), sd + timedelta(days=14))
        cur = sd
        while cur <= ed:
            avail_dates.append(cur.strftime("%Y-%m-%d"))
            cur += timedelta(days=1)

    chosen_date = service_date or meta.get("default_service_date") or (avail_dates[0] if avail_dates else "2027-01-12")
    if not avail_dates:
        avail_dates = [chosen_date]

    input_digests = {
        p.name: _sha256_file(p)
        for p in sorted(raw_dir.iterdir())
        if p.is_file()
    }

    manifest = {
        "dataset_id": dataset_id,
        "name": meta.get("name", dataset_id),
        "description": meta.get("description", ""),
        "is_synthetic": bool(meta.get("is_synthetic", False)),
        "source": meta.get("source", f"raw/{dataset_id}"),
        "license": meta.get("license", "Check source terms before redistribution"),
        "attribution": meta.get("attribution", "Powered by ImmersiveMap · © OpenStreetMap contributors"),
        "timezone": gtfs["timezone"],
        "service_date": chosen_date,
        "available_dates": avail_dates,
        "bounds": bounds,
        "center": meta.get("center", center),
        "utm_epsg": utm_epsg,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "input_digests": input_digests,
        "data_gaps": data_gaps,
        "errors": errors,
        "assumptions": meta.get(
            "assumptions",
            [
                "Static schedule evaluation without live traffic, telemetry, or hydrological modelling.",
                "Walk speed default 1.25 m/s (4.5 km/h); minimum transfer buffer 3 min.",
                "Route lighting is informational only and not a guarantee of personal safety.",
            ],
        ),
        "counts": {
            "nodes": len(nodes),
            "segments": len(segments),
            "bridges": len(bridges),
            "origins": len(origins),
            "facilities": len(facilities),
            "stops": len(gtfs["stops"]),
            "routes": len(gtfs["routes"]),
            "trips": len(gtfs["trips"]),
            "candidates": len(candidates),
            "demand_records": len(demand),
        },
        "defaults": meta.get(
            "defaults",
            {
                "departure_sec": 8 * 3600,
                "visit_duration_sec": 30 * 60,
                "return_deadline_sec": 12 * 3600,
                "max_outbound_sec": 60 * 60,
                "max_walk_sec": 20 * 60,
                "max_buses": 3,
                "max_drivers": 3,
                "max_bus_hours": 16.0,
                "bus_capacity": 20,
            },
        ),
        "map_assets": meta.get(
            "map_assets",
            {
                "base_pmtiles": "/maps/base.pmtiles",
                "buildings_pmtiles": "/maps/buildings.pmtiles",
                "uses_fixture_tiles": True,
                "zoom": 15,
            },
        ),
    }

    payload = {
        "manifest": manifest,
        "nodes": nodes,
        "segments": segments,
        "bridges": bridges,
        "origins": origins,
        "facilities": facilities,
        "stops": gtfs["stops"],
        "routes": gtfs["routes"],
        "trips": gtfs["trips"],
        "calendars": gtfs["calendars"],
        "calendar_dates": gtfs["calendar_dates"],
        "shapes": gtfs["shapes"],
        "transfers": gtfs["transfers"],
        "candidates": candidates,
        "preset_failures": preset_failures,
        "demand": demand,
        "flood_presets": flood_presets,
    }

    # Atomic publish: stage in temp sibling dir, validate construction, then replace
    ds = Dataset(**payload, path=derived_dir)
    derived_dir.parent.mkdir(parents=True, exist_ok=True)
    tmp_dir = Path(tempfile.mkdtemp(prefix=f".{dataset_id}_", dir=derived_dir.parent))
    try:
        (tmp_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        (tmp_dir / "dataset.json").write_text(json.dumps(payload), encoding="utf-8")
        if derived_dir.exists():
            shutil.rmtree(derived_dir)
        tmp_dir.rename(derived_dir)
    except Exception:
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    ds.path = derived_dir
    return ds


def load_legacy_demo_as_dataset(demo_path: Path = DEMO_JSON_PATH) -> Dataset:
    """Wrap the unchanged data/demo.json regression fixture into the unified Dataset schema."""
    raw = json.loads(demo_path.read_text(encoding="utf-8"))
    center = raw["center"]
    utm_epsg = _utm_epsg_for_lon_lat(center[0], center[1])
    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{utm_epsg}", always_xy=True)

    nodes: dict[str, dict[str, Any]] = {}
    for nid, (lon, lat) in raw["nodes"].items():
        x, y = to_utm.transform(lon, lat)
        nodes[nid] = {"id": nid, "name": f"Zone {nid}", "lon": lon, "lat": lat, "x": x, "y": y, "kind": "zone", "wheelchair": "yes"}

    segments: list[dict[str, Any]] = []
    bridges: dict[str, dict[str, Any]] = {}
    candidates: list[dict[str, Any]] = []
    routes: dict[str, dict[str, Any]] = {}
    trips: list[dict[str, Any]] = []
    stops: dict[str, dict[str, Any]] = {
        nid: {
            "id": f"STOP-{nid}",
            "name": f"Stop {nid}",
            "lon": n["lon"],
            "lat": n["lat"],
            "node_id": nid,
            "snap_distance_m": 0.0,
            "snap_warning": False,
            "wheelchair_boarding": "1",
            "approved_shuttle": True,
        }
        for nid, n in nodes.items()
    }

    for i, (a, b, minutes, kind) in enumerate(raw["links"]):
        na, nb = nodes[a], nodes[b]
        length_m = math.hypot(nb["x"] - na["x"], nb["y"] - na["y"])
        sec = float(minutes) * 60.0
        phys_id = f"DEMO-{a}{b}"
        bridge_id = f"BR-{a}{b}" if kind == "bridge" else None
        walk_ok = kind in ("walk", "bridge")
        bus_ok = kind in ("bus", "bridge", "shuttle", "walk")
        if kind == "shuttle":
            candidates.append({
                "id": f"SH-{a}{b}",
                "name": f"Shuttle {a}–{b}",
                "origin_stop_id": f"STOP-{a}",
                "hub_stop_id": f"STOP-{b}",
                "headway_sec": int(max(600, sec * 2 + 240)),
                "dwell_sec": 120,
                "turnaround_sec": 120,
                "depot_access_sec": 0,
                "wheelchair_accessible": "yes",
                "road_suitability": "approved",
                "approved": True,
                "fixed_outbound_sec": sec,
                "fixed_return_sec": sec,
                "notes": "Regression fixture spare shuttle corridor.",
                "synthetic": True,
            })
            continue
        for u, v, dkey in ((a, b, "fwd"), (b, a, "rev")):
            nu, nv = nodes[u], nodes[v]
            sid = f"DEMO-{a}{b}-{dkey}"
            segments.append({
                "id": sid,
                "physical_id": phys_id,
                "osm_way_id": str(i),
                "u": u,
                "v": v,
                "key": dkey,
                "coords": [[nu["lon"], nu["lat"]], [nv["lon"], nv["lat"]]],
                "length_m": length_m,
                "walk_sec": sec,
                "bus_sec": sec,
                "walk_allowed": walk_ok,
                "bus_allowed": bus_ok,
                "oneway": False,
                "bridge_id": bridge_id,
                "layer": 1 if kind == "bridge" else 0,
                "name": f"{kind.title()} {a}–{b}",
                "kind": kind,
                "highway": kind,
                "lit": "yes",
                "step_free": "yes",
                "road_suitability": "approved",
            })
            if bridge_id:
                bridges.setdefault(bridge_id, {"id": bridge_id, "name": f"Bridge {a}–{b}", "layer": 1, "segment_ids": []})["segment_ids"].append(sid)
        if kind == "bus":
            rid = f"R-{a}{b}"
            routes[rid] = {"id": rid, "short_name": f"{a}{b}", "long_name": f"Bus {a}–{b}", "route_type": "3", "color": "006B61"}
            for k, dep in enumerate(range(8 * 3600, 12 * 3600 + 1, 600)):
                for d_idx, (u, v) in enumerate(((a, b), (b, a))):
                    trips.append({
                        "id": f"{rid}-{d_idx}-{k}",
                        "route_id": rid,
                        "service_id": "DEMO",
                        "direction_id": str(d_idx),
                        "wheelchair_accessible": "1",
                        "shape_id": None,
                        "stop_times": [
                            {"stop_id": f"STOP-{u}", "arrival_sec": dep, "departure_sec": dep, "stop_sequence": 1, "pickup_type": "0", "drop_off_type": "0"},
                            {"stop_id": f"STOP-{v}", "arrival_sec": dep + int(sec), "departure_sec": dep + int(sec), "stop_sequence": 2, "pickup_type": "0", "drop_off_type": "0"},
                        ],
                        "leg_segments": [[f"DEMO-{a}{b}-{'fwd' if d_idx == 0 else 'rev'}"]],
                        "segment_ids": [f"DEMO-{a}{b}-fwd", f"DEMO-{a}{b}-rev"],
                        "ambiguous_segments": False,
                        "is_estimated_frequency": False,
                    })

    origins = [
        {"id": nid, "name": f"Zone {nid}", "lon": n["lon"], "lat": n["lat"], "node_id": nid, "snap_distance_m": 0.0, "snap_warning": False, "step_free": "yes"}
        for nid, n in nodes.items()
    ]
    facilities = [
        {"id": f"FAC-{stype.upper()}", "name": f"{stype.title()} ({nid})", "service_type": stype, "lon": nodes[nid]["lon"], "lat": nodes[nid]["lat"], "node_id": nid, "snap_distance_m": 0.0, "snap_warning": False, "step_free": "yes", "closing_sec": None}
        for stype, nid in raw["services"].items()
    ]
    lons = [n["lon"] for n in nodes.values()]
    lats = [n["lat"] for n in nodes.values()]
    manifest = {
        "dataset_id": "demo",
        "name": raw["name"],
        "description": "Original M0 6-zone regression fixture wrapped for the unified manifest API.",
        "is_synthetic": True,
        "source": "data/demo.json",
        "license": "Team internal fixture",
        "attribution": "Powered by ImmersiveMap · © OpenStreetMap contributors",
        "timezone": "Asia/Kolkata",
        "service_date": "2027-01-12",
        "available_dates": ["2027-01-12"],
        "bounds": [min(lons), min(lats), max(lons), max(lats)],
        "center": center,
        "utm_epsg": utm_epsg,
        "created_at": "2026-12-27T00:00:00+00:00",
        "input_digests": {"demo.json": _sha256_file(demo_path)},
        "data_gaps": ["Synthetic fixture; no real passengers, traffic, or GTFS source."],
        "errors": [],
        "assumptions": ["Wrapped legacy demo.json; use /api/demo for exact static M0 regression checks."],
        "counts": {
            "nodes": len(nodes),
            "segments": len(segments),
            "bridges": len(bridges),
            "origins": len(origins),
            "facilities": len(facilities),
            "stops": len(stops),
            "routes": len(routes),
            "trips": len(trips),
            "candidates": len(candidates),
            "demand_records": 0,
        },
        "defaults": {
            "departure_sec": 8 * 3600,
            "visit_duration_sec": 15 * 60,
            "return_deadline_sec": 12 * 3600,
            "max_outbound_sec": 60 * 60,
            "max_walk_sec": 25 * 60,
            "max_buses": 2,
            "max_drivers": 2,
            "max_bus_hours": 8.0,
            "bus_capacity": 20,
        },
        "map_assets": {
            "base_pmtiles": "/maps/base.pmtiles",
            "buildings_pmtiles": "/maps/buildings.pmtiles",
            "uses_fixture_tiles": True,
            "zoom": 15,
        },
    }
    return Dataset(
        manifest=manifest,
        nodes=nodes,
        segments=segments,
        bridges=bridges,
        origins=origins,
        facilities=facilities,
        stops=stops,
        routes=routes,
        trips=trips,
        calendars={"DEMO": {"start_date": "20270101", "end_date": "20271231", "monday": True, "tuesday": True, "wednesday": True, "thursday": True, "friday": True, "saturday": True, "sunday": True}},
        calendar_dates={},
        shapes={},
        transfers=[],
        candidates=candidates,
        preset_failures=[
            {"id": "bridge-ac", "name": "Close bridge A–C", "description": "Blocks both directions of bridge A–C.", "event": {"kind": "bridge_close", "target": "BR-AC", "modes": ["walk", "bus"]}},
            {"id": "flood-cd", "name": "Flood road C–D", "description": "Pre-mapped fixture flood polygon covering C–D.", "event": {"kind": "flood_polygon", "polygon": raw["flood"], "assumed_closure": True}},
            {"id": "bus-ce", "name": "Suspend bus C–E", "description": "Suspends bus route R-CE.", "event": {"kind": "route_suspend", "target": "R-CE"}},
        ],
        demand=[],
        flood_presets=[{"id": "fixture-cd", "name": "Fixture flood (C–D)", "polygon": raw["flood"]}],
        path=demo_path,
    )


_DATASET_CACHE: dict[str, Dataset] = {}
_DATASET_LOCK = threading.RLock()


def load_dataset(path_or_id: str | Path, force_reload: bool = False) -> Dataset:
    """Load a dataset safely when API requests arrive concurrently."""
    with _DATASET_LOCK:
        return _load_dataset(path_or_id, force_reload)


def _load_dataset(path_or_id: str | Path, force_reload: bool = False) -> Dataset:
    """Load a dataset by ID (from derived/, fixtures/, or 'demo') or direct path."""
    key = str(path_or_id)
    if not force_reload and key in _DATASET_CACHE:
        return _DATASET_CACHE[key]

    p = Path(path_or_id)
    if p.is_file() and p.suffix == ".json":
        raw = json.loads(p.read_text(encoding="utf-8"))
        if "manifest" in raw and "segments" in raw:
            ds = Dataset(**raw, path=p.parent)
        else:
            ds = load_legacy_demo_as_dataset(p)
    elif p.is_dir():
        if (p / "dataset.json").is_file():
            payload = json.loads((p / "dataset.json").read_text(encoding="utf-8"))
            ds = Dataset(**payload, path=p)
        elif (p / "district.osm").is_file():
            derived = DERIVED_DIR / p.name
            ds = ingest_raw_dataset(p, derived, p.name)
        else:
            raise DatasetValidationError(f"Unrecognized dataset directory: {p}")
    else:
        did = str(path_or_id)
        if did == "demo":
            ds = load_legacy_demo_as_dataset(DEMO_JSON_PATH)
        elif (DERIVED_DIR / did / "dataset.json").is_file():
            payload = json.loads((DERIVED_DIR / did / "dataset.json").read_text(encoding="utf-8"))
            ds = Dataset(**payload, path=DERIVED_DIR / did)
        elif (FIXTURES_DIR / did).is_dir():
            ds = ingest_raw_dataset(FIXTURES_DIR / did, DERIVED_DIR / did, did)
        elif (RAW_DIR / did).is_dir():
            ds = ingest_raw_dataset(RAW_DIR / did, DERIVED_DIR / did, did)
        else:
            raise DatasetValidationError(f"Dataset '{did}' not found")

    _DATASET_CACHE[key] = ds
    _DATASET_CACHE[ds.dataset_id] = ds
    return ds


def list_datasets() -> list[dict[str, Any]]:
    """Discover all available datasets across derived/, fixtures/, raw/, and legacy demo."""
    found: dict[str, dict[str, Any]] = {}

    # Always include built-in fixtures
    for root_dir in (DERIVED_DIR, FIXTURES_DIR, RAW_DIR):
        if not root_dir.is_dir():
            continue
        for sub in sorted(root_dir.iterdir()):
            if not sub.is_dir() or sub.name.startswith("."):
                continue
            if sub.name in found:
                continue
            try:
                ds = load_dataset(sub.name)
                found[ds.dataset_id] = ds.public_manifest()
            except Exception as exc:
                found[sub.name] = {
                    "dataset_id": sub.name,
                    "name": sub.name,
                    "error": str(exc),
                    "invalid": True,
                }

    demo_ds = load_dataset("demo")
    found["demo"] = demo_ds.public_manifest()
    return list(found.values())


def clear_dataset_cache() -> None:
    _DATASET_CACHE.clear()
