# 3D transport recovery simulator
**Backend architecture, interactive map and 48-hour implementation plan for Incursion 2027**
Use ImmersiveMap Web for the 3D view. Run the transport simulation locally in Python. When a judge closes a bridge, the backend must determine which journeys fail, compare feasible shuttles and return the evidence behind its recommendation.
## What the team can use for free
Decision|Evidence and consequence
---|---
Engine [1, 2, 28]|The installed @artembobkin/immersive-map 0.20.0 package carries the MIT licence. Retain its copyright and licence notice when distributing it. No engine fee or API key is needed.
Hosted map [3, 29]|The current hosted tiles need no account. The documented limit for uncached tiles is 600 per minute per address. Handle HTTP 429 and avoid depending on the service during judging.
Offline data [3, 15]|Serve district tiles from the laptop. Keep visible OpenStreetMap attribution. Check separate terms for GTFS, tiles, models and any redistributed derived database. Hosting and data preparation may cost money.
Simulation [4, 5]|The SDK displays polygons, routes and animated models. RouteRelief supplies the clock, closures, travel times, passenger assumptions and recovery decisions.
## What counts as a successful prototype
Use one district, one service date and a fixed set of origins. Let judges apply several simultaneous failures, inspect a lost hospital journey and compare existing service against up to six approved shuttle candidates. Show measured changes after approval.
**First milestone   •   One tap closes a real graph edge and changes at least one verified journey. Build this before adding animated buses.**
## Reading order
Pages 2–5 cover reuse, data and 3D interaction. Pages 6–10 define the simulation, recovery logic and metrics. Pages 11–13 specify APIs, delivery tasks and acceptance tests. Page 14 links the evidence.
@@Reuse decisions by feature
**Keep one calculation path for the demo so that the map, ranking and exported report agree.**
Existing option|What to reuse and where custom work remains
---|---
ImmersiveMap [1–5]|Use its camera, layer controller, model paths and local tile support. Implement edit controls and connect selected objects to stable backend IDs. Keep MapLibre [23] as a fallback decision at hour 2.
Conveyal [26] and R5py [12]|Both address transport accessibility. Conveyal supports service edits. R5py computes travel-time matrices. Use as reference or baseline validation. A second model would require reconciling closures, transfer rules and outputs.
OpenTripPlanner [11]|A strong option for general GTFS + OSM itinerary queries. If already deployed, query its local GraphQL planner for sample baseline trips. Arbitrary road masks and temporary service combinations still require integration. Avoid rebuilding a city graph per click.
OSRM [18] and Turf [19]|OSRM Route and Table offer road paths and matrices. Turf can snap a cursor to a line. For this district, keep routing and final hit selection in the same Python graph to avoid mismatched edge IDs.
GOSTnets [25] and NetworkX [9, 22]|Reuse NetworkX for shortest paths and bridge screening. GOSTnets provides wider network analysis. Rank actual failures by rerunning the district journeys against each closure.
RouteResilience [27] and SUMO [13]|The first targets experimental real-time trip modifications. SUMO supports microscopic traffic control through TraCI. Defer both because the demo assesses scheduled access without live feeds or traffic calibration.
OR-Tools [10]|Use CP-SAT if candidate counts grow. For six fixed options enumerate at most 64 subsets and evaluate actual combined journeys. This avoids double-counting shared benefits.
FastAPI, SQLite and ReportLab [17, 20, 21]|Reuse validation, persistence and PDF generation. Build the scenario revision rules, transport constraints, comparison tables and authority decision record.
## Research conclusion
I found reusable components for every major stage. I did not verify one offline API that combines arbitrary road closures, scheduled return journeys, fleet limits and a second disaster in this map. The integration below is the work that remains.
@@Prepare a reproducible district
**Inputs   •   Organizer OSM snapshot, GTFS ZIP, essential destinations and failures. Keep originals unchanged and record their versions.**
## 1   Set up the repository

    npm create vite@latest web -- --template react-ts
    cd web && npm install && npm install @artembobkin/immersive-map@0.20.0
    cd ..
    python -m venv .venv
    python -m pip install fastapi uvicorn osmnx networkx shapely geopandas
    python -m pip install pandas pyogrio reportlab pytest httpx

