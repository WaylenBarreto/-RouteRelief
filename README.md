# RouteRelief

RouteRelief is a disaster-response and urban mobility intelligence platform built with React, TypeScript, Vite, MapLibre GL JS, and a Python/FastAPI simulation backend. It combines an editorial landing page and an operations dashboard (`src/`) with a backend-served 3D Panjim (Panaji), Goa simulation app (`RouteRelief backend/`).

> **Note:** Disaster scenarios, vehicle inventories, flood depths, and emergency dispatch metrics are simulated/illustrative data for demonstration only — not real-time emergency services or structural forecasts.

---

## Project Structure

```text
-RouteRelief/
├── index.html                  # Root HTML entry, SEO/Open Graph metadata, fonts
├── package.json                # Dashboard scripts and frontend dependencies
├── tsconfig.json               # TypeScript compiler configuration
├── INTEGRATION_PLAN.md         # Frontend–backend integration notes
├── src/
│   ├── main.tsx                # React root mount
│   ├── App.tsx                 # Landing page, navigation shell, and operations views
│   ├── LiveNetworkMap.tsx      # MapLibre GL JS map for live backend GeoJSON & snapshots
│   ├── liveSimulationApi.ts    # Typed FastAPI client (/api/datasets, /scenarios, /plans, /reports)
│   ├── networkData.ts          # Illustrative GeoJSON layers, asset metadata, and marker icons
│   ├── TrendChart.tsx          # Lazy-loaded Recharts connectivity area chart
│   ├── horizonMaps.ts          # Android geo: URI destination handoff helper
│   └── styles.css              # Design system tokens, responsive layouts, and view styles
└── RouteRelief backend/
    ├── Start_Windows.bat       # Windows one-click setup and server launcher
    ├── launch.py               # Starts Uvicorn on 127.0.0.1:8000 and opens the browser
    ├── requirements.txt        # Python dependencies (FastAPI, NetworkX, Shapely, ReportLab, etc.)
    ├── backend/                # FastAPI API, routing/disruption solvers, report exporters
    ├── web/                    # 3D Panjim simulation UI (Three.js, Rapier 3D, MapLibre GL JS)
    ├── data/                   # Offline Panjim OSM/GTFS datasets and fixtures
    ├── tests/                  # Python unittest suite
    ├── API.md / DATA.md        # Backend API and dataset documentation
    └── TESTING.md              # Backend verification checklist
```

---

## Prerequisites

- **Node.js 20+** and **npm** (for the frontend dashboard and the backend `web/` UI)
- **Python 3.12+** (for the FastAPI backend and Panjim simulation engine)
- A modern desktop browser with **WebGL2** enabled (for MapLibre GL JS and 3D views)

---

## Quick Start

### Option 1: Full Stack (Dashboard + FastAPI Backend + 3D Panjim Simulation)

1. **Start the backend & 3D simulation server (`http://127.0.0.1:8000`)**

   - **Windows (one-click):** Run [`RouteRelief backend/Start_Windows.bat`](RouteRelief%20backend/Start_Windows.bat). It creates `.venv`, installs Python dependencies, builds `web/`, and launches `http://127.0.0.1:8000`.
   - **Manual setup (Windows / macOS / Linux):**

     ```sh
     cd "RouteRelief backend"
     python -m venv .venv

     # Activate virtual environment:
     # Windows (PowerShell): .venv\Scripts\Activate.ps1
     # Windows (CMD):        .venv\Scripts\activate.bat
     # macOS / Linux:        source .venv/bin/activate

     pip install -r requirements.txt
     npm --prefix web ci
     npm --prefix web run build
     python launch.py
     ```

   If port `8000` is already in use:

   ```sh
   python -m uvicorn backend.app:app --port 8100
   ```

2. **Start the Operations Dashboard (`http://localhost:5173`)**

   From the `-RouteRelief` root directory:

   ```sh
   npm install
   npm run dev
   ```

3. **Connected workflow:**
   - The dashboard connects to the FastAPI backend on startup, loads the active dataset, features, scenario snapshot, and response fleet, and polls for scenario updates.
   - The shared scenario ID is persisted in `localStorage` (`routerelief-live-scenario`).
   - Clicking **New simulation** in the dashboard topbar opens the backend-served 3D Panjim simulation (`http://127.0.0.1:8000/?scenario_id=...`).

