"""Integration & geometry tests for the RouteRelief earthquake collapse module."""
from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from backend.app import app
from backend.dataset import DatasetValidationError, load_dataset
from backend.earthquake.debris import (
    compute_debris_obstructions,
    get_scene_origin_utm,
    local_xz_to_utm,
    utm_to_local_xz,
)
from backend.earthquake.events import get_building_spec


def _local_box_around_segment(ds, seg_id: str, half_size_m: float = 8.0, min_y: float = 0.0, max_y: float = 3.0):
    seg = ds.segments_by_id[seg_id]
    mx = (seg["coords"][0][0] + seg["coords"][-1][0]) * 0.5
    my = (seg["coords"][0][1] + seg["coords"][-1][1]) * 0.5
    _, _, oe, on, _ = get_scene_origin_utm(ds)
    e, n = ds.to_utm.transform(mx, my)
    cx, cz = utm_to_local_xz(e, n, oe, on)
    return {
        "type": "Polygon",
        "coordinates": [[
            [cx - half_size_m, cz - half_size_m],
            [cx + half_size_m, cz - half_size_m],
            [cx + half_size_m, cz + half_size_m],
            [cx - half_size_m, cz + half_size_m],
            [cx - half_size_m, cz - half_size_m],
        ]],
        "minY": min_y,
        "maxY": max_y,
    }


