# RouteRelief Flutter Mobile & Web Companion

Strictly **read-only** Flutter companion app for RouteRelief community members. All code, assets, config, platform files, tests, and docs live inside `routerelief_flutter_app/`. Existing `backend/` and `dashboard/` folders are completely untouched.

> **Important:** Scenario events, closures, routes, and metrics are **simulated** demonstration data — not verified real-world emergency alerts.

## Quick start on Chrome (no phone required)

Because the existing FastAPI backend's CORS allowlist permits ports `5173` and `4173` on `127.0.0.1` / `localhost`, run Flutter Web on port **`4173`** (so it doesn't collide with the admin dashboard on `5173`):

```powershell
cd routerelief_flutter_app
flutter pub get
flutter run -d chrome --web-port 4173 --web-hostname 127.0.0.1
```

Chrome automatically defaults to `http://127.0.0.1:8000` for the backend API. Local Android notifications are automatically skipped on Web.

## Quick start on Android

```powershell
cd routerelief_flutter_app
flutter pub get
flutter run
```

- Android emulator automatically defaults to `http://10.0.2.2:8000`.
- Physical Android phone: open **Profile & Settings** and set your PC's LAN URL (e.g. `http://192.168.1.10:8000`).

## Checks & builds

```powershell
flutter analyze
flutter test
flutter build web --release
flutter build apk --debug
```

## Architecture

```text
lib/
  core/        config, constants (read-only endpoints), Dio client, dark/light themes, formatters, shared widgets
  data/        defensive JSON models, API/WS/notification/preferences services, repository
  providers/   Riverpod state notifiers (settings, polling sync + stale cache, derived alerts, WebSocket chat)
  features/    onboarding, shell, home, simulations (+ detail), live_map, alerts, community, profile
  app.dart     MaterialApp root with theme & onboarding routing
  main.dart    entrypoint
```

## Screens

1. **Home** — connection & sync status, active scenario KPIs, `fl_chart` service access bar chart, mini map preview, recent simulated alerts.
2. **Simulations** — search & filter linked scenario, previously linked IDs, backend datasets, and rich read-only detail view (closures, bridges, stops, response fleet, snapshot history, chart, map).
3. **Live Map** — interactive `flutter_map` consuming `/api/snapshots/{id}/geojson` (fallback `/api/features`), layer toggles, legend, dark-friendly tile filter, and tappable markers/roads inspector sheet.
4. **Alerts** — derived strictly from real backend events/snapshots, marked `SIMULATED`, severity & category filters, unread badge, read/dismiss persistence, local notifications on Android.
5. **Community** — WebSocket chat UI & reconnect client (`web_socket_channel`) with honest **Awaiting backend WebSocket service** notice until `WS /ws/community` is added.
6. **Profile & Settings** — display name, backend URL + connection test, scenario ID, WebSocket URL, polling interval slider, notification toggle, Dark/Light/System theme, reset alert state.

## Documentation

- [API_INTEGRATION.md](API_INTEGRATION.md)
- [WEBSOCKET_INTEGRATION.md](WEBSOCKET_INTEGRATION.md)
- [SETUP_GUIDE.md](SETUP_GUIDE.md)
- [.env.example](.env.example)
