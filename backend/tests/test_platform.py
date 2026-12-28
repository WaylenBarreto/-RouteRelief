"""Comprehensive verification tests for RouteRelief M1-M6.

Covers TESTING.md and worked examples in docs/plan.md sections 8, 10, and 13.
"""
from __future__ import annotations

import csv
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from backend.app import app
from backend.dataset import Dataset, DatasetValidationError, ingest_raw_dataset, load_dataset, parse_gtfs_time_sec
from backend.events import build_network_mask, find_nearby_features, preview_event
from backend.metrics import compute_metrics, rank_critical_infrastructure
from backend.recovery import assign_capacity_loads, evaluate_candidate, optimize_plans, stress_test_plan
from backend.routing import evaluate_all_journeys, expand_timetable, route_out_and_return
from backend.schemas import ScenarioEvent
from backend.storage import Storage


def _mini_three_origin_dataset(include_return_for_b: bool = False, extra_pax: int = 0) -> Dataset:
    """Worked check from plan section 13:
    Origin A: direct walk to hospital (outward + return).
    Origin B: outward bus to hospital, optional return trip.
    Origin C: unreachable isolated node.
    """
    nodes = {
        "A": {"id": "A", "name": "Zone A", "lon": 73.80, "lat": 15.50, "x": 0.0, "y": 0.0, "kind": "zone", "wheelchair": "yes"},
        "B": {"id": "B", "name": "Zone B", "lon": 73.82, "lat": 15.50, "x": 2000.0, "y": 0.0, "kind": "zone", "wheelchair": "yes"},
        "C": {"id": "C", "name": "Zone C", "lon": 73.84, "lat": 15.50, "x": 4000.0, "y": 0.0, "kind": "zone", "wheelchair": "yes"},
        "H": {"id": "H", "name": "Hospital", "lon": 73.802, "lat": 15.50, "x": 200.0, "y": 0.0, "kind": "poi", "wheelchair": "yes"},
    }
    segments = [
        {"id": "AH-f", "physical_id": "AH", "u": "A", "v": "H", "key": "fwd", "coords": [[73.80, 15.50], [73.802, 15.50]], "length_m": 200.0, "walk_sec": 160.0, "bus_sec": 30.0, "walk_allowed": True, "bus_allowed": True, "oneway": False, "bridge_id": None, "layer": 0, "name": "A-H Walk", "kind": "walk", "lit": "yes", "step_free": "yes", "road_suitability": "approved"},
        {"id": "AH-r", "physical_id": "AH", "u": "H", "v": "A", "key": "rev", "coords": [[73.802, 15.50], [73.80, 15.50]], "length_m": 200.0, "walk_sec": 160.0, "bus_sec": 30.0, "walk_allowed": True, "bus_allowed": True, "oneway": False, "bridge_id": None, "layer": 0, "name": "A-H Walk", "kind": "walk", "lit": "yes", "step_free": "yes", "road_suitability": "approved"},
        {"id": "BH-f", "physical_id": "BH", "u": "B", "v": "H", "key": "fwd", "coords": [[73.82, 15.50], [73.802, 15.50]], "length_m": 1800.0, "walk_sec": 1800.0, "bus_sec": 300.0, "walk_allowed": False, "bus_allowed": True, "oneway": False, "bridge_id": None, "layer": 0, "name": "B-H Road", "kind": "road", "lit": "yes", "step_free": "yes", "road_suitability": "approved"},
        {"id": "BH-r", "physical_id": "BH", "u": "H", "v": "B", "key": "rev", "coords": [[73.802, 15.50], [73.82, 15.50]], "length_m": 1800.0, "walk_sec": 1800.0, "bus_sec": 300.0, "walk_allowed": False, "bus_allowed": True, "oneway": False, "bridge_id": None, "layer": 0, "name": "B-H Road", "kind": "road", "lit": "yes", "step_free": "yes", "road_suitability": "approved"},
    ]
    stops = {
        "SB": {"id": "SB", "name": "Stop B", "lon": 73.82, "lat": 15.50, "node_id": "B", "wheelchair_boarding": "1", "approved_shuttle": True},
        "SH": {"id": "SH", "name": "Stop H", "lon": 73.802, "lat": 15.50, "node_id": "H", "wheelchair_boarding": "1", "approved_shuttle": True},
    }
    trips = [{
        "id": "T-OUT", "route_id": "R1", "service_id": "S1", "direction_id": "0", "wheelchair_accessible": "1",
        "stop_times": [
            {"stop_id": "SB", "arrival_sec": 29000, "departure_sec": 29000, "stop_sequence": 1, "pickup_type": "0", "drop_off_type": "0"},
            {"stop_id": "SH", "arrival_sec": 29300, "departure_sec": 29300, "stop_sequence": 2, "pickup_type": "0", "drop_off_type": "0"},
        ],
        "leg_segments": [["BH-f"]], "segment_ids": ["BH-f"], "ambiguous_segments": False,
    }]
    if include_return_for_b:
        trips.append({
            "id": "T-RET", "route_id": "R1", "service_id": "S1", "direction_id": "1", "wheelchair_accessible": "1",
            "stop_times": [
                {"stop_id": "SH", "arrival_sec": 31500, "departure_sec": 31500, "stop_sequence": 1, "pickup_type": "0", "drop_off_type": "0"},
                {"stop_id": "SB", "arrival_sec": 31800, "departure_sec": 31800, "stop_sequence": 2, "pickup_type": "0", "drop_off_type": "0"},
            ],
            "leg_segments": [["BH-r"]], "segment_ids": ["BH-r"], "ambiguous_segments": False,
        })
    demand = [{"origin_id": "B", "service_type": "hospital", "departure_bucket_sec": 28800, "passengers": extra_pax, "synthetic": True}] if extra_pax else []
    return Dataset(
        manifest={"dataset_id": "mini3", "name": "Mini 3", "timezone": "Asia/Kolkata", "service_date": "2027-01-12", "available_dates": ["2027-01-12"], "bounds": [73.79, 15.49, 73.85, 15.51], "center": [73.82, 15.50], "utm_epsg": 32643},
        nodes=nodes,
        segments=segments,
        bridges={},
        origins=[
            {"id": "A", "name": "A", "lon": 73.80, "lat": 15.50, "node_id": "A", "step_free": "yes"},
            {"id": "B", "name": "B", "lon": 73.82, "lat": 15.50, "node_id": "B", "step_free": "yes"},
            {"id": "C", "name": "C", "lon": 73.84, "lat": 15.50, "node_id": "C", "step_free": "yes"},
        ],
        facilities=[{"id": "H", "name": "Hospital", "service_type": "hospital", "lon": 73.802, "lat": 15.50, "node_id": "H", "step_free": "yes", "closing_sec": None}],
        stops=stops,
        routes={"R1": {"id": "R1", "short_name": "1", "long_name": "R1", "route_type": "3", "color": "006B61"}},
        trips=trips,
        calendars={"S1": {"start_date": "20270101", "end_date": "20271231", "monday": True, "tuesday": True, "wednesday": True, "thursday": True, "friday": True, "saturday": True, "sunday": True}},
        calendar_dates={},
        shapes={},
        transfers=[],
        candidates=[],
        preset_failures=[],
        demand=demand,
        flood_presets=[],
    )


