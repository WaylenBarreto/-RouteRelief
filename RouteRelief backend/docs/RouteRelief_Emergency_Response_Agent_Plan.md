# RouteRelief — Emergency Vehicle Response and Live 3D Routing

## Task for the coding agent

Extend the current RouteRelief application. Whenever a disaster is triggered, update normal traffic and public transport routes as before, and generate separate simulated response missions for fire engines, ambulances, police/rescue vehicles and road-clearance teams. Show physical 3D vehicles starting at their stations or depots, driving along the calculated road geometries and arriving at reachable incident access points. Keep the existing map, earthquake/flood/bridge-failure modules, scenario history, scheduled journeys, shuttle optimization and recovery approval workflow intact.

This is a hypothetical disaster exercise. Vehicle inventories, response times, service demand and access parameters are supplied by the scenario or clearly labelled synthetic. The interface must not imply that actual emergency services have been dispatched or that a real route has been verified safe.

## 1. Vehicle types and response missions

| Type | Start location | Typical simulated mission | Completion |
|---|---|---|---|
| Fire engine | Fire station | Reach a fire or earthquake response staging point | Arrive and remain assigned until released |
| Ambulance | Hospital or ambulance base | Reach the designated medical collection point | Optional onward transport to an operating hospital; return available after release |
| Police / traffic control vehicle | Police station or response base | Reach designated road-control or incident-access point | Arrive and mark simulated traffic-control task |
| Search and rescue vehicle | Rescue depot | Reach the incident staging location | Arrive and stay assigned |
| Excavator / debris-clearance truck | Works depot | Reach an approved access point beside the obstructed segment | Complete a separate simulated clearance task; reopen only after clearance event |
| Emergency shuttle | Transit depot or available fleet | Reach an approved evacuation pickup point and move passengers to receiving location | Use existing approved recovery/evacuation timetable |

No actual siren, live GPS, emergency-service API, or physical dispatch is needed. Use distinct vehicle models and symbolic flashing lights. All movement and assignments remain simulated.

## 2. Data and locations

Extend the existing dataset adapter, avoiding changes to its working organizer-data import contract. Read available hospital, fire station, police and depot facilities from local OSM/organizer data using stable feature IDs and geographic coordinates. Associate each station with an accessible, directed vehicle graph node using a checked connector. If no suitable mapped station exists, allow a fictional depot explicitly marked synthetic. Do not invent an actual service inventory based on the location of a hospital or station.

Suggested structures (adapt to existing schema):

- ResponseStation: station_id, name, station_type, location (GeoJSON Point), graph_access_node_id, operational, provenance.
- ResponseVehicle: vehicle_id, type, station_id, initial_node_id, status, profile_id, available_at_sim_time, asset_key.
- ResponseProfile: profile_id, vehicle_mode, clearance/width/height constraints if mapped, permitted road classes, vehicle restrictions, estimated speed assumptions. A heavy fire engine or clearance truck must not silently use a road whose constraints exclude it. Unknown constraints are flagged, not certified.
- ResponseIncident: incident_id, scenario_id, event_revision, kind, hazard_geometry, required_vehicle_counts, urgency, candidate_staging_point_ids, creation_sim_time.
- ResponseMission: mission_id, incident_id, vehicle_id, origin_node_id, staging_node_id, snapshot_id, route_revision, directed_edge_ids, full_route_geometry, legs, departure_sim_time, arrival_estimate_sim_time, status, failure_reason.
- ResponseLeg: edge_id, geometry, length_m, duration_s, enter_sim_time, exit_sim_time.

Have the operator edit a small fleet for the first demo, for example 2 ambulances, 1 fire engine, 1 police vehicle and 1 rescue vehicle. This is a scenario inventory, not an estimate of real availability. Each vehicle can serve at most one active mission. Persist station availability and mission history alongside scenario snapshots.

## 3. Trigger and plan concurrently with regular traffic

The existing disaster commit is the source of truth. On an earthquake, flood or bridge failure:
1. Create or update the incident and disruption snapshot. Use the backend-confirmed affected edges (including earthquake debris intersection results), not raw map graphics or a nearest-road guess.
2. Immediately publish regular traffic and bus network updates using the existing engine.
3. Trigger a separate response-planning job for that same immutable scenario revision. A simulated auto-response toggle can start this job automatically. Manual mode displays a proposed assignment for approval. Deduplicate by scenario revision + incident ID + mission requirement.
4. Derive a small set of candidate incident staging/access points. Use supplied safe-side road access nodes on the perimeter of the hazard, or operator-selected hypothetical staging points. Exclude nodes inside simulated blocked hazard and debris geometries and ensure there is space in the scenario to stop. Do not route a vehicle directly into a collapsed building or through floodwater. If no suitable access exists, explicitly mark the incident unreachable and request a simulated recovery intervention.
5. Show the response missions, starting stations, selected staging points and ETAs alongside existing traffic detours. Both use the same current road restriction snapshot.

