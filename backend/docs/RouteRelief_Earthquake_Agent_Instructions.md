# RouteRelief — Interactive earthquake and building collapse

## Agent objective

Extend the current RouteRelief project with a visual earthquake event in which a selected, geographically positioned 3D building shakes, breaks apart, falls, obstructs a road, and causes the existing transport recovery engine to reevaluate journeys. Preserve the existing city, dataset adapters, traffic clock, disaster events, scenario revisions, route planning and approval logic. Inspect the current source and adapt the proposed filenames and endpoints to its conventions. Do not replace the working application with another disconnected demo.

The style reference is the uploaded Gemini-generated RouteRelief video: a dark, detailed 3D city viewed from an oblique aerial camera; visible moving buses; disaster effects; bright route highlights and an unobtrusive operator interface. Label earthquake damage as a hypothetical simulation. The feature is not a structural assessment or an earthquake damage forecast.

## 1. Stack and reuse

- Keep React + TypeScript and the present FastAPI backend.
- Use Rapier for rigid-body dynamics, gravity, collision, friction, angular rotation and sleeping. Install the locally bundled compatibility WASM package: `npm install @dimforge/rapier3d-compat@0.21.0`. Apache-2.0 licence. Keep the lockfile.
- Use Three.js for editable building meshes, fragment meshes, dust and material effects. Install `three` and `@types/three` only if absent; pin the tested versions.
- First inspect the renderer. If it uses MapLibre, reuse its custom 3D layer and shared camera/projection. If it uses ImmersiveMap, verify using its installed type declarations and a working test that an individually selected building can be hidden/replaced and custom scene models can receive the full physics pose (translation + rotation) throughout the fall. Do not assume arbitrary mesh mutation or quaternion support.
- If ImmersiveMap cannot do those operations, implement the earthquake view with MapLibre plus a Three.js 3D custom layer. Use the current renderer adapter and existing geographic sources; migrate the map view only as necessary. Do not maintain two independent transport models. Prefer a single primary renderer once the necessary visual capability is verified. Do not layer an unrelated camera-driven scene over a map and hope they align.
- Use existing Shapely/GeoPandas backend tools for road geometry intersections. Add Shapely and pyproj if absent.
- Three.js ConvexObjectBreaker supports convex meshes and may be used as an optional upgrade. Begin with deterministic pre-fractured pieces or floor chunks. Concave arbitrary OSM footprint meshes cannot be passed directly to this convex fracture helper.
- No manually modeled city is required. Use actual building footprints, plus height/building:levels where known, to generate the structure. Additional local GLB assets are optional.
- Use local maps, package assets, meshes and WASM at runtime. No paid API, remote physics API, live earthquake feed or Blender installation is required for this feature.

Official documentation:
- Rapier setup: https://www.rapier.rs/docs/user_guides/javascript/getting_started_js/
- Rigid bodies: https://rapier.rs/docs/user_guides/javascript/rigid_bodies/
- Colliders: https://www.rapier.rs/docs/user_guides/javascript/colliders/
- Continuous collision detection: https://rapier.rs/docs/user_guides/javascript/rigid_body_ccd/
- Three.js fracture helper: https://threejs.org/docs/pages/ConvexObjectBreaker.html
- MapLibre custom 3D layer: https://maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface/
- Geographic model positioning: https://maplibre.org/maplibre-gl-js/docs/API/classes/MercatorCoordinate/
- ImmersiveMap models: https://immersivemap.dev/documentation/web/3d-content/
- Shapely STRtree: https://shapely.readthedocs.io/en/stable/strtree.html

## 2. End-to-end user experience

