"""Tests for unified facility registry, OSM deduplication, entrance connectors,
homeStationId bindings, driveway departure legs, and offline/closed-entrance edge cases.
"""
from __future__ import annotations

import unittest
from fastapi.testclient import TestClient

from backend.app import app
from backend.dataset import load_dataset
from backend.events import build_network_mask
from backend.response.facilities import FACILITY_STYLE, load_unified_facilities
from backend.response.routing import plan_response_missions
from backend.response.stations import build_default_fleet, load_response_stations
from backend.schemas import ScenarioEvent


class TestFacilitiesAndBindings(unittest.TestCase):
    def setUp(self):
        self.ds = load_dataset("panjim-osm")

    def test_unified_facilities_colors_dedup_and_entrances(self):
        facs = load_unified_facilities(self.ds)
        cats = {f["category"] for f in facs}
        self.assertEqual(cats, {"fire_station", "hospital", "school", "market"})

        # Exact required color palette from IMPLEMENT.md
        self.assertEqual(FACILITY_STYLE["fire_station"]["color"], "#F97316")
        self.assertEqual(FACILITY_STYLE["hospital"]["color"], "#0891B2")
        self.assertEqual(FACILITY_STYLE["school"]["color"], "#8B5CF6")
        self.assertEqual(FACILITY_STYLE["market"]["color"], "#16A34A")

        # IDs must be stable & unique across reloads
        facs2 = load_unified_facilities(self.ds)
        self.assertEqual([f["facility_id"] for f in facs], [f["facility_id"] for f in facs2])
        self.assertEqual(len({f["facility_id"] for f in facs}), len(facs))

        # Organizer facility CMM Hospital merged first (no duplicate nearby OSM CMM node)
        cmm = [f for f in facs if "cmm" in f["name"].lower() and f["category"] == "hospital"]
        self.assertEqual(len(cmm), 1)
        self.assertEqual(cmm[0]["source"], "organizer")

        # TB Cunha duplicate nodes deduplicated
        tbc = [f for f in facs if "cunha" in f["name"].lower() and f["category"] == "school"]
        self.assertEqual(len(tbc), 1)

        # Synthetic fire station labeled clearly when absent from OSM snapshot
        fs = [f for f in facs if f["category"] == "fire_station"]
        self.assertGreaterEqual(len(fs), 1)
        self.assertTrue(fs[0]["is_synthetic"])

        # Entrance coordinates separate from marker coordinates & valid parking slots
        for f in facs:
            self.assertNotEqual(f["entrance_coord"], f["location"]["coordinates"])
            self.assertGreaterEqual(len(f["parking_slots"]), 2)
            self.assertIn("driveway_connector", f)

    def test_ambulance_bound_to_hospital_fire_to_fire_station_and_distinct_bays(self):
        stations = load_response_stations(self.ds)
        st_map = {s["station_id"]: s for s in stations}
        fleet = build_default_fleet(
            stations,
            {"ambulance": 3, "fire_engine": 2, "police": 1, "rescue": 0, "clearance_truck": 0, "evac_bus": 0},
        )
        ambs = [v for v in fleet if v["type"] == "ambulance"]
        fires = [v for v in fleet if v["type"] == "fire_engine"]
        self.assertEqual(len(ambs), 3)
        self.assertEqual(len(fires), 2)

        for a in ambs:
            self.assertEqual(st_map[a["homeStationId"]]["station_type"], "hospital")
        for f in fires:
            self.assertEqual(st_map[f["homeStationId"]]["station_type"], "fire_station")

        # Two fire engines at same station must have distinct parking coordinates!
        self.assertNotEqual(fires[0]["parking_coord"], fires[1]["parking_coord"])
        # Two ambulances must have distinct IDs and distinct parking coordinates!
        self.assertEqual(len({a["vehicle_id"] for a in ambs}), 3)
        self.assertEqual(len({tuple(a["parking_coord"]) for a in ambs}), 3)

    def test_driveway_leg_prepended_on_dispatch(self):
        stations = load_response_stations(self.ds)
        fleet = build_default_fleet(stations, {"ambulance": 1, "fire_engine": 1, "police": 0, "rescue": 0, "clearance_truck": 0, "evac_bus": 0})
        events = [ScenarioEvent(kind="flood_polygon", polygon=self.ds.flood_presets[0]["polygon"], assumed_closure=True)]
        mask = build_network_mask(self.ds, events)
        plan = plan_response_missions(
            dataset=self.ds,
            events=events,
            mask=mask,
            scenario_id="TEST-DRV",
            snapshot_id="SNAP-DRV",
            revision=1,
            stations=stations,
            fleet=fleet,
            current_sim_time_sec=28800.0,
        )
        self.assertGreaterEqual(len(plan["missions"]), 2)
        for m in plan["missions"]:
            self.assertIn("homeStationId", m)
            self.assertIsNotNone(m["parking_coord"])
            self.assertIsNotNone(m["entrance_coord"])
            self.assertGreaterEqual(len(m["legs"]), 2)
            # First leg should be the driveway egress leg from parked bay to road
            self.assertTrue(m["legs"][0].get("is_driveway") or m["legs"][0]["highway"] == "driveway")

    def test_missing_hospital_unavailable_fire_engine_and_closed_entrance(self):
        events = [ScenarioEvent(kind="flood_polygon", polygon=self.ds.flood_presets[0]["polygon"], assumed_closure=True)]
        mask = build_network_mask(self.ds, events)

        # 1. Missing hospital (all hospitals offline)
        stations_all = load_response_stations(self.ds)
        overrides_no_hosp = {s["station_id"]: {"operational": False} for s in stations_all if s["station_type"] == "hospital"}
        stations_no_hosp = load_response_stations(self.ds, station_overrides=overrides_no_hosp)
        fleet_h = build_default_fleet(stations_all, {"ambulance": 1, "fire_engine": 1, "police": 0, "rescue": 0, "clearance_truck": 0, "evac_bus": 0})
        plan_h = plan_response_missions(
            dataset=self.ds, events=events, mask=mask, scenario_id="T-NOHOSP", snapshot_id="S1", revision=1,
            stations=stations_no_hosp, fleet=fleet_h, current_sim_time_sec=28800.0,
        )
        self.assertEqual([m for m in plan_h["missions"] if m["vehicle_type"] == "ambulance"], [])
        unfilled_amb = [u for u in plan_h["unassigned_requirements"] if u["vehicle_type"] == "ambulance"]
        self.assertEqual(unfilled_amb[0]["reason"], "station_offline")

        # 2. Unavailable fire engine (0 in fleet)
        fleet_nofire = build_default_fleet(stations_all, {"ambulance": 1, "fire_engine": 0, "police": 0, "rescue": 0, "clearance_truck": 0, "evac_bus": 0})
        plan_nf = plan_response_missions(
            dataset=self.ds, events=events, mask=mask, scenario_id="T-NOFIRE", snapshot_id="S2", revision=1,
            stations=stations_all, fleet=fleet_nofire, current_sim_time_sec=28800.0,
        )
        unfilled_fire = [u for u in plan_nf["unassigned_requirements"] if u["vehicle_type"] == "fire_engine"]
        self.assertEqual(unfilled_fire[0]["reason"], "no_vehicle_of_type_in_fleet")

        # 3. Closed fire station entrance
        overrides_closed_ent = {s["station_id"]: {"entrance_open": False} for s in stations_all if s["station_type"] == "fire_station"}
        stations_closed = load_response_stations(self.ds, station_overrides=overrides_closed_ent)
        fleet_f = build_default_fleet(stations_all, {"ambulance": 1, "fire_engine": 1, "police": 0, "rescue": 0, "clearance_truck": 0, "evac_bus": 0})
        plan_ce = plan_response_missions(
            dataset=self.ds, events=events, mask=mask, scenario_id="T-CLOSEDENT", snapshot_id="S3", revision=1,
            stations=stations_closed, fleet=fleet_f, current_sim_time_sec=28800.0,
        )
        self.assertEqual([m for m in plan_ce["missions"] if m["vehicle_type"] == "fire_engine"], [])
        unfilled_ce = [u for u in plan_ce["unassigned_requirements"] if u["vehicle_type"] == "fire_engine"]
        self.assertIn("entrance_closed", unfilled_ce[0]["reason"])

    def test_facilities_and_station_override_api(self):
        client = TestClient(app)
        rf = client.get("/api/facilities?dataset_id=panjim-osm")
        self.assertEqual(rf.status_code, 200)
        body = rf.json()
        self.assertGreaterEqual(len(body["facilities"]), 15)
        self.assertIn("fire_station", body["counts"])
        self.assertIn("hospital", body["counts"])
        self.assertIn("school", body["counts"])
        self.assertIn("market", body["counts"])

        scn_res = client.post("/api/scenarios", json={"dataset_id": "panjim-osm", "name": "Station Override Test"})
        sid = scn_res.json()["scenario_id"]

        up = client.post(
            f"/api/scenarios/{sid}/response/stations/ST-FIRE-STINEZ",
            json={"entrance_open": False},
        )
        self.assertEqual(up.status_code, 200)
        fs = next(f for f in up.json()["facilities"] if f["station_id"] == "ST-FIRE-STINEZ")
        self.assertFalse(fs["entrance_open"])
        self.assertFalse(fs["access_valid"])


if __name__ == "__main__":
    unittest.main()