Activate the virtual environment before pip. On Windows use .venv\Scripts\Activate.ps1. Commit package-lock.json and the tested Python dependency lock. Add OR-Tools only for the larger solver. Store raw/, derived/, fixtures/ and web/public/maps/ separately.
## 2   Convert source files once [6–8, 16]
Input|Processing contract
---|---
Roads|For OSM XML call osmnx.graph_from_xml with simplification disabled. For PBF first convert with osmium cat input.osm.pbf -o district.osm. Keep walk and vehicle permissions separate. Preserve original way IDs and all parallel edge keys.
Geometry|Use a buffered district around the study area. Project to local UTM for lengths and spatial tests. Store WGS84 longitude, latitude for GeoJSON. Index road segments with STRtree. Validate polygon coordinates before importing.
GTFS|Run the MobilityData validator locally. Read ZIP tables as strings for IDs. Join routes, trips, stops and stop_times. Apply calendar and calendar_dates for the chosen date. Order each trip by numeric stop_sequence. Record agency timezone.
Origins and POIs|Use supplied neighbourhood access points or a representative point inside each zone. Snap to a walkable node. Review connectors over 150 m or crossing barriers. Mark unsnapped records as data errors and report the count.
Failures|Translate organizer IDs to edge, stop or route IDs. Save unmapped entries for review. Keep a named synthetic fixture separate from organizer scenarios.
## 3   Publish the dataset
Write graph, stop connectors, timetable, features and a manifest containing dataset ID, checksum, timezone, bounds and assumptions. Use a new dataset ID after any change. Test one bus trip and one walking trip manually before accepting the baseline.
@@Build the offline 3D map
**Two archives are needed for this design. ImmersiveMap reads detailed buildings separately from the basemap at zoom 13 and above. [2, 3, 14, 24]**
## 1   Package district assets
Use an authorized Protomaps-schema vector archive. Replace the uppercase placeholders below with the district bounds and real source. Run these CLI steps during preparation. Tippecanoe can run under WSL on Windows.

    pmtiles extract SOURCE.pmtiles base.pmtiles --bbox=W,S,E,N
    tippecanoe -Z13 -z16 -l buildings -o buildings.pmtiles footprints.geojson

Extract building polygons from the local OSM snapshot. Set kind to building or building_part and numeric height and min_height in metres. Where heights are missing, use a documented illustrative default or leave footprints flat. Inspect a dense tile at each zoom for dropped features.
## 2   Initialize the map in a React effect

    import {ImmersiveMap, ImmersiveMapSettings, dayStyleFile}
      from '@artembobkin/immersive-map'
    const settings = ImmersiveMapSettings.fromStyleFile(dayStyleFile)
      .tileArchive('/maps/base.pmtiles')
      .buildingTiles({archiveURL:'/maps/buildings.pmtiles'})
      .modelArchive(null)
    const map = await ImmersiveMap.create({
      container: document.getElementById('map')!, settings,
      camera: {center:[73.82,15.49], zoom:15, pitch:0.85}
    })

The centre is illustrative. Use the manifest centre in the app. Give the container a height. Wrap the await in an async initializer. Destroy the instance on unmount, including a late resolution after React cleanup. Keep terrain off and bundle local fonts, icons and GLB assets.
## 3   Verify the local server
Serve the production build and API on localhost with HTTP byte ranges. Request bytes 0–126 of both archives and expect 206 with Content-Range. Check WASM and workers load. Disconnect Wi-Fi, clear browser cache and reload. Do not launch through file URLs.
If buildings fail, temporarily use .buildingTiles(null) and local 3D landmarks. If WebGPU fails, switch the view adapter to MapLibre GL JS with local styles and building extrusions [23]. Keep the GeoJSON contract unchanged.
@@Connect map actions to the simulator
**Use the same stable IDs from preprocessing for picking, graph changes, the inspector and every returned route. Basemap artwork alone cannot identify the affected graph edge.**
## Render layers in a predictable order [4]
Register separate sources for zones, flood extents, affected road segments, open services, recommended corridors, stops and POIs. Only load selectable lines in the current viewport. Group them by status so each source has a simple style.

    map.layers.register('hazard', {
      geoJSON: new URL('/f.geojson', location.href)
    })
    map.layers.set([{source:'hazard',
      polygonStyle:{fillColor:[0.1,0.5,0.9,0.35]}}])

