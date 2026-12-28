"""End-to-end API check for the dashboard's shared-scenario workflow."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

import backend.app as app_module
from backend.dataset import load_dataset
from backend.storage import Storage


class DashboardScenarioFlowTests(unittest.TestCase):
    def test_dataset_scenario_disruption_snapshot_and_plan(self) -> None:
        """Use isolated storage so the user's saved scenarios are untouched."""
        original_storage = app_module.storage
        with tempfile.TemporaryDirectory(prefix="routerelief-dashboard-flow-") as temporary:
            root = Path(temporary)
            app_module.storage = Storage(root / "scenario.sqlite", root / "snapshots")
            try:
                with TestClient(app_module.app) as client:
                    datasets = client.get("/api/datasets")
                    self.assertEqual(datasets.status_code, 200)
                    dataset_id = datasets.json()["default_dataset_id"]
                    manifest = client.get("/api/dataset", params={"dataset_id": dataset_id}).json()
                    self.assertEqual(dataset_id, "panjim-osm")

                    defaults = manifest["defaults"]
                    created = client.post("/api/scenarios", json={
                        "dataset_id": dataset_id,
                        "name": "Dashboard integration check",
                        "service_date": manifest["service_date"],
                        "departure_sec": defaults["departure_sec"],
                        "visit_duration_sec": defaults["visit_duration_sec"],
                        "return_deadline_sec": defaults["return_deadline_sec"],
                        "max_outbound_sec": defaults["max_outbound_sec"],
                        "max_walk_sec": defaults["max_walk_sec"],
                        "profile": "standard",
                        "use_demand": manifest["has_demand"],
                    })
                    self.assertEqual(created.status_code, 202, created.text)
                    scenario_id = created.json()["scenario_id"]
                    baseline_id = created.json()["snapshot_id"]
                    self.assertTrue(baseline_id)

                    bridge_id = manifest["bridges"][0]["id"] if manifest["bridges"] else None
                    if bridge_id:
                        event = {"kind": "bridge_close", "target": bridge_id, "modes": ["walk", "bus"]}
                    else:
                        segment_id = load_dataset(dataset_id).segments[0]["id"]
                        event = {"kind": "link_close", "target": segment_id, "modes": ["walk", "bus"]}
                    committed = client.post(f"/api/scenarios/{scenario_id}/events", json={"expected_revision": 0, "events": [event]})
                    self.assertEqual(committed.status_code, 202, committed.text)
                    revised = client.get(f"/api/scenarios/{scenario_id}").json()
                    self.assertEqual(revised["revision"], 1)
                    self.assertEqual(revised["scenario_id"], scenario_id)
                    snapshot = client.get(f"/api/snapshots/{committed.json()['snapshot_id']}").json()
                    self.assertEqual(snapshot["phase"], "disrupted")
                    self.assertEqual(snapshot["revision"], 1)

                    plan = client.post("/api/plans", json={
                        "snapshot_id": snapshot["snapshot_id"],
                        "max_buses": min(defaults["max_buses"], 3),
                        "max_drivers": min(defaults["max_drivers"], 4),
                        "max_bus_hours": min(defaults["max_bus_hours"], 8),
                        "operating_hours": 4,
                        "bus_capacity": defaults["bus_capacity"],
                        "use_demand": manifest["has_demand"],
                    })
                    self.assertEqual(plan.status_code, 202, plan.text[:1000])
                    payload = plan.json()
                    self.assertEqual(payload["plan"]["scenario_id"], scenario_id)
                    self.assertEqual(payload["plan"]["disrupted_snapshot_id"], snapshot["snapshot_id"])
                    self.assertIn("options", payload["plan"])
            finally:
                app_module.storage = original_storage


if __name__ == "__main__":
    unittest.main()
