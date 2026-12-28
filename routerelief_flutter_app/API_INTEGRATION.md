# API Integration Reference

Base URL is platform-aware (`http://127.0.0.1:8000` on Chrome/Web/Desktop, `http://10.0.2.2:8000` on Android emulator) and configurable in **Profile & Settings** or via `--dart-define=ROUTERELIEF_API_BASE_URL=...`.

The Flutter app enforces **strictly read-only HTTP `GET` requests** via `ApiClient` — it never calls any `POST` simulation-management, disruption-commit, recovery-plan, earthquake, or dispatch endpoints.

## Verified backend endpoints consumed

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Backend health check |
| `GET /api/datasets` | Resolve `default_dataset_id` (`panjim-osm`) and list available datasets |
| `GET /api/dataset?dataset_id=...` | Dataset manifest, center, bounds, bridges, routes, stops, origins, facilities |
| `GET /api/features?dataset_id=...&kind=all` | Base GeoJSON network features (fallback when no snapshot exists) |
| `GET /api/scenarios?dataset_id=...` | **Automatic scenario discovery** — lists all stored scenarios with active flag, revision, phase, event count, and summary |
| `GET /api/active-scenario` | Returns the backend's current active scenario ID and full scenario payload |
| `GET /api/scenarios/{scenario_id}` | Scenario metadata, revision, event log, and snapshot history |
| `GET /api/snapshots/{snapshot_id}` | Latest snapshot metrics, mask summary, active shuttles, trip counts |
| `GET /api/snapshots/{snapshot_id}/geojson` | Frozen snapshot GeoJSON with `open`/`closed`/`open_underpass` statuses, flood polygons, shuttles, and response routes |
| `GET /api/response/stations?dataset_id=...&scenario_id=...` | Simulated response fleet availability and disclaimer |
| `GET /api/scenarios/{scenario_id}/response/missions?revision=...` | Active response missions, incidents, and fleet status |

## Real-time WebSocket endpoints consumed

| Endpoint | Purpose |
|---|---|
| `WS /ws/events` | Pushes `connected`, `scenario_created`, and `scenario_updated` events for instant scenario discovery & refresh |
| `WS /ws/community?display_name=...` | Multi-user group chat room with SQLite message history, live presence count, and typing indicators |

## CORS note for Chrome / Flutter Web

`backend/backend/app.py` configures `CORSMiddleware` with ports `5173` and `4173` (`localhost` / `127.0.0.1`). Run Flutter Web on port `4173`:

```powershell
flutter run -d chrome --web-port 4173 --web-hostname 127.0.0.1
```