This minimal example sets one layer. In production supply the entire ordered layer list. For changing data use a new source identity based on the revision. Handle source errors visibly and drop late responses.
Action|Interaction and backend effect
---|---
Inspect or close|Use map.onLayerTap for selectable overlays. Where an ID is unavailable, use camera.coordinateAt with container-relative x and y. Reject null. Ask the backend for nearby candidates and show the direction and road name before confirmation.
Draw flood|Collect tap coordinates in edit mode. Preview the polygon, undo a vertex, then close the ring after at least three distinct points. Reject self-intersections, empty shapes and geometry outside the district.
Suspend transit|Pick a stop or line. Present separate options for skipped boarding, entire trip cancellation and full route suspension. Preview affected trips before applying.
Change severity|Use discrete supplied flood extents or explicit synthetic buffers in metres. Debounce edits and commit on release. Label them as assumed closures, without claiming hydrological accuracy.
Compare|Switch between normal, disrupted and approved states at the same camera position. Retain the previous result until the new calculation completes. Include reset, redo and a searchable feature list.
## Make disruption visible
Use green for reachable, amber for delayed, red with a cross for unreachable and blue arrows for recovery. Keep a separate hatch or icon for unknown data. Include a top-down view to inspect streets hidden behind buildings.

---

# Apply closures and route journeys
**Freeze the baseline. Each scenario stores an ordered list of edits and a revision. Undo rebuilds the active masks from that list so overlapping failures remain closed.**
## 1   Translate events to network restrictions
For each road store (u, v, key), physical segment ID, directed geometry, allowed modes and estimated traversal seconds. For two-way closures mask both directions of that segment. Group all carriageways of a bridge under one reviewed bridge ID. Do not remove the road underneath it.
For flood polygons use STRtree.query with predicate intersects, then check the length inside the flood. Exclude boundary-only touches. Review elevated links separately. Track blocked walk edges, vehicle edges, stops, trips and time intervals independently.
## 2   Connect the road graph to actual bus trips
Map each consecutive stop pair to a legal vehicle path using shapes.txt as a guide. Inspect ambiguous or implausible paths and create a segment-to-trip index. A shape is a visual trace and may have no direct edge identifiers. When uncertain, flag the segment for review.
If a trip crosses a blocked segment during the closure, conservatively suspend that trip for the demo unless a verified detour is supplied. A closed boarding stop may still allow through-riding. Rebuild affected footpaths and stop connectors after every edit.
## 3   Route a bounded timetable [6, 9]
Stage|Exact behaviour
---|---
Access|Run Dijkstra on open walking links from each origin. Bound the search by the walking budget. Include direct walking to each POI. Use length divided by the configured walking speed.
Boarding|Expand the active service date into stop events. Connect each arrival to the next permitted departure after walking and the transfer buffer. Respect pickup, drop-off and forbidden transfers. Maintain same-trip continuation.
Travel|Create ride edges between consecutive events and wait edges to the next departure. All weights are elapsed seconds. Add reachable destination exits. Run single-source Dijkstra from the requested start event and retain predecessors.
Return|For each outbound arrival, add the visit duration. Find a return to the original origin from that same facility before the deadline. Test alternate facilities if the first fails.
Handle GTFS times after 24:00 as service-day seconds. Include previous-day spillover where relevant. Expand exact frequency departures or explicitly label estimated headways. Reject unsupported feed rules visibly. Cache by dataset, revision, date, time and profile.
@@Animate the transport simulation
**The animation must follow the computed itinerary. Schedule playback illustrates movement and waiting. It cannot predict congestion or physical flood dynamics.**
## One clock for the entire scene [4, 5]
Store simulation time in local service-day seconds. Provide play, pause, 1×, 10×, 60×, scrub and reset. While playing, add elapsed monotonic seconds multiplied by playback speed. Rebuild model positions from the clock after a seek. Do not advance the backend by one request per frame.
Object|Rendering and interaction
---|---
Buses and shuttles|Load a small licensed local bus.glb once. Assign a numeric model ID to each active trip. Use map.sceneModels.add and coordinate updates or GeoPath segments. Show only a few vehicles near the selected journey.
Road failure|Fade the affected line to red, place a closure marker and show the start time. Cancel obsolete paths. Show suspended services in the inspector. Never let a replacement shuttle cross an excluded segment.
Flood|Render translucent polygons at the exact scenario extent. If animating expansion, use discrete calculated extents and recalculate at each committed step. Keep visual interpolation separate from computed closures.
Passenger journey|Highlight walk, wait, ride and transfer legs in order. Link the timeline selection to camera focus. During dwell, hold the marker at the stop. Display the failure reason if a leg is unavailable.
Recovery|Render the proposed route as a preview, with pickup, hub and direction arrows. After approval show it as active in the recovered snapshot. Secondary failures create a separate branch.
## Follow the street geometry
For each timed leg precompute cumulative length at each vertex. At time t, clamp (t − departure)/(arrival − departure) to [0,1] and multiply by total length. Binary-search the enclosing segment, interpolate within it and set heading from its tangent. Skip zero-length segments.
Use map.sceneModels.animate for short adjacent segments with linear movement and zero peak altitude. Cancel the old path on pause, seek, reset or revision change. For weak devices switch to moving pins, retaining identical times and paths.
## Acceptance check
Pause halfway down a curved corridor and compare position against its route. Scrub across a transfer and a closure. Confirm that stale buses disappear and a camera change never changes the calculated result.
@@Generate feasible shuttle services
**Start with the disrupted network and every still-operating service. Spend shuttle resources only where the remaining journeys justify them.**
## 1   Generate candidates from approved locations
Build a list of underserved zones from failed journeys. For each, find walkable boarding points on the same accessible side of the closure. Pair them with a small set of functioning hubs that have onward service. Include a direct essential destination where permitted.
Calculate outbound and return paths separately using the open directed vehicle graph. Reject pairs with no legal return, excessive walking, unavailable stops or insufficient turnaround time. Apply operator exclusions for road size and vehicle suitability. Unknown suitability requires review.
## 2   Turn each corridor into a timetable
Field|Calculation or validation
---|---
Cycle time|Add outbound travel, return travel, boarding dwell and terminal recovery time. Account for depot access separately. Keep all units in seconds internally.
Fleet and drivers|For a target headway H, vehicles = ceil(cycle / H). Assume one driver per concurrent bus for the demo. Reject an option if staff or vehicle limits are exceeded.
Bus-hours|Sum each bus’s assigned work intervals including waiting and repositioning. A bus assigned for four hours consumes four bus-hours. Do not count the same interval twice.
Capacity|For each departure and leg, add boarding passengers and subtract alighting passengers. Compare peak load with the configured capacity. Move excess demand to a feasible later trip or mark it unserved.
Operating window|Generate departures only within the working interval. Ensure the last cycle and required return journeys fit. Add the shuttle events to the same timetable as scheduled transit.
## 3   Verify one option by hand
Example only. A 12-minute outward leg, 10-minute return and 8 minutes of combined dwell and turnaround give a 30-minute cycle. A 15-minute headway requires two buses. A four-hour assignment uses eight bus-hours before any extra depot time.
## 4   Keep the comparison manageable
Retain up to six operator-reviewed options for the first demo. Deduplicate identical paths and schedules. Include the zero-shuttle option. Save each route geometry, stop order, schedule, resources and rejection reasons so the operator can explain the shortlist.
@@Rank plans and test a second failure
**Use an exact search over the shortlisted options first. This makes the recommendation reproducible and keeps resource limits visible.**
## 1   Compare subsets with a common objective
Define each demand unit as one origin and service category. Default to equal weights. If hospitals have higher priority, display the weights before solving. Use the same date, journey windows, walking limits and denominator for every subset.

    best = evaluate(disrupted, no_shuttles)
    for subset in feasible_subsets(candidates, resource_limits):
        timetable = merge(active_trips, subset)
        journeys = route_out_and_back(origins, facilities, timetable)
        result = check_loads_and_reassign(journeys, demand)
        rank = (served_weight(result), -bus_seconds(subset),
                -vehicles(subset), -total_travel_seconds(result))
        keep_result_and_explanation(rank, subset, result)

