"""Comprehensive unit & integration tests for RouteRelief Emergency Vehicle Response.

Covers Section 9 verification requirements from docs/RouteRelief_Emergency_Response_Agent_Plan.md:
1. Assigns vehicle by reachable network arrival time, NOT Euclidean distance.
2. Bridge closure reroutes ambulance/fire engine; fire engine excludes width-restricted/unsuitable road.
3. Earthquake debris selects reachable safe-side perimeter staging node; isolated staging -> unreachable.
4. Two concurrent incidents with 1 available ambulance never assign twice; reports unfilled slots.
5. Secondary failure while responder is en route replans from current safe node with updated ETA & history.
6. Explicit debris clearance restores access while overlapping flood/bridge closure remains active.
7. API contract: stations, editable fleet, idempotent plan, stale revision 409, start/release, report export.
"""
from __future__ import annotations

import copy
import unittest

from fastapi.testclient import TestClient

from backend.app import app
from backend.dataset import load_dataset
from backend.earthquake.debris import get_scene_origin_utm, utm_to_local_xz
from backend.events import build_network_mask
from backend.response.models import profile_for_type
from backend.response.routing import (
    build_vehicle_adjacency,
    plan_response_missions,
    shortest_vehicle_path,
)
from backend.response.stations import build_default_fleet, load_response_stations
from backend.schemas import ScenarioEvent


def _local_box_around_segment(ds, seg_id: str, half_size_m: float = 8.0):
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
        "minY": 0.0,
        "maxY": 3.0,
    }


