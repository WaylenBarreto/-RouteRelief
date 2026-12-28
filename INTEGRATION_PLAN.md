# RouteRelief integration plan and completion record

## Application layout

- `dashboard/` contains the independent operations frontend.
- `backend/` contains FastAPI, dataset assets, tests, and the simulation frontend under `web/`.
- Panjim remains the configured default dataset and fallback.
- Both frontends use a shared backend scenario ID. The dashboard refreshes scenario state from the API; its simulation handoff includes that ID and selected map asset. The simulation can return to the dashboard with the same scenario and selected feature.

## Implemented stages

1. **Shared scenario state:** dashboard pages consume the backend dataset, scenario, revision, and latest snapshot. The dashboard refreshes while visible, records its last successful sync, keeps the latest data during transient failures, and exposes retry. Invalid scenario handoffs recover to a new Panjim scenario with a message.
2. **Live pages and actions:** Network, Disruptions, Impact, Journeys, Recovery, Comparison, Stress, Intelligence, Reports, Data, and Settings now display backend-derived information. Disruptions preview/commit/undo/reset through FastAPI; journey, recovery, criticality, stress, and report actions use their backend endpoints.
3. **Map alignment:** the dashboard's 2D map uses backend dataset GeoJSON and snapshot masks/routes. The simulation uses the same active dataset and scenario; route, bridge, road, and stop selection can be handed between the apps by stable IDs and scenario-aware URLs. Status colors and labels are aligned for active, blocked, recovery, and flood states.
4. **Integration check:** `backend/tests/test_dashboard_integration.py` exercises Panjim dataset load, isolated scenario creation, disruption commit, revised snapshot fetch, and recovery plan generation using temporary storage.
5. **Reliability and usability:** both apps have explicit loading/error states, scenario revision/last-sync labels, disabled pending actions, responsive dashboard workspace layouts, and lazy loading for workspace pages, maps, and charts.
6. **Data provenance:** active dataset source, synthetic/estimated status, known data gaps, assumptions, and simulated incident/response labels are displayed in the workspace and simulation HUD.

## Verification commands

From `dashboard/`:

```powershell
npm run typecheck
npm run build
```

From `backend/` with `.venv` active:

```powershell
python -m unittest discover -s tests -v
npm --prefix web run build
```

## Acceptance checklist

- [x] Dashboard and simulation can open the same scenario ID.
- [x] Dashboard metrics, events, and maps use the active backend snapshot.
- [x] Page actions call backend endpoints or remain local presentation preferences.
- [x] Map selection carries stable asset identifiers between dashboard and simulation.
- [x] Integration flow uses isolated temporary storage.
- [x] Loading, offline, retry, and provenance states are visible.
- [x] Full backend test suite, both frontend builds, and local HTTP smoke check completed.

## Follow-up

The arbitrary-place importer remains a separate project phase. This integration keeps Panjim as the known-good default while hardening the existing dataset workflow.