Count a demand unit once even when two shuttles reach it. Reroute combined services because a transfer may only work when both exist. Show the top three distinct plans, their marginal gains, remaining gaps and the binding constraint.
## 2   Scale only if profiling requires it [10]
Use CP-SAT Boolean x for selected options and y for served units. Bound fleet, drivers and bus-seconds by sums of cost × x. For independent coverage set y ≤ sum of covering x. First maximize weighted y. Fix that value and minimize bus-seconds. Use integers.
Simple coverage misses transfers and shared capacity. For joint journeys add itinerary variables requiring every constituent service and segment capacity. Revalidate each shortlisted solution with routing. Report FEASIBLE or timeout honestly. Never claim citywide optimality from a shortlist.
## 3   Stress-test without changing the approved fleet
Clone a plan, then apply an additional bridge failure, a larger flood or one fewer available bus. Remove invalid service and recompute access with no new resources. If a bus is lost, state which assignment is removed. Run any subsequent replanning separately.
Show the lowest post-failure access across tested scenarios and the largest percentage-point loss. Give the operator a choice between best immediate coverage and best worst-case coverage. Include the scenario that caused the loss.
## 4   Rank infrastructure
Use NetworkX bridges on a simplified undirected graph only to identify candidates [22]. Also include parallel links, bus corridors and supplied bridges. Close each physical group on the original network and rank by lost access, then delay. Label the tested subset.
@@Measure outcomes consistently
**Freeze the eligible origin and service pairs before applying failures. Keep unreachable journeys in the access denominator. Never average them as zero-minute trips.**
Measure|Definition for each scenario
---|---
Service access|For each service type, count origins reaching at least one matching facility within the time budget. Divide by all eligible origins. Report physical reachability separately from travel-time thresholds.
Complete access|100 × pairs with a valid outward visit and return / eligible pairs. Report partial access when only an outward trip works. Show the visit duration and return cutoff.
Isolation|Count zones with no route to any essential facility in the chosen window. Separately count zones with no network connection and zones missing one service type.
Travel time|Compare the same reachable pairs in both scenarios. Include walking, waiting, riding and transfers. Display sample size and unreachable count. If none overlap, show N/A.
Gain and recovery|Gain in percentage points = recovered access − disrupted access. Share of loss restored = 100 × gain / (baseline − disrupted). Show N/A if no positive loss occurred.
Resource efficiency|Additional served pairs divided by added bus-hours. For zero bus-hours show existing service only. Report capacity separately if no demand data exists.
## Optional profiles from the SC-1 brief
Step-free mode uses mapped stairs, ramps, accessible connectors, stops and GTFS wheelchair fields. Remove known barriers. In strict mode exclude unverified access and report unknowns separately. A wheelchair-accessible bus alone does not establish an accessible journey.
For night walking, prefer verified lit segments through a configurable cost penalty for unlit or unknown links. Retain actual elapsed time for timetable checks. Compare minutes and metres of unverified walking. Present this as lighting information, never a guarantee of personal safety.
## Demand and crowding
Use time-bucketed synthetic demand only when labelled. Assign passengers in a stable order to the earliest feasible departure. Track occupancy by leg and show stranded demand. This greedy assignment is an estimate. Never infer affected residents from the number of zones.
## Worked check
If 18 pairs are eligible, 16 work normally, 9 survive and 14 work after recovery, the gain is 27.8 percentage points and 5 of 7 lost pairs are restored, assuming the recovered pairs were previously lost. Compare pair IDs to verify that assumption.