class TestM1DatasetAndValidation(unittest.TestCase):
    def test_switch_manifests_changes_city_and_denominator(self):
        p = load_dataset("panjim-synthetic")
        h = load_dataset("harbor-synthetic")
        self.assertNotEqual(p.manifest["center"], h.manifest["center"])
        self.assertEqual(len(p.eligible_pairs), 18)
        self.assertEqual(len(h.eligible_pairs), 8)
        self.assertIn("hospital", p.service_types)
        self.assertIn("clinic", h.service_types)

    def test_bad_timezone_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            raw = Path(td) / "raw"
            raw.mkdir()
            src = Path("data/fixtures/harbor-synthetic")
            for f in src.iterdir():
                if f.name != "gtfs.zip":
                    (raw / f.name).write_bytes(f.read_bytes())
            # Copy gtfs.zip with invalid timezone
            with zipfile.ZipFile(src / "gtfs.zip", "r") as zin, zipfile.ZipFile(raw / "gtfs.zip", "w") as zout:
                for item in zin.infolist():
                    data = zin.read(item.filename)
                    if item.filename == "agency.txt":
                        data = data.replace(b"Asia/Kolkata", b"Mars/Olympus")
                    zout.writestr(item, data)
            with self.assertRaises(DatasetValidationError) as ctx:
                ingest_raw_dataset(raw, Path(td) / "derived", "bad-tz")
            self.assertIn("timezone", str(ctx.exception).lower())

    def test_missing_gtfs_file_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            raw = Path(td) / "raw"
            raw.mkdir()
            src = Path("data/fixtures/harbor-synthetic")
            for f in src.iterdir():
                if f.name != "gtfs.zip":
                    (raw / f.name).write_bytes(f.read_bytes())
            with zipfile.ZipFile(src / "gtfs.zip", "r") as zin, zipfile.ZipFile(raw / "gtfs.zip", "w") as zout:
                for item in zin.infolist():
                    if item.filename != "stop_times.txt":
                        zout.writestr(item, zin.read(item.filename))
            with self.assertRaises(DatasetValidationError) as ctx:
                ingest_raw_dataset(raw, Path(td) / "derived", "missing-st")
            self.assertIn("stop_times.txt", str(ctx.exception))

    def test_orphan_trip_id_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            raw = Path(td) / "raw"
            raw.mkdir()
            src = Path("data/fixtures/harbor-synthetic")
            for f in src.iterdir():
                if f.name != "gtfs.zip":
                    (raw / f.name).write_bytes(f.read_bytes())
            with zipfile.ZipFile(src / "gtfs.zip", "r") as zin, zipfile.ZipFile(raw / "gtfs.zip", "w") as zout:
                for item in zin.infolist():
                    data = zin.read(item.filename)
                    if item.filename == "stop_times.txt":
                        data += b"\nORPHAN_TRIP,08:00:00,08:00:00,HS-1,1,0,0\n"
                    zout.writestr(item, data)
            with self.assertRaises(DatasetValidationError) as ctx:
                ingest_raw_dataset(raw, Path(td) / "derived", "orphan")
            self.assertIn("ORPHAN_TRIP", str(ctx.exception))

    def test_overnight_gtfs_time_parsed(self):
        self.assertEqual(parse_gtfs_time_sec("25:10:00"), 90600)