1. Open the city and start the traffic simulation.
2. Select Earthquake in the disaster toolbox.
3. Select a demonstrator building near a road, or choose a prepared hypothetical scenario. Use a visual outline to show the selection. A zone selection can choose several eligible structures after one-building mode works.
4. Configure simulated shaking duration and damage level (Low, Medium, High or a 0–1 illustrative severity). The number controls effects and scenario rules; do not call it a Richter magnitude or infer actual structural vulnerability.
5. Click Simulate. The camera shakes lightly while the affected building sways. Windows/dust and structural damage cues increase.
6. The building visibly tilts or partially pancakes, with real 3D fragments falling and colliding with the ground. It leaves debris at its actual location.
7. Road segments obstructed by the debris become unsafe/closed. A bus on an approaching route stops safely in the simulation; the system recomputes outward and return access.
8. Display before/after connectivity, affected roads and journey failures. Invoke existing alternative routing and shuttle recovery. Display an approved new path. Show buses following the new geometry rather than teleporting.
9. Pause, scrub/replay, reset, and clear debris. Reopening a road is an explicit repair/clearance event. If other events still close the same road it stays closed.

## 3. Prepare the map and building data

Add a dataset-derived GeoJSON feature source for selectable buildings. Retain stable IDs from the raw licensed OSM snapshot. Read building footprints (Polygon/MultiPolygon), height, min_height and building:levels. Parse units. If height is absent, use levels × 3 m or an illustrative default and mark the estimate. In the UI keep geometry source and height provenance visible. Prefer a simple, detached illustrative structure with a verified neighbouring road for the first demonstration; do not claim the chosen real building is at risk.

Record each BuildingSpec: buildingId, datasetId, WGS84 footprint, estimatedHeightM, levels, minHeightM, centroid, elevationM, heightSource and materialPreset. Avoid using unverified real structural material estimates as engineering data.

Important map-rendering detail: static tile extrusions generally are not individually destructible meshes. When a building enters the earthquake simulation, hide only that building from the static layer and render an equivalent controlled mesh at the same geographic footprint and height. Make this switch atomically after the mesh loads. If IDs are not available in vector tiles, re-export the active district building source as selectable GeoJSON (or generate tiles with stable IDs) and split into background and destructible sources. Keep other buildings visible. Never leave a duplicate intact building at the collapse site. Restore its original source on reset.

For the first demo use a flat-ground local district or a verified constant elevation. Support terrain heights only after model positioning is tested.

## 4. Coordinate alignment (critical)

Physics in metres. Map coordinates in longitude/latitude. Never send degrees to Rapier as metres.

- Pick a fixed district or collapse-scene geographic origin. In Goa a suitable projected metric CRS is UTM 43N (EPSG:32643); derive the correct CRS from the actual dataset for other cities.
- The backend converts footprints, roads and points into local metres relative to the origin. Use the same CRS and origin in all responses. Keep GIS lengths and widths in metres.
- Define Three/Rapier axes as x = east, y = elevation/up, z = south. In the projected CRS, x = easting - originE, z = originN - northing, y = height above the chosen reference elevation.
- Use inverse projection to GeoJSON WGS84 for debris. Keep map camera and scene root tied to the same origin. MapLibre custom layer uses its current camera matrix and geographic model transform. Convert metre scale using MercatorCoordinate at the scene anchor, align axes, and check the map's active projection and terrain. Keep the scene local to reduce projection scale error.
- Validate 3 known footprint vertices and a road point, at multiple camera angles. Aim for <1 metre visible horizontal registration on the flat district demo. Rotating the map must not move rubble away from the road. A large scene requires geospatial reprojection and terrain sampling beyond a single local transform.

## 5. Building and fragment generation

Suggested files, adapted to the current implementation:
- web/src/simulation/earthquake/types.ts
- web/src/simulation/earthquake/buildingMesh.ts
- web/src/simulation/earthquake/fracture.ts
- web/src/simulation/earthquake/physics.ts
- web/src/simulation/earthquake/roadDebris.ts
- web/src/simulation/earthquake/effects.ts
- web/src/map/EarthquakeLayer.ts
- web/src/components/EarthquakePanel.tsx
- backend/earthquake/debris.py
- backend/earthquake/events.py
- tests/test_earthquake.py