---

# Define the backend contract
**These are proposed RouteRelief endpoints to implement in FastAPI. Keep routing and solver work in a bounded worker process. Serve the web build from the same origin. [17, 21]**
Endpoint under /api|Request and result
---|---
GET /dataset|Return ID, bounds, timezone, available dates, defaults, data gaps and layer URLs. GET /features?bbox=…&kind=… returns GeoJSON with stable feature IDs.
POST /scenarios|Accept dataset ID, service date, departure, visit duration, return deadline and profile. Return scenario ID, revision 0 and baseline job ID.
POST /scenarios/{id}/events|Accept expected revision and an array of typed edits. Validate all edits in one transaction. Return the new revision, affected IDs and compute job ID. A stale edit returns 409.
GET /jobs/{id}|Return queued, running, failed or complete with a result URL. Poll every second. A snapshot contains metrics, per-pair outcomes, layer URLs and reasons. Never publish incomplete results.
POST /journeys|Accept snapshot ID, origin, destination type and times. Return both legs with stop IDs, timestamps, route geometry and a specific failure reason if unavailable.
POST /plans|Accept disrupted snapshot ID, resource caps, priorities and candidate IDs. Return a job for ranked feasible plans and rejection reasons. POST /plans/{id}/stress runs secondary events on a clone.
POST /plans/{id}/decision|Require plan revision, approve or reject, operator and review notes. Validate the current resource snapshot. Persist an immutable decision. Approval creates the recovered snapshot only.
GET /reports/{id}|Accept format pdf, csv or geojson. Export one frozen comparison. Include inputs, assumptions, route list, unresolved gaps, attribution and approval status. [20]
## Example event request

    {"expected_revision":2,"events":[
      {"kind":"bridge_close","target":"BR-04","modes":["bus","walk"]},
      {"kind":"route_suspend","target":"R12"}]}

