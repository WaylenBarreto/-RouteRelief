# Data handoff

Current `data/demo.json` (unchanged regression fixture) uses WGS84 `[longitude, latitude]`, six nodes, three facility IDs and bidirectional `[from,to,minutes,kind]` links. It remains served verbatim by `POST /api/demo` and wrapped as selectable manifest `demo`.

## Built-in synthetic raw-format fixtures (`data/fixtures/`)
Generated reproducibly via `python -m backend.fixtures_builder` and ingested through `ingest_raw_dataset()` into `data/derived/<dataset-id>/`:
- **`panjim-synthetic`** (`is_synthetic: true`, 6 origins × 3 service categories = **18 eligible pairs**):
  - `district.osm` with elevated `Mandovi Relief Bridge` (`BR-01`, `layer=1`) crossing above open `Riverbank Underpass Rd` (`layer=0`), `Dona Paula Creek Bridge` (`BR-02`), vehicle-only `Outer Coastal Bypass` (`foot=no`), stepped `Altinho Heritage Steps` (`step_free=no`, `lit=no`), and one-way `Harbour One-Way Spur` (demonstrating legal return rejection).
  - `gtfs.zip` (`Asia/Kolkata`) with `calendar.txt`, holiday removal exception on `2027-01-26` (`calendar_dates.txt`), overnight `25:10:00` trip (`R3-NIGHT-1`), `shapes.txt`, `transfers.txt`, and mixed `wheelchair_boarding` / `wheelchair_accessible` tags.
  - `candidates.json` (4 valid approved shuttles, 1 unapproved/unsuitable `SH-5`, 1 no-legal-return `SH-6`) and clearly labeled `demand.json` (`synthetic: true`).
  - Default `max_walk_sec`: 480 s (8 min) so multi-failure disruption visibly separates walking from transit-dependent pairs.
- **`harbor-synthetic`** (`is_synthetic: true`, 4 origins × 2 service categories `clinic`/`market` = **8 eligible pairs**):
  - Distinct city center (`[72.8295, 18.920]`), node/stop/route/bridge IDs, and denominator verifying zero-code manifest switching.

## Organizer import layout
Place organizer files in `data/raw/<dataset-id>/` and keep originals unchanged:
- Required: `district.osm` (or `.osm.pbf` if `osmium` CLI is installed), `gtfs.zip`, `facilities.geojson`, `origins.geojson`.
- Optional: `failures.json`, `approved_stops.geojson`, `candidates.json`, `demand.json`, `metadata.json`.
- Call `POST /api/datasets/ingest` with `{"dataset_id": "<dataset-id>"}` (strictly restricted to subdirectories under `data/raw/`).
- Failed imports raise HTTP 422 with row/field errors and never overwrite the previous derived dataset.
- Output files are staged atomically to `data/derived/<dataset-id>/` with SHA-256 input digests, UTM EPSG zone, data gaps, and assumptions.

## Local map archive note
`web/public/maps/base.pmtiles` and `buildings.pmtiles` are 602-byte synthetic fixture archives (zooms 13–16) served locally with HTTP 206 byte ranges. Supply real licensed district extracts (`pmtiles extract` + `tippecanoe`) under `web/public/maps/` when real city buildings are prepared.