Generate the intact model:
- Convert footprint vertices into local metres. Use THREE.Shape with holes and ExtrudeGeometry (or a custom mesh). Extrude to the building height and reorient the extrusion to y-up. Test correct winding and geometry origin.
- For the selected building, add floor lines, window bands, roof and facade materials procedurally. The rest of the city stays tiled/extruded.
- Generate fracture layout once per building per scenario seed. For a simple six-storey building create approximately 24–60 principal pieces: segmented floor plates, wall sections and irregular convex concrete pieces. Smaller glass/dust fragments are render-only particles.
- Use polygon triangulation or convex decomposition for irregular outlines. Create convex meshes and convex colliders, or several attached convex colliders per rigid body. The visual geometry should correspond to collision geometry. Give each fragment a centred pivot and store local collider vertices in metres.
- Do not make complex dynamic concave triangle-mesh colliders. Use convex hulls, compound convex shapes or simple cuboids. Static ground/bridge surface colliders may use suitable static meshes once geometry is verified.
- Precompute fragments before showing the Collapse button is ready. Keep the number of dynamic pieces bounded. Use a local licence-compliant concrete texture if desired, not a remote runtime asset.

## 6. Physics and collapse state machine

States: intact → shaking → failing → collapsing → settling → blocked/settled → cleared. Low-severity scenarios can end in shaking or partial damage. The choice and direction of collapse are hypothetical scripted effects, not inferred from construction measurements.

Initialize once using async Rapier init. Build one world per active collapse scene, gravity {x:0,y:-9.81,z:0}. Set world.timestep = 1/60. Ground is a fixed collider. Use fixed nearby simplified colliders for the demonstrator's adjacent objects where suitable. Update with a fixed timestep accumulator driven by the transport simulation clock, independent of rendering frames. Limit catch-up per frame; if falling behind slow the visual playback rather than silently skipping critical collision steps. During collapse, cap or temporarily reduce the demo's 60× clock speed, with an explicit UI indication.

- Shaking: approximately 2–4 seconds of seeded, smooth position/rotation displacement and modest camera motion. Allow reduced motion mode. Keep the visual sway and body pose consistent.
- Failing: select an illustrative topple or partial-collapse mode. Prepare a controlled lean or staged break transition. Switch from the intact render to the fragment set at the exact final pose. Set each fragment's initial position and quaternion from the last world transform; if applicable inherit parent angular and linear velocities. Activate dynamic bodies and gravity. Use CCD on larger or faster fragments, sensible damping/friction and low restitution. These tuning parameters are visual demo choices.
- Collapsing: Rapier determines translations and rotations using collision dynamics. The render loop copies body.translation() and body.rotation() into matching mesh.position and mesh.quaternion. Do not keyframe pieces through roads or buildings.
- Settling: compare body speed and angular speed over a small time window. Flag settled on sleeping or sustained low motion; set a maximum simulation time and label a truncated state if necessary. Keep debris visible and retained as collision geometry. Never remove large fragments just to improve FPS.
- On reset dispose fragments, particles and world resources, cancel animation callbacks, remove only the matching earthquake road restrictions and restore the intact building.

### Minimal verified Rapier capability test

The following independent Node ESM smoke example validates gravity, convex boxes, tilted 3D fragments, quaternions and settled overlap with a synthetic road. It is a starting point for the physics module, not the full collapse visual or a real-world structural model. In a temporary directory install the pinned package, save this as collapse-smoke.mjs and run node collapse-smoke.mjs.