class TestM2MasksAndGeometry(unittest.TestCase):
    def setUp(self):
        self.ds = load_dataset("panjim-synthetic")

    def test_closing_bridge_keeps_underpass_open(self):
        ev = ScenarioEvent(kind="bridge_close", target="BR-01", modes=["walk", "bus"])
        mask = build_network_mask(self.ds, [ev])
        bridge_segs = set(self.ds.bridges["BR-01"]["segment_ids"])
        self.assertTrue(all(s in mask.closed_bus_segments for s in bridge_segs))
        # Underpass way 108 must stay OPEN!
        underpass_segs = [s["id"] for s in self.ds.segments if s.get("name") == "Riverbank Underpass Rd"]
        self.assertTrue(len(underpass_segs) >= 2)
        for us in underpass_segs:
            self.assertFalse(mask.is_bus_closed(us, 28800, 36000))
            self.assertFalse(mask.is_walk_closed(us, 28800, 36000))

    def test_overlapping_closures_undo_leaves_bridge_closed(self):
        fp = self.ds.flood_presets[0]["polygon"]
        e_bridge = ScenarioEvent(kind="bridge_close", target="BR-01", modes=["walk", "bus"])
        e_flood = ScenarioEvent(kind="flood_polygon", polygon=fp)
        mask_both = build_network_mask(self.ds, [e_bridge, e_flood])
        mask_only_bridge = build_network_mask(self.ds, [e_bridge])
        self.assertGreater(len(mask_both.closed_bus_segments), len(mask_only_bridge.closed_bus_segments))
        # After undoing flood, bridge remains closed!
        self.assertIn("BR-01", mask_only_bridge.closed_bridges)
        for sid in self.ds.bridges["BR-01"]["segment_ids"]:
            self.assertTrue(mask_only_bridge.is_bus_closed(sid, 28800, 36000))

    def test_invalid_flood_polygons_rejected(self):
        # Self-intersecting bowtie polygon
        bowtie = [[73.818, 15.489], [73.822, 15.492], [73.818, 15.492], [73.822, 15.489], [73.818, 15.489]]
        with self.assertRaises(DatasetValidationError):
            build_network_mask(self.ds, [ScenarioEvent(kind="flood_polygon", polygon=bowtie)])
        # Outside district
        outside = [[75.0, 18.0], [75.01, 18.0], [75.01, 18.01], [75.0, 18.01], [75.0, 18.0]]
        with self.assertRaises(DatasetValidationError):
            build_network_mask(self.ds, [ScenarioEvent(kind="flood_polygon", polygon=outside)])

    def test_skip_boarding_allows_through_service(self):
        ev = ScenarioEvent(kind="stop_close", target="S-BRW", stop_mode="skip_boarding")
        mask = build_network_mask(self.ds, [ev])
        tt = expand_timetable(self.ds, mask, "2027-01-12")
        # R1 trips must NOT be suspended when S-BRW is skip_boarding only!
        r1_active = [t for t in tt.active_trips if t["route_id"] == "R1"]
        self.assertGreater(len(r1_active), 0)
        # Boarding at S-BRW must be excluded from departures_by_stop
        self.assertEqual(len(tt.departures_by_stop.get("S-BRW", [])), 0)
        # Fontainhas -> GMC via R1 passing straight through S-BRW still succeeds!
        j = route_out_and_return(self.ds, mask, tt, "Z-FONT", "hospital", 28800, 1800, 43200, 3600, 1200)
        self.assertTrue(j["complete_ok"])

    def test_preview_and_nearby_picking(self):
        ev = ScenarioEvent(kind="bridge_close", target="BR-01", modes=["walk", "bus"])
        pv = preview_event(self.ds, [], ev)
        self.assertTrue(pv["valid"])
        self.assertIn("R1", pv["affected_route_ids"])
        self.assertGreater(pv["affected_trip_count"], 0)
        nearby = find_nearby_features(self.ds, 73.8208, 15.4912, max_distance_m=150.0)
        self.assertTrue(any(c["feature_kind"] == "bridge" and c["target"] == "BR-01" for c in nearby))


