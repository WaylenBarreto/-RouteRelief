# Handoff

## Emergency Vehicle Response & Live 3D Routing (Verified)
- **Backend Response Engine** (`backend/response/`):
  - [models.py](backend/response/models.py): 6 vehicle profiles (`ambulance`, `fire_engine`, `police`, `rescue`, `clearance_truck`, `evac_bus`) with width/height/weight limits, prep times, illustrative speed assumptions, route colors, and strict-clearance / synthetic traffic-yield options.
  - [stations.py](backend/response/stations.py): 7 Panjim stations snapped to real directed vehicle nodes (`CMM Hospital` `0.3 m`, `Dr. Rajadhyaksha Hospital` `19.9 m`, `Panaji KTC Transit Depot` `0.8 m`, plus clearly labeled synthetic `St. Inez Fire Station`, `Church Square Police Base`, `Altinho Rescue Depot`, `Patto Works Depot`), with generic fallback for `harbor-synthetic` and organizer datasets.
  - [routing.py](backend/response/routing.py): profile-aware directed Dijkstra (never crosses closures, floodwater, rubble, or width-restricted/unsuitable roads; unknown clearances flagged for review), safe-side perimeter staging node derivation (excludes hazard/debris interiors, requires open incoming edge), exact branch-and-bound priority-weighted bipartite assignment (fills critical slots first, max 1 mission per vehicle, reports every unfilled slot & reason), mid-mission replanning from actual safe current node with `replan_count` audit history, and separate response-access metrics.
- **Persistence & API** ([storage.py](backend/storage.py), [schemas.py](backend/schemas.py), [app.py](backend/app.py), [reports.py](backend/reports.py)):
  - Non-destructive SQLite tables: `response_fleet`, `response_plans`, `response_missions`, `response_mission_history`.
  - Endpoints: `GET /api/response/stations`, `POST /api/scenarios/{id}/response/fleet`, `POST /api/scenarios/{id}/response/plan` (409 on stale revision), `GET /api/scenarios/{id}/response/missions`, `POST /api/scenarios/{id}/response/{mission_id}/start`, `POST /api/scenarios/{id}/response/{mission_id}/release`.
  - Reports (`PDF` & `GeoJSON`) include optional simulated response-access metrics and `response_route` features kept strictly separate from public transport accessibility.
- **3D Vehicles, Civilian Rerouting & Dashboard** ([vehicleModels.ts](web/src/simulation/response/vehicleModels.ts), [CityScene3D.tsx](web/src/components/CityScene3D.tsx), [EmergencyResponsePanel.tsx](web/src/components/EmergencyResponsePanel.tsx), [App.tsx](web/src/App.tsx)):
  - 6 distinct procedural 3D emergency vehicles (`DoubleSide`, spinning wheels, headlights/taillights, alternating flashing lightbars, ground halos), glowing station beacons, and pulsing emerald staging perimeter diamonds — all synchronized 1:1 with the shared `clockSec` timeline and supporting `Follow` camera mode.
  - Solid color-coded emergency route overlays (distinct from red dashed disaster-closed roads).
  - Simultaneous civilian car rerouting onto nearby open Panjim OSM lanes whenever a car approaches a flood polygon or closed segment.
  - Compact glassmorphic **Emergency Response** panel with auto-dispatch toggle, overlay/reduced-strobe toggles, editable fleet steppers, incident & mission cards, filters, start/release actions, and honest simulated-exercise disclaimers.
