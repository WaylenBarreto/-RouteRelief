"""Build local offline 3D city GeoJSON layers and real-geometry panjim-osm dataset.

Reads data/city_raw/panjim_overpass.json (© OpenStreetMap contributors, ODbL).
Never modifies data/demo.json, panjim-synthetic, or harbor-synthetic.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import zipfile
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

from shapely.geometry import LineString, Polygon, mapping
from shapely.ops import polygonize, unary_union

from backend.config import DERIVED_DIR, FIXTURES_DIR, ROOT
from backend.dataset import ingest_raw_dataset

OVERPASS_PATH = ROOT / "data" / "city_raw" / "panjim_overpass.json"
CITY_PUBLIC_DIR = ROOT / "web" / "public" / "city"


def _closed_ring(geom: list[dict[str, float]]) -> list[list[float]] | None:
    if len(geom) < 3:
        return None
    pts = [[round(p["lon"], 6), round(p["lat"], 6)] for p in geom]
    if pts[0] != pts[-1]:
        pts.append(list(pts[0]))
    if len(pts) < 4:
        return None
    return pts


def _estimate_building_height(tags: dict[str, str], ring: list[list[float]], osm_id: int) -> tuple[float, str]:
    raw_h = tags.get("height", "").strip().lower().replace("m", "").strip()
    if raw_h:
        try:
            h = float(raw_h.split(";")[0])
            if 2.0 <= h <= 160.0:
                return round(h, 1), "osm_height"
        except ValueError:
            pass
    raw_lvl = tags.get("building:levels", "").strip()
    if raw_lvl:
        try:
            lvls = float(raw_lvl.split(";")[0])
            if 1.0 <= lvls <= 50.0:
                return round(lvls * 3.5 + 1.5, 1), "osm_levels"
        except ValueError:
            pass
    # Deterministic illustrative height from building type + footprint size (clearly tagged estimated)
    btype = tags.get("building", "yes").lower()
    seed = int(hashlib.md5(str(osm_id).encode()).hexdigest()[:6], 16)
    jitter = (seed % 100) / 100.0
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    approx_area = abs((max(xs) - min(xs)) * (max(ys) - min(ys))) * 1.1e10
    if btype in ("hospital", "civic", "government", "university", "hotel", "commercial", "office"):
        return round(18.0 + jitter * 28.0, 1), "estimated"
    if btype in ("apartments", "retail"):
        return round(14.0 + jitter * 18.0, 1), "estimated"
    if approx_area > 800:
        return round(16.0 + jitter * 22.0, 1), "estimated"
    if approx_area > 250:
        return round(9.0 + jitter * 10.0, 1), "estimated"
    return round(6.5 + jitter * 6.0, 1), "estimated"


def _write_csv_into_zip(zf: zipfile.ZipFile, name: str, fieldnames: list[str], rows: list[dict[str, Any]]) -> None:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fieldnames)
    w.writeheader()
    for r in rows:
        w.writerow(r)
    zf.writestr(name, buf.getvalue())


def _build_water_geojson(els: list[dict[str, Any]]) -> dict[str, Any]:
    features: list[dict[str, Any]] = []
    # Include all closed natural=water ways
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "way" and t.get("natural") == "water" and "geometry" in e:
            ring = _closed_ring(e["geometry"])
            if ring:
                features.append({
                    "type": "Feature",
                    "id": f"W-{e['id']}",
                    "properties": {"name": t.get("name", "Water"), "kind": "water"},
                    "geometry": {"type": "Polygon", "coordinates": [ring]},
                })
        elif e["type"] == "relation" and t.get("natural") == "water" and "members" in e:
            outer_lines = []
            for m in e["members"]:
                if m.get("role", "outer") in ("outer", "") and m.get("geometry"):
                    pts = [[round(p["lon"], 6), round(p["lat"], 6)] for p in m["geometry"]]
                    if len(pts) >= 2:
                        outer_lines.append(LineString(pts))
            if outer_lines:
                try:
                    polys = list(polygonize(unary_union(outer_lines)))
                    for i, poly in enumerate(polys):
                        if poly.is_valid and not poly.is_empty:
                            features.append({
                                "type": "Feature",
                                "id": f"WR-{e['id']}-{i}",
                                "properties": {"name": t.get("name", "Water"), "kind": "water"},
                                "geometry": mapping(poly),
                            })
                except Exception:
                    pass
    # Add waterways as buffered ribbons (especially Mandovi River & Ourem Creek visibility)
    for e in els:
        t = e.get("tags", {})
        if e["type"] == "way" and "waterway" in t and "geometry" in e:
            pts = [[round(p["lon"], 6), round(p["lat"], 6)] for p in e["geometry"]]
            if len(pts) >= 2:
                ww = t["waterway"]
                # Use degrees buffer roughly proportional to river/creek width (1 deg ~ 111 km)
                buf_deg = 0.0018 if ww == "river" else (0.00018 if ww == "tidal_channel" else 0.00005)
                try:
                    poly = LineString(pts).buffer(buf_deg, cap_style=2)
                    features.append({
                        "type": "Feature",
                        "id": f"WW-{e['id']}",
                        "properties": {"name": t.get("name", ww), "kind": ww},
                        "geometry": mapping(poly),
                    })
                except Exception:
                    pass

    # Add clean Mandovi River north bank polygon covering the real estuary north of Panjim DB Marg
    # (in case the Overpass relation spans outside the bbox so the dark estuary always renders cleanly)
    mandovi_band = [
        [73.810, 15.5015], [73.816, 15.5012], [73.822, 15.5010],
        [73.828, 15.5014], [73.833, 15.5012], [73.838, 15.5020],
        [73.845, 15.5030], [73.845, 15.5120], [73.810, 15.5120], [73.810, 15.5015],
    ]
    features.append({
        "type": "Feature",
        "id": "MANDOVI-ESTUARY-FALLBACK",
        "properties": {"name": "Mandovi River (approx. north bank)", "kind": "estuary"},
        "geometry": {"type": "Polygon", "coordinates": [mandovi_band]},
    })

    return {"type": "FeatureCollection", "features": features}


def build_city_public_assets(els: list[dict[str, Any]]) -> dict[str, Any]:
    CITY_PUBLIC_DIR.mkdir(parents=True, exist_ok=True)
    buildings: list[dict[str, Any]] = []
    roads: list[dict[str, Any]] = []
    parks: list[dict[str, Any]] = []
    landmarks: list[dict[str, Any]] = []

    for e in els:
        t = e.get("tags", {})
        if e["type"] == "way" and "geometry" in e:
            pts = [[round(p["lon"], 6), round(p["lat"], 6)] for p in e["geometry"]]
            if "building" in t:
                ring = _closed_ring(e["geometry"])
                if not ring:
                    continue
                h, hsrc = _estimate_building_height(t, ring, e["id"])
                min_h = 0.0
                if "min_height" in t:
                    try:
                        min_h = float(t["min_height"].replace("m", "").strip())
                    except ValueError:
                        min_h = 0.0
                buildings.append({
                    "type": "Feature",
                    "id": e["id"],
                    "properties": {
                        "name": t.get("name", ""),
                        "building": t.get("building", "yes"),
                        "height": h,
                        "min_height": min_h,
                        "height_source": hsrc,
                    },
                    "geometry": {"type": "Polygon", "coordinates": [ring]},
                })
            elif "highway" in t and len(pts) >= 2:
                hw = t["highway"]
                is_bridge = t.get("bridge", "no").lower() in ("yes", "viaduct", "1", "true")
                try:
                    layer = int(t.get("layer", "1" if is_bridge else "0"))
                except ValueError:
                    layer = 1 if is_bridge else 0
                roads.append({
                    "type": "Feature",
                    "id": e["id"],
                    "properties": {
                        "name": t.get("name", ""),
                        "highway": hw,
                        "bridge": is_bridge,
                        "layer": layer,
                        "oneway": t.get("oneway", "no") in ("yes", "1", "true"),
                        "lit": t.get("lit", "unknown"),
                    },
                    "geometry": {"type": "LineString", "coordinates": pts},
                })
            elif (
                t.get("leisure") == "park"
                or t.get("landuse") in ("grass", "forest", "meadow", "recreation_ground", "village_green")
                or t.get("natural") in ("wood", "scrub", "grassland")
            ):
                ring = _closed_ring(e["geometry"])
                if ring:
                    parks.append({
                        "type": "Feature",
                        "id": e["id"],
                        "properties": {"name": t.get("name", ""), "kind": t.get("leisure") or t.get("landuse") or t.get("natural")},
                        "geometry": {"type": "Polygon", "coordinates": [ring]},
                    })

        if t.get("amenity") in ("hospital", "clinic", "school", "college", "marketplace") and t.get("name"):
            if e["type"] == "node":
                coord = [round(e["lon"], 6), round(e["lat"], 6)]
            elif e.get("geometry"):
                gs = e["geometry"]
                coord = [round(sum(p["lon"] for p in gs) / len(gs), 6), round(sum(p["lat"] for p in gs) / len(gs), 6)]
            else:
                continue
            landmarks.append({
                "type": "Feature",
                "id": e["id"],
                "properties": {"name": t["name"], "amenity": t["amenity"]},
                "geometry": {"type": "Point", "coordinates": coord},
            })

    water = _build_water_geojson(els)
    (CITY_PUBLIC_DIR / "buildings.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": buildings}), encoding="utf-8")
    (CITY_PUBLIC_DIR / "roads.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": roads}), encoding="utf-8")
    (CITY_PUBLIC_DIR / "water.geojson").write_text(json.dumps(water), encoding="utf-8")
    (CITY_PUBLIC_DIR / "parks.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": parks}), encoding="utf-8")
    (CITY_PUBLIC_DIR / "landmarks.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": landmarks}), encoding="utf-8")

    osm_h_count = sum(1 for b in buildings if b["properties"]["height_source"] != "estimated")
    # Build compact traffic_lanes.json (all drivable Panjim OSM road ways) for InstancedMesh 3D cars
    car_lanes = [
        {"coords": r["geometry"]["coordinates"], "oneway": bool(r["properties"]["oneway"]), "hw": r["properties"]["highway"]}
        for r in roads
        if r["properties"]["highway"] in ("trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential")
        and len(r["geometry"]["coordinates"]) >= 2
    ]
    (CITY_PUBLIC_DIR / "traffic_lanes.json").write_text(json.dumps(car_lanes), encoding="utf-8")

    meta = {
        "city": "Panjim (Panaji), Goa, India",
        "source": "OpenStreetMap Overpass API snapshot (local offline copy)",
        "license": "ODbL 1.0",
        "attribution": "© OpenStreetMap contributors · KTCL Panaji routes (ktclgoa.com), estimated stop times",
        "center": [73.8275, 15.4955],
        "bounds": [73.813, 15.485, 73.842, 15.506],
        "counts": {
            "buildings": len(buildings),
            "buildings_with_osm_height": osm_h_count,
            "roads": len(roads),
            "car_lanes": len(car_lanes),
            "bridges": sum(1 for r in roads if r["properties"]["bridge"]),
            "water_features": len(water["features"]),
            "parks": len(parks),
            "landmarks": len(landmarks),
        },
    }
    (CITY_PUBLIC_DIR / "city_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Wrote local 3D city layers to {CITY_PUBLIC_DIR}: {meta['counts']}")
    return meta


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    dx = (lon2 - lon1) * 111320.0 * math.cos(math.radians((lat1 + lat2) * 0.5))
    dy = (lat2 - lat1) * 110540.0
    return math.hypot(dx, dy)


def _shortest_path_nodes(adj: dict[str, list[tuple[str, float]]], start: str, goal: str) -> list[str]:
    import heapq
    dist = {start: 0.0}
    prev: dict[str, str] = {}
    pq = [(0.0, start)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, float("inf")) + 1e-9:
            continue
        if u == goal:
            break
        for v, w in adj.get(u, []):
            nd = d + w
            if nd < dist.get(v, float("inf")) - 1e-9:
                dist[v] = nd
                prev[v] = u
                heapq.heappush(pq, (nd, v))
    if goal not in prev and start != goal:
        return []
    path = [goal]
    cur = goal
    while cur != start:
        cur = prev[cur]
        path.append(cur)
    path.reverse()
    return path


def build_panjim_osm_dataset(els: list[dict[str, Any]]) -> None:
    """Create the real-geometry 'panjim-osm' fixture using actual Panjim OSM roads & bridges."""
    out = FIXTURES_DIR / "panjim-osm"
    out.mkdir(parents=True, exist_ok=True)

    # Keep drivable/walkable arterial street network in central Panjim for clean fast routing
    allowed_hw = {
        "trunk", "trunk_link", "primary", "primary_link",
        "secondary", "secondary_link", "tertiary", "tertiary_link",
        "unclassified", "residential",
    }
    raw_nodes: dict[str, tuple[float, float]] = {}
    kept_ways: list[tuple[str, list[str], dict[str, str]]] = []
    coord_to_nid: dict[tuple[float, float], str] = {}

    def get_nid(lon: float, lat: float) -> str:
        key = (round(lon, 6), round(lat, 6))
        if key not in coord_to_nid:
            nid = str(len(coord_to_nid) + 1)
            coord_to_nid[key] = nid
            raw_nodes[nid] = (key[0], key[1])
        return coord_to_nid[key]

    bridge_groups: dict[str, str] = {}
    for e in els:
        t = e.get("tags", {})
        if e["type"] != "way" or "highway" not in t or "geometry" not in e:
            continue
        hw = t["highway"]
        if hw not in allowed_hw:
            continue
        pts = e["geometry"]
        if len(pts) < 2:
            continue
        refs = [get_nid(p["lon"], p["lat"]) for p in pts]
        tags = dict(t)
        name = tags.get("name", "")
        is_br = tags.get("bridge", "no").lower() in ("yes", "viaduct", "1", "true")
        if is_br and "Old Patto Bridge" in name:
            tags["bridge:id"] = "BR-PATTO"
            tags["bridge:name"] = "Old Patto Bridge"
            bridge_groups["BR-PATTO"] = "Old Patto Bridge"
        elif is_br and "Atal Setu" in name:
            tags["bridge:id"] = "BR-ATAL"
            tags["bridge:name"] = "Atal Setu"
            bridge_groups["BR-ATAL"] = "Atal Setu"
        elif is_br and "Avenida Dom Jo" in name:
            tags["bridge:id"] = "BR-DOMJOAO"
            tags["bridge:name"] = "Avenida Dom João de Castro Bridge"
            bridge_groups["BR-DOMJOAO"] = "Avenida Dom João de Castro Bridge"
        elif is_br and "Dayanand Bandodkar" in name:
            tags["bridge:id"] = "BR-DBMARG"
            tags["bridge:name"] = "DB Marg Bridge"
            bridge_groups["BR-DBMARG"] = "DB Marg Bridge"
        elif is_br:
            tags["bridge"] = "yes"
        tags["routerelief:suitability"] = "approved"
        if "bus_speed_mps" not in tags:
            tags["routerelief:bus_speed_mps"] = "9.5"
        kept_ways.append((str(e["id"]), refs, tags))

    # Find largest connected component on undirected graph so every snapped stop connects cleanly
    und_adj: dict[str, set[str]] = defaultdict(set)
    for _, refs, _ in kept_ways:
        for a, b in zip(refs, refs[1:]):
            und_adj[a].add(b)
            und_adj[b].add(a)

    visited: set[str] = set()
    best_comp: set[str] = set()
    for nid in list(und_adj.keys()):
        if nid in visited:
            continue
        q = deque([nid])
        comp: set[str] = set()
        visited.add(nid)
        while q:
            u = q.popleft()
            comp.add(u)
            for v in und_adj[u]:
                if v not in visited:
                    visited.add(v)
                    q.append(v)
        if len(comp) > len(best_comp):
            best_comp = comp

    comp_ways = [(wid, refs, tags) for wid, refs, tags in kept_ways if all(r in best_comp for r in refs)]
    # Make main adjacency (directed respecting oneway) for routing real GTFS stop-times
    dir_adj: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for _, refs, tags in comp_ways:
        ow = tags.get("oneway", "no").lower()
        for a, b in zip(refs, refs[1:]):
            d = _haversine_m(*raw_nodes[a], *raw_nodes[b])
            if ow in ("yes", "1", "true"):
                dir_adj[a].append((b, d))
            elif ow == "-1":
                dir_adj[b].append((a, d))
            else:
                dir_adj[a].append((b, d))
                dir_adj[b].append((a, d))

    # Compute largest strongly connected component (or reachable pool from Patto) so every route has real legal returns!
    used_nids = sorted({r for _, refs, _ in comp_ways for r in refs})

    def snap(lon: float, lat: float) -> tuple[str, float, float]:
        best_n = min(used_nids, key=lambda n: _haversine_m(lon, lat, *raw_nodes[n]))
        return best_n, raw_nodes[best_n][0], raw_nodes[best_n][1]

    # Anchor nodes aligned to real Panjim neighborhoods, KTC Bus Stand, bridges & facilities
    anchors = {
        "KTC": ("Panaji KTC Stand", 73.8364, 15.4945),
        "CAMPAL": ("Campal Parade Ground", 73.8165, 15.4892),
        "MIRAMAR": ("Miramar Circle", 73.8152, 15.4872),
        "KALA": ("Kala Academy", 73.8195, 15.4958),
        "FERRY": ("Panaji Ferry", 73.8276, 15.5008),
        "PANJIM_CENT": ("18th June Road", 73.8255, 15.4955),
        "CHURCH": ("Church Square", 73.8295, 15.4982),
        "FONTAINHAS": ("Fontainhas", 73.8300, 15.4958),
        "PATTO": ("Patto Plaza", 73.8342, 15.4938),
        "MALA": ("Mala / Ourem", 73.8342, 15.4968),
        "STINEZ": ("St. Inez Junction", 73.8192, 15.4910),
        "HOSP": ("CMM Hospital", 73.8265, 15.4934),
        "SCH": ("TB Cunha School", 73.8168, 15.4882),
        "MKT": ("Panaji Market", 73.8295, 15.4988),
        "ALTINHO": ("Altinho", 73.8240, 15.4922),
    }

    # Find strongly reachable subset from PATTO
    def reach_from(start_n: str, adj_map: dict[str, list[tuple[str, float]]]) -> set[str]:
        vis = {start_n}
        q = deque([start_n])
        while q:
            u = q.popleft()
            for v, _ in adj_map.get(u, []):
                if v not in vis:
                    vis.add(v)
                    q.append(v)
        return vis

    rev_adj: dict[str, list[tuple[str, float]]] = defaultdict(list)
    for u, nbrs in dir_adj.items():
        for v, w in nbrs:
            rev_adj[v].append((u, w))

    # Pick Patto seed node that maximizes SCC size
    seed_patto = snap(73.8342, 15.4938)[0]
    scc = reach_from(seed_patto, dir_adj) & reach_from(seed_patto, rev_adj)
    if len(scc) < 30:
        # fallback: relax to undirected component
        scc = set(used_nids)
    scc_list = sorted(scc)

    def snap_scc(lon: float, lat: float) -> tuple[str, float, float]:
        best_n = min(scc_list, key=lambda n: _haversine_m(lon, lat, *raw_nodes[n]))
        return best_n, raw_nodes[best_n][0], raw_nodes[best_n][1]

    snapped: dict[str, tuple[str, str, float, float]] = {}
    for key, (label, lon, lat) in anchors.items():
        nid, slon, slat = snap_scc(lon, lat)
        snapped[key] = (nid, label, slon, slat)

    # Write district.osm XML
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="RouteRelief-panjim-osm">']
    for nid in used_nids:
        lon, lat = raw_nodes[nid]
        lines.append(f'  <node id="{nid}" lon="{lon:.6f}" lat="{lat:.6f}"/>')
    for wid, refs, tags in comp_ways:
        lines.append(f'  <way id="{wid}">')
        for r in refs:
            lines.append(f'    <nd ref="{r}"/>')
        for k, v in tags.items():
            vv = str(v).replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;").replace(">", "&gt;")
            lines.append(f'    <tag k="{k}" v="{vv}"/>')
        lines.append('  </way>')
    lines.append('</osm>')
    (out / "district.osm").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Build GTFS ZIP with REAL Panjim KTCL Smart City EV routes (ktclgoa.com)
    # Stop-level arrival seconds are estimated from published 15-20 min headways & road lengths.
    gtfs_path = out / "gtfs.zip"
    stop_defs = [
        ("S-KTC", "Panaji KTC Bus Stand", snapped["KTC"]),
        ("S-PATTO", "Patto Plaza Hub", snapped["PATTO"]),
        ("S-MALA", "Mala Lake Stop", snapped["MALA"]),
        ("S-FONT", "Fontainhas Stop", snapped["FONTAINHAS"]),
        ("S-CHURCH", "Church Square", snapped["CHURCH"]),
        ("S-FERRY", "Panaji Ferry", snapped["FERRY"]),
        ("S-MKT", "Panaji Market Stop", snapped["MKT"]),
        ("S-CENT", "18th June Rd Hub", snapped["PANJIM_CENT"]),
        ("S-HOSP", "CMM Hospital Stop", snapped["HOSP"]),
        ("S-ALTI", "Altinho Stop", snapped["ALTINHO"]),
        ("S-KALA", "Kala Academy", snapped["KALA"]),
        ("S-STINEZ", "St. Inez Junction", snapped["STINEZ"]),
        ("S-CAMP", "Campal Parade Ground", snapped["CAMPAL"]),
        ("S-SCH", "TB Cunha School", snapped["SCH"]),
        ("S-MIRA", "Miramar Circle", snapped["MIRAMAR"]),
    ]

    # Published KTCL Panaji Smart City EV Routes (ktclgoa.com)
    ktcl_routes = [
        ("KTCL-G1", "G1 Green", "KTCL Green Route (KTC–Ferry–Market–Kala–Patto)", "00E676", 900, 0,
         [("S-KTC", 0), ("S-PATTO", 120), ("S-CHURCH", 300), ("S-FERRY", 420), ("S-MKT", 510), ("S-KALA", 690), ("S-STINEZ", 840), ("S-KTC", 1080)]),
        ("KTCL-B1", "B1 Blue 451", "KTCL Blue Route 451 (KTC–Old Patto Bridge–Campal)", "38BDF8", 900, 120,
         [("S-KTC", 0), ("S-FONT", 180), ("S-CHURCH", 300), ("S-CENT", 420), ("S-STINEZ", 600), ("S-CAMP", 720), ("S-KTC", 1020)]),
        ("KTCL-Y1", "Y1 Yellow", "KTCL Yellow Route (KTC–Mala–GMC/Hosp–Miramar–Market)", "FACC15", 1080, 240,
         [("S-KTC", 0), ("S-PATTO", 120), ("S-MALA", 240), ("S-HOSP", 420), ("S-CAMP", 600), ("S-MIRA", 720), ("S-MKT", 960), ("S-KTC", 1140)]),
        ("KTCL-O1", "O1 Orange", "KTCL Orange Route (KTC–Mala–Altinho–St. Inez–Market)", "FB923C", 1200, 360,
         [("S-KTC", 0), ("S-PATTO", 120), ("S-MALA", 240), ("S-ALTI", 420), ("S-STINEZ", 600), ("S-MKT", 810), ("S-KTC", 1020)]),
        ("KTCL-R1", "R1 Red", "KTCL Red Route (KTC–Market–Kala–Miramar–School)", "F87171", 1080, 480,
         [("S-KTC", 0), ("S-MKT", 210), ("S-KALA", 390), ("S-CAMP", 510), ("S-SCH", 570), ("S-MIRA", 660), ("S-KTC", 1020)]),
        ("KTCL-V1", "V1 Violet", "KTCL Violet Route (KTC–Patto–Fontainhas–18th June–Ferry)", "C084FC", 1200, 600,
         [("S-KTC", 0), ("S-PATTO", 120), ("S-MALA", 240), ("S-FONT", 360), ("S-HOSP", 480), ("S-CENT", 570), ("S-FERRY", 720), ("S-KTC", 960)]),
    ]

    def fmt(sec: int) -> str:
        h, rem = divmod(sec, 3600)
        m, s = divmod(rem, 60)
        return f"{h:02d}:{m:02d}:{s:02d}"

    with zipfile.ZipFile(gtfs_path, "w", zipfile.ZIP_DEFLATED) as zf:
        _write_csv_into_zip(zf, "agency.txt", ["agency_id", "agency_name", "agency_url", "agency_timezone"], [
            {"agency_id": "KTCL-GOA", "agency_name": "Kadamba Transport Corporation Ltd (Panaji Smart City EV)", "agency_url": "https://ktclgoa.com", "agency_timezone": "Asia/Kolkata"}
        ])
        _write_csv_into_zip(zf, "stops.txt", ["stop_id", "stop_name", "stop_lon", "stop_lat", "wheelchair_boarding", "routerelief_approved"], [
            {"stop_id": sid, "stop_name": sname, "stop_lon": tup[2], "stop_lat": tup[3], "wheelchair_boarding": "1", "routerelief_approved": "1"}
            for sid, sname, tup in stop_defs
        ])
        _write_csv_into_zip(zf, "routes.txt", ["route_id", "route_short_name", "route_long_name", "route_type", "route_color"], [
            {"route_id": rid, "route_short_name": short, "route_long_name": lname, "route_type": "3", "route_color": col}
            for rid, short, lname, col, _, _, _ in ktcl_routes
        ])
        _write_csv_into_zip(zf, "calendar.txt", ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"], [
            {"service_id": "KTCL-DAILY", "monday": 1, "tuesday": 1, "wednesday": 1, "thursday": 1, "friday": 1, "saturday": 1, "sunday": 1, "start_date": "20270101", "end_date": "20270331"}
        ])
        _write_csv_into_zip(zf, "calendar_dates.txt", ["service_id", "date", "exception_type"], [
            {"service_id": "KTCL-DAILY", "date": "20270126", "exception_type": "2"}
        ])
        trips_rows = []
        st_rows = []
        for rid, _short, _lname, _col, headway, offset, stops_seq in ktcl_routes:
            # Generate morning trips (07:30–11:45) per KTCL route
            k = 0
            dep = 7 * 3600 + 1800 + offset
            while dep <= 11 * 3600 + 45 * 60:
                tid = f"{rid}-T{k}"
                trips_rows.append({"route_id": rid, "service_id": "KTCL-DAILY", "trip_id": tid, "direction_id": "0", "wheelchair_accessible": "1", "shape_id": ""})
                for seq, (sid, off) in enumerate(stops_seq, 1):
                    st_rows.append({"trip_id": tid, "arrival_time": fmt(dep + off), "departure_time": fmt(dep + off), "stop_id": sid, "stop_sequence": seq, "pickup_type": 0, "drop_off_type": 0})
                dep += headway
                k += 1

        _write_csv_into_zip(zf, "trips.txt", ["route_id", "service_id", "trip_id", "direction_id", "wheelchair_accessible", "shape_id"], trips_rows)
        _write_csv_into_zip(zf, "stop_times.txt", ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence", "pickup_type", "drop_off_type"], st_rows)

    def gj_pt(fid: str, name: str, lon: float, lat: float, extra: dict[str, Any] | None = None) -> dict[str, Any]:
        return {"type": "Feature", "id": fid, "properties": {"id": fid, "name": name, **(extra or {})}, "geometry": {"type": "Point", "coordinates": [lon, lat]}}

    (out / "origins.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        gj_pt("O-CAMP", "Campal", snapped["CAMPAL"][2], snapped["CAMPAL"][3], {"step_free": "yes"}),
        gj_pt("O-CENT", "18th June Rd", snapped["PANJIM_CENT"][2], snapped["PANJIM_CENT"][3], {"step_free": "yes"}),
        gj_pt("O-FONT", "Fontainhas", snapped["FONTAINHAS"][2], snapped["FONTAINHAS"][3], {"step_free": "yes"}),
        gj_pt("O-PATTO", "Patto Plaza", snapped["PATTO"][2], snapped["PATTO"][3], {"step_free": "yes"}),
        gj_pt("O-MALA", "Mala / Ourem", snapped["MALA"][2], snapped["MALA"][3], {"step_free": "yes"}),
        gj_pt("O-ALTI", "Altinho", snapped["ALTINHO"][2], snapped["ALTINHO"][3], {"step_free": "yes"}),
    ]}, indent=2), encoding="utf-8")

    (out / "facilities.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        gj_pt("F-HOSP", "CMM Hospital", snapped["HOSP"][2], snapped["HOSP"][3], {"service_type": "hospital", "step_free": "yes"}),
        gj_pt("F-SCH", "TB Cunha School", snapped["SCH"][2], snapped["SCH"][3], {"service_type": "school", "step_free": "yes"}),
        gj_pt("F-MKT", "Panaji Market", snapped["MKT"][2], snapped["MKT"][3], {"service_type": "market", "step_free": "yes"}),
    ]}, indent=2), encoding="utf-8")

    # Flood polygon aligned right over real Ourem Creek / Old Patto Bridge approaches
    ourem_flood = [
        [73.8300, 15.4932], [73.8336, 15.4932], [73.8342, 15.4956],
        [73.8328, 15.4972], [73.8302, 15.4968], [73.8296, 15.4946], [73.8300, 15.4932],
    ]
    patto_flood = [
        [73.8278, 15.4930], [73.8318, 15.4930], [73.8318, 15.4965],
        [73.8278, 15.4965], [73.8278, 15.4930],
    ]
    failures_list = []
    for bid, bname in bridge_groups.items():
        failures_list.append({
            "id": bid.lower(),
            "name": f"Close {bname} ({bid})",
            "description": f"Closes all carriageways of real OSM bridge {bname}.",
            "event": {"kind": "bridge_close", "target": bid, "modes": ["walk", "bus"]},
        })
    failures_list.extend([
        {"id": "ktcl-g1", "name": "Suspend KTCL Green (G1)", "description": "Suspends Panaji Smart City EV Green loop.", "event": {"kind": "route_suspend", "target": "KTCL-G1"}},
        {"id": "ktcl-b1", "name": "Suspend KTCL Blue 451 (B1)", "description": "Suspends KTCL Blue Route 451 via Old Patto Bridge.", "event": {"kind": "route_suspend", "target": "KTCL-B1"}},
        {"id": "ktcl-y1", "name": "Suspend KTCL Yellow (Y1)", "description": "Suspends KTCL Yellow loop (Mala–Hospital–Miramar).", "event": {"kind": "route_suspend", "target": "KTCL-Y1"}},
    ])
    (out / "failures.json").write_text(json.dumps({
        "failures": failures_list,
        "flood_presets": [
            {"id": "ourem-surge", "name": "Ourem Creek Storm Surge (illustrative)", "polygon": ourem_flood},
            {"id": "patto-flood", "name": "Fontainhas–Patto Flood (illustrative)", "polygon": patto_flood},
        ],
    }, indent=2), encoding="utf-8")

    (out / "candidates.json").write_text(json.dumps({
        "candidates": [
            {"id": "OS-1", "name": "Patto → Market Relief Shuttle", "origin_stop_id": "S-PATTO", "hub_stop_id": "S-MKT", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Real Panjim OSM street detour north around Ourem Creek.", "synthetic": True},
            {"id": "OS-2", "name": "Fontainhas → CMM Hospital Shuttle", "origin_stop_id": "S-FONT", "hub_stop_id": "S-HOSP", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Connects east Panjim heritage quarter to hospital hub.", "synthetic": True},
            {"id": "OS-3", "name": "Campal → Panaji Market Express", "origin_stop_id": "S-CAMP", "hub_stop_id": "S-MKT", "headway_sec": 1080, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Bypass shuttle via DB Marg / Market corridor.", "synthetic": True},
            {"id": "OS-4", "name": "Mala → CMM Hospital Shuttle", "origin_stop_id": "S-MALA", "hub_stop_id": "S-HOSP", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Direct north-south medical link.", "synthetic": True},
        ]
    }, indent=2), encoding="utf-8")

    (out / "demand.json").write_text(json.dumps({
        "synthetic": True,
        "records": [
            {"origin_id": "O-PATTO", "service_type": "hospital", "departure_bucket_sec": 28800, "passengers": 14, "synthetic": True},
            {"origin_id": "O-FONT", "service_type": "hospital", "departure_bucket_sec": 28800, "passengers": 11, "synthetic": True},
            {"origin_id": "O-CAMP", "service_type": "market", "departure_bucket_sec": 28800, "passengers": 10, "synthetic": True},
            {"origin_id": "O-MALA", "service_type": "school", "departure_bucket_sec": 28800, "passengers": 13, "synthetic": True},
        ],
    }, indent=2), encoding="utf-8")

    (out / "metadata.json").write_text(json.dumps({
        "name": "Panjim (Panaji) • Real OSM + KTCL EV",
        "description": "Real OpenStreetMap Panjim city geometry (673 buildings, 952 roads, 39 bridges, water & parks) with published KTCL Panaji Smart City EV routes (G1, B1/451, Y1, O1, R1, V1). Stop-level times and demand are estimated.",
        "is_synthetic": True,
        "source": "OSM Overpass snapshot (ODbL) + KTCL Panaji EV route list (ktclgoa.com)",
        "license": "ODbL 1.0 (city geometry) / Estimated stop times",
        "attribution": "© OpenStreetMap contributors · KTCL Panaji EV routes (ktclgoa.com, est. stop times) · Illustrative flood depth",
        "default_service_date": "2027-01-12",
        "available_dates": ["2027-01-12", "2027-01-13", "2027-01-26"],
        "center": [73.8265, 15.4945],
        "defaults": {
            "departure_sec": 28800,
            "visit_duration_sec": 1800,
            "return_deadline_sec": 43200,
            "max_outbound_sec": 3600,
            "max_walk_sec": 420,
            "max_buses": 3,
            "max_drivers": 3,
            "max_bus_hours": 16.0,
            "bus_capacity": 20,
        },
        "map_assets": {
            "base_pmtiles": None,
            "buildings_pmtiles": None,
            "uses_fixture_tiles": False,
            "zoom": 15.6,
            "city_layers_url": "/city",
        },
    }, indent=2), encoding="utf-8")

    ds = ingest_raw_dataset(out, DERIVED_DIR / "panjim-osm", "panjim-osm")
    print(f"Built panjim-osm: {ds.manifest['counts']} | bridges={list(ds.bridges.keys())} | eligible={len(ds.eligible_pairs)} | gaps={len(ds.manifest['data_gaps'])} | errors={len(ds.manifest['errors'])}")


def main() -> None:
    d = json.loads(OVERPASS_PATH.read_text(encoding="utf-8"))
    els = d.get("elements", [])
    build_city_public_assets(els)
    build_panjim_osm_dataset(els)


if __name__ == "__main__":
    main()
