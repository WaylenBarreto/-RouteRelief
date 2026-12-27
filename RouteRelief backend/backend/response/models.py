"""Typed models and vehicle routing profiles for simulated emergency response."""
from __future__ import annotations

from typing import Any

VEHICLE_TYPES: tuple[str, ...] = (
    "ambulance",
    "fire_engine",
    "police",
    "rescue",
    "clearance_truck",
    "evac_bus",
)

# Illustrative synthetic vehicle profiles (NOT real-world emergency speeds or certified clearances).
DEFAULT_VEHICLE_PROFILES: dict[str, dict[str, Any]] = {
    "ambulance": {
        "profile_id": "ambulance",
        "label": "Ambulance",
        "vehicle_mode": "ambulance",
        "width_m": 2.2,
        "height_m": 2.8,
        "max_weight_t": 4.2,
        "prep_sec": 35,
        "speed_multiplier": 1.15,  # illustrative urban priority multiplier (synthetic)
        "yield_speed_bonus": 1.18,
        "permitted_road_classes": [
            "motorway", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link",
            "residential", "unclassified", "service",
        ],
        "require_known_width": False,
        "route_color": "#2dd4bf",  # turquoise/white
        "asset_key": "ambulance",
        "assumptions": "Illustrative ambulance speed & prep time; does not represent certified real-world response times.",
    },
    "fire_engine": {
        "profile_id": "fire_engine",
        "label": "Fire Engine",
        "vehicle_mode": "heavy_emergency",
        "width_m": 2.6,
        "height_m": 3.5,
        "max_weight_t": 16.0,
        "prep_sec": 50,
        "speed_multiplier": 1.0,
        "yield_speed_bonus": 1.12,
        "permitted_road_classes": [
            "motorway", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link",
            "residential", "unclassified",
        ],
        "require_known_width": False,
        "route_color": "#ef4444",  # red solid (distinct from red dashed closed road)
        "asset_key": "fire_engine",
        "assumptions": "Heavy apparatus excludes roads tagged unsuitable or explicitly narrower than 2.6 m; unknown widths flagged for review.",
    },
    "police": {
        "profile_id": "police",
        "label": "Police / Traffic Control",
        "vehicle_mode": "light_emergency",
        "width_m": 2.0,
        "height_m": 2.1,
        "max_weight_t": 2.8,
        "prep_sec": 25,
        "speed_multiplier": 1.25,
        "yield_speed_bonus": 1.20,
        "permitted_road_classes": [
            "motorway", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link",
            "residential", "unclassified", "service",
        ],
        "require_known_width": False,
        "route_color": "#3b82f6",  # blue
        "asset_key": "police",
        "assumptions": "Simulated traffic-control cruiser; no physical siren or traffic signal preemption.",
    },
    "rescue": {
        "profile_id": "rescue",
        "label": "Search & Rescue",
        "vehicle_mode": "medium_emergency",
        "width_m": 2.35,
        "height_m": 3.0,
        "max_weight_t": 7.5,
        "prep_sec": 45,
        "speed_multiplier": 1.05,
        "yield_speed_bonus": 1.14,
        "permitted_road_classes": [
            "motorway", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link",
            "residential", "unclassified",
        ],
        "require_known_width": False,
        "route_color": "#60a5fa",  # sky blue / rescue
        "asset_key": "rescue",
        "assumptions": "Illustrative rescue utility rig; excludes unsuitable roads and active closures.",
    },
    "clearance_truck": {
        "profile_id": "clearance_truck",
        "label": "Debris Clearance Truck",
        "vehicle_mode": "heavy_works",
        "width_m": 2.7,
        "height_m": 3.6,
        "max_weight_t": 18.0,
        "prep_sec": 60,
        "speed_multiplier": 0.85,
        "yield_speed_bonus": 1.05,
        "permitted_road_classes": [
            "motorway", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link",
            "unclassified", "residential",
        ],
        "require_known_width": False,
        "route_color": "#f59e0b",  # amber
        "asset_key": "clearance_truck",
        "assumptions": "Heavy debris-clearance truck; roads remain blocked until explicit clearance event commits.",
    },
    "evac_bus": {
        "profile_id": "evac_bus",
        "label": "Evacuation Shuttle",
        "vehicle_mode": "bus",
        "width_m": 2.55,
        "height_m": 3.2,
        "max_weight_t": 12.0,
        "prep_sec": 55,
        "speed_multiplier": 0.92,
        "yield_speed_bonus": 1.08,
        "permitted_road_classes": [
            "motorway", "trunk", "trunk_link", "primary", "primary_link",
            "secondary", "secondary_link", "tertiary", "tertiary_link",
            "residential", "unclassified",
        ],
        "require_known_width": False,
        "route_color": "#fbbf24",  # warm gold
        "asset_key": "evac_bus",
        "assumptions": "Illustrative evacuation shuttle staging near incident perimeter; uses directed bus-allowed graph.",
    },
}


def profile_for_type(vehicle_type: str) -> dict[str, Any]:
    return DEFAULT_VEHICLE_PROFILES.get(vehicle_type, DEFAULT_VEHICLE_PROFILES["police"])


DEFAULT_INCIDENT_SLOTS: dict[str, dict[str, int]] = {
    "earthquake_debris": {
        "ambulance": 2,
        "fire_engine": 1,
        "police": 1,
        "rescue": 1,
        "clearance_truck": 1,
        "evac_bus": 1,
    },
    "flood_polygon": {
        "ambulance": 1,
        "fire_engine": 1,
        "police": 1,
        "rescue": 1,
        "clearance_truck": 0,
        "evac_bus": 1,
    },
    "bridge_close": {
        "ambulance": 1,
        "fire_engine": 0,
        "police": 1,
        "rescue": 0,
        "clearance_truck": 1,
        "evac_bus": 0,
    },
    "link_close": {
        "ambulance": 0,
        "fire_engine": 0,
        "police": 1,
        "rescue": 0,
        "clearance_truck": 1,
        "evac_bus": 0,
    },
}

DEFAULT_FLEET_COUNTS: dict[str, int] = {
    "ambulance": 2,
    "fire_engine": 1,
    "police": 1,
    "rescue": 1,
    "clearance_truck": 1,
    "evac_bus": 1,
}
