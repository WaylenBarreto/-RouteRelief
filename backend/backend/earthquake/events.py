"""Building registry and earthquake event helpers (hypothetical simulation only)."""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from backend.config import ROOT, WEB_DIST_DIR
from backend.dataset import Dataset
from backend.earthquake.debris import get_scene_origin_utm, utm_to_local_xz

BUILDINGS_GEOJSON_PATH = ROOT / "web" / "public" / "city" / "buildings.geojson"
BUILDINGS_DIST_GEOJSON_PATH = WEB_DIST_DIR / "city" / "buildings.geojson"

# 20 real Panjim OSM buildings spread across 7 neighborhoods right next to active KTCL routes.
# Hypothetical demo selection only — does NOT assert structural vulnerability.
DEFAULT_DEMONSTRATOR_META: dict[int, tuple[str, str, str]] = {
    # 18th June Road Corridor (KTCL G1, O1, Y1)
    431185794: ("18th June Rd Tower", "18th June Rd", "commercial"),
    1534486037: ("18th June Rd Block", "18th June Rd", "residential"),
    1534486030: ("18th June Plaza", "18th June Rd", "commercial"),
    # Patto Plaza Business Cluster (KTCL G1, B1, Y1, O1, V1)
    465218088: ("Patto Office Tower", "Patto Plaza", "office"),
    1204974104: ("Myles High", "Patto Plaza", "office"),
    1204974103: ("Patto Corporate Block", "Patto Plaza", "office"),
    1204974100: ("Patto East Wing", "Patto Plaza", "office"),
    # Fontainhas / Ourem Heritage Quarter (KTCL B1, V1)
    150386685: ("Lawyers Building", "Fontainhas", "heritage"),
    150386687: ("Building Number 5", "Fontainhas", "heritage"),
    1510192377: ("Rua Emídio Block", "Fontainhas", "heritage"),
    # Panaji Market / Menezes Bragança (KTCL G1, Y1, O1, R1)
    431185790: ("Mateus Boutique Hotel", "Market", "heritage"),
    430463944: ("Menezes Bragança Block", "Market", "commercial"),
    1544992677: ("Market Corner Building", "Market", "commercial"),
    # Campal (KTCL G1, B1, Y1, R1)
    405337749: ("Campal Clinic", "Campal", "civic"),
    430890147: ("Rio Sol Tower", "Campal", "residential"),
    430890265: ("Campal North Block", "Campal", "residential"),
    # St. Inez (KTCL G1, B1, O1)
    431659650: ("St. Inez Junction Block", "St. Inez", "residential"),
    821722080: ("St. Inez West", "St. Inez", "residential"),
    # Altinho (KTCL O1)
    1098912699: ("Altinho Ridge Tower", "Altinho", "residential"),
    1098912736: ("Altinho Terrace Block", "Altinho", "residential"),
}

DEFAULT_DEMONSTRATOR_IDS = list(DEFAULT_DEMONSTRATOR_META.keys())

EARTHQUAKE_ZONE_PRESETS: list[dict[str, Any]] = [
    {
        "id": "zone-18june",
        "name": "18th June Rd Corridor",
        "description": "3-building staggered collapse along KTCL G1/O1/Y1 main street.",
        "building_ids": ["431185794", "1534486037", "1534486030"],
    },
    {
        "id": "zone-patto",
        "name": "Patto Plaza Cluster",
        "description": "3 office towers near KTC Bus Stand & Patto Bridge.",
        "building_ids": ["465218088", "1204974104", "1204974103"],
    },
    {
        "id": "zone-fontainhas",
        "name": "Fontainhas / Ourem",
        "description": "3 heritage-zone buildings along Rua de Ourem / Fontainhas.",
        "building_ids": ["150386685", "150386687", "1510192377"],
    },
    {
        "id": "zone-campal",
        "name": "Campal & St. Inez",
        "description": "3 buildings along Campal / St. Inez junction.",
        "building_ids": ["405337749", "430890147", "431659650"],
    },
]


