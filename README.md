# RouteRelief

RouteRelief is a React, TypeScript and Vite prototype for urban mobility operations. It provides a shared workspace for viewing sample city-network conditions, exploring disruptions, and reviewing recovery options. MapLibre GL JS renders the in-dashboard maps; metrics and operational recommendations are sample data.

## Run locally

```sh
npm install
npm run dev
```

Create a production build with `npm run build`, then preview it with `npm run preview`.

## New simulation integration

The dashboard's **New simulation** button opens the backend-connected Panjim simulation app. Start the backend from `RouteRelief backend` using its README instructions; it serves the simulation UI and API together at `http://127.0.0.1:8000`. Start this dashboard with `npm run dev` in this folder. The button uses port 8000 by default.

The dashboard loads the backend dataset, network features, scenario snapshot, response inventory and reports from that service. It stores the shared scenario ID in browser storage and passes it to the simulation page, so map events and snapshot metrics refresh across both views. The API allows the local Vite dashboard and preview origins.

To use another simulation URL, set `VITE_SIMULATION_URL` in a root `.env` file, for example `VITE_SIMULATION_URL=http://127.0.0.1:8100/`. Set `VITE_API_BASE_URL` if the API is at a different origin.

## Horizon Maps handoff

RouteRelief keeps its MapLibre maps in the dashboard and offers **Open in Horizon Maps** actions on Android for journey results and selected map locations. The action uses the standard Android `geo:` destination URI. Android decides which installed app opens the destination; RouteRelief cannot verify whether Horizon is installed or selected. Desktop and non-Android browsers keep using the RouteRelief map and do not show this action.

The linked [Horizon Maps project](https://github.com/benbishop028-arch/Horizon-Maps) is an Android navigation application, not an embeddable web-map package. Its [integration guide](https://github.com/benbishop028-arch/Horizon-Maps/blob/main/INTEGRATION.md) documents destination handoff and states that a normal app cannot embed Horizon's live map and that Horizon does not expose a routing/map API or bound service.

This project does not vendor or modify Horizon source code. Horizon Maps is GPL-3.0 licensed; copying or redistributing its code would require a separate license review.

### Handoff implementation

- `src/horizonMaps.ts` builds a safely encoded `geo:` URI and detects Android user agents.
- `src/App.tsx` exposes the action on route cards and selected map locations.
- RouteRelief's existing map remains available regardless of Horizon availability.

## Verification

Run `npm run build` to type-check and produce the Vite production bundle.