class TestM3RoutingAndMetrics(unittest.TestCase):
    def test_worked_three_origin_outward_vs_complete(self):
        ds1 = _mini_three_origin_dataset(include_return_for_b=False)
        m1 = build_network_mask(ds1, [])
        tt1 = expand_timetable(ds1, m1, "2027-01-12")
        j1 = evaluate_all_journeys(ds1, m1, tt1, 28800, 1800, 43200, 3600, 1200)
        met1 = compute_metrics(ds1, j1)
        self.assertEqual(met1["eligible_pairs"], 3)
        self.assertEqual(met1["outward_served"], 2)
        self.assertEqual(met1["complete_served"], 1)
        self.assertEqual(met1["partial_only"], 1)
        self.assertEqual(met1["isolated_zone_count"], 1)

        # Restoring B's return raises complete access from 1/3 to 2/3
        ds2 = _mini_three_origin_dataset(include_return_for_b=True)
        m2 = build_network_mask(ds2, [])
        tt2 = expand_timetable(ds2, m2, "2027-01-12")
        j2 = evaluate_all_journeys(ds2, m2, tt2, 28800, 1800, 43200, 3600, 1200)
        met2 = compute_metrics(ds2, j2)
        self.assertEqual(met2["complete_served"], 2)

    def test_holiday_exception_removes_trips(self):
        ds = load_dataset("panjim-synthetic")
        mask = build_network_mask(ds, [])
        tt_normal = expand_timetable(ds, mask, "2027-01-12")
        tt_holiday = expand_timetable(ds, mask, "2027-01-26")
        self.assertGreater(len(tt_normal.active_trips), 0)
        self.assertEqual(len(tt_holiday.active_trips), 0)

    def test_step_free_strict_and_night_lit_profiles(self):
        ds = load_dataset("panjim-synthetic")
        mask = build_network_mask(ds, [])
        tt_strict = expand_timetable(ds, mask, "2027-01-12", profile="step_free_strict")
        j_strict = route_out_and_return(ds, mask, tt_strict, "Z-ALTI", "hospital", 28800, 1800, 43200, 3600, 1200, profile="step_free_strict")
        self.assertFalse(j_strict["outward_ok"])
        self.assertIn(j_strict["failure_reason"], ("inaccessible_barrier", "inaccessible_unknown", "no_walk_access"))

        tt_night = expand_timetable(ds, mask, "2027-01-12", profile="night_lit")
        j_night = route_out_and_return(ds, mask, tt_night, "Z-FONT", "hospital", 28800, 1800, 43200, 3600, 1200, profile="night_lit")
        self.assertTrue(j_night["complete_ok"])
        self.assertGreaterEqual(j_night["unlit_walk_m"], 0.0)

    def test_worked_capacity_overload(self):
        ds = _mini_three_origin_dataset(include_return_for_b=True, extra_pax=23)
        m = build_network_mask(ds, [])
        tt = expand_timetable(ds, m, "2027-01-12")
        js = evaluate_all_journeys(ds, m, tt, 28800, 1800, 43200, 3600, 1200)
        loads = assign_capacity_loads(ds, js, [], bus_capacity=20, use_demand=True)
        self.assertEqual(loads["total_demand"], 23)
        self.assertEqual(loads["boarded"], 20)
        self.assertEqual(loads["stranded"], 3)