## Persistence and recovery
Use SQLite tables dataset, scenario, event, job, snapshot, plan and decision. Store large GeoJSON files by immutable snapshot ID. Enforce unique (scenario_id, revision, event_index). A reset branches from revision 0. On restart mark unfinished jobs interrupted and allow retry. Keep the demo bound to localhost.
@@Deliver the prototype in 48 hours
**Suggested split for four developers. Pair the map and routing owners at each checkpoint. If the team is smaller, cut optional profiles and animation polish first.**
Owner|Files and handoff
---|---
A   Map and UI|web/src/map, layers, editor and playback. Own SDK initialization, offline assets, selectable overlays and three-state comparison. Consume fixture GeoJSON immediately.
B   Network|backend/ingest, graph, timetable and journeys. Deliver stable IDs, network masks and a deterministic route function with legs and failure reasons.
C   Simulation|backend/events, metrics, stress and tests. Own geometry intersections, state snapshots, baseline comparison and secondary failures.
D   Recovery and API|backend/api, storage, candidates, solver and export. Publish example JSON early. Persist approvals and generate reports from completed snapshots.
## Integration checkpoints
Hours|What must work before moving on
---|---
0–2|Install pinned SDK. Check the actual laptop and WebGPU. Agree on IDs, longitude/latitude order, seconds and example payloads. Select the fallback renderer now if necessary.
2–8|Load organizers’ data and a six-zone fixture. Serve local tiles, show stops, verify date validity and save a reproducible baseline. If input is late, use the fixture with a visible label.
8–14|Tap a bridge and verify a journey changes. Add flood drawing, route suspension and reset. Match the affected edge list to the highlighted geometry.
14–20|Complete timetable routing, return checks and accessibility metrics. Demonstrate an isolated zone, a delayed trip and a missed return.
20–28|Prepare approved corridors and generate two-way shuttle schedules. Compare existing service against one valid and one invalid candidate.
28–34|Rank feasible subsets, show resource use, approve a plan and export a report. Freeze core features once the full demo works.
34–40|Add secondary failure testing, infrastructure ranking and bus playback. Add step-free and lighting controls only with usable data.
40–48|Run the test matrix, measure timings, fix stale state and rehearse without Wi-Fi. Keep a local backup build and screen recording.
## If progress slips
Reduce the district, number of departures and candidate set. Keep multiple simultaneous closures, computed accessibility, at least one feasible recovery and the three-state comparison. Never replace calculations with hard-coded improvements.
@@Verify the build and rehearse
**Verified here   •   ImmersiveMap 0.20.0 passed a TypeScript check and a Vite 8.4.6 production build. A headless Chromium software WebGPU test rendered the local scene below.**
See the screenshot in the companion DOCX.
A synthetic 65 m building and translucent polygon rendered from local PMTiles and GeoJSON. Both archives returned HTTP 206. The tiny fixture covered zooms 13–16 and warned on lower zooms. Include overview tiles for the final district. The smoke test did not validate organizer data, route computation, model playback or the judging laptop.
## Acceptance tests to automate with pytest
Test fixture|Expected output
---|---
Two-way bridge and flood|Closing the bridge removes both directions. Undoing the flood leaves the bridge closed. A parallel link stays open unless explicitly affected.
Three origin checks|A has a direct walk. B has an outward bus but no return. C has no route. For one facility type, outward access is 2/3 and complete access is 1/3. Restoring B’s return raises complete access to 2/3.
Calendar and capacity|A holiday exception removes its trip. A 25:10 departure falls on the next day. With capacity 20 and 23 riders, three wait or remain unserved.
Resources and stress|A zero-bus cap matches disrupted service. Overlapping shuttles count each pair once. An additional failure cannot mutate the approved snapshot.
Revision and export|A stale edit returns 409. Invalid polygons return 422. Confirm the PDF, map and CSV use the same snapshot ID, totals and units after a restart.
## Run the live demonstration
Start with normal access. Invite a bridge closure and suspend a bus route. Inspect a failed hospital return. Limit the fleet to three buses. Compare alternatives, apply another failure, then approve the preferred feasible plan and export it.
Measure cold start, edit-to-map time and solver time on the actual laptop. Suggested targets are 3 seconds per edit and 10 seconds for a shortlist. If slower, cache walking connectors and reduce candidate count. These are targets, not benchmark results.