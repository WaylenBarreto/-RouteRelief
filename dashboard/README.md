# RouteRelief Dashboard

React, TypeScript, and Vite operations dashboard. The dashboard reads datasets, scenarios, snapshots, recovery plans, criticality results, and reports from the sibling FastAPI backend.

## Run locally

From this folder:

```powershell
npm ci
npm run dev
```

Start the backend in a second terminal from `../backend`:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
npm --prefix web ci
npm --prefix web run build
python launch.py
```

Open `http://127.0.0.1:5173`. The simulation is served at `http://127.0.0.1:8000`. Panjim remains the default dataset. The dashboard stores the active scenario ID locally and passes it to the simulation through the `scenario_id` query parameter.

## Environment

Create `dashboard/.env` only when changing local service URLs:

```dotenv
VITE_API_BASE_URL=http://127.0.0.1:8000
VITE_SIMULATION_URL=http://127.0.0.1:8000/
```

The simulation's return link defaults to `http://127.0.0.1:5173/`; set `VITE_DASHBOARD_URL` in `backend/web/.env` only if you serve the dashboard at a different address.

## Checks

```powershell
npm run typecheck
npm run build
```

The Python integration tests and the simulation frontend build live in `../backend`; see its README for commands.

## Notes

Disaster effects, response fleets, and dispatch are simulated. Dataset assumptions, estimated values, and source attribution are shown by the live interface. Map assets and journeys use the active backend dataset and snapshot.