- **Verification Evidence (Latest)**:
  - `.venv\Scripts\python.exe -m unittest discover -s tests -v` → **35/35 passed in 4.227 s** (includes all 5 new tests in [test_emergency_response.py](tests/test_emergency_response.py) covering network-time assignment, width restriction exclusion, earthquake safe-side staging, single-ambulance priority conflict with no double assignment, mid-mission replanning, stale 409, start/release, report exports, and debris clearance leaving overlapping flood closed).
  - `npm --prefix web run build` → **0 TS errors**, built in **498 ms** (`index` chunk `252 kB`).
  - Live Playwright WebGL2 E2E (`http://127.0.0.1:8000`, **0 console errors / 0 failed requests**):
    - Baseline stations + 6 KTCL buses + 115 cars → **Patto Plaza 3-building earthquake** → auto-dispatched **7/7 emergency vehicles** (`Median ETA: 167s`, `Unfilled: 0`, `Stages: 6`) → watched live departure, `AMB 2 · EN ROUTE`, close-up `Follow` arrival safely beside collapsed rubble (`7/7 arrived`), and **secondary Ourem Creek flood** (`18/18 → 3/18`, **2 concurrent incidents**, `Replanned: 7`, `Unfilled: 5` honestly flagged with zero double-assignment).
    - Recorded MP4: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\routerelief_emergency_response.mp4` (`6.93 MB`, H.264).
    - Screenshots: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\scratch\er_verify\er_1..6_*.png`.

## Multi-Building Realistic Earthquake Upgrade (Verified)
- **Expanded Target Catalog (4 → 20 real Panjim OSM buildings)** ([events.py](backend/earthquake/events.py), [schemas.py](backend/schemas.py), [app.py](backend/app.py)):
  - Added 20 real Panjim OSM buildings across 7 neighborhoods (`18th June Rd`, `Patto Plaza`, `Fontainhas`, `Market`, `Campal`, `St. Inez`, `Altinho`), each with `zone` and `architecturalStyle` (`office`, `heritage`, `commercial`, `civic`, `residential`).
  - Added **4 one-click Zone Quake presets** (3 buildings each, `max_length=5` server-side): `18th June Rd Corridor`, `Patto Plaza Cluster`, `Fontainhas / Ourem`, and `Campal & St. Inez`.
  - Clicking ANY of the 673 real 3D OSM buildings while in `Quake` mode still selects it directly.
- **Architectural & Destruction Realism** ([buildingMesh.ts](web/src/simulation/earthquake/buildingMesh.ts), [fracture.ts](web/src/simulation/earthquake/fracture.ts), [effects.ts](web/src/simulation/earthquake/effects.ts), [physics.ts](web/src/simulation/earthquake/physics.ts)):
  - Per-style procedural window facades, concrete floor slab ledges, mullions, rooftop elevator penthouses, HVAC units, aviation warning beacons (`height ≥ 24 m`), glowing floor divider bands, and progressive diagonal structural crack overlays revealed during shaking.
  - Shared Rapier 3D world supporting **1–5 staggered collapsing buildings** (`0.55 s` domino delay), alternating floor slabs vs. facade wall panels in per-style rubble palettes, bounded fragment counts for smooth cascades.
  - Expanding **seismic ground shockwave rings** (cyan P-wave, amber S-wave, crimson surface wave), 320-particle dust plumes, and **permanent scattered micro-rubble boulders** (`InstancedMesh`, cosmetic only, excluded from backend obstruction math).
- **Verification Evidence (Latest)**:
  - `.venv\Scripts\python.exe -m unittest discover -s tests -v` → **30/30 passed in 1.004 s** (includes catalog ≥ 18, zone presets ≥ 4, and 3-building `startEarthquake` assertions).
  - `npm --prefix web run build` → **0 TS errors**, built in **466 ms** (`CityScene3D` code-split cleanly).
  - Live Playwright WebGL2 E2E (`http://127.0.0.1:8000`): **0 console errors, 0 failed requests**; verified 4 Zone Quake buttons, 20 grouped featured buildings, staggered 3-building **Patto Plaza Cluster** collapse (**80 fragments**, **53 pieces in vehicle band**, **16 road segments blocked**, reachability **18/18 → 5/18 (27.8%)**, 3 recovery shuttle plans proposed), and clean `Clear Debris` (**18/18**, buildings stay absent until reset).
  - Recorded MP4: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\routerelief_multi_earthquake.mp4` (`3.04 MB`, H.264).
  - Screenshots: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\scratch\multieq_shots\eq_multi_1..5_*.png`.

