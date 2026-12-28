"""Acceptance tests for Dynamic Traffic Diversion, K-Shortest Alternative Routes,
Traffic Redistribution, Facility-Based Disasters, and Intelligent Evacuation.
"""
from __future__ import annotations

import unittest
from fastapi.testclient import TestClient

from backend.app import app
from backend.dataset import load_dataset
from backend.diversion import (
    ROUTE_COLORS,
    compute_alternative_routes,
    redistribute_traffic,
    snap_coord_to_node,
)
from backend.evacuation import plan_facility_evacuation
from backend.events import build_network_mask
from backend.response.facilities import load_unified_facilities
from backend.schemas import ScenarioEvent


class TestDiversionAndEvacuation(unittest.TestCase):
    def setUp(self):
        self.ds = load_dataset("panjim-osm")
        self.client = TestClient(app)
        self.orig = snap_coord_to_node(self.ds, 73.8165, 15.4882)
        self.dest = snap_coord_to_node(self.ds, 73.8371, 15.4939)

    def test_1_traffic_congestion_and_alternatives(self):
        # Compute baseline path first, then severely congest one of its core edges
        base_mask = build_network_mask(self.ds, [])
        base_res = compute_alternative_routes(self.ds, base_mask, self.orig, self.dest, k=3)
        self.assertFalse(base_res["isolated"])
        self.assertGreaterEqual(len(base_res["alternatives"]), 2)
        core_seg = base_res["original_route"]["edge_ids"][len(base_res["original_route"]["edge_ids"]) // 2]

        cong_events = [ScenarioEvent(kind="congestion", target=core_seg, congestion_factor=6.0)]
        cong_mask = build_network_mask(self.ds, cong_events)
        cong_res = compute_alternative_routes(self.ds, cong_mask, self.orig, self.dest, k=3)

        self.assertFalse(cong_res["isolated"])
        self.assertEqual(cong_res["original_route"]["status"], "Congested")
        self.assertEqual(cong_res["original_route"]["color"], ROUTE_COLORS["congested"])
        self.assertEqual(cong_res["alternatives"][0]["color"], ROUTE_COLORS["recommended"])
        self.assertGreaterEqual(len(cong_res["alternatives"]), 2)
        self.assertEqual(cong_res["alternatives"][1]["color"], ROUTE_COLORS["secondary"])

    def test_2_hospital_fire_evacuation_and_response(self):
        scn = self.client.post("/api/scenarios", json={"dataset_id": "panjim-osm", "name": "Hospital Fire Test"}).json()
        sid = scn["scenario_id"]

        res = self.client.post(
            f"/api/scenarios/{sid}/facilities/F-HOSP/incident",
            json={"expected_revision": 0, "incident_type": "fire", "occupants": 140, "auto_dispatch": True},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        evac = body["evacuation"]
        self.assertFalse(evac["isolated"])
        self.assertEqual(evac["total_occupants"], 140)
        self.assertGreaterEqual(len(evac["routes"]), 1)
        self.assertTrue(evac["approval_required"])

        # Affected hospital marked offline; fire engine dispatched from fire station & ambulance from OTHER hospital!
        resp = body["response_plan"]
        self.assertIsNotNone(resp)
        for m in resp["missions"]:
            if m["vehicle_type"] == "ambulance":
                self.assertNotEqual(m["homeStationId"], "ST-HOSP-CMM")
        self.assertIsNotNone(body["diversion"])

    def test_3_school_earthquake_evacuation(self):
        facs = load_unified_facilities(self.ds)
        school = next(f for f in facs if f["category"] == "school")
        scn = self.client.post("/api/scenarios", json={"dataset_id": "panjim-osm", "name": "School EQ Test"}).json()
        sid = scn["scenario_id"]

        res = self.client.post(
            f"/api/scenarios/{sid}/facilities/{school['facility_id']}/incident",
            json={"expected_revision": 0, "incident_type": "earthquake", "occupants": 360, "auto_dispatch": True},
        )
        self.assertEqual(res.status_code, 200)
        evac = res.json()["evacuation"]
        # Large occupant count should be distributed across MULTIPLE destinations when single capacity exceeded
        self.assertGreaterEqual(len(evac["routes"]), 2)
        self.assertEqual(sum(r["occupants_assigned"] for r in evac["routes"]), evac["people_assigned_to_routes"])
        for r in evac["routes"]:
            self.assertEqual(r["route"]["color"], ROUTE_COLORS["evacuation"])

    def test_4_market_flooding_and_diversion(self):
        facs = load_unified_facilities(self.ds)
        market = next(f for f in facs if f["category"] == "market")
        scn = self.client.post("/api/scenarios", json={"dataset_id": "panjim-osm", "name": "Market Flood Test"}).json()
        sid = scn["scenario_id"]

        res = self.client.post(
            f"/api/scenarios/{sid}/facilities/{market['facility_id']}/incident",
            json={"expected_revision": 0, "incident_type": "flood", "occupants": 180, "auto_dispatch": True},
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertGreater(len(body["snapshot"]["mask_summary"]["closed_bus_segment_ids"]), 0)
        self.assertGreaterEqual(len(body["evacuation"]["routes"]), 1)
        self.assertGreater(body["diversion"]["metrics"]["alternative_routes_available"], 0)

    def test_5_secondary_disaster_blocks_alternative_and_recalculates(self):
        # First block one edge on original path
        m0 = build_network_mask(self.ds, [])
        r0 = compute_alternative_routes(self.ds, m0, self.orig, self.dest, k=3)
        ev1 = ScenarioEvent(kind="edge_close", target=r0["original_route"]["edge_ids"][len(r0["original_route"]["edge_ids"]) // 2], modes=["bus"])
        m1 = build_network_mask(self.ds, [ev1])
        r1 = compute_alternative_routes(self.ds, m1, self.orig, self.dest, k=3)
        self.assertFalse(r1["isolated"])
        alt1_edges = r1["alternatives"][0]["edge_ids"]

        # Now block an edge on the newly recommended alternative route!
        ev2 = ScenarioEvent(kind="edge_close", target=alt1_edges[len(alt1_edges) // 2], modes=["bus"])
        m2 = build_network_mask(self.ds, [ev1, ev2])
        r2 = compute_alternative_routes(self.ds, m2, self.orig, self.dest, k=3)
        self.assertFalse(r2["isolated"])
        self.assertNotIn(ev2.target, r2["alternatives"][0]["edge_ids"])
        self.assertNotEqual(r2["alternatives"][0]["edge_ids"], alt1_edges)

    def test_6_complete_isolation_reports_no_route_available(self):
        # Close every outgoing bus segment attached to self.orig
        outgoing = [s["id"] for s in self.ds.segments if s.get("bus_allowed") and (s["u"] == self.orig or s["v"] == self.orig)]
        self.assertGreater(len(outgoing), 0)
        events = [ScenarioEvent(kind="edge_close", target=sid, modes=["bus", "walk"]) for sid in outgoing]
        mask = build_network_mask(self.ds, events)
        res = compute_alternative_routes(self.ds, mask, self.orig, self.dest, k=3)
        self.assertTrue(res["isolated"])
        self.assertEqual(res["status"], "NO ROUTE AVAILABLE")
        self.assertEqual(res["alternatives"], [])

    def test_7_traffic_redistribution_spreads_across_alternatives(self):
        mask = build_network_mask(self.ds, [])
        redist = redistribute_traffic(
            self.ds,
            mask,
            od_pairs=[(self.orig, self.dest)],
            vehicles_per_od=20,
        )
        pl = redist["plans"][0]
        self.assertGreaterEqual(len(pl["assignments"]), 2)
        total_assigned = sum(a["vehicles_assigned"] for a in pl["assignments"])
        self.assertEqual(total_assigned, 20)
        # Ensure NOT all 20 vehicles were blindly dumped onto 1 single road!
        max_share = max(a["vehicles_assigned"] for a in pl["assignments"])
        self.assertLess(max_share, 20)
        self.assertIn("features", redist["heatmap_before"])
        self.assertIn("features", redist["heatmap_after"])

    def test_8_evacuation_conflict_detection(self):
        mask = build_network_mask(self.ds, [])
        r = compute_alternative_routes(self.ds, mask, self.orig, self.dest, k=1)
        em_edges = set(r["alternatives"][0]["edge_ids"])
        evac = plan_facility_evacuation(
            self.ds,
            mask,
            facility_id="F-HOSP",
            incident_type="fire",
            occupants=100,
            emergency_edge_ids=em_edges,
        )
        self.assertIn("emergency_conflicts_total", evac)
        self.assertGreaterEqual(len(evac["routes"]), 1)


if __name__ == "__main__":
    unittest.main()
