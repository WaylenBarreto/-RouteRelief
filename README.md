# RouteRelief
<img width="1905" height="958" alt="image" src="https://github.com/user-attachments/assets/3f1fab31-7646-47f7-8a12-f42917e92341" />

RouteRelief has three applications that share one simulation backend:

- **Operations dashboard** (`dashboard/`): admin web app for overview, live network map, disruptions, impact, journeys, recovery, intelligence, and reports.
- **Simulation app and API** (`backend/`): FastAPI service (with REST + WebSocket endpoints) plus the 3D city simulation frontend.
- **Mobile & Web companion app** (`routerelief_flutter_app/`): read-only Flutter client for community users with live scenario discovery, 2D/3D maps, simulated alerts, and real-time group chat.

The dashboard, 3D simulation, and Flutter app all share the same active scenario. Panjim is the default dataset and fallback. Incident effects, vehicle availability, and response outcomes are simulations for demonstration; they are not live emergency-service data.




## Requirements

- Windows 10 or 11
- Python 3.12 or newer
- Node.js 20 or newer (includes npm)
- Flutter stable with Dart 3.4 or newer *(for the mobile/web companion app)*
- A modern desktop browser; WebGL 2 is needed for the 3D simulation

Check the installed tools in PowerShell:

```powershell
py --version
node --version
npm --version
```

## Run both applications on Windows

Open **two PowerShell windows**. Keep both open while using RouteRelief.

### 1. Start the backend and simulation

In the first window, from the repository folder:

```powershell
cd .\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm --prefix web ci
npm --prefix web run build
.\.venv\Scripts\python.exe launch.py
```

The first setup installs Python and frontend packages and builds the simulation app. Later runs can start it with just:

```powershell
cd .\backend
.\.venv\Scripts\python.exe launch.py
```

The backend API and 3D simulation are served at **http://127.0.0.1:8000**. The launcher opens this page automatically.

### 2. Start the operations dashboard

In the second window, from the repository folder:

```powershell
cd .\dashboard
npm ci
npm run dev -- --host 127.0.0.1 --port 5173
```

Open **http://127.0.0.1:5173**. Use **New simulation** to open the 3D app with the current dashboard scenario. The simulation's **Dashboard** control returns to the dashboard.

### 3. Start the Flutter companion app (optional — Chrome or Android)

In a third window, from the repository folder:

```powershell
cd .\routerelief_flutter_app
flutter pub get
flutter run -d chrome --web-port 4173 --web-hostname 127.0.0.1
```

Port **`4173`** matches the backend CORS allowlist and avoids colliding with the admin dashboard on `5173`. Chrome connects automatically to `http://127.0.0.1:8000` plus `ws://127.0.0.1:8000/ws/events` and `ws://127.0.0.1:8000/ws/community`.

For Android emulator (`http://10.0.2.2:8000`), physical phone setup, APK builds, and full feature docs, see [`routerelief_flutter_app/README.md`](routerelief_flutter_app/README.md).

## Flutter App Highlights (For Users)

- **Onboarding & Local Profile:** 3-slide mobile intro followed by a **Create your profile** step (name, optional Panjim neighborhood, role) saved locally with no password required.
- **Home Dashboard:** live `WS LIVE` sync status, active scenario KPIs, service access chart, mini map preview, and recent simulated alerts.
- **Auto-Discovered Simulations:** lists all backend scenarios (`GET /api/scenarios`), auto-follows the active scenario (`GET /api/active-scenario` + `WS /ws/events`), with search, phase filters, and detailed read-only breakdowns.
- **Live 2D Map & Embedded 3D City View:** interactive GeoJSON map with tappable roads/markers and an in-app `?readonly=1` 3D city view (pan, zoom, **Follow Bus**, **Top-Down**, **2D View** — editing controls hidden).
- **Alerts & Notifications:** real backend scenario events tagged `SIMULATED`, severity/category filters, unread badge, local dismiss, and Android notifications.
- **Community Group Chat:** real-time multi-user chat (`WS /ws/community`) with SQLite message history, live online count, typing indicator, and auto-reconnect.
- **Profile & Settings:** initials avatar, editable details, backend URL & connection test, optional pinned scenario ID, polling interval, notifications toggle, and Dark/Light/System theme.

If dependencies are already installed, skip the `npm ci` steps. `npm ci` is safe to rerun when setting up or restoring dependencies.

## Quick start script

You can also double-click [`backend/Start_Windows.bat`](backend/Start_Windows.bat). It prepares and starts the backend and 3D simulation. Start the dashboard separately using the second-window commands above.

## Stop the applications

Press `Ctrl+C` in each PowerShell window. To use the dashboard or simulation later, start both commands again.

## Troubleshooting

- **Dashboard says “Backend offline”:** check that the backend window is still running, then refresh the dashboard. Its API health endpoint is [http://127.0.0.1:8000/api/health](http://127.0.0.1:8000/api/health).
- **Port 8000 is already in use:** stop the other backend process, or start FastAPI on another port with `python -m uvicorn backend.app:app --host 127.0.0.1 --port 8001` from `backend/`. If using another port, create `dashboard/.env` with `VITE_API_BASE_URL=http://127.0.0.1:8001` and `VITE_SIMULATION_URL=http://127.0.0.1:8001/`, then restart the dashboard.
- **Port 5173 is already in use:** stop the other dashboard dev server, or choose another port with `npm run dev -- --host 127.0.0.1 --port 5174`. If you change the dashboard port, set `VITE_DASHBOARD_URL` in `backend/web/.env` to its new address before rebuilding the simulation frontend.
- **PowerShell cannot find `py -3.12`:** install Python 3.12+, then use `python` in place of `py -3.12` when creating `.venv`.
- **3D view is blank:** update your browser and make sure hardware acceleration and WebGL 2 are enabled. The 2D dashboard map does not require the 3D view.

## Development checks

Run dashboard checks from `dashboard/`:

```powershell
npm run typecheck
npm run build
```

Run backend tests and build the simulation frontend from `backend/`:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
npm --prefix web run build
```

For details about each application, see [`dashboard/README.md`](dashboard/README.md), [`backend/README.md`](backend/README.md), and [`routerelief_flutter_app/README.md`](routerelief_flutter_app/README.md). The implementation record is in [`INTEGRATION_PLAN.md`](INTEGRATION_PLAN.md).
