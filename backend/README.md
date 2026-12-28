# RouteRelief

Interactive 3D disaster simulation, transit recovery optimizer, and simulated emergency response platform built on real offline Panjim (Panaji), Goa OSM data.

> **Note:** Vehicle inventories, emergency dispatch, flood depth, and earthquake collapses are hypothetical simulations for demonstration only — not real emergency services or structural forecasts.

## Prerequisites
- **Python 3.12+** (tested on 3.14)
- **Node.js 20+** and **npm**
- A modern desktop browser with WebGL2 enabled

## Quick Start (Windows)
Double-click `Start_Windows.bat`. It creates `.venv`, installs dependencies, builds the frontend, and opens **http://127.0.0.1:8000**.

## Manual Setup & Run

### 1. Install backend dependencies
```bash
python -m venv .venv

# Windows (PowerShell)
.venv\Scripts\Activate.ps1
# Windows (CMD)
.venv\Scripts\activate.bat
# Linux / macOS
source .venv/bin/activate

pip install -r requirements.txt
```

### 2. Install & build frontend
```bash
npm --prefix web ci
npm --prefix web run build
```

### 3. Run the app
```bash
python launch.py
```
Then open **http://127.0.0.1:8000**.

The FastAPI service serves the built simulation frontend at `/`, and the simulation frontend calls the `/api` routes on that same origin. To launch the separate operations dashboard as well, run `npm run dev` from the sibling `dashboard/` folder. Its **New simulation** button opens this backend app with the active scenario ID. Set `VITE_SIMULATION_URL` in `dashboard/.env` if the backend is running at another address. The simulation's **Dashboard** button opens `http://127.0.0.1:5173` by default; set `VITE_DASHBOARD_URL` in `web/.env` to change that target.

For a separately hosted simulation frontend, set `VITE_API_BASE_URL` in this `web` folder's `.env` to the FastAPI origin before building. API requests, reports, legacy demo calls, and local map archives use this setting. The default empty value uses the current origin.

If port `8000` is busy:
```bash
python -m uvicorn backend.app:app --port 8100
```

### 4. Run tests
```bash
python -m unittest discover -s tests -v
```

## Features
- **3D City & Transit**: Real Panjim OSM buildings/roads/bridges, 6 KTCL (Kadamba) EV bus routes, and 115 ambient 3D cars.
- **Disasters**: Rolling 3D floodwater animation (`Auto-Storm`), bridge/road/stop closures, and multi-building **Rapier 3D** earthquake collapses with permanent road debris detection.
- **Emergency Response**: Auto-dispatched simulated ambulances, fire engine, police cruiser, rescue rig, debris-clearance truck, and evacuation shuttle routing along real open roads to safe-side staging points.
- **Recovery & Reports**: Shuttle optimization, stress testing, critical infrastructure ranking, and PDF/CSV/GeoJSON exports.