```js
import RAPIER from '@dimforge/rapier3d-compat';
await RAPIER.init();
const world = new RAPIER.World({x:0,y:-9.81,z:0});
world.timestep=1/60;
const ground=world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0,-0.1,0));
world.createCollider(RAPIER.ColliderDesc.cuboid(40,.1,40).setFriction(.9),ground);
const pieces=[];
const theta=-Math.PI/5; // illustrative leaning pose, not an engineering prediction
const hx=2,hy=.95,hz=2;
for(let floor=0;floor<8;floor++) {
 const dx=-2, dy=1+floor*2, pivotX=2;
 const pos={x:pivotX+dx*Math.cos(theta)-dy*Math.sin(theta),
            y:dx*Math.sin(theta)+dy*Math.cos(theta),z:0};
 const q={x:0,y:0,z:Math.sin(theta/2),w:Math.cos(theta/2)};
 const body=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
   .setTranslation(pos.x,pos.y,pos.z).setRotation(q).setCcdEnabled(true));
 world.createCollider(RAPIER.ColliderDesc.cuboid(hx,hy,hz)
   .setDensity(1000).setFriction(.85).setRestitution(.02),body);
 pieces.push(body);
}
function rotate(v,q){
 const t={x:2*(q.y*v.z-q.z*v.y),y:2*(q.z*v.x-q.x*v.z),z:2*(q.x*v.y-q.y*v.x)};
 return {x:v.x+q.w*t.x+q.y*t.z-q.z*t.y,y:v.y+q.w*t.y+q.z*t.x-q.x*t.z,z:v.z+q.w*t.z+q.x*t.y-q.y*t.x};
}
for(let i=0;i<720;i++)world.step();
const out=pieces.map((b,id)=>{
 const p=b.translation(),q=b.rotation(), corners=[];
 for(let x of [-hx,hx])for(let y of [-hy,hy])for(let z of [-hz,hz]){
   const v=rotate({x,y,z},q); corners.push([v.x+p.x,v.y+p.y,v.z+p.z]);
 }
 const min=[0,1,2].map(i=>Math.min(...corners.map(c=>c[i])));
 const max=[0,1,2].map(i=>Math.max(...corners.map(c=>c[i])));
 const overlaps=min[1]<.2&&max[0]>4&&min[0]<8&&max[2]>-2&&min[2]<2; // fixture AABB only
 return {id,position:[p.x,p.y,p.z].map(x=>+x.toFixed(2)),overlaps};
});
console.log(out);
if(!out.some(x=>x.overlaps))throw Error('Expected synthetic corridor overlap');
world.free();
```

Smoke-test result in the planning environment: all 720 fixed steps completed; fragments 1 and 2 intersected the synthetic corridor after settling. The AABB overlap in this toy code is deliberately simple and is not adequate for the production blockage calculation.

## 7. Make debris actually block route geometry (the important feature)

Do not add a hardcoded road ID or manually close the closest road. The blocked edge must result from the position of the fallen solid debris.

A. Preserve road metadata in the graph and geographic data. For every underlying physical segment, store stable physical segment ID, directed edge keys, LineString, layer/elevation, allowed modes, carriageway width and width provenance. Use mapped lane/width attributes when available, otherwise an exposed illustrative road-class width. Store carriageways independently when data distinguishes them.

B. Every 100–250 ms of physics time, inspect principal fragments only. Use the current rigid-body position and quaternion to transform collider hull vertices into scene coordinates. Calculate each fragment's actual 3D bounds. Broad phase: query nearby road corridors. For the narrow phase, clip each transformed solid to the road's relevant vehicle-height band, then project the clipped vertices onto the ground plane and form a convex polygon. If the solid is wholly above the height band, omit it. Use street-level/grade separation so rubble beneath a bridge does not close the bridge deck. Keep dust and tiny cosmetic particles out of the obstruction calculation. For a first demonstration restrict to well-defined ground-level corridors and document that elevated cases need explicit surfaces. Retain a debounce window to reduce jitter.