class TestEarthquakeModule(unittest.TestCase):
    def setUp(self):
        self.ds = load_dataset("panjim-osm")

    def test_coordinate_roundtrip_exact(self):
        _, _, oe, on, epsg = get_scene_origin_utm(self.ds)
        self.assertEqual(epsg, 32643)  # Goa UTM 43N
        for x, z in [(0.0, 0.0), (125.4, -84.2), (-310.7, 219.9)]:
            e, n = local_xz_to_utm(x, z, oe, on)
            rx, rz = utm_to_local_xz(e, n, oe, on)
            self.assertAlmostEqual(x, rx, places=6)
            self.assertAlmostEqual(z, rz, places=6)

    def test_debris_on_road_closes_both_directions(self):
        # Place debris directly on 18th June Road (W156471699-5-fwd)
        fp = _local_box_around_segment(self.ds, "W156471699-5-fwd", half_size_m=8.0)
        obs = compute_debris_obstructions(self.ds, [fp], "district-local-metres-x-east-z-south")
        self.assertIn("W156471699-5-fwd", obs["blocked_bus_segment_ids"])
        self.assertIn("W156471699-5-rev_walk", obs["blocked_walk_segment_ids"])
        self.assertGreater(obs["debris_area_m2"], 200.0)
        self.assertTrue(len(obs["debris_wgs84"]) >= 1)

    def test_debris_away_from_road_closes_nothing(self):
        # Place debris far out in the Mandovi estuary north of the city
        fp = {
            "type": "Polygon",
            "coordinates": [[[0, -1800], [10, -1800], [10, -1790], [0, -1790], [0, -1800]]],
            "minY": 0.0,
            "maxY": 2.5,
        }
        obs = compute_debris_obstructions(self.ds, [fp], "district-local-metres-x-east-z-south")
        self.assertEqual(obs["blocked_bus_segment_ids"], [])
        self.assertEqual(obs["blocked_walk_segment_ids"], [])

    def test_floating_debris_above_vehicle_band_ignored(self):
        fp = _local_box_around_segment(self.ds, "W156471699-5-fwd", half_size_m=8.0, min_y=6.0, max_y=9.0)
        obs = compute_debris_obstructions(self.ds, [fp], "district-local-metres-x-east-z-south")
        self.assertEqual(obs["blocked_bus_segment_ids"], [])
        self.assertEqual(obs["blocked_walk_segment_ids"], [])

    def test_ground_debris_under_elevated_bridge_keeps_deck_open(self):
        patto_seg = self.ds.bridges["BR-PATTO"]["segment_ids"][0]
        fp = _local_box_around_segment(self.ds, patto_seg, half_size_m=6.0, min_y=0.0, max_y=3.0)
        obs = compute_debris_obstructions(self.ds, [fp], "district-local-metres-x-east-z-south")
        self.assertNotIn(patto_seg, obs["blocked_bus_segment_ids"])
        self.assertIn(patto_seg, obs["kept_open_elevated_ids"])

    def test_invalid_debris_bounds_rejected(self):
        bad = {"type": "Polygon", "coordinates": [[[25000, 0], [25010, 0], [25010, 10], [25000, 10], [25000, 0]]]}
        with self.assertRaises(DatasetValidationError):
            compute_debris_obstructions(self.ds, [bad], "district-local-metres-x-east-z-south")

    def test_full_earthquake_api_overlap_idempotency_and_clearance(self):
        client = TestClient(app)

        # 1. Selectable buildings endpoint (expanded catalog + zone presets)
        rb = client.get("/api/buildings?dataset_id=panjim-osm&demonstrators_only=true")
        self.assertEqual(rb.status_code, 200)
        b_data = rb.json()
        b_ids = [b["buildingId"] for b in b_data["buildings"]]
        self.assertGreaterEqual(len(b_ids), 18)
        self.assertIn("431185794", b_ids)
        self.assertEqual(b_data["utm_epsg"], 32643)
        self.assertGreaterEqual(len(b_data.get("zone_presets", [])), 4)

        # 2. Create scenario (baseline 18/18)
        rs = client.post("/api/scenarios", json={"dataset_id": "panjim-osm", "name": "EQ Test"})
        self.assertEqual(rs.status_code, 202)
        sid = rs.json()["scenario_id"]
        base_snap = client.get(f"/api/snapshots/{rs.json()['snapshot_id']}").json()
        self.assertEqual(base_snap["metrics"]["complete_served"], 18)

        # 3. Start multi-building earthquake metadata via zone preset (3 buildings)
        preset0 = b_data["zone_presets"][0]
        req_multi = client.post(
            f"/api/scenarios/{sid}/earthquakes",
            json={"expected_revision": 0, "building_ids": preset0["building_ids"], "severity": 0.9, "duration_sec": 2.5, "seed": 42},
        )
        self.assertEqual(req_multi.status_code, 200)
        self.assertEqual(len(req_multi.json()["buildings"]), len(preset0["building_ids"]))

        # 3b. Start single-building earthquake metadata
        req_eq = client.post(
            f"/api/scenarios/{sid}/earthquakes",
            json={"expected_revision": 0, "building_ids": ["431185794"], "severity": 0.9, "duration_sec": 2.5, "seed": 42},
        )
        self.assertEqual(req_eq.status_code, 200)
        collapse_id = req_eq.json()["collapse_id"]

        # 4. Commit overlapping flood FIRST (rev 0 -> 1)
        flood_poly = self.ds.flood_presets[0]["polygon"]
        rf = client.post(
            f"/api/scenarios/{sid}/events",
            json={"expected_revision": 0, "events": [{"kind": "flood_polygon", "polygon": flood_poly, "assumed_closure": True}]},
        )
        self.assertEqual(rf.status_code, 202)
        flood_rev = rf.json()["revision"]
        flood_snap = client.get(f"/api/snapshots/{rf.json()['snapshot_id']}").json()
        flood_closed_count = len(flood_snap["mask_summary"]["closed_bus_segment_ids"])

        # 5. Commit provisional earthquake debris (rev 1 -> 2)
        fp = _local_box_around_segment(self.ds, "W156471699-5-fwd", half_size_m=8.0)
        r_prov = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": flood_rev,
                "events": [{
                    "kind": "earthquake_debris",
                    "event_id": f"{collapse_id}-prov-1",
                    "collapse_id": collapse_id,
                    "building_id": "431185794",
                    "eq_phase": "provisional",
                    "debris_footprints": [fp],
                    "coordinate_space": "district-local-metres-x-east-z-south",
                }],
            },
        )
        self.assertEqual(r_prov.status_code, 202)
        prov_rev = r_prov.json()["revision"]

        # Duplicate event_id MUST be idempotent (no new revision!)
        r_dup = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": prov_rev,
                "events": [{
                    "kind": "earthquake_debris",
                    "event_id": f"{collapse_id}-prov-1",
                    "collapse_id": collapse_id,
                    "building_id": "431185794",
                    "eq_phase": "provisional",
                    "debris_footprints": [fp],
                    "coordinate_space": "district-local-metres-x-east-z-south",
                }],
            },
        )
        self.assertEqual(r_dup.status_code, 202)
        self.assertTrue(r_dup.json().get("idempotent"))
        self.assertEqual(r_dup.json()["revision"], prov_rev)

        # Stale revision MUST return 409
        r_stale = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": 0,
                "events": [{
                    "kind": "earthquake_debris",
                    "event_id": f"{collapse_id}-settled-bad",
                    "collapse_id": collapse_id,
                    "building_id": "431185794",
                    "eq_phase": "settled",
                    "debris_footprints": [fp],
                    "coordinate_space": "district-local-metres-x-east-z-south",
                }],
            },
        )
        self.assertEqual(r_stale.status_code, 409)

        # 6. Atomic provisional -> settled replacement (rev 2 -> 3)
        r_set = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": prov_rev,
                "events": [{
                    "kind": "earthquake_debris",
                    "event_id": f"{collapse_id}-settled-2",
                    "collapse_id": collapse_id,
                    "building_id": "431185794",
                    "eq_phase": "settled",
                    "debris_footprints": [fp],
                    "coordinate_space": "district-local-metres-x-east-z-south",
                }],
            },
        )
        self.assertEqual(r_set.status_code, 202)
        set_rev = r_set.json()["revision"]
        set_snap = client.get(f"/api/snapshots/{r_set.json()['snapshot_id']}").json()
        self.assertIn("W156471699-5-fwd", set_snap["mask_summary"]["closed_bus_segment_ids"])
        self.assertLess(set_snap["metrics"]["complete_served"], 18)

        # 7. Clear ONLY earthquake debris -> overlapping flood MUST stay closed!
        r_clr = client.post(
            f"/api/scenarios/{sid}/clear-debris",
            json={"expected_revision": set_rev, "collapse_id": collapse_id},
        )
        self.assertEqual(r_clr.status_code, 202)
        clr_snap = client.get(f"/api/snapshots/{r_clr.json()['snapshot_id']}").json()
        self.assertNotIn("W156471699-5-fwd", clr_snap["mask_summary"]["closed_bus_segment_ids"])
        self.assertEqual(len(clr_snap["mask_summary"]["closed_bus_segment_ids"]), flood_closed_count)


if __name__ == "__main__":
    unittest.main()