Do not block the UI while recalculating. Show loading state, discard stale responses and only activate a plan for the latest compatible snapshot. Normal transport recovery does not wait for vehicle graphics.

## 4. Actual emergency routing and fleet assignment

Reuse the current directed road graph and its failure masks, geometry, turn restrictions where available, one-way links and travel-time model. Do not use a straight line from station to incident. Do not use the transit timetable graph for vehicle routing.

For each available vehicle and eligible staging point, run shortest-time Dijkstra/A* on an admissible network for that vehicle profile. Use the same projected metre CRS as the base graph. Honor actual blocked physical segments and per-mode closures. If a road is partially obstructed, only allow a profile if the scenario confirms sufficient clearance. Any unknown fit or hazard state needs a visible review flag and may be excluded under strict mode. Do not give emergency vehicles magical permission to cross destroyed bridges.

Compare every eligible available vehicle by simulated departure readiness + route time. For one incident, choose the earliest feasible arrival by required type. For multiple concurrent incidents, build feasible vehicle -> incident-slot assignments; use bounded bipartite matching or OR-Tools if already present to minimize weighted time subject to one mission per vehicle, required types, readiness and simulated urgency. Include an unassigned status; do not fabricate a vehicle or duplicate one. When incomplete, report exactly which requested vehicle types could not be assigned and why.

Arrival ETA (simulation seconds) = max(current simulation time, available_at_sim_time) + preparation seconds + sum(leg travel durations). Include measured/assumed congestion delays if the current graph supplies them. Expose the assumptions. Emergency priority is an optional synthetic traffic-yield delay model affecting both traffic and responders; do not override physical access restrictions. Do not use real-world emergency driving speeds or procedures.

Pseudo-implementation:

```text
on_revision_committed(snapshot):
  traffic_result = update_existing_traffic(snapshot)
  for each active incident:
    slots = requested_vehicle_types(incident)
    access = verified_candidate_staging_nodes(incident, snapshot)
    for each available vehicle and compatible slot:
      graph = view_open_vehicle_edges(snapshot, vehicle.profile)
      paths = shortest_time_paths(vehicle.current_node, access, graph)
      add each feasible path with arrival time and assumptions
    assignments = assign_available_vehicles_to_slots(feasible_paths)
    publish missions and unfilled slots for snapshot.revision
```

If an incident is isolated from all bases, show No reachable response route. A debris clearance proposal may subsequently restore access. Replan after the clearance event commits.

## 5. API integration

Prefer extending the current incident and event endpoints with response planner capabilities. These are suggested paths and example JSON fields, not confirmed current routes.

- GET /api/response/stations?dataset_id=... returns local station features and available fleet.
- POST /api/scenarios/{id}/response/plan accepts expected_revision, incident_ids, requested_counts and auto_response mode; produces a job or response plan.
- GET /api/scenarios/{id}/response/missions?revision=... returns missions, unassigned requirements, ETA estimates, station/staging coordinates and geometry for the map.
- POST /api/scenarios/{id}/response/{mission_id}/start or an existing approval action activates a hypothetical dispatch for a current revision.
- POST /api/scenarios/{id}/response/{mission_id}/release records mission completion, cancellation or explicit return availability.

Example response (minimum structure, fictional IDs and omitted coordinates should be generated from the data):
```json
{
  "scenario_id": "demo-01",
  "revision": 4,
  "incident_id": "eq-demo-01",
  "status": "planned",
  "missions": [{
    "mission_id": "response-001",
    "vehicle_id": "AMB-01",
    "vehicle_type": "ambulance",
    "origin_station_id": "demo-med-base",
    "destination_staging_id": "stage-east",
    "route_revision": 4,
    "status": "en_route",
    "depart_sim_s": 300,
    "eta_sim_s": 600,
    "route_geometry": {"type": "LineString", "coordinates": [[73.8200,15.4900],[73.8206,15.4900],[73.8206,15.4905]]},
    "legs": [{"edge_id": "demo-edge-A", "duration_s": 150}, {"edge_id": "demo-edge-B", "duration_s": 150}]
  }],
  "unassigned_requirements": []
}
```
Real response geometry must be ordered complete edge polylines concatenated in traversal direction. Provide each leg geometry, enter and exit times, and its edge ID. Reject stale expected_revision (409), missing IDs and invalid input. Keep existing baseline immutable. Use idempotent mission IDs scoped to the incident/snapshot. Do not use actual external dispatch APIs.

## 6. Real-time 3D visualization (required)

Use the current 3D renderer, Three.js layer if already present, or ImmersiveMap scene models if model positioning works. Load small locally licensed GLB models for ambulance, fire engine, police/rescue and clearance truck. Procedural low-poly vehicles are acceptable when detailed models are missing, but make each recognizable with body shape and material; do not represent the primary feature solely by dots. Cache loaded assets and keep attribution/licence notes.