C. Union the fragment obstruction polygons using the local projected CRS (STRtree for nearby features, Shapely union and intersections for exact geometry). For each road, use a width-buffered centerline or surveyed carriageway polygon. Intersect the debris union with the carriageway. Where the debris intersects, sample perpendicular cross-sections along the segment at ~1 m intervals and at debris intersection endpoints. Subtract debris intervals from each cross-section. Determine the widest connected clear interval. A conservative initial model can flag a segment closed for a mode if a contiguous clear interval of the configured width cannot be maintained through the obstruction. Checking cross-sections alone does not prove a continuous passable lane; if clear intervals jump between sides or width is uncertain, flag for review or close conservatively. Define configurable demo clearance thresholds, for example ~3.2 m bus, ~2.5 m car and ~1.2 m walking; these are illustrative values and not traffic/engineering safety standards. Mark unknown width with appropriate metadata. For the first MVP, simply treat substantial debris crossing the centre of a demo lane as a full closure. Reject isolated boundary touches and floating debris. Use verified geometry, not a city's actual safety clearance recommendation.

D. As soon as a stable obstruction is detected, mark a provisional closure for safety and pause nearby buses in the synthetic simulation. On settling send final occupancy polygons to the backend. Keep only meaningful changed restrictions; do not send data every render frame. Do not release a provisional closure automatically because a cosmetic fragment moved slightly; use an explicit assessed clearance action. The server recomputes intersections rather than trusting a frontend-provided list of edge IDs.

E. The backend creates earthquake_debris events linked to the collapse ID. It masks affected mode-specific edge keys and both directions of a fully closed physical carriageway. Preserve independently blocked directions and overlapping flood/bridge/earthquake events. Use the existing timetable disruption handling to cancel or reroute affected bus segments; if the current planner does not support legal street-level bus detours, suspend the affected trip, show reason and use the existing shuttle optimization. Avoid changing schedules without checking service availability. Do not route buses over debris simply because a route line remains drawn.

## 8. Backend and state integration

Reuse existing scenario/job routes and revision handling if present. The following is a proposed extension of the contract, not an assertion of the current endpoint names.

POST /api/scenarios/{id}/earthquakes starts a hypothetical event with expected_revision, buildingIds, severity, duration, seed and simulation time. Validate dataset IDs and selection. Return collapse ID, origin/CRS, building specs and current revision. Freeze the selected seed and input parameters. Do not immediately mark arbitrary roads closed.

POST /api/scenarios/{id}/events adds an earthquake_debris event when the collision system has meaningful debris. Example (identifiers and local coordinates are fictional):

```json
{
  "expected_revision": 7,
  "event": {
    "kind": "earthquake_debris",
    "eventId": "collapse-fixture-01-step-420",
    "collapseId": "collapse-fixture-01",
    "buildingId": "demo-building-A",
    "datasetId": "demo-district",
    "phase": "settled",
    "simulationTimeSeconds": 420,
    "debrisFootprints": [
      {
        "type": "Polygon",
        "coordinates": [[[4,-2],[8,-2],[8,2],[4,2],[4,-2]]]
      }
    ],
    "coordinateSpace": "district-local-metres-x-east-z-south"
  }
}
```

The backend obtains projection/origin from its dataset manifest and does not trust arbitrary overrides. In production include height-valid footprints or elevation intervals for each footprint, generated by the clipped collider algorithm above. Validate finite coordinates, valid closed polygons, limits on area/count, origin bounds, revision, event ID and building/collapse IDs. Keep provisional and settled footprints linked to the collapse ID; replacement should be atomic. Use idempotency keys and return 409 on stale revision. Recompute masks from active events after undo; preserve overlapping restrictions. Return affected physical IDs, blocked modes and reason, geometry and updated snapshot/job ID.

Use a bounded spatial index, compute impacted services, and run existing accessibility calculations and recovery generation on the changed graph. Keep the baseline immutable. Update the three-state comparison and actual rerouted path. Export the earthquake event and input/assumption metadata with the recovery report.

If a vehicle is already close to a newly blocked link, pause it at the last safe point or model a safe stop on its current open link and report the situation. Do not teleport it. Plan a new route from its safe position/current graph node; show no detour if none is possible. Reuse the existing approval flow for any new shuttle service.

POST clear-debris or an equivalent event: remove only this collapse's restrictions after explicit simulated clearance. Restore the building only on a full scenario reset (ordinary debris removal leaves the damaged building absent/ruined).