class TestM4M5M6RecoveryAPIAndReports(unittest.TestCase):
    def test_worked_shuttle_cycle_and_bus_hours(self):
        # Plan section 8: 12 min out + 10 min return + 8 min dwell/turnaround = 30 min cycle
        # 15 min headway -> 2 buses; 4 hour window -> 8 bus-hours
        ds = load_dataset("panjim-synthetic")
        mask = build_network_mask(ds, [])
        spec = {
            "id": "WORKED",
            "name": "Worked Example Shuttle",
            "origin_stop_id": "S-CAMP",
            "hub_stop_id": "S-GMC",
            "headway_sec": 900,
            "dwell_sec": 240,
            "turnaround_sec": 240,
            "depot_access_sec": 0,
            "fixed_outbound_sec": 720,
            "fixed_return_sec": 600,
            "wheelchair_accessible": "yes",
            "road_suitability": "approved",
            "approved": True,
        }
        ev = evaluate_candidate(ds, mask, spec, 28800, 28800 + 4 * 3600, 20)
        self.assertTrue(ev["valid"])
        self.assertEqual(ev["cycle_sec"], 1800.0)
        self.assertEqual(ev["vehicles_needed"], 2)
        self.assertEqual(ev["bus_hours"], 8.0)

    def test_invalid_candidates_rejected_with_reasons(self):
        ds = load_dataset("panjim-synthetic")
        mask = build_network_mask(ds, [])
        sh5 = evaluate_candidate(ds, mask, ds.candidates_by_id["SH-5"], 28800, 43200, 20)
        self.assertFalse(sh5["valid"])
        self.assertTrue(any("unsuitable" in r.lower() or "not approved" in r.lower() for r in sh5["rejection_reasons"]))
        # SH-6 goes onto a one-way spur with NO legal return path
        sh6 = evaluate_candidate(ds, mask, ds.candidates_by_id["SH-6"], 28800, 43200, 20)
        self.assertFalse(sh6["valid"])
        self.assertTrue(any("return" in r.lower() for r in sh6["rejection_reasons"]))

    def test_zero_bus_cap_and_no_waste_control(self):
        ds = load_dataset("panjim-synthetic")
        events = [ScenarioEvent(kind="bridge_close", target="BR-01"), ScenarioEvent(kind="route_suspend", target="R2")]
        res0 = optimize_plans(
            ds, events, "2027-01-12", 28800, 1800, 43200, 3600, 1200, "standard",
            max_buses=0, max_drivers=0, max_bus_hours=0.0,
        )
        self.assertEqual(res0["options"][0]["candidate_ids"], [])
        self.assertEqual(res0["options"][0]["buses_used"], 0)

        # No disruptions -> no-waste control wins
        res_clean = optimize_plans(
            ds, [], "2027-01-12", 28800, 1800, 43200, 3600, 1200, "standard",
            max_buses=3, max_drivers=3, max_bus_hours=12.0,
        )
        self.assertEqual(res_clean["options"][0]["candidate_ids"], [])

    def test_full_api_lifecycle_conflict_stress_reports_and_range(self):
        client = TestClient(app)

        # Byte-range 206 check on both PMTiles archives
        for arch in ("base.pmtiles", "buildings.pmtiles"):
            r = client.get(f"/maps/{arch}", headers={"Range": "bytes=0-126"})
            self.assertEqual(r.status_code, 206)
            self.assertIn("Content-Range", r.headers)
            self.assertEqual(len(r.content), 127)

        # Create scenario (rev 0)
        r_sc = client.post("/api/scenarios", json={"dataset_id": "panjim-synthetic", "name": "Test Run"})
        self.assertEqual(r_sc.status_code, 202)
        sc_data = r_sc.json()
        sid = sc_data["scenario_id"]
        self.assertEqual(sc_data["revision"], 0)

        # Apply bridge + route failure (rev 0 -> 1)
        r_ev = client.post(
            f"/api/scenarios/{sid}/events",
            json={
                "expected_revision": 0,
                "events": [
                    {"kind": "bridge_close", "target": "BR-01", "modes": ["walk", "bus"]},
                    {"kind": "route_suspend", "target": "R2"},
                ],
            },
        )
        self.assertEqual(r_ev.status_code, 202)
        disrupted_snap_id = r_ev.json()["snapshot_id"]
        self.assertEqual(r_ev.json()["revision"], 1)

        # Stale revision MUST return 409
        r_stale = client.post(
            f"/api/scenarios/{sid}/events",
            json={"expected_revision": 0, "events": [{"kind": "route_suspend", "target": "R1"}]},
        )
        self.assertEqual(r_stale.status_code, 409)

        # Invalid polygon MUST return 422
        r_bad_poly = client.post(
            f"/api/scenarios/{sid}/events",
            json={"expected_revision": 1, "events": [{"kind": "flood_polygon", "polygon": [[0, 0], [1, 1], [0, 0]]}]},
        )
        self.assertEqual(r_bad_poly.status_code, 422)

        # Unknown ID MUST return 404
        self.assertEqual(client.get("/api/snapshots/SNAP-DOESNOTEXIST").status_code, 404)

        # Compute recovery plan
        r_plan = client.post(
            "/api/plans",
            json={"snapshot_id": disrupted_snap_id, "max_buses": 3, "max_drivers": 3, "max_bus_hours": 16.0},
        )
        self.assertEqual(r_plan.status_code, 202)
        plan = r_plan.json()["plan"]
        plan_id = plan["plan_id"]
        self.assertGreaterEqual(len(plan["options"]), 1)
        self.assertGreaterEqual(len(plan["invalid_candidates"]), 2)
        top_opt = plan["options"][0]

        # Stress test isolated branch (cannot mutate approved/disrupted snapshot!)
        pre_snap = client.get(f"/api/snapshots/{disrupted_snap_id}").json()
        r_stress = client.post(f"/api/plans/{plan_id}/stress", json={"plan_option_rank": 1, "include_default_suite": True})
        self.assertEqual(r_stress.status_code, 200)
        self.assertTrue(r_stress.json()["isolated_branch"])
        self.assertEqual(len(r_stress.json()["scenarios"]), 2 if not top_opt["candidate_ids"] else 3)

        # Approve plan -> creates immutable recovered snapshot
        r_dec = client.post(
            f"/api/plans/{plan_id}/decision",
            json={
                "plan_revision": plan["plan_revision"],
                "plan_option_id": top_opt["option_id"],
                "action": "approve",
                "operator": "QA Lead",
                "notes": "Approved for local verification",
            },
        )
        self.assertEqual(r_dec.status_code, 200)
        rec_snap_id = r_dec.json()["recovered_snapshot_id"]
        self.assertIsNotNone(rec_snap_id)

        # Disrupted snapshot unchanged
        post_snap = client.get(f"/api/snapshots/{disrupted_snap_id}").json()
        self.assertEqual(pre_snap["metrics"], post_snap["metrics"])

        # Export PDF, CSV, GeoJSON and verify identical snapshot ID and totals
        rec_snap = client.get(f"/api/snapshots/{rec_snap_id}").json()
        r_pdf = client.get(f"/api/reports/{rec_snap_id}?format=pdf")
        self.assertEqual(r_pdf.status_code, 200)
        self.assertTrue(r_pdf.content.startswith(b"%PDF"))

        r_csv = client.get(f"/api/reports/{rec_snap_id}?format=csv")
        self.assertEqual(r_csv.status_code, 200)
        rows = list(csv.DictReader(io.StringIO(r_csv.text)))
        self.assertEqual(len(rows), rec_snap["metrics"]["eligible_pairs"])
        self.assertTrue(all(row["snapshot_id"] == rec_snap_id for row in rows))
        csv_complete = sum(1 for row in rows if row["complete_ok"] == "True")
        self.assertEqual(csv_complete, rec_snap["metrics"]["complete_served"])

        r_gj = client.get(f"/api/reports/{rec_snap_id}?format=geojson")
        self.assertEqual(r_gj.status_code, 200)
        self.assertEqual(r_gj.json()["snapshot_id"], rec_snap_id)

        # Infrastructure criticality ranking
        r_crit = client.post("/api/criticality", json={"snapshot_id": pre_snap["snapshot_id"], "max_items": 10})
        self.assertEqual(r_crit.status_code, 200)
        self.assertGreater(len(r_crit.json()["items"]), 0)

    def test_interrupted_jobs_marked_on_restart(self):
        with tempfile.TemporaryDirectory() as td:
            db = Path(td) / "test.sqlite"
            snaps = Path(td) / "snaps"
            s1 = Storage(db, snaps)
            jid = s1.create_job("plan")
            s1.update_job(jid, "running", 40)
            # Simulate restart
            s2 = Storage(db, snaps)
            self.assertEqual(s2.get_job(jid)["status"], "interrupted")

    def test_mjs_worker_served_with_javascript_mime_type(self):
        client = TestClient(app)
        res = client.get("/assets/maplibre-gl-worker.mjs")
        self.assertEqual(res.status_code, 200)
        ctype = res.headers.get("content-type", "").lower()
        self.assertTrue(
            "javascript" in ctype,
            f"Expected JavaScript MIME type for .mjs worker, got '{ctype}'",
        )


if __name__ == "__main__":
    unittest.main()
