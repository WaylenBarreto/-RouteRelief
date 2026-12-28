# RouteRelief

RouteRelief is organized as two independent applications that share the backend scenario:

- [`dashboard/`](dashboard/README.md) — operations dashboard on Vite, normally at `http://127.0.0.1:5173`.
- [`backend/`](backend/README.md) — FastAPI service and the 3D simulation frontend, normally at `http://127.0.0.1:8000`.
- [`INTEGRATION_PLAN.md`](INTEGRATION_PLAN.md) — implementation plan and acceptance checks.

Panjim is the default dataset. Start the backend first, then the dashboard. The dashboard's **New simulation** action opens the backend simulation with the active scenario ID.

For Windows, use `backend/Start_Windows.bat` for backend setup, then run `npm ci` and `npm run dev` from `dashboard/`.