## Earthquake & Building Collapse Module (Verified)
- **Physics & 3D Destruction**: Integrated `@dimforge/rapier3d-compat@0.21.0` + Three.js inside the primary **MapLibre GL JS + Three.js WebGL2** 3D Panjim city (`web/src/simulation/earthquake/`):
  - `buildingMesh.ts`: atomic replacement of selected real OSM building (default demonstrator `431185794` on `18th June Road`, `30.6 m` estimated, or any clicked 3D building) with procedural multi-storey lit glass building and glowing amber selection outline.
  - `fracture.ts`: deterministic seeded pre-fracture into principal convex floor slabs & wall chunks matching the real footprint.
  - `physics.ts`: Rapier 3D world (`gravity={x:0,y:-9.81,z:0}`, fixed `1/60s` accumulator, CCD, friction/damping/sleeping), full state machine `intact → shaking → failing → collapsing → settling → blocked → cleared`, `no-shake` reduced-motion option, and clean disposal on reset.
  - `roadDebris.ts`: transforms live collider box corners by Rapier pose & quaternion, clips against vehicle height band `[0..4.5 m]` (ignoring floating fragments), projects 2D convex hull polygons in local metric axes `(x=East, y=Up, z=South)` aligned to `EPSG:32643` (UTM 43N).
  - `effects.ts`: render-only instanced dust plumes fading over 2.5–5 s (excluded from obstruction math).
