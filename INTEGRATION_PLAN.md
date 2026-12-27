# RouteRelief frontend and backend integration plan

## Goal

Make **New simulation** in the active dashboard open the backend-connected Panjim simulation page, then keep scenario, dataset, recovery, response, and report actions on the FastAPI service.

## Current structure

- `src/` and the root `package.json` are the active dashboard UI. The button currently switches to its sample-only `simulator` view.
- `RouteRelief backend/web/` is the new simulation UI. Its `src/api.ts` already provides calls for datasets, scenario edits, snapshots, plans, reports, earthquakes, and emergency response.
- `RouteRelief backend/backend/app.py` serves the built simulation UI at `/` and exposes API routes under `/api` on port 8000.

## Steps

1. Preserve the active dashboard and its sample simulator. Add a small navigation helper that sends **New simulation** to the backend-served simulation app. Use `VITE_SIMULATION_URL` when supplied and `http://127.0.0.1:8000/` as the local default.
2. Make the simulation API client resolve requests against an optional `VITE_API_BASE_URL`, defaulting to same-origin so the backend-hosted build works without CORS configuration.
3. Document the two-app local workflow and environment variables in the dashboard and backend READMEs.
4. Install the backend web and Python requirements described by the backend README, build both frontends, and smoke-check the backend-served page and API.

## Completion checks

- Both production frontend builds finish successfully.
- The backend-served simulation UI is available at `/`, with `/api/health` and `/api/datasets` responding successfully.
- The dashboard's **New simulation** target resolves to the configured backend URL, with a local port 8000 default.
