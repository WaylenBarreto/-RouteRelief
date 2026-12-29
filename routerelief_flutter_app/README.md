# RouteRelief Flutter App (Mobile & Web)

A **read-only** Flutter companion app for RouteRelief community members. It connects to the existing FastAPI backend, discovers and follows active scenarios in real time over WebSockets (with REST polling fallback), displays interactive **2D GeoJSON** and **embedded 3D city** views, delivers simulated alerts, and provides a live multi-user **Community Group Chat**.

> **Important:** Scenario events, closures, routes, and response metrics are **simulated** demonstration data — not verified real-world emergency alerts. Simulation creation, editing, and dispatch remain exclusively in the web operations dashboard.

---

## Key Features

- **Mobile Onboarding & Local Profile Setup** — 3-slide swipeable intro (with animated radar emblem and `Skip`) followed by a **Create your profile** step asking for display name, optional Panjim neighborhood/area, and role. Saved locally on the device — no password or backend account required.
- **Home Dashboard** — live connection & sync status (`WS LIVE` badge when connected), active scenario KPIs, responsive stat grid (events, affected roads, bridges, stops, response vehicles, recovery progress), `fl_chart` essential-service access bar chart, mini map preview, and recent simulated alerts.
- **Simulations (Auto-Discovered)** — automatically fetches all scenarios via `GET /api/scenarios` and follows the backend's active scenario via `GET /api/active-scenario` + `WS /ws/events`. Search, filter by phase (`baseline` / `disrupted` / `recovered`), switch between discovered scenarios, or tap **auto-follow**. Detail screen displays closures, bridges, stops, response fleet, snapshot history, chart, map, and a link to the 3D view.
- **Live Map (2D) & Embedded 3D City View**
  - **2D Map:** interactive `flutter_map` consuming frozen snapshot GeoJSON (`/api/snapshots/{id}/geojson`, fallback `/api/features`), layer toggles (roads, closures, routes, facilities, stops), flood polygons, legend, dark-friendly tile filter, and tappable road/marker inspector sheet.
  - **3D City View:** embeds the backend's Three.js WebGL simulation directly inside the app (`iframe` on Chrome/Web, `webview_flutter` on Android/iOS) with `?readonly=1` so all editing/admin controls are hidden while keeping camera orbit, zoom, **Follow Bus**, **Top-Down**, and **2D View** toggles.
- **Alerts & Notifications** — derived strictly from real backend scenario events and snapshots, clearly marked `SIMULATED`, with severity & category filters, unread badge, mark read / mark all read, local dismiss, detail sheet, and Android local notifications via `flutter_local_notifications` (automatically skipped on Chrome/Web).
- **Community Group Chat** — real-time multi-user chat powered by `WS /ws/community` with SQLite message history, live `N ONLINE` presence count, typing indicators, sender/timestamp message bubbles, auto-scroll, and bounded exponential-backoff reconnection.
- **Profile & Settings** — live initials avatar, editable display name / Panjim area / role, Backend API Base URL + connection test, optional pinned Scenario ID (blank = auto-follow), optional WebSocket URL override, configurable polling interval (`3s–60s`), notification toggle, Dark/Light/System theme selector, and reset dismissed/read alerts.
- **Custom RouteRelief Branding** — web favicon, PWA icons, and Android launcher mipmap icons generated from the dashboard logo.

---

## Quick Start on Chrome (No Phone Required)

The FastAPI backend's CORS allowlist permits ports `5173` and `4173` on `127.0.0.1` / `localhost`. Run Flutter Web on port **`4173`** so it doesn't collide with the admin dashboard on `5173`:

```powershell
cd routerelief_flutter_app
flutter pub get
flutter run -d chrome --web-port 4173 --web-hostname 127.0.0.1
```

Chrome automatically defaults to `http://127.0.0.1:8000` (and derives `ws://127.0.0.1:8000/ws/events` and `ws://127.0.0.1:8000/ws/community`).

> **Tip for testing multi-user chat on one PC:** Open `http://127.0.0.1:4173` in two Chrome tabs, give each tab a different display name in onboarding or **Profile & Settings**, open **Community** in both, and send messages.

## Quick Start on Android

```powershell
cd routerelief_flutter_app
flutter pub get
flutter run
```

- **Android Emulator:** automatically defaults to `http://10.0.2.2:8000`.
- **Physical Android Phone:** connect phone and PC to the same Wi-Fi, open **Profile & Settings**, enter your PC's LAN URL (e.g. `http://192.168.1.10:8000`), and tap **Save & test connection**.

## Checks & Builds

```powershell
flutter analyze
flutter test
flutter build web --release
flutter build apk --debug
```

Debug APK output: `build\app\outputs\flutter-apk\app-debug.apk`.

---

## Architecture

```text
lib/
  core/        config (URL/WS derivation), read-only API endpoints, Dio client, dark/light themes, formatters, shared widgets
  data/        defensive JSON models, REST/WebSocket/notification/preferences services, repository
  providers/   Riverpod state notifiers (settings, live WS + polling sync, derived alerts, WebSocket chat)
  features/
    onboarding/   3-slide mobile onboarding + local profile setup
    shell/        5-tab NavigationBar shell with live connection dot, unread badge & initials avatar
    home/         dashboard KPIs, service chart, mini map, recent alerts
    simulations/  auto-discovered scenario list, search/filters, detail screen
    live_map/     interactive 2D GeoJSON map + feature inspector
    sim_3d/       cross-platform embedded 3D city viewer (?readonly=1)
    alerts/       simulated alert centre with filters & detail sheet
    community/    real-time WebSocket group chat room
    profile/      editable profile, connection settings, theme & preferences
  app.dart     MaterialApp root & onboarding/shell switcher
  main.dart    entrypoint
```

## Backend Endpoints Used

| Protocol | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Backend health check |
| `GET` | `/api/datasets`, `/api/dataset` | Resolve default dataset (`panjim-osm`) & manifest |
| `GET` | `/api/features` | Base GeoJSON network (fallback when no snapshot exists) |
| `GET` | `/api/scenarios` | Automatic scenario discovery list & active flag |
| `GET` | `/api/active-scenario` | Active scenario pointer & full scenario payload |
| `GET` | `/api/scenarios/{id}` | Scenario metadata, revision, event log, snapshot history |
| `GET` | `/api/snapshots/{id}` | Snapshot metrics, closures, shuttles, trip counts |
| `GET` | `/api/snapshots/{id}/geojson` | Frozen snapshot GeoJSON with statuses & routes |
| `GET` | `/api/response/stations`, `/api/scenarios/{id}/response/missions` | Simulated response fleet & active missions |
| `WS` | `/ws/events` | Instant scenario creation/update pushes & active ID |
| `WS` | `/ws/community?display_name=...` | Live multi-user group chat, SQLite history, presence & typing |

## Documentation

- [API_INTEGRATION.md](API_INTEGRATION.md)
- [WEBSOCKET_INTEGRATION.md](WEBSOCKET_INTEGRATION.md)
- [SETUP_GUIDE.md](SETUP_GUIDE.md)
- [.env.example](.env.example)
