# RouteRelief engineering handoff

Goal: help a transport authority restore essential journeys after multiple failures using the fewest resources. Preserve the working example while building the district version. The official SC-1 demo in docs/ourps.pdf is the acceptance target. The deck records team commitments. docs/plan.md is the readable implementation reference. The starter code intentionally implements only a small subset.

## Working rules
- Start at README.md and run TESTING.md. Read the active git diff before editing. Keep user changes. Choose the next unfinished task in TASKS.md and work through integration, not just scaffolding.
- A owns web/src. B owns ingest and routing. C owns failure masks, metrics and stress. D owns API, storage, optimizer and reports. These are suggested responsibilities, not dependencies on four separate agents.
- Keep demo.json as a regression fixture. Use one server-side source of truth. Never hard-code a result, hide unknown data, silently inject synthetic data into organizer mode or report optimistic projections as measurements.
- Prefer existing libraries listed in docs/plan.md. Pin and document added dependencies, attribution and dataset terms. Keep runtime local. Do not fetch public map tiles in bulk or send private feeds to external APIs. Use approved local snapshots or licensed downloadable extracts.
- Do not require hand-built models. Use simple procedural geometry or local licensed assets. Preserve the table when WebGPU fails. Keep alerts and authority actions simulated.
- Write tests for failure and recovery together. Run web build, backend tests and relevant browser checks. Check off tasks only after verifying outputs. Record changed assumptions in DATA.md. Maintain a short handoff in PROGRESS.md with commands, evidence and next task.