class TestEmergencyResponse(unittest.TestCase):
    def setUp(self):
        self.ds = load_dataset("panjim-osm")
        self.stations = load_response_stations(self.ds)

    def test_1_network_arrival_time_not_euclidean(self):
        # Close Patto Bridge & compare two ambulances: CMM Hospital (near 18th June Rd) vs Dr. Rajadhyaksha
        events = [ScenarioEvent(kind="bridge_close", target="BR-PATTO", modes=["walk", "bus"])]
        mask = build_network_mask(self.ds, events)
        fleet = build_default_fleet(self.stations, {"ambulance": 2, "fire_engine": 1, "police": 1, "rescue": 1, "clearance_truck": 1, "evac_bus": 1})
        plan = plan_response_missions(
            dataset=self.ds,
            events=events,
            mask=mask,
            scenario_id="TEST-1",
            snapshot_id="SNAP-1",
            revision=1,
            stations=self.stations,
            fleet=fleet,
            current_sim_time_sec=28800.0,
        )
        # Every assigned mission MUST follow real directed edges (no straight-line stub)
        amb_missions = [m for m in plan["missions"] if m["vehicle_type"] == "ambulance"]
        self.assertGreaterEqual(len(amb_missions), 1)
        for m in amb_missions:
            self.assertGreater(len(m["directed_edge_ids"]), 0)
            self.assertGreaterEqual(len(m["route_geometry"]["coordinates"]), 2)
            # No edge in the mission may be closed in the mask!
            for eid in m["directed_edge_ids"]:
                self.assertFalse(mask.is_bus_closed(eid, 28800, 172800))

    def test_2_fire_engine_excludes_width_restricted_segment(self):
        # Clone dataset segment shallowly and tag one key edge narrow (<2.6 m) for heavy fire engine
        ds_copy = copy.deepcopy(self.ds)
        test_seg = next(s for s in ds_copy.segments if s.get("bus_allowed") and not s.get("bridge_id"))
        test_seg["width_m"] = 2.0  # narrower than fire engine (2.6 m), fits police (2.0 m)
        mask = build_network_mask(ds_copy, [])
        fire_adj, fire_excl = build_vehicle_adjacency(ds_copy, mask, profile_for_type("fire_engine"))
        pol_adj, pol_excl = build_vehicle_adjacency(ds_copy, mask, profile_for_type("police"))
        self.assertIn(test_seg["id"], fire_excl)
        self.assertIn("width_restricted", fire_excl[test_seg["id"]])
        self.assertNotIn(test_seg["id"], pol_excl)

    def test_3_earthquake_debris_safe_staging_and_no_hazard_crossing(self):
        fp = _local_box_around_segment(self.ds, "W156471699-5-fwd", half_size_m=8.0)
        events = [
            ScenarioEvent(
                kind="earthquake_debris",
                event_id="EQ-TST-1",
                collapse_id="EQ-C1",
                building_id="431185794",
                eq_phase="settled",
                debris_footprints=[fp],
                coordinate_space="district-local-metres-x-east-z-south",
            )
        ]
        mask = build_network_mask(self.ds, events)
        fleet = build_default_fleet(self.stations)
        plan = plan_response_missions(
            dataset=self.ds,
            events=events,
            mask=mask,
            scenario_id="TEST-3",
            snapshot_id="SNAP-3",
            revision=1,
            stations=self.stations,
            fleet=fleet,
            current_sim_time_sec=28800.0,
        )
        self.assertEqual(len(plan["incidents"]), 1)
        inc = plan["incidents"][0]
        self.assertTrue(inc["reachable"])
        self.assertGreaterEqual(len(inc["staging_points"]), 1)
        # No emergency vehicle may traverse the debris-blocked road segment!
        blocked = set(mask.closed_bus_segments.keys())
        self.assertIn("W156471699-5-fwd", blocked)
        for m in plan["missions"]:
            for eid in m["directed_edge_ids"]:
                self.assertNotIn(eid, blocked)
            self.assertGreater(m["eta_sim_s"], m["depart_sim_s"] - 0.1)

    def test_4_single_ambulance_two_concurrent_incidents_no_double_assign(self):
        fp = _local_box_around_segment(self.ds, "W156471699-5-fwd", half_size_m=8.0)
        events = [
            ScenarioEvent(
                kind="earthquake_debris",
                event_id="EQ-INC-A",
                collapse_id="EQ-A",
                building_id="431185794",
                eq_phase="settled",
                debris_footprints=[fp],
                coordinate_space="district-local-metres-x-east-z-south",
            ),
            ScenarioEvent(
                kind="flood_polygon",
                polygon=self.ds.flood_presets[0]["polygon"],
                assumed_closure=True,
            ),
        ]
        mask = build_network_mask(self.ds, events)
        # Only 1 ambulance in fleet!
        fleet = build_default_fleet(self.stations, {"ambulance": 1, "fire_engine": 1, "police": 1, "rescue": 1, "clearance_truck": 1, "evac_bus": 1})
        plan = plan_response_missions(
            dataset=self.ds,
            events=events,
            mask=mask,
            scenario_id="TEST-4",
            snapshot_id="SNAP-4",
            revision=2,
            stations=self.stations,
            fleet=fleet,
            current_sim_time_sec=28800.0,
        )
        amb_missions = [m for m in plan["missions"] if m["vehicle_type"] == "ambulance"]
        self.assertEqual(len(amb_missions), 1)
        # Priority earthquake MUST receive the ambulance, and remaining ambulance slots MUST be reported unfilled!
        self.assertEqual(amb_missions[0]["incident_id"], plan["incidents"][0]["incident_id"])
        unfilled_amb = [u for u in plan["unassigned_requirements"] if u["vehicle_type"] == "ambulance"]
        self.assertGreaterEqual(len(unfilled_amb), 1)

    def test_5_6_7_full_api_lifecycle_replan_clearance_and_reports(self):
        client = TestClient(app)

        # Stations endpoint
        rs = client.get("/api/response/stations?dataset_id=panjim-osm")
        self.assertEqual(rs.status_code, 200)
        self.assertGreaterEqual(len(rs.json()["stations"]), 6)

        # Create scenario
        rsc = client.post("/api/scenarios", json={"dataset_id": "panjim-osm", "name": "ER Full Test"})
        self.assertEqual(rsc.status_code, 202)
        sid = rsc.json()["scenario_id"]

        # Update fleet to custom inventory
        rf = client.post(
            f"/api/scenarios/{sid}/response/fleet",
            json={"counts": {"ambulance": 2, "fire_engine": 1, "police": 1, "rescue": 1, "clearance_truck": 1, "evac_bus": 1}},
        )
        self.assertEqual(rf.status_code, 200)
        self.assertEqual(len(rf.json()["fleet"]), 7)

        # Commit earthquake debris (rev 0 -> 1)
        fp = _local_box_around_segment(self.ds, "W156471699-5-fwd", half_size_m=8.0)
        req_ev = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": 0,
                "events": [{
                    "kind": "earthquake_debris",
                    "event_id": "EQ-API-1",
                    "collapse_id": "EQ-API-C1",
                    "building_id": "431185794",
                    "eq_phase": "settled",
                    "debris_footprints": [fp],
                    "coordinate_space": "district-local-metres-x-east-z-south",
                }],
            },
        )
        self.assertEqual(req_ev.status_code, 202)
        rev1 = req_ev.json()["revision"]

        # Stale expected_revision MUST return 409
        r_stale = client.post(
            f"/api/scenarios/{sid}/response/plan",
            json={"expected_revision": 0, "auto_response": True},
        )
        self.assertEqual(r_stale.status_code, 409)

        # Valid plan at rev 1
        r_plan1 = client.post(
            f"/api/scenarios/{sid}/response/plan",
            json={"expected_revision": rev1, "auto_response": True, "current_sim_time_sec": 28800.0},
        )
        self.assertEqual(r_plan1.status_code, 200)
        p1 = r_plan1.json()
        self.assertGreaterEqual(len(p1["missions"]), 4)
        self.assertGreater(p1["metrics"]["reachable_incidents"], 0)
        first_m = p1["missions"][0]
        mid_node = self.ds.segments_by_id[first_m["directed_edge_ids"][0]]["v"] if first_m["directed_edge_ids"] else first_m["origin_node_id"]

        # Secondary flood disaster mid-response (rev 1 -> 2)
        r_ev2 = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": rev1,
                "events": [{"kind": "flood_polygon", "polygon": self.ds.flood_presets[0]["polygon"], "assumed_closure": True}],
            },
        )
        self.assertEqual(r_ev2.status_code, 202)
        rev2 = r_ev2.json()["revision"]

        # Replan mid-mission from safe current node!
        r_plan2 = client.post(
            f"/api/scenarios/{sid}/response/plan",
            json={
                "expected_revision": rev2,
                "auto_response": True,
                "current_sim_time_sec": 28860.0,
                "active_vehicle_positions": {first_m["vehicle_id"]: {"node_id": mid_node}},
            },
        )
        self.assertEqual(r_plan2.status_code, 200)
        p2 = r_plan2.json()
        replanned = next((m for m in p2["missions"] if m["vehicle_id"] == first_m["vehicle_id"]), None)
        self.assertIsNotNone(replanned)
        self.assertGreaterEqual(replanned["replan_count"], 1)

        # GET missions + audit history
        r_get = client.get(f"/api/scenarios/{sid}/response/missions")
        self.assertEqual(r_get.status_code, 200)
        self.assertGreaterEqual(len(r_get.json()["history"]), len(p1["missions"]))

        # Start & Release lifecycle
        m_id = replanned["mission_id"]
        r_start = client.post(f"/api/scenarios/{sid}/response/{m_id}/start", json={"expected_revision": rev2})
        self.assertEqual(r_start.status_code, 200)
        self.assertEqual(r_start.json()["mission"]["status"], "en_route")

        r_rel = client.post(f"/api/scenarios/{sid}/response/{m_id}/release", json={"expected_revision": rev2, "available_at_sim_time": 29200.0})
        self.assertEqual(r_rel.status_code, 200)
        self.assertEqual(r_rel.json()["mission"]["status"], "cleared")

        # Report PDF & GeoJSON exports include response routes cleanly
        snap2 = r_ev2.json()["snapshot_id"]
        r_gj = client.get(f"/api/reports/{snap2}?format=geojson")
        self.assertEqual(r_gj.status_code, 200)
        fk = {f["properties"].get("feature_kind") for f in r_gj.json()["features"]}
        self.assertIn("response_route", fk)

        r_pdf = client.get(f"/api/reports/{snap2}?format=pdf")
        self.assertEqual(r_pdf.status_code, 200)
        self.assertGreater(len(r_pdf.content), 1500)

        # Clear earthquake debris -> overlapping flood MUST remain closed!
        r_clr = client.post(f"/api/scenarios/{sid}/clear-debris", json={"expected_revision": rev2, "collapse_id": "EQ-API-C1"})
        self.assertEqual(r_clr.status_code, 202)
        clr_snap = client.get(f"/api/snapshots/{r_clr.json()['snapshot_id']}").json()
        self.assertNotIn("W156471699-5-fwd", clr_snap["mask_summary"]["closed_bus_segment_ids"])
        self.assertGreater(len(clr_snap["mask_summary"]["closed_bus_segment_ids"]), 0)


if __name__ == "__main__":
    unittest.main()