Place stations as map markers with fleet count. Mark incident and staging points, with a small floating label. Draw ordinary rerouted traffic using its existing color and put an optional emergency routes overlay on the same map. Suggested distinction:
- Red: fire-engine route.
- Turquoise/white: ambulance route.
- Blue: police/rescue route.
- Amber: debris-clearance vehicle route.
- Distinguish disaster-closed roads (red dashed + closure icon) from fire-engine routes (solid route + fire-engine icon).
- Use icons and labels in addition to colors.

Move models using the actual computed route:
1. Build cumulative metre distances for each leg's polyline. Keep turn geometry and leg timing.
2. Calculate active leg using the existing shared simulation clock. Waiting/dispatch periods leave the vehicle stationary.
3. Interpolate distance within the current leg according to elapsed leg time, then interpolate the correct polyline segment, with heading based on its tangent (account for GLB model forward axis).
4. Set geographic position or projected local 3D transform using the same map origin/CRS and height rules as buses. Keep vehicle altitude consistent with road surface, including elevated decks where supported by the data.
5. Animate wheel rotation and small emissive flashing light meshes. Allow effects to be reduced. Do not simulate a physical siren sound unless requested.
6. Render vehicles driving toward the incident simultaneously with ordinary traffic following its revised paths. Show approach, arrival, stationary response, optional onward/return mission. Avoid instant teleporting from base to destination or driving across debris. Keep a follow-vehicle camera toggle and smooth orbit.
7. Share pause/play/seek/speed with the existing timeline. Use fixed scenario timestamps and route histories for reproducible position. Limit excessive speedup during a physics collapse or render cheaper models. Do not make an HTTP request per frame.

## 7. Secondary disaster while responders are moving

Track the vehicle's current leg and progress. When a new closure affects the remaining route:
- Stop at a simulated safe current position or last reachable routing node; use a virtual connector/split edge only if valid against current geometry. Do not snap across a hazardous segment.
- Request a new route from that location on the latest revision. Keep the elapsed journey, display a revised ETA and update the overlay.
- If no safe continuation exists, show Awaiting access and keep the vehicle stopped in the model.
- Resume when a route appears, perhaps after explicit debris clearance. Never make a vehicle cross a blocked road or automatically declare the route open.
- Preserve original mission and replan revisions for replay/audit. Remove only the appropriate incident's missions/restrictions on undo; reset the entire scenario explicitly.

## 8. Operator usability

Add Emergency Response to the existing operator panel. Show compact cards for each incident with required vs assigned vs arrived vehicles, unfilled types, estimated arrival, base, route distance and status (available, assigned, departing, en route, delayed, awaiting access, arrived, returning, cleared). Click a card to focus the map on that vehicle or route. Add toggles for automatic simulated dispatch, route overlays, staging points and follow camera. Provide filters by vehicle type and incident. Include response-access metrics in the reports: reachable incidents, median estimated response time, unfilled vehicle slots, delayed arrivals, road-access gaps and modeled assumptions. Keep public transport accessibility and response accessibility distinct.

## 9. Verification and demo

Add unit/integration/visual checks, using fictional data:
1. Two stations with a straight-line-near but network-distant base. The assigned vehicle is based on reachable arrival time, not Euclidean distance.
2. Close a bridge: an ambulance/fire engine routes by functioning roads. Fire engine cannot use an explicitly width-restricted connector. Both regular traffic and response paths avoid the closure.
3. Earthquake debris blocks a road: select a reachable safe-side staging node. No routing through the damaged building or debris. If all staging nodes disconnected, show unreachable and no moving vehicle.
4. Trigger two incidents with one available ambulance. It must never have two simultaneous assignments. Unfilled requirements are visible.
5. Trigger secondary failure during response. Vehicle stops/replans from a valid current location and ETA updates. No teleportation.
6. Clear debris via existing explicit simulated clearance event. Recalculate access; overlapping flood/bridge closure remains effective.
7. Pause/seek/reset and compare vehicle position to route time. Verify local 3D models, no remote requests after setup, no stale vehicles or duplicated building debris.
8. End-to-end smoke demonstration: normal buses/travel -> earthquake building collapses -> road blockage derived from debris -> civilian detours plus identifiable ambulance, fire engine and rescue vehicle depart from distinct nearby bases -> all feasible vehicles arrive visibly at the staging perimeter. Show what happens when access is impossible. Record from an oblique 3D perspective and test on the actual laptop.

Suggested development order: vehicle graph profiles and station snapping, assignment and route API, disaster revision wiring, model playback and camera, replan handling, tests, visual polish. Do not start a separate simulation engine or mark feature complete with just glowing lines. Verify actual calculated routes and moving models in the existing app.

This brief is an implementation specification. The latest project source was not available when it was prepared; adapt to the current backend and map conventions and run the acceptance tests before claiming implementation.