## 9. Visual effects to match reference video

- Use a dark city palette, lit facades and coherent directional lighting. Keep the real scale and skyline of the selected district. Do not invent geographically inaccurate skyscrapers to match the reference.
- Ground/building shake, visible structural lean, floor fragments, dust, debris piles and temporary road alerts.
- Dust: instanced particles or textured billboards; seeded emitters tied to impact positions, fade over 2–5 seconds; no physics for hundreds of tiny particles. Make dust semi-transparent and render consistently with the map depth.
- Street closure: red strip follows the actual impacted lane geometry, floating warning symbol, barrier model if available. Show inspector with collapse ID, blocked links, affected bus trips and clearance status.
- Route change: previous route red/grey, recovery route amber/green, vehicles follow full polylines by time and distance. Show inaccessible zones with labels or shading. Use the existing simulation clock for animations.
- Camera: smoothly focus on the selected building and road; allow orbit, rotate, pan and zoom, then pull back to show rerouting. Offer a no-shake option. Keep main view interactive, not a prerecorded cinematic.
- Minimize chrome; keep controls in collapsible panels and timeline. Offer replay and reset.

## 10. Performance, determinism and tests

Work in this order. Gate later work on an actual visible demo.
1. Map gate: a complete 3D city already renders; identify one selectable footprint beside a drawable road. A blank map with a cube fails this gate.
2. Alignment gate: controlled mesh exactly replaces static extrusion; rotate/pitch camera and compare coordinates. Reset restores one intact building only.
3. Physics gate: one building, 24–60 principal fragments visibly fall/rotate, collide with ground, settle, retain rubble. Test the fixed timestep and Rapier smoke test. Review a video and screenshot.
4. Road gate: test a fixture where confirmed ground-level debris covers the road, one that falls away from the road, and one that lies below an independent elevated deck. Only affected carriageways/modes become closed. Assert road blockage arises from fragment geometry. Dust cannot close the road.
5. Routing gate: compare pre/post accessibility, check the new route excludes blocked edges, and show a paused approaching vehicle. Fully disconnected scenario must return unreachable, not a fabricated route. Confirm turn-limited road and GTFS constraints still apply.
6. Recovery gate: activate a valid alternative/shuttle using existing plan approval. Reset and clearance restore only earthquake changes; overlapping flood closure remains active. Check stale revisions, repeat events and multi-building events.
7. Playback gate: pause resumes deterministic tick sequence, seek replays from saved transforms/snapshots or recorded final geometry, reset fully disposes old physics state. Use seed and fixed timestep; persist authoritative settled collider/footprint results for reproducible backend metrics even if platforms diverge.
8. Performance gate: run on Yash's Windows laptop in hardware-accelerated Chrome/Edge. Target 30+ fps during one active collapse, 60 physics updates per simulation second, and responsive routing. These are targets, not measured results. Do not run rigid-body simulation on every building in the city. Start one or two destructible buildings, bounded dynamic fragments and a small neighbourhood; add more after profiling. Pool meshes, instance cosmetic debris, sleep resting bodies, avoid React renders per physics tick. Dispose worlds, colliders, textures and event listeners on reset. Test offline after installing packages.

Testing fixtures should contain fictional buildings and roads; the rendered city may use real licensed geography. Report every unknown or assumed height, width and severity parameter. Provide commands, actual test outcomes, screenshots and a short recording. Update the existing README and TASKS. Do not mark complete until the real city, falling fragments, derived blocked road and computed alternate routing work together.

## Acceptance summary

The user explicitly rejected the earlier blank synthetic map. Success requires a detailed geographic 3D environment, a selected building visibly falling in three dimensions with actual fragment motion, rubble that remains on the road, an obstruction inferred from debris geometry, and real route recalculation through the existing backend. The smoke test proves a physics primitive only. It does not validate the user's current source code or a production earthquake simulation. The agent must integrate and verify the complete feature.
