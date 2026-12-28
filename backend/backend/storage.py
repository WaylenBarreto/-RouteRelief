"""SQLite transactional persistence for scenarios, events, jobs, snapshots, plans, and decisions (M5)."""
from __future__ import annotations

from contextlib import contextmanager
import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from backend.config import DB_PATH, SNAPSHOTS_DIR


class RevisionConflictError(RuntimeError):
    """Raised when expected_revision does not match current scenario revision (HTTP 409)."""


class NotFoundError(KeyError):
    """Raised when an entity ID does not exist (HTTP 404)."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}"


class Storage:
    """Thread-safe SQLite store enforcing immutable snapshots and atomic scenario revisions."""

    def __init__(self, db_path: Path = DB_PATH, snapshots_dir: Path = SNAPSHOTS_DIR):
        self.db_path = db_path
        self.snapshots_dir = snapshots_dir
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()
        self.mark_unfinished_jobs_interrupted()

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._lock, self._conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS datasets (
                    dataset_id TEXT PRIMARY KEY,
                    manifest_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS scenarios (
                    scenario_id TEXT PRIMARY KEY,
                    dataset_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    service_date TEXT NOT NULL,
                    departure_sec INTEGER NOT NULL,
                    visit_duration_sec INTEGER NOT NULL,
                    return_deadline_sec INTEGER NOT NULL,
                    max_outbound_sec INTEGER NOT NULL,
                    max_walk_sec INTEGER NOT NULL,
                    profile TEXT NOT NULL,
                    use_demand INTEGER NOT NULL DEFAULT 0,
                    revision INTEGER NOT NULL DEFAULT 0,
                    baseline_snapshot_id TEXT,
                    latest_snapshot_id TEXT,
                    parent_scenario_id TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    event_id TEXT NOT NULL,
                    scenario_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    event_index INTEGER NOT NULL,
                    event_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    UNIQUE(scenario_id, revision, event_index),
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS jobs (
                    job_id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    scenario_id TEXT,
                    status TEXT NOT NULL,
                    progress INTEGER NOT NULL DEFAULT 0,
                    result_url TEXT,
                    result_id TEXT,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS snapshots (
                    snapshot_id TEXT PRIMARY KEY,
                    scenario_id TEXT NOT NULL,
                    dataset_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    phase TEXT NOT NULL,
                    is_immutable INTEGER NOT NULL DEFAULT 1,
                    file_path TEXT NOT NULL,
                    summary_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS plans (
                    plan_id TEXT PRIMARY KEY,
                    scenario_id TEXT NOT NULL,
                    dataset_id TEXT NOT NULL,
                    disrupted_snapshot_id TEXT NOT NULL,
                    plan_revision INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS decisions (
                    decision_id TEXT PRIMARY KEY,
                    plan_id TEXT NOT NULL,
                    plan_revision INTEGER NOT NULL,
                    plan_option_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    operator TEXT NOT NULL,
                    notes TEXT NOT NULL,
                    recovered_snapshot_id TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(plan_id) REFERENCES plans(plan_id)
                );
                CREATE TABLE IF NOT EXISTS response_fleet (
                    scenario_id TEXT PRIMARY KEY,
                    fleet_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS response_station_overrides (
                    scenario_id TEXT PRIMARY KEY,
                    overrides_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS response_plans (
                    plan_id TEXT PRIMARY KEY,
                    scenario_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    snapshot_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS response_missions (
                    mission_id TEXT PRIMARY KEY,
                    scenario_id TEXT NOT NULL,
                    incident_id TEXT NOT NULL,
                    vehicle_id TEXT NOT NULL,
                    route_revision INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS response_mission_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    mission_id TEXT NOT NULL,
                    scenario_id TEXT NOT NULL,
                    route_revision INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(scenario_id) REFERENCES scenarios(scenario_id)
                );
                CREATE TABLE IF NOT EXISTS app_meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS community_chat_messages (
                    id TEXT PRIMARY KEY,
                    sender TEXT NOT NULL,
                    text TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )

    def mark_unfinished_jobs_interrupted(self) -> int:
        with self._lock, self._conn() as conn:
            cur = conn.execute(
                "UPDATE jobs SET status='interrupted', error_message='Server restarted before job completed', updated_at=? WHERE status IN ('queued','running')",
                (_now_iso(),),
            )
            return cur.rowcount

    def upsert_dataset(self, dataset_id: str, manifest: dict[str, Any]) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO datasets(dataset_id, manifest_json, updated_at) VALUES(?,?,?) "
                "ON CONFLICT(dataset_id) DO UPDATE SET manifest_json=excluded.manifest_json, updated_at=excluded.updated_at",
                (dataset_id, json.dumps(manifest), _now_iso()),
            )

    def create_scenario(self, row: dict[str, Any]) -> dict[str, Any]:
        sid = new_id("SCN")
        now = _now_iso()
        with self._lock, self._conn() as conn:
            conn.execute(
                """INSERT INTO scenarios(
                    scenario_id, dataset_id, name, service_date, departure_sec, visit_duration_sec,
                    return_deadline_sec, max_outbound_sec, max_walk_sec, profile, use_demand,
                    revision, parent_scenario_id, created_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    sid,
                    row["dataset_id"],
                    row["name"],
                    row["service_date"],
                    row["departure_sec"],
                    row["visit_duration_sec"],
                    row["return_deadline_sec"],
                    row["max_outbound_sec"],
                    row["max_walk_sec"],
                    row["profile"],
                    1 if row.get("use_demand") else 0,
                    0,
                    row.get("parent_scenario_id"),
                    now,
                ),
            )
        return self.get_scenario(sid)

    def get_scenario(self, scenario_id: str) -> dict[str, Any]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM scenarios WHERE scenario_id=?", (scenario_id,)).fetchone()
            if row is None:
                raise NotFoundError(f"Scenario '{scenario_id}' not found")
            data = dict(row)
            data["use_demand"] = bool(data["use_demand"])
            # Current active event list comes from the latest revision that has events written
            rev = data["revision"]
            ev_rows = conn.execute(
                "SELECT event_id, event_index, event_json, created_at FROM events WHERE scenario_id=? AND revision=? ORDER BY event_index",
                (scenario_id, rev),
            ).fetchall()
            data["events"] = [
                {"event_id": r["event_id"], "event_index": r["event_index"], "event": json.loads(r["event_json"]), "created_at": r["created_at"]}
                for r in ev_rows
            ]
            return data

    def commit_events_revision(
        self,
        scenario_id: str,
        expected_revision: int,
        new_events: list[dict[str, Any]],
    ) -> int:
        """Atomically verify revision, advance revision+1, and store full ordered event snapshot."""
        with self._lock, self._conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT revision FROM scenarios WHERE scenario_id=?", (scenario_id,)).fetchone()
            if row is None:
                raise NotFoundError(f"Scenario '{scenario_id}' not found")
            cur_rev = int(row["revision"])
            if cur_rev != expected_revision:
                raise RevisionConflictError(
                    f"Revision conflict: expected {expected_revision}, current is {cur_rev}. Reload latest state."
                )
            new_rev = cur_rev + 1
            now = _now_iso()
            conn.execute("UPDATE scenarios SET revision=? WHERE scenario_id=?", (new_rev, scenario_id))
            for idx, ev_dict in enumerate(new_events):
                ev_id = ev_dict.get("event_id") or new_id("EVT")
                ev_payload = ev_dict["event"] if "event" in ev_dict else ev_dict
                conn.execute(
                    "INSERT INTO events(event_id, scenario_id, revision, event_index, event_json, created_at) VALUES(?,?,?,?,?,?)",
                    (ev_id, scenario_id, new_rev, idx, json.dumps(ev_payload), now),
                )
            return new_rev

    def set_scenario_snapshot(self, scenario_id: str, snapshot_id: str, is_baseline: bool = False) -> None:
        with self._lock, self._conn() as conn:
            if is_baseline:
                conn.execute(
                    "UPDATE scenarios SET baseline_snapshot_id=?, latest_snapshot_id=? WHERE scenario_id=?",
                    (snapshot_id, snapshot_id, scenario_id),
                )
            else:
                conn.execute(
                    "UPDATE scenarios SET latest_snapshot_id=? WHERE scenario_id=?",
                    (snapshot_id, scenario_id),
                )

    def create_job(self, kind: str, scenario_id: str | None = None) -> str:
        jid = new_id("JOB")
        now = _now_iso()
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO jobs(job_id, kind, scenario_id, status, progress, created_at, updated_at) VALUES(?,?,?,?,?,?,?)",
                (jid, kind, scenario_id, "queued", 0, now, now),
            )
        return jid

    def update_job(
        self,
        job_id: str,
        status: str,
        progress: int = 100,
        result_url: str | None = None,
        result_id: str | None = None,
        error_message: str | None = None,
    ) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "UPDATE jobs SET status=?, progress=?, result_url=?, result_id=?, error_message=?, updated_at=? WHERE job_id=?",
                (status, progress, result_url, result_id, error_message, _now_iso(), job_id),
            )

    def get_job(self, job_id: str) -> dict[str, Any]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE job_id=?", (job_id,)).fetchone()
            if row is None:
                raise NotFoundError(f"Job '{job_id}' not found")
            return dict(row)

    def save_snapshot(
        self,
        scenario_id: str,
        dataset_id: str,
        revision: int,
        phase: str,
        payload: dict[str, Any],
        snapshot_id: str | None = None,
    ) -> dict[str, Any]:
        sid = snapshot_id or new_id("SNAP")
        file_path = self.snapshots_dir / f"{sid}.json"
        if file_path.exists():
            raise RuntimeError(f"Refusing to overwrite immutable snapshot {sid}")
        full = {
            **payload,
            "snapshot_id": sid,
            "scenario_id": scenario_id,
            "dataset_id": dataset_id,
            "revision": revision,
            "phase": phase,
            "created_at": _now_iso(),
        }
        file_path.write_text(json.dumps(full), encoding="utf-8")
        summary = {
            "snapshot_id": sid,
            "phase": phase,
            "revision": revision,
            "complete_served": payload.get("metrics", {}).get("complete_served"),
            "eligible_pairs": payload.get("metrics", {}).get("eligible_pairs"),
            "complete_pct": payload.get("metrics", {}).get("complete_pct"),
        }
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO snapshots(snapshot_id, scenario_id, dataset_id, revision, phase, is_immutable, file_path, summary_json, created_at) "
                "VALUES(?,?,?,?,?,1,?,?,?)",
                (sid, scenario_id, dataset_id, revision, phase, str(file_path), json.dumps(summary), full["created_at"]),
            )
        return full

    def get_snapshot(self, snapshot_id: str) -> dict[str, Any]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM snapshots WHERE snapshot_id=?", (snapshot_id,)).fetchone()
            if row is None:
                raise NotFoundError(f"Snapshot '{snapshot_id}' not found")
            fp = Path(row["file_path"])
            if not fp.is_file():
                raise NotFoundError(f"Snapshot payload file missing for '{snapshot_id}'")
            return json.loads(fp.read_text(encoding="utf-8"))

    def list_scenario_snapshots(self, scenario_id: str) -> list[dict[str, Any]]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT snapshot_id, revision, phase, summary_json, created_at FROM snapshots WHERE scenario_id=? ORDER BY created_at DESC",
                (scenario_id,),
            ).fetchall()
            return [
                {**dict(r), "summary": json.loads(r["summary_json"])}
                for r in rows
            ]

    def save_plan(
        self,
        scenario_id: str,
        dataset_id: str,
        disrupted_snapshot_id: str,
        payload: dict[str, Any],
        plan_id: str | None = None,
    ) -> dict[str, Any]:
        pid = plan_id or new_id("PLAN")
        now = _now_iso()
        full = {
            **payload,
            "plan_id": pid,
            "scenario_id": scenario_id,
            "dataset_id": dataset_id,
            "disrupted_snapshot_id": disrupted_snapshot_id,
            "plan_revision": 0,
            "status": "proposed",
            "created_at": now,
        }

        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO plans(plan_id, scenario_id, dataset_id, disrupted_snapshot_id, plan_revision, status, payload_json, created_at) "
                "VALUES(?,?,?,?,0,'proposed',?,?)",
                (pid, scenario_id, dataset_id, disrupted_snapshot_id, json.dumps(full), now),
            )
        return full

    def get_plan(self, plan_id: str) -> dict[str, Any]:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT * FROM plans WHERE plan_id=?", (plan_id,)).fetchone()
            if row is None:
                raise NotFoundError(f"Plan '{plan_id}' not found")
            data = json.loads(row["payload_json"])
            data["plan_revision"] = int(row["plan_revision"])
            data["status"] = row["status"]
            dec_rows = conn.execute(
                "SELECT * FROM decisions WHERE plan_id=? ORDER BY created_at DESC", (plan_id,)
            ).fetchall()
            data["decisions"] = [dict(d) for d in dec_rows]
            return data

    def record_decision(
        self,
        plan_id: str,
        plan_revision: int,
        plan_option_id: str,
        action: str,
        operator: str,
        notes: str,
        recovered_snapshot_id: str | None,
    ) -> dict[str, Any]:
        """Persist immutable approval/rejection decision after verifying plan_revision."""
        did = new_id("DEC")
        now = _now_iso()
        with self._lock, self._conn() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT plan_revision, status FROM plans WHERE plan_id=?", (plan_id,)).fetchone()
            if row is None:
                raise NotFoundError(f"Plan '{plan_id}' not found")
            if int(row["plan_revision"]) != plan_revision:
                raise RevisionConflictError(
                    f"Plan revision conflict: expected {plan_revision}, current is {row['plan_revision']}"
                )
            new_status = "approved" if action == "approve" else "rejected"
            conn.execute(
                "INSERT INTO decisions(decision_id, plan_id, plan_revision, plan_option_id, action, operator, notes, recovered_snapshot_id, created_at) "
                "VALUES(?,?,?,?,?,?,?,?,?)",
                (did, plan_id, plan_revision, plan_option_id, action, operator, notes, recovered_snapshot_id, now),
            )
            conn.execute(
                "UPDATE plans SET plan_revision=?, status=? WHERE plan_id=?",
                (plan_revision + 1, new_status, plan_id),
            )
        return {
            "decision_id": did,
            "plan_id": plan_id,
            "plan_option_id": plan_option_id,
            "action": action,
            "operator": operator,
            "notes": notes,
            "status": new_status,
            "plan_revision": plan_revision + 1,
            "recovered_snapshot_id": recovered_snapshot_id,
            "created_at": now,
        }

    # -----------------------------------------------------------------------
    # Emergency Response persistence (fleet, plans, missions, audit history)
    # -----------------------------------------------------------------------
    def get_response_fleet(self, scenario_id: str) -> list[dict[str, Any]] | None:
        with self._lock, self._conn() as conn:
            row = conn.execute("SELECT fleet_json FROM response_fleet WHERE scenario_id=?", (scenario_id,)).fetchone()
            return json.loads(row["fleet_json"]) if row else None

    def save_response_fleet(self, scenario_id: str, fleet: list[dict[str, Any]]) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO response_fleet(scenario_id, fleet_json, updated_at) VALUES(?,?,?) "
                "ON CONFLICT(scenario_id) DO UPDATE SET fleet_json=excluded.fleet_json, updated_at=excluded.updated_at",
                (scenario_id, json.dumps(fleet), _now_iso()),
            )

    def get_response_station_overrides(self, scenario_id: str) -> dict[str, dict[str, Any]]:
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT overrides_json FROM response_station_overrides WHERE scenario_id=?",
                (scenario_id,),
            ).fetchone()
            return json.loads(row["overrides_json"]) if row else {}

    def save_response_station_overrides(self, scenario_id: str, overrides: dict[str, dict[str, Any]]) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO response_station_overrides(scenario_id, overrides_json, updated_at) VALUES(?,?,?) "
                "ON CONFLICT(scenario_id) DO UPDATE SET overrides_json=excluded.overrides_json, updated_at=excluded.updated_at",
                (scenario_id, json.dumps(overrides), _now_iso()),
            )

    def save_response_plan(
        self,
        scenario_id: str,
        revision: int,
        snapshot_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        pid = new_id("RPLAN")
        now = _now_iso()
        full = {**payload, "response_plan_id": pid, "created_at": now}
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO response_plans(plan_id, scenario_id, revision, snapshot_id, status, payload_json, created_at) "
                "VALUES(?,?,?,?,?,?,?)",
                (pid, scenario_id, revision, snapshot_id, full.get("status", "planned"), json.dumps(full), now),
            )
            # Upsert latest missions for this revision & append immutable audit history
            for m in full.get("missions", []):
                mid = m["mission_id"]
                conn.execute(
                    "INSERT INTO response_missions(mission_id, scenario_id, incident_id, vehicle_id, route_revision, status, payload_json, updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?) "
                    "ON CONFLICT(mission_id) DO UPDATE SET status=excluded.status, route_revision=excluded.route_revision, "
                    "payload_json=excluded.payload_json, updated_at=excluded.updated_at",
                    (mid, scenario_id, m["incident_id"], m["vehicle_id"], revision, m["status"], json.dumps(m), now),
                )
                conn.execute(
                    "INSERT INTO response_mission_history(mission_id, scenario_id, route_revision, status, reason, payload_json, created_at) "
                    "VALUES(?,?,?,?,?,?,?)",
                    (mid, scenario_id, revision, m["status"], "replan" if m.get("replan_count", 0) > 0 else "planned", json.dumps(m), now),
                )
        return full

    def get_latest_response_plan(self, scenario_id: str, revision: int | None = None) -> dict[str, Any] | None:
        with self._lock, self._conn() as conn:
            if revision is not None:
                row = conn.execute(
                    "SELECT payload_json FROM response_plans WHERE scenario_id=? AND revision=? ORDER BY created_at DESC LIMIT 1",
                    (scenario_id, revision),
                ).fetchone()
            else:
                row = conn.execute(
                    "SELECT payload_json FROM response_plans WHERE scenario_id=? ORDER BY revision DESC, created_at DESC LIMIT 1",
                    (scenario_id,),
                ).fetchone()
            return json.loads(row["payload_json"]) if row else None

    def get_response_mission_history(self, scenario_id: str, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT mission_id, route_revision, status, reason, created_at FROM response_mission_history "
                "WHERE scenario_id=? ORDER BY id DESC LIMIT ?",
                (scenario_id, limit),
            ).fetchall()
            return [dict(r) for r in rows]

    def update_response_mission_status(
        self,
        scenario_id: str,
        mission_id: str,
        new_status: str,
        reason: str = "operator_action",
    ) -> dict[str, Any]:
        now = _now_iso()
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT * FROM response_missions WHERE scenario_id=? AND mission_id=?",
                (scenario_id, mission_id),
            ).fetchone()
            if row is None:
                raise NotFoundError(f"Response mission '{mission_id}' not found")
            data = json.loads(row["payload_json"])
            data["status"] = new_status
            conn.execute(
                "UPDATE response_missions SET status=?, payload_json=?, updated_at=? WHERE mission_id=?",
                (new_status, json.dumps(data), now, mission_id),
            )
            conn.execute(
                "INSERT INTO response_mission_history(mission_id, scenario_id, route_revision, status, reason, payload_json, created_at) "
                "VALUES(?,?,?,?,?,?,?)",
                (mission_id, scenario_id, data.get("route_revision", 0), new_status, reason, json.dumps(data), now),
            )
            # Also reflect status change inside latest saved response plan payload so GET /missions matches!
            prow = conn.execute(
                "SELECT plan_id, payload_json FROM response_plans WHERE scenario_id=? ORDER BY revision DESC, created_at DESC LIMIT 1",
                (scenario_id,),
            ).fetchone()
            if prow:
                pdata = json.loads(prow["payload_json"])
                for idx, m in enumerate(pdata.get("missions", [])):
                    if m.get("mission_id") == mission_id:
                        pdata["missions"][idx]["status"] = new_status
                conn.execute(
                    "UPDATE response_plans SET payload_json=? WHERE plan_id=?",
                    (json.dumps(pdata), prow["plan_id"]),
                )
            return data

    # -----------------------------------------------------------------------
    # Scenario discovery, active scenario pointer & community group chat
    # -----------------------------------------------------------------------
    def list_scenarios(self, dataset_id: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        """List stored scenarios with latest snapshot summary and event count."""
        with self._lock, self._conn() as conn:
            if dataset_id:
                rows = conn.execute(
                    "SELECT * FROM scenarios WHERE dataset_id=? ORDER BY created_at DESC LIMIT ?",
                    (dataset_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM scenarios ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()

            items: list[dict[str, Any]] = []
            for r in rows:
                d = dict(r)
                sid = d["scenario_id"]
                rev = int(d["revision"])
                ev_count_row = conn.execute(
                    "SELECT COUNT(*) AS cnt, MAX(created_at) AS last_at FROM events WHERE scenario_id=? AND revision=?",
                    (sid, rev),
                ).fetchone()
                snap_id = d.get("latest_snapshot_id") or d.get("baseline_snapshot_id")
                snap_summary: dict[str, Any] | None = None
                phase = "baseline"
                if snap_id:
                    srow = conn.execute(
                        "SELECT phase, summary_json, created_at FROM snapshots WHERE snapshot_id=?",
                        (snap_id,),
                    ).fetchone()
                    if srow:
                        phase = srow["phase"]
                        snap_summary = json.loads(srow["summary_json"])
                        snap_summary["created_at"] = srow["created_at"]
                last_updated = (
                    (ev_count_row["last_at"] if ev_count_row else None)
                    or (snap_summary.get("created_at") if snap_summary else None)
                    or d["created_at"]
                )
                items.append({
                    "scenario_id": sid,
                    "dataset_id": d["dataset_id"],
                    "name": d["name"],
                    "service_date": d["service_date"],
                    "profile": d["profile"],
                    "revision": rev,
                    "phase": phase,
                    "baseline_snapshot_id": d.get("baseline_snapshot_id"),
                    "latest_snapshot_id": d.get("latest_snapshot_id"),
                    "event_count": int(ev_count_row["cnt"]) if ev_count_row else 0,
                    "latest_summary": snap_summary,
                    "created_at": d["created_at"],
                    "updated_at": last_updated,
                })
            return items

    def set_active_scenario_id(self, scenario_id: str) -> None:
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO app_meta(key, value, updated_at) VALUES('active_scenario_id', ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                (scenario_id, _now_iso()),
            )

    def get_active_scenario_id(self) -> str | None:
        with self._lock, self._conn() as conn:
            row = conn.execute(
                "SELECT value FROM app_meta WHERE key='active_scenario_id'"
            ).fetchone()
            if row:
                sid = str(row["value"])
                exists = conn.execute(
                    "SELECT 1 FROM scenarios WHERE scenario_id=?", (sid,)
                ).fetchone()
                if exists:
                    return sid
            latest = conn.execute(
                "SELECT scenario_id FROM scenarios ORDER BY created_at DESC LIMIT 1"
            ).fetchone()
            return str(latest["scenario_id"]) if latest else None

    def save_chat_message(
        self,
        msg_id: str,
        sender: str,
        text: str,
        created_at: str | None = None,
    ) -> dict[str, Any]:
        ts = created_at or _now_iso()
        with self._lock, self._conn() as conn:
            conn.execute(
                "INSERT INTO community_chat_messages(id, sender, text, created_at) VALUES(?,?,?,?)",
                (msg_id, sender, text, ts),
            )
        return {"id": msg_id, "sender": sender, "text": text, "created_at": ts}

    def list_chat_messages(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock, self._conn() as conn:
            rows = conn.execute(
                "SELECT id, sender, text, created_at FROM community_chat_messages ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
            return [dict(r) for r in reversed(rows)]