### Option 2: Frontend Dashboard Only (UI Preview)

If you only want to run and inspect the dashboard UI without starting Python:

```sh
npm install
npm run dev
```

When the backend is not running on port `8000`, the header badge shows `BACKEND OFFLINE` and live API-backed actions (dataset sync, live Panjim map layers, recovery plan generation, and backend PDF/CSV/GeoJSON report links) remain unavailable until the backend is started.

---

## Environment Variables

Create a `.env` file in the `-RouteRelief` root directory to override default local endpoints:

```dotenv
# FastAPI backend origin used by src/liveSimulationApi.ts (default: http://127.0.0.1:8000)
VITE_API_BASE_URL=http://127.0.0.1:8000

# Simulation UI URL opened by the "New simulation" button (default: http://127.0.0.1:8000/)
VITE_SIMULATION_URL=http://127.0.0.1:8000/
```

If hosting `RouteRelief backend/web/` separately from FastAPI, configure `VITE_API_BASE_URL` inside `RouteRelief backend/web/.env` before building `web/`. When left empty, `web/` defaults to the same origin.

---

## Available Scripts

### Root Operations Dashboard (`-RouteRelief/`)

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Vite development server |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Type-check (`tsc -b`) and build the production bundle into `dist/` |
| `npm run preview` | Preview the production `dist/` build locally |

### Backend & 3D Simulation (`RouteRelief backend/`)

| Command | Description |
| :--- | :--- |
| `npm --prefix web ci` | Install dependencies for the 3D simulation frontend |
| `npm --prefix web run build` | Type-check and build `RouteRelief backend/web/dist/` |
| `python launch.py` | Serve the FastAPI app + 3D UI at `http://127.0.0.1:8000` |
| `python -m unittest discover -s tests -v` | Run the Python backend test suite (inside activated `.venv`) |

---

## Workspace Features

- **Landing Page**: Editorial overview with hero video, 174-frame scroll-scrubbed `TownToDoorstep` corridor walkthrough, capability highlights, and reduced-motion fallbacks.
- **Overview Dashboard**: Connectivity and hospital-access KPIs, Situation Room priority alerts, MapLibre network snapshot, Recharts connectivity trend (`TrendChart`), and recent activity trail.
- **City Network**: Interactive MapLibre GL JS map with GeoJSON layers (`roads`, `bridges`, `transit`, `stops`, `hospitals`, `schools`, `markets`, `neighbourhoods`, `flood`, `recovery`), search, and asset detail inspection.
- **Disruption, Journey & Recovery Views**:
  - **Disaster simulator** & **Impact analysis**: Scenario configuration, severity assessment, neighbourhood access impact, and critical link ranking.
  - **Journey planner**: Multi-modal route options with Android Horizon Maps handoff.
  - **Recovery planner**, **Plan comparison**, & **Stress testing**: Fleet/driver/capacity resource sliders, shuttle plan generation via `/api/plans`, strategy comparison, and secondary-failure resilience checks.
  - **Infrastructure**, **Reports**, **Data management**, & **Settings**: Asset criticality search, report builder (PDF / CSV / GeoJSON), dataset status cards, and workspace preferences.

---

## Horizon Maps Handoff (Android)

RouteRelief keeps its MapLibre maps inside the dashboard and offers **Open in Horizon Maps** actions on Android for journey results and selected map locations using the standard Android `geo:0,0?q=...` destination URI. Android determines which installed navigation app handles the URI; desktop and non-Android browsers continue using the in-app map without showing this action.

The linked [Horizon Maps project](https://github.com/benbishop028-arch/Horizon-Maps) is a GPL-3.0 Android navigation application, not an embeddable web-map library (see its [integration guide](https://github.com/benbishop028-arch/Horizon-Maps/blob/main/INTEGRATION.md)). RouteRelief does not vendor or redistribute Horizon Maps source code.

- [`src/horizonMaps.ts`](src/horizonMaps.ts) builds safely encoded `geo:` URIs and detects Android user agents.
- [`src/App.tsx`](src/App.tsx) surfaces the action on route cards and map location popups.

---

## Verification

Before committing frontend changes, run from `-RouteRelief/`:

```sh
npm run typecheck
npm run build
```

For full-stack verification, also run the backend tests from `RouteRelief backend/` inside the activated `.venv`:

```sh
npm --prefix web run build
python -m unittest discover -s tests -v
```