def load_selectable_buildings(dataset: Dataset) -> list[dict[str, Any]]:
    """Return selectable BuildingSpecs with real OSM footprints and transparent height provenance."""
    buildings_path = BUILDINGS_GEOJSON_PATH if BUILDINGS_GEOJSON_PATH.is_file() else BUILDINGS_DIST_GEOJSON_PATH
    if not buildings_path.is_file() or not dataset.manifest.get("map_assets", {}).get("city_layers_url"):
        return []
    fc = json.loads(buildings_path.read_text(encoding="utf-8"))
    assert dataset.to_utm is not None
    _, _, origin_e, origin_n, epsg = get_scene_origin_utm(dataset)

    specs: list[dict[str, Any]] = []
    for feat in fc.get("features", []):
        geom = feat.get("geometry", {})
        if geom.get("type") != "Polygon":
            continue
        ring = geom.get("coordinates", [[]])[0]
        if len(ring) < 4:
            continue
        bid = str(feat.get("id"))
        props = feat.get("properties", {})
        h = float(props.get("height", 12.0))
        min_h = float(props.get("min_height", 0.0))
        hsrc = str(props.get("height_source", "estimated"))
        cx = sum(p[0] for p in ring[:-1]) / (len(ring) - 1)
        cy = sum(p[1] for p in ring[:-1]) / (len(ring) - 1)
        ce, cn = dataset.to_utm.transform(cx, cy)
        lx, lz = utm_to_local_xz(ce, cn, origin_e, origin_n)
        local_ring = []
        for lon, lat in ring:
            e, n = dataset.to_utm.transform(lon, lat)
            px, pz = utm_to_local_xz(e, n, origin_e, origin_n)
            local_ring.append([round(px, 3), round(pz, 3)])
        levels = max(2, int(round(h / 3.4)))
        meta = DEFAULT_DEMONSTRATOR_META.get(int(bid)) if bid.isdigit() else None
        specs.append({
            "buildingId": bid,
            "datasetId": dataset.dataset_id,
            "name": props.get("name") or (meta[0] if meta else f"Building {bid}"),
            "zone": meta[1] if meta else "Central Panjim",
            "architecturalStyle": meta[2] if meta else ("office" if h > 24 else "residential"),
            "footprint": ring,
            "localFootprintXZ": local_ring,
            "estimatedHeightM": round(h, 1),
            "levels": levels,
            "minHeightM": round(min_h, 1),
            "centroid": [round(cx, 6), round(cy, 6)],
            "localCentroidXZ": [round(lx, 3), round(lz, 3)],
            "elevationM": 0.0,
            "heightSource": hsrc,
            "materialPreset": "reinforced-concrete-demo",
            "utmEpsg": epsg,
            "isDemonstrator": meta is not None,
            "disclaimer": "Hypothetical illustrative demo structure; height estimated when OSM tag absent. Not a structural risk assessment.",
        })
    # Sort demonstrators cleanly by neighborhood then height
    specs.sort(key=lambda s: (0 if s["isDemonstrator"] else 1, s["zone"], -s["estimatedHeightM"]))
    return specs


def get_building_spec(dataset: Dataset, building_id: str) -> dict[str, Any] | None:
    bid = str(building_id)
    for b in load_selectable_buildings(dataset):
        if b["buildingId"] == bid:
            return b
    return None


def suggest_collapse_heading_to_road(dataset: Dataset, spec: dict[str, Any]) -> float:
    """Compute a hypothetical topple direction pointing toward the nearest ground-level road (for demo visibility only)."""
    cx, cy = spec["centroid"]
    best_d = float("inf")
    best_vec = (1.0, 0.0)
    cos_lat = math.cos(math.radians(cy))
    for seg in dataset.segments:
        if not seg.get("bus_allowed", False) or int(seg.get("layer", 0) or 0) >= 1:
            continue
        mx = (seg["coords"][0][0] + seg["coords"][-1][0]) * 0.5
        my = (seg["coords"][0][1] + seg["coords"][-1][1]) * 0.5
        dx = (mx - cx) * 111320.0 * cos_lat
        dy = (my - cy) * 110540.0
        d = math.hypot(dx, dy)
        if 1.0 < d < best_d:
            best_d = d
            best_vec = (dx, -dy)  # (+X East, +Z South)
    return round(math.atan2(best_vec[1], best_vec[0]), 4)