- **Backend Debris Solver & API** (`backend/earthquake/debris.py`, `backend/earthquake/events.py`, `backend/app.py`):
  - `GET /api/buildings`, `POST /api/scenarios/{id}/earthquakes`, `POST /api/scenarios/{id}/events` (`kind: "earthquake_debris"`, idempotent `event_id`, atomic `provisional → settled` replacement per `collapse_id`, `409 Conflict` on stale revision), and `POST /api/scenarios/{id}/clear-debris` (removes only that collapse's closures; overlapping flood/bridge closures stay active; ruined building remains absent until reset).
  - Road obstructions are computed strictly from STRtree + Shapely debris polygon union & perpendicular cross-section sampling against carriageway widths (`bus 3.2 m`, `car 2.5 m`, `walk 1.2 m` illustrative thresholds). Ground debris under elevated bridges (`layer >= 1`) keeps the bridge deck open.
- **Routing Speed Optimization**: Shared `walk_node_cache` across all pairs in `evaluate_all_journeys()`, binary-search (`bisect_left`) departure lookup, and per-route earliest-feasible pruning cut the full 30-test suite from **6.82 s → 1.05 s (6.5× faster)** and eliminated `/api/plans` timeouts.

## Verification Evidence (Latest)
- `.venv\Scripts\python.exe -m unittest discover -s tests -v` → **30/30 passed in 1.053 s** (4 legacy `test_demo.py` + 19 `test_platform.py` + 7 `test_earthquake.py`).
- `npm --prefix web run build` → **0 errors** (~508 ms).
- Live Playwright WebGL2 E2E & MP4 recording (`http://127.0.0.1:8000`):
  - **0 console errors, 0 failed requests**.
  - Selected `Building 431185794` (`18th June Rd`) → Shaking → Leaning/Failing → Collapsing (Rapier 3D fragments + dust plumes) → Settled rubble obstructing 2 road segments (`Avg: 12.6m → 16.7m`, stopped red KTCL bus, `▲ ROUTE BLOCKED`, warning beacon, 3 ranked recovery plans computed fast) → `Clear Debris` (`Avg: 16.7m → 12.6m`, building stays absent until reset) → `Reset Building`.
  - Recorded MP4: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\routerelief_earthquake_demo.mp4` (`2.50 MB`, H.264).
  - Screenshots: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\scratch\eq_verify\01..06_*.png`.

## Latest Upgrade: Real KTCL Panaji Routes, Ambient 3D Cars, Rolling Flood Waves, Auto-Storm & Optimization
- **Real Kadamba (KTCL) Panaji Smart City EV Routes** ([build_city_assets.py](backend/build_city_assets.py)):
  - Added all 6 published KTCL Panaji EV routes (`ktclgoa.com`): **G1 Green**, **B1 Blue 451**, **Y1 Yellow**, **O1 Orange**, **R1 Red**, and **V1 Violet** (`15` real stops including `Panaji KTC Bus Stand`, `Patto Plaza`, `Mala Lake`, `Fontainhas`, `Church Square`, `Panaji Ferry`, `Panaji Market`, `18th June Rd`, `CMM Hospital`, `Altinho`, `Kala Academy`, `St. Inez Junction`, `Campal`, `TB Cunha School`, `Miramar`).
  - `panjim-osm`: `2,036` nodes, `4,522` segments, `24` bridges, `6` KTCL routes, **`89` morning trips**, `4` shuttle candidates, `18` eligible pairs (`0` gaps, `0` errors). Stop-level arrival seconds are transparently labeled as estimated from published 15–20 min headways and road lengths (not official GTFS).
  - Exported route official hex colors (`route_color`) in `featured_routes` inside [app.py](backend/app.py) so every 3D bus wears its real KTCL livery color.
- **Ambient 3D Cars Across All Open Routes**:
  - Exported `web/public/city/traffic_lanes.json` (`425` drivable Panjim OSM roads).
  - Spawned **115 animated 3D cars** (sedans, hatchbacks, SUVs, yellow Goa taxis) rendered in **1 single `THREE.InstancedMesh` GPU draw call** using preallocated `Matrix4`/`Quaternion`/`Vector3` scratch objects (zero per-frame GC allocations). Cars obey one-way tags and stop outside active flood polygons.
- **True Rolling 3D Floodwater Animation + Auto-Storm Showcase**:
  - Replaced flat 6-vertex flood geometry with `buildFloodGridGeometry()` — a **dense 30×30 subdivided triangle mesh** clipped to the exact backend closure polygon with an `aEdgeDist` shoreline attribute, enabling physical rolling **3D Gerstner/multi-octave waves**, smooth rising surge tide (`uSurge: 0 → 1`), and sweeping white coastal shoreline foam crests ([scene3dBuilders.ts](web/src/components/scene3dBuilders.ts)).
  - Added **`Auto-Storm: ON`** toggle in [App.tsx](web/src/App.tsx): if the user does not manually add a flood/hazard within 3.5s, it automatically triggers the real backend `BR-PATTO` closure + `Ourem Creek Storm Surge` flood and computes real recovery shuttle previews (manual interaction cancels auto-demo; zero metrics faked).
- **Performance Optimizations**:
  - Code-split `CityScene3D` and `LegacyDemoView` via `React.lazy` + `Suspense` — initial entry JS dropped **92%** from `2,957 kB` (`821 kB` gzip) down to **`230.9 kB` (`71.9 kB` gzip)**.
  - Replaced per-frame `JSON.stringify` dirty checks with O(1) version counters and pixel-delta throttling on floating React callouts.

## Verification Evidence
- `npm --prefix web run build` → **0 errors** (~873 ms, code-split chunks clean).
- `.venv\Scripts\python.exe -m unittest discover -s tests -v` → **23/23 passed** (0 failures, 0 errors).
- Live Playwright WebGL2 verification on `http://127.0.0.1:8000`:
  - **0 console errors, 0 failed requests**.
  - Baseline: **18/18 (100%)** with all 6 color-coded KTCL EV buses + 115 cars driving across all open Panjim OSM streets.
  - Auto-Storm fired automatically: **18/18 → 3/18 (16.7%)** with rolling 3D waves, white coastal foam, 3 stopped red KTCL buses, pulsing warning triangle beacons, barricades, `▲ ROUTE BLOCKED`, and glowing amber recovery shuttle preview with animated golden chevrons.
  - Recorded MP4: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\routerelief_ktcl_autostorm.mp4` (`8.02 MB`, H.264).
  - Screenshots: `C:\Users\Yash\.gemini\antigravity\brain\d2a2459d-df8a-4286-9602-956299af0cd8\scratch\ktcl_verify\01..04_*.png`.

## Honest Notes
- Real Panaji KTCL route corridors/colors are sourced from `ktclgoa.com`; stop-level arrival seconds and demand remain estimated/labeled (no official public GTFS feed exists).
- Flood depth/waves are illustrative visualizations aligned to the backend closure polygon (not hydrological modeling).
