"""Unified facility discovery, OSM merging, deduplication, and entrance connectors.

One source of truth for map markers (fire stations, hospitals, schools, markets)
and emergency vehicle base/driveway access across reloads.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points

from backend.config import ROOT
from backend.dataset import Dataset

OVERPASS_PATH = ROOT / "data" / "city_raw" / "panjim_overpass.json"

FACILITY_STYLE: dict[str, dict[str, str]] = {
    "fire_station": {
        "category": "fire_station",
        "label": "Fire Station",
        "color": "#F97316",
        "icon": "flame",
        "description": "Fire & rescue station",
    },
    "hospital": {
        "category": "hospital",
        "label": "Hospital",
        "color": "#0891B2",
        "icon": "medical_cross",
        "description": "Hospital / medical facility",
    },
    "school": {
        "category": "school",
        "label": "School",
        "color": "#8B5CF6",
        "icon": "graduation_cap",
        "description": "School / educational campus",
    },
    "market": {
        "category": "market",
        "label": "Market",
        "color": "#16A34A",
        "icon": "shopping_basket",
        "description": "Marketplace / food distribution",
    },
}

_AMENITY_TO_CATEGORY: dict[str, str] = {
    "fire_station": "fire_station",
    "hospital": "hospital",
    "school": "school",
    "marketplace": "market",
    "market": "market",
}

_STOP_WORDS = {
    "the", "of", "and", "in", "govt", "government", "higher", "secondary",
    "high", "primary", "school", "hospital", "market", "marketplace", "fire",
    "station", "dr", "ltd", "pvt", "p", "center", "centre", "clinic",
    "english", "goa", "panaji", "panjim", "base",
}


def _norm_name(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (raw or "").lower()).strip()


def _name_tokens(raw: str) -> set[str]:
    return {t for t in _norm_name(raw).split() if t and t not in _STOP_WORDS and len(t) >= 2}


def _stable_id(prefix: str, key: str) -> str:
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()[:8].upper()
    return f"{prefix}-{digest}"


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    dx = (lon2 - lon1) * 111320.0 * math.cos(math.radians((lat1 + lat2) * 0.5))
    dy = (lat2 - lat1) * 110540.0
    return math.hypot(dx, dy)


def _names_similar(a: str, b: str) -> bool:
    na, nb = _norm_name(a), _norm_name(b)
    if not na or not nb:
        return False
    if na == nb or na in nb or nb in na:
        return True
    ta, tb = _name_tokens(a), _name_tokens(b)
    if not ta or not tb:
        return False
    inter = ta & tb
    if not inter:
        return False
    return (len(inter) / min(len(ta), len(tb))) >= 0.6


def _polygon_representative_lonlat(coords: list[list[float]]) -> tuple[float, float] | None:
    if len(coords) < 3:
        return None
    ring = list(coords)
    if ring[0] != ring[-1]:
        ring.append(ring[0])
    if len(ring) < 4:
        return None
    try:
        poly = Polygon(ring)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty:
            return None
        rp = poly.representative_point()
        return round(float(rp.x), 6), round(float(rp.y), 6)
    except Exception:
        avg_lon = sum(c[0] for c in coords) / len(coords)
        avg_lat = sum(c[1] for c in coords) / len(coords)
        return round(avg_lon, 6), round(avg_lat, 6)


def find_vehicle_entrance(
    ds: Dataset,
    lon: float,
    lat: float,
    max_snap_m: float = 250.0,
) -> dict[str, Any]:
    """Find a verified road-side vehicle entrance, access graph node, driveway connector,
    and distinct parking slots beside the mapped entrance (kept separate from marker point).
    """
    assert ds.to_utm is not None and ds.to_wgs is not None
    px, py = ds.to_utm.transform(lon, lat)
    pt = Point(px, py)

    best_seg: dict[str, Any] | None = None
    best_dist = float("inf")
    best_snap_utm: tuple[float, float] = (px, py)

    for seg in ds.segments:
        if not seg.get("bus_allowed", False):
            continue
        coords = seg.get("coords") or []
        if len(coords) < 2:
            continue
        utm_pts = [ds.to_utm.transform(c[0], c[1]) for c in coords]
        line = LineString(utm_pts)
        d = pt.distance(line)
        if d < best_dist:
            best_dist = d
            best_seg = seg
            _, nearest_on_line = nearest_points(pt, line)
            best_snap_utm = (float(nearest_on_line.x), float(nearest_on_line.y))

    # Fallback to any node if no bus_allowed segment exists
    if best_seg is None:
        if not ds.nodes:
            return {
                "entrance_coord": [round(lon, 6), round(lat, 6)],
                "access_coord": [round(lon, 6), round(lat, 6)],
                "graph_access_node_id": None,
                "access_edge_id": None,
                "snap_distance_m": 9999.0,
                "driveway_connector": {
                    "coordinates": [[round(lon, 6), round(lat, 6)]],
                    "length_m": 0.0,
                    "valid": False,
                    "reason": "no_routable_vehicle_network",
                },
                "parking_slots": [[round(lon, 6), round(lat, 6)]],
                "access_valid": False,
                "access_reason": "no_routable_vehicle_network",
            }
        node_id = min(ds.nodes.keys(), key=lambda nid: math.hypot(ds.nodes[nid]["x"] - px, ds.nodes[nid]["y"] - py))
        sn = ds.nodes[node_id]
        d_m = math.hypot(sn["x"] - px, sn["y"] - py)
        valid = d_m <= max_snap_m
        return {
            "entrance_coord": [round(sn["lon"], 6), round(sn["lat"], 6)],
            "access_coord": [round(sn["lon"], 6), round(sn["lat"], 6)],
            "graph_access_node_id": node_id,
            "access_edge_id": None,
            "snap_distance_m": round(d_m, 1),
            "driveway_connector": {
                "coordinates": [[round(lon, 6), round(lat, 6)], [round(sn["lon"], 6), round(sn["lat"], 6)]],
                "length_m": round(d_m, 1),
                "valid": valid,
                "reason": None if valid else f"snap_exceeds_{int(max_snap_m)}m",
            },
            "parking_slots": [[round(sn["lon"], 6), round(sn["lat"], 6)]],
            "access_valid": valid,
            "access_reason": None if valid else f"snap_exceeds_{int(max_snap_m)}m",
        }

    # Pick the closest endpoint of the best routable segment as the graph access node
    u_id, v_id = best_seg["u"], best_seg["v"]
    un, vn = ds.nodes[u_id], ds.nodes[v_id]
    du = math.hypot(un["x"] - best_snap_utm[0], un["y"] - best_snap_utm[1])
    dv = math.hypot(vn["x"] - best_snap_utm[0], vn["y"] - best_snap_utm[1])
    access_node_id = u_id if du <= dv else v_id
    access_node = ds.nodes[access_node_id]

    # Compute road tangent vector & inward normal from snapped road point toward facility marker
    ax_u, ay_u = ds.to_utm.transform(best_seg["coords"][0][0], best_seg["coords"][0][1])
    bx_u, by_u = ds.to_utm.transform(best_seg["coords"][-1][0], best_seg["coords"][-1][1])
    seg_len = max(1e-3, math.hypot(bx_u - ax_u, by_u - ay_u))
    tx, ty = (bx_u - ax_u) / seg_len, (by_u - ay_u) / seg_len

    # Vector from road point to facility marker
    vx, vy = px - best_snap_utm[0], py - best_snap_utm[1]
    vdist = math.hypot(vx, vy)
    if vdist > 1.0:
        inward_x, inward_y = vx / vdist, vy / vdist
    else:
        # Perpendicular left-hand fallback if marker sits right on road center
        inward_x, inward_y = -ty, tx

    # Keep entrance coordinate separate from marker: pull slightly off road curb (3–10 m toward building)
    ent_off = min(max(3.5, vdist * 0.25), max(3.5, vdist - 2.0)) if vdist > 4.0 else 3.0
    ent_ux = best_snap_utm[0] + inward_x * ent_off
    ent_uy = best_snap_utm[1] + inward_y * ent_off
    ent_lon, ent_lat = ds.to_wgs.transform(ent_ux, ent_uy)
    snap_lon, snap_lat = ds.to_wgs.transform(best_snap_utm[0], best_snap_utm[1])

    # Build 4 distinct parking bay slots beside the mapped vehicle entrance, spaced 5.2 m apart along road tangent
    parking_slots: list[list[float]] = []
    park_depth = ent_off + 2.5 if vdist > 8.0 else ent_off + 1.0
    for slot_idx in range(4):
        along = (slot_idx - 1.5) * 5.2
        slot_ux = best_snap_utm[0] + inward_x * park_depth + tx * along
        slot_uy = best_snap_utm[1] + inward_y * park_depth + ty * along
        slon, slat = ds.to_wgs.transform(slot_ux, slot_uy)
        parking_slots.append([round(float(slon), 6), round(float(slat), 6)])

    # Build legal driveway connector geometry from entrance -> snapped road point -> graph access node
    drive_coords: list[list[float]] = [
        [round(float(ent_lon), 6), round(float(ent_lat), 6)],
        [round(float(snap_lon), 6), round(float(snap_lat), 6)],
    ]
    if _haversine_m(snap_lon, snap_lat, access_node["lon"], access_node["lat"]) > 1.5:
        drive_coords.append([round(float(access_node["lon"]), 6), round(float(access_node["lat"]), 6)])

    drive_len = sum(
        _haversine_m(drive_coords[i][0], drive_coords[i][1], drive_coords[i + 1][0], drive_coords[i + 1][1])
        for i in range(len(drive_coords) - 1)
    )
    valid = best_dist <= max_snap_m
    return {
        "entrance_coord": [round(float(ent_lon), 6), round(float(ent_lat), 6)],
        "access_coord": [round(float(access_node["lon"]), 6), round(float(access_node["lat"]), 6)],
        "graph_access_node_id": access_node_id,
        "access_edge_id": best_seg["id"],
        "snap_distance_m": round(float(best_dist), 1),
        "driveway_connector": {
            "coordinates": drive_coords,
            "length_m": round(float(drive_len), 1),
            "valid": valid,
            "reason": None if valid else f"nearest_routable_road_too_far:{best_dist:.0f}m",
        },
        "parking_slots": parking_slots,
        "access_valid": valid,
        "access_reason": None if valid else f"nearest_routable_road_too_far:{best_dist:.0f}m",
    }


def _extract_osm_overpass_facilities(overpass_path: Path) -> list[dict[str, Any]]:
    if not overpass_path.is_file():
        return []
    raw = json.loads(overpass_path.read_text(encoding="utf-8"))
    out: list[dict[str, Any]] = []
    elements = raw.get("elements", [])
    nodes_by_id = {e["id"]: (e["lon"], e["lat"]) for e in elements if e.get("type") == "node" and "lon" in e}

    for e in elements:
        tags = e.get("tags") or {}
        am = str(tags.get("amenity") or "").strip().lower()
        cat = _AMENITY_TO_CATEGORY.get(am)
        if not cat:
            continue
        name = (tags.get("name") or "").strip() or f"Unnamed {FACILITY_STYLE[cat]['label']} ({e['id']})"
        lon: float | None = None
        lat: float | None = None
        geom_kind = "point"

        if e.get("type") == "node" and "lon" in e and "lat" in e:
            lon, lat = round(float(e["lon"]), 6), round(float(e["lat"]), 6)
        elif e.get("type") == "way":
            geom_kind = "polygon"
            pts: list[list[float]] = []
            if e.get("geometry"):
                pts = [[float(p["lon"]), float(p["lat"])] for p in e["geometry"]]
            elif e.get("nodes"):
                pts = [list(nodes_by_id[nid]) for nid in e["nodes"] if nid in nodes_by_id]
            rp = _polygon_representative_lonlat(pts)
            if rp:
                lon, lat = rp
            elif "center" in e:
                lon, lat = round(float(e["center"]["lon"]), 6), round(float(e["center"]["lat"]), 6)
        elif e.get("type") == "relation":
            geom_kind = "polygon"
            if "center" in e:
                lon, lat = round(float(e["center"]["lon"]), 6), round(float(e["center"]["lat"]), 6)
            elif e.get("members"):
                pts = []
                for m in e["members"]:
                    if m.get("geometry"):
                        pts.extend([[float(p["lon"]), float(p["lat"])] for p in m["geometry"]])
                rp = _polygon_representative_lonlat(pts)
                if rp:
                    lon, lat = rp

        if lon is None or lat is None:
            continue
        osm_key = f"{e['type']}/{e['id']}"
        out.append({
            "osm_id": osm_key,
            "name": name,
            "category": cat,
            "lon": lon,
            "lat": lat,
            "source": "osm",
            "source_label": f"OpenStreetMap {osm_key}",
            "is_synthetic": False,
            "geometry_kind": geom_kind,
            "tags": {k: tags[k] for k in ("amenity", "name", "phone", "emergency", "opening_hours", "wheelchair") if k in tags},
        })
    return out


def _extract_district_osm_facilities(osm_path: Path) -> list[dict[str, Any]]:
    if not osm_path.is_file():
        return []
    try:
        tree = ET.parse(osm_path)
    except Exception:
        return []
    root = tree.getroot()
    nodes: dict[str, tuple[float, float]] = {}
    for nd in root.findall("node"):
        if "lat" in nd.attrib and "lon" in nd.attrib:
            nodes[nd.attrib["id"]] = (float(nd.attrib["lon"]), float(nd.attrib["lat"]))

    out: list[dict[str, Any]] = []
    for tag_name in ("node", "way", "relation"):
        for el in root.findall(tag_name):
            tags = {t.attrib["k"]: t.attrib["v"] for t in el.findall("tag")}
            am = str(tags.get("amenity") or "").strip().lower()
            cat = _AMENITY_TO_CATEGORY.get(am)
            if not cat:
                continue
            eid = el.attrib.get("id", "0")
            name = (tags.get("name") or "").strip() or f"Unnamed {FACILITY_STYLE[cat]['label']} ({eid})"
            lon = lat = None
            geom_kind = "point"
            if tag_name == "node" and eid in nodes:
                lon, lat = nodes[eid]
            elif tag_name == "way":
                geom_kind = "polygon"
                pts = [list(nodes[nr.attrib["ref"]]) for nr in el.findall("nd") if nr.attrib.get("ref") in nodes]
                rp = _polygon_representative_lonlat(pts)
                if rp:
                    lon, lat = rp
            if lon is None or lat is None:
                continue
            osm_key = f"{tag_name}/{eid}"
            out.append({
                "osm_id": osm_key,
                "name": name,
                "category": cat,
                "lon": round(lon, 6),
                "lat": round(lat, 6),
                "source": "osm",
                "source_label": f"district.osm {osm_key}",
                "is_synthetic": False,
                "geometry_kind": geom_kind,
                "tags": {k: tags[k] for k in ("amenity", "name", "emergency") if k in tags},
            })
    return out


def load_unified_facilities(
    ds: Dataset,
    station_overrides: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Return deduplicated canonical facilities (fire_station, hospital, school, market).

    Merge priority:
      1. Organizer facilities from active dataset (facilities.geojson)
      2. Local OSM nodes, ways, and relations (panjim_overpass.json or district.osm)
      3. Explicitly labeled synthetic emergency bases (e.g., fire station when absent from OSM)
    """
    overrides = station_overrides or {}
    merged: list[dict[str, Any]] = []

    def _is_duplicate(cand_cat: str, cand_name: str, cand_lon: float, cand_lat: float, cand_osm: str | None) -> dict[str, Any] | None:
        for existing in merged:
            if existing["category"] != cand_cat:
                continue
            if cand_osm and existing.get("osm_id") == cand_osm:
                return existing
            d_m = _haversine_m(existing["lon"], existing["lat"], cand_lon, cand_lat)
            if d_m <= 35.0:
                return existing
            if d_m <= 140.0 and _names_similar(existing["name"], cand_name):
                return existing
        return None

    def _register(
        fac_id: str,
        name: str,
        category: str,
        lon: float,
        lat: float,
        source: str,
        source_label: str,
        is_synthetic: bool,
        osm_id: str | None = None,
        geometry_kind: str = "point",
        tags: dict[str, Any] | None = None,
        notes: str | None = None,
        station_id: str | None = None,
        supported_types: list[str] | None = None,
    ) -> dict[str, Any]:
        style = FACILITY_STYLE[category]
        access = find_vehicle_entrance(ds, lon, lat)
        ov = overrides.get(station_id or fac_id) or overrides.get(fac_id) or {}
        operational = bool(ov.get("operational", True))
        entrance_open = bool(ov.get("entrance_open", True))
        access_valid = bool(access["access_valid"]) and entrance_open
        access_reason = None if access_valid else ("entrance_closed_by_operator" if not entrance_open else access["access_reason"])

        rec = {
            "facility_id": fac_id,
            "station_id": station_id or fac_id,
            "name": name,
            "category": category,
            "category_label": style["label"],
            "color": style["color"],
            "icon": style["icon"],
            "lon": round(float(lon), 6),
            "lat": round(float(lat), 6),
            "location": {"type": "Point", "coordinates": [round(float(lon), 6), round(float(lat), 6)]},
            "entrance_coord": access["entrance_coord"],
            "access_coord": access["access_coord"],
            "graph_access_node_id": access["graph_access_node_id"],
            "access_edge_id": access["access_edge_id"],
            "snap_distance_m": access["snap_distance_m"],
            "driveway_connector": {
                **access["driveway_connector"],
                "valid": access_valid,
                "reason": access_reason,
            },
            "parking_slots": access["parking_slots"],
            "access_valid": access_valid,
            "access_reason": access_reason,
            "operational": operational,
            "entrance_open": entrance_open,
            "source": source,
            "source_label": source_label,
            "is_synthetic": is_synthetic,
            "osm_id": osm_id,
            "geometry_kind": geometry_kind,
            "tags": tags or {},
            "notes": notes,
            "supported_vehicle_types": supported_types or (["ambulance"] if category == "hospital" else ["fire_engine"] if category == "fire_station" else []),
            "merged_sources": [source_label],
        }
        merged.append(rec)
        return rec

    # 1. Organizer facilities first
    for f in ds.facilities:
        st_raw = str(f.get("service_type") or "").strip().lower()
        cat = _AMENITY_TO_CATEGORY.get(st_raw)
        if not cat:
            continue
        fid = str(f.get("id") or _stable_id("FAC", f"{cat}:{f.get('name','')}:{f['lon']}:{f['lat']}"))
        # Preserve canonical IDs for Panjim hospital base so station bindings stay deterministic
        mapped_sid: str | None = None
        if ds.dataset_id == "panjim-osm" and fid == "F-HOSP":
            mapped_sid = "ST-HOSP-CMM"
        _register(
            fac_id=fid,
            name=f.get("name") or fid,
            category=cat,
            lon=float(f["lon"]),
            lat=float(f["lat"]),
            source="organizer",
            source_label=f"Dataset facilities.geojson ({fid})",
            is_synthetic=bool(ds.manifest.get("is_synthetic", False)),
            geometry_kind="point",
            station_id=mapped_sid,
            supported_types=["ambulance"] if cat == "hospital" else (["fire_engine"] if cat == "fire_station" else []),
        )

    # 2. Local OSM nodes, ways, and relations
    osm_items = (
        _extract_osm_overpass_facilities(OVERPASS_PATH)
        if ds.dataset_id == "panjim-osm"
        else (_extract_district_osm_facilities(ds.path / "district.osm") if ds.path else [])
    )
    for item in osm_items:
        dup = _is_duplicate(item["category"], item["name"], item["lon"], item["lat"], item.get("osm_id"))
        if dup is not None:
            dup["merged_sources"].append(item["source_label"])
            if not dup.get("osm_id") and item.get("osm_id"):
                dup["osm_id"] = item["osm_id"]
            continue
        fac_id = _stable_id("FAC", f"{ds.dataset_id}:{item['category']}:{item.get('osm_id') or item['name']}")
        mapped_sid = None
        if ds.dataset_id == "panjim-osm" and item["category"] == "hospital" and "rajadhyaksha" in item["name"].lower():
            mapped_sid = "ST-HOSP-RAJ"
        _register(
            fac_id=fac_id,
            name=item["name"],
            category=item["category"],
            lon=item["lon"],
            lat=item["lat"],
            source=item["source"],
            source_label=item["source_label"],
            is_synthetic=False,
            osm_id=item.get("osm_id"),
            geometry_kind=item.get("geometry_kind", "point"),
            tags=item.get("tags"),
            station_id=mapped_sid,
            supported_types=["ambulance"] if item["category"] == "hospital" else (["fire_engine"] if item["category"] == "fire_station" else []),
        )

    # 3. Guarantee at least one labeled synthetic fire station if none mapped in local OSM
    if not any(f["category"] == "fire_station" for f in merged):
        if ds.dataset_id == "panjim-osm":
            _register(
                fac_id="ST-FIRE-STINEZ",
                name="St. Inez Fire Station",
                category="fire_station",
                lon=73.81923,
                lat=15.49129,
                source="synthetic",
                source_label="Synthetic depot (no amenity=fire_station in local OSM snapshot)",
                is_synthetic=True,
                notes="Local panjim_overpass.json contains 0 amenity=fire_station features; synthetic base added for demonstration.",
                station_id="ST-FIRE-STINEZ",
                supported_types=["fire_engine"],
            )
        else:
            w, s, e, n = ds.manifest["bounds"]
            cx, cy = (w + e) * 0.5, (s + n) * 0.5
            dx, dy = (e - w) * 0.3, (n - s) * 0.3
            _register(
                fac_id="ST-FIRE-1",
                name="Fire Station (Synthetic)",
                category="fire_station",
                lon=cx - dx * 0.8,
                lat=cy - dy * 0.6,
                source="synthetic",
                source_label="Synthetic depot (no amenity=fire_station in dataset)",
                is_synthetic=True,
                station_id="ST-FIRE-1",
                supported_types=["fire_engine"],
            )

    # Sort deterministically: fire_station, hospital, school, market, then name
    cat_order = {"fire_station": 0, "hospital": 1, "school": 2, "market": 3}
    merged.sort(key=lambda r: (cat_order.get(r["category"], 9), r["name"].lower(), r["facility_id"]))
    return merged


def summarize_facilities_with_fleet(
    facilities: list[dict[str, Any]],
    fleet: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_station: dict[str, list[dict[str, Any]]] = {}
    for v in fleet:
        sid = v.get("home_station_id") or v.get("station_id")
        if sid:
            by_station.setdefault(sid, []).append(v)

    out: list[dict[str, Any]] = []
    for fac in facilities:
        units = by_station.get(fac["station_id"], []) + (
            by_station.get(fac["facility_id"], []) if fac["facility_id"] != fac["station_id"] else []
        )
        seen_v: set[str] = set()
        dedup_units: list[dict[str, Any]] = []
        for u in units:
            if u["vehicle_id"] not in seen_v:
                seen_v.add(u["vehicle_id"])
                dedup_units.append(u)
        avail = sum(1 for u in dedup_units if u.get("status") == "available")
        busy = sum(1 for u in dedup_units if u.get("status") not in ("available", "out_of_service"))
        out.append({
            **fac,
            "vehicle_count": len(dedup_units),
            "available_count": avail,
            "busy_count": busy,
            "vehicles": [u["vehicle_id"] for u in dedup_units],
        })
    return out
