"""Generate reproducible raw-format synthetic fixtures (OSM XML + GTFS ZIP + GeoJSON).

These fixtures are strictly labeled is_synthetic=True and exist so the full
ingestion, routing, optimization, stress-test, and reporting pipeline runs
end-to-end without bundling organizer data.
"""
from __future__ import annotations

import csv
import io
import json
import zipfile
from pathlib import Path

from backend.config import DERIVED_DIR, FIXTURES_DIR
from backend.dataset import ingest_raw_dataset


def _write_csv_into_zip(zf: zipfile.ZipFile, name: str, fieldnames: list[str], rows: list[dict]) -> None:
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fieldnames)
    w.writeheader()
    for r in rows:
        w.writerow(r)
    zf.writestr(name, buf.getvalue())


def _build_osm_xml(nodes: list[tuple[str, float, float, dict]], ways: list[tuple[str, list[str], dict]]) -> str:
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="RouteRelief-fixtures">']
    for nid, lon, lat, tags in nodes:
        if tags:
            lines.append(f'  <node id="{nid}" lon="{lon:.6f}" lat="{lat:.6f}">')
            for k, v in tags.items():
                lines.append(f'    <tag k="{k}" v="{v}"/>')
            lines.append('  </node>')
        else:
            lines.append(f'  <node id="{nid}" lon="{lon:.6f}" lat="{lat:.6f}"/>')
    for wid, refs, tags in ways:
        lines.append(f'  <way id="{wid}">')
        for r in refs:
            lines.append(f'    <nd ref="{r}"/>')
        for k, v in tags.items():
            lines.append(f'    <tag k="{k}" v="{v}"/>')
        lines.append('  </way>')
    lines.append('</osm>')
    return "\n".join(lines) + "\n"


def _gj_points(features: list[dict]) -> str:
    return json.dumps({"type": "FeatureCollection", "features": features}, indent=2)


def build_panjim_synthetic() -> Path:
    out = FIXTURES_DIR / "panjim-synthetic"
    out.mkdir(parents=True, exist_ok=True)

    # Nodes around [73.82, 15.49] — aligned with local PMTiles building fixture
    nodes = [
        ("1", 73.8165, 15.4912, {"name": "Fontainhas Square"}),
        ("2", 73.8165, 15.4888, {"name": "Campal West"}),
        ("3", 73.8195, 15.4912, {"name": "Bridge West Approach"}),
        ("4", 73.8195, 15.4888, {"name": "Miramar Junction"}),
        ("5", 73.8220, 15.4912, {"name": "Bridge East Approach"}),
        ("6", 73.8220, 15.4888, {"name": "Central School Hub"}),
        ("7", 73.8245, 15.4912, {"name": "Patto Plaza / GMC Hub"}),
        ("8", 73.8245, 15.4888, {"name": "Municipal Market"}),
        ("9", 73.8180, 15.4926, {"name": "Altinho Terrace"}),
        ("10", 73.8208, 15.4924, {"name": "Riverbank Underpass North"}),
        ("11", 73.8208, 15.4896, {"name": "Riverbank Underpass South"}),
        ("12", 73.8142, 15.4888, {"name": "Dona Paula Ferry Point"}),
        ("13", 73.8208, 15.4912, {"name": "Bridge Mid Span"}),
        ("14", 73.8258, 15.4900, {"name": "One-Way Trap Node"}),
    ]

    ways = [
        # West vertical connectors
        ("101", ["1", "2"], {"highway": "secondary", "name": "Fontainhas–Campal Rd", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("102", ["1", "3"], {"highway": "secondary", "name": "Fontainhas East Rd", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("103", ["2", "4"], {"highway": "primary", "name": "Campal Promenade", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("104", ["3", "4"], {"highway": "residential", "name": "West Creek Cross", "lit": "no", "step_free": "yes", "routerelief:suitability": "approved"}),
        # Elevated Bridge BR-01 (layer=1) crossing ABOVE Riverbank Underpass (way 108, layer=0)
        ("105", ["3", "13"], {"highway": "primary", "name": "Mandovi Relief Bridge", "bridge": "yes", "bridge:id": "BR-01", "bridge:name": "Mandovi Relief Bridge", "layer": "1", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("106", ["13", "5"], {"highway": "primary", "name": "Mandovi Relief Bridge", "bridge": "yes", "bridge:id": "BR-01", "bridge:name": "Mandovi Relief Bridge", "layer": "1", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        # Lower riverbank road crossing directly underneath bridge span at node 13 coordinate (separate nodes 10->11, layer=0!)
        ("108", ["10", "11"], {"highway": "secondary", "name": "Riverbank Underpass Rd", "layer": "0", "routerelief:underpass": "yes", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("109", ["11", "6"], {"highway": "secondary", "name": "South Bank Approach", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("110", ["3", "10"], {"highway": "tertiary", "name": "North Bank Path", "lit": "unknown", "step_free": "unknown", "routerelief:suitability": "approved"}),
        # Central-East roads & bus corridors
        ("111", ["4", "6"], {"highway": "secondary", "name": "Miramar–School Causeway", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("112", ["5", "6"], {"highway": "secondary", "name": "Central Link Rd", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("113", ["5", "7"], {"highway": "primary", "name": "Patto Medical Avenue", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("114", ["6", "8"], {"highway": "secondary", "name": "Market Connector", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("115", ["7", "8"], {"highway": "secondary", "name": "East Spine Rd", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        # Altinho stepped shortcut (barrier for strict step-free) + paved road around
        ("116", ["9", "1"], {"highway": "steps", "name": "Altinho Heritage Steps", "lit": "no", "step_free": "no", "routerelief:suitability": "unsuitable"}),
        ("117", ["9", "3"], {"highway": "tertiary", "name": "Altinho Lit Hill Rd", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("118", ["9", "10"], {"highway": "footway", "name": "Altinho Unlit Alley", "lit": "no", "step_free": "unknown", "routerelief:suitability": "unsuitable"}),
        # Dona Paula outer link (secondary bridge BR-02)
        ("119", ["12", "2"], {"highway": "secondary", "name": "Dona Paula Creek Bridge", "bridge": "yes", "bridge:id": "BR-02", "bridge:name": "Dona Paula Creek Bridge", "layer": "1", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        # One-way trap (no legal return for bus!)
        ("120", ["7", "14"], {"highway": "residential", "name": "Harbour One-Way Spur", "oneway": "yes", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        # Narrow unapproved lane for rejected shuttle demonstration
        ("121", ["4", "11"], {"highway": "service", "name": "Narrow Canal Lane", "lit": "no", "step_free": "unknown", "routerelief:suitability": "unsuitable"}),
        # Parallel south-west shortcut road (motor vehicle bypass corridor, foot=no)
        ("122", ["2", "6"], {"highway": "secondary", "name": "Outer Coastal Bypass", "foot": "no", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved", "routerelief:bus_speed_mps": "8.0"}),
    ]
    (out / "district.osm").write_text(_build_osm_xml(nodes, ways), encoding="utf-8")

    # GTFS ZIP
    gtfs_path = out / "gtfs.zip"
    with zipfile.ZipFile(gtfs_path, "w", zipfile.ZIP_DEFLATED) as zf:
        _write_csv_into_zip(
            zf,
            "agency.txt",
            ["agency_id", "agency_name", "agency_url", "agency_timezone"],
            [{"agency_id": "RR-GOA", "agency_name": "Panjim Synthetic Transit", "agency_url": "http://127.0.0.1", "agency_timezone": "Asia/Kolkata"}],
        )
        _write_csv_into_zip(
            zf,
            "stops.txt",
            ["stop_id", "stop_name", "stop_lon", "stop_lat", "wheelchair_boarding", "routerelief_approved"],
            [
                {"stop_id": "S-FONT", "stop_name": "Fontainhas Stop", "stop_lon": 73.8165, "stop_lat": 15.4912, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-CAMP", "stop_name": "Campal West Stop", "stop_lon": 73.8165, "stop_lat": 15.4888, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-BRW", "stop_name": "Bridge West Stop", "stop_lon": 73.8195, "stop_lat": 15.4912, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-MIRA", "stop_name": "Miramar Stop", "stop_lon": 73.8195, "stop_lat": 15.4888, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-BRE", "stop_name": "Bridge East Stop", "stop_lon": 73.8220, "stop_lat": 15.4912, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-CENT", "stop_name": "Central School Hub", "stop_lon": 73.8220, "stop_lat": 15.4888, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-GMC", "stop_name": "GMC Hospital Hub", "stop_lon": 73.8245, "stop_lat": 15.4912, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-MKT", "stop_name": "Municipal Market Stop", "stop_lon": 73.8245, "stop_lat": 15.4888, "wheelchair_boarding": "0", "routerelief_approved": "1"},
                {"stop_id": "S-ALTI", "stop_name": "Altinho Terrace Stop", "stop_lon": 73.8180, "stop_lat": 15.4926, "wheelchair_boarding": "2", "routerelief_approved": "0"},
                {"stop_id": "S-DONA", "stop_name": "Dona Paula Ferry Stop", "stop_lon": 73.8142, "stop_lat": 15.4888, "wheelchair_boarding": "1", "routerelief_approved": "1"},
                {"stop_id": "S-TRAP", "stop_name": "One-Way Spur End", "stop_lon": 73.8258, "stop_lat": 15.4900, "wheelchair_boarding": "1", "routerelief_approved": "1"},
            ],
        )
        _write_csv_into_zip(
            zf,
            "routes.txt",
            ["route_id", "route_short_name", "route_long_name", "route_type", "route_color"],
            [
                {"route_id": "R1", "route_short_name": "101", "route_long_name": "Bridge Express (Fontainhas–GMC)", "route_type": "3", "route_color": "006B61"},
                {"route_id": "R2", "route_short_name": "202", "route_long_name": "South Loop (Dona Paula–Market)", "route_type": "3", "route_color": "1A7F72"},
                {"route_id": "R3", "route_short_name": "303", "route_long_name": "Altinho–GMC Night Owl", "route_type": "3", "route_color": "455A64"},
            ],
        )
        _write_csv_into_zip(
            zf,
            "calendar.txt",
            ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"],
            [
                {"service_id": "SVC-WD", "monday": 1, "tuesday": 1, "wednesday": 1, "thursday": 1, "friday": 1, "saturday": 1, "sunday": 0, "start_date": "20270101", "end_date": "20270331"},
            ],
        )
        _write_csv_into_zip(
            zf,
            "calendar_dates.txt",
            ["service_id", "date", "exception_type"],
            [
                # Holiday exception removing SVC-WD on Republic Day 2027-01-26
                {"service_id": "SVC-WD", "date": "20270126", "exception_type": "2"},
            ],
        )
        trips_rows = []
        st_rows = []

        def fmt(sec: int) -> str:
            h, rem = divmod(sec, 3600)
            m, s = divmod(rem, 60)
            return f"{h:02d}:{m:02d}:{s:02d}"

        # R1 Bridge Express every 20 min from 08:00 to 11:40 (both ways)
        for k, dep in enumerate(range(8 * 3600, 11 * 3600 + 41 * 60, 20 * 60)):
            tid_o = f"R1-OUT-{k}"
            trips_rows.append({"route_id": "R1", "service_id": "SVC-WD", "trip_id": tid_o, "direction_id": "0", "wheelchair_accessible": "1", "shape_id": "SH-R1"})
            for seq, (sid, off) in enumerate([("S-FONT", 0), ("S-BRW", 120), ("S-BRE", 240), ("S-GMC", 360)], 1):
                st_rows.append({"trip_id": tid_o, "arrival_time": fmt(dep + off), "departure_time": fmt(dep + off), "stop_id": sid, "stop_sequence": seq, "pickup_type": 0, "drop_off_type": 0})
            tid_r = f"R1-RET-{k}"
            trips_rows.append({"route_id": "R1", "service_id": "SVC-WD", "trip_id": tid_r, "direction_id": "1", "wheelchair_accessible": "1", "shape_id": "SH-R1"})
            for seq, (sid, off) in enumerate([("S-GMC", 0), ("S-BRE", 120), ("S-BRW", 240), ("S-FONT", 360)], 1):
                st_rows.append({"trip_id": tid_r, "arrival_time": fmt(dep + 480 + off), "departure_time": fmt(dep + 480 + off), "stop_id": sid, "stop_sequence": seq, "pickup_type": 0, "drop_off_type": 0})

        # R2 South Loop every 25 min from 08:05 to 11:30 (both ways)
        for k, dep in enumerate(range(8 * 3600 + 300, 11 * 3600 + 31 * 60, 25 * 60)):
            tid_o = f"R2-OUT-{k}"
            trips_rows.append({"route_id": "R2", "service_id": "SVC-WD", "trip_id": tid_o, "direction_id": "0", "wheelchair_accessible": "1", "shape_id": "SH-R2"})
            for seq, (sid, off) in enumerate([("S-DONA", 0), ("S-CAMP", 150), ("S-MIRA", 300), ("S-CENT", 450), ("S-MKT", 600)], 1):
                st_rows.append({"trip_id": tid_o, "arrival_time": fmt(dep + off), "departure_time": fmt(dep + off), "stop_id": sid, "stop_sequence": seq, "pickup_type": 0, "drop_off_type": 0})
            tid_r = f"R2-RET-{k}"
            trips_rows.append({"route_id": "R2", "service_id": "SVC-WD", "trip_id": tid_r, "direction_id": "1", "wheelchair_accessible": "1", "shape_id": "SH-R2"})
            for seq, (sid, off) in enumerate([("S-MKT", 0), ("S-CENT", 150), ("S-MIRA", 300), ("S-CAMP", 450), ("S-DONA", 600)], 1):
                st_rows.append({"trip_id": tid_r, "arrival_time": fmt(dep + 720 + off), "departure_time": fmt(dep + 720 + off), "stop_id": sid, "stop_sequence": seq, "pickup_type": 0, "drop_off_type": 0})

        # R3 overnight departure 25:10:00 (01:10 next day)
        trips_rows.append({"route_id": "R3", "service_id": "SVC-WD", "trip_id": "R3-NIGHT-1", "direction_id": "0", "wheelchair_accessible": "2", "shape_id": ""})
        st_rows.append({"trip_id": "R3-NIGHT-1", "arrival_time": "25:10:00", "departure_time": "25:10:00", "stop_id": "S-ALTI", "stop_sequence": 1, "pickup_type": 0, "drop_off_type": 0})
        st_rows.append({"trip_id": "R3-NIGHT-1", "arrival_time": "25:22:00", "departure_time": "25:22:00", "stop_id": "S-GMC", "stop_sequence": 2, "pickup_type": 0, "drop_off_type": 0})

        _write_csv_into_zip(zf, "trips.txt", ["route_id", "service_id", "trip_id", "direction_id", "wheelchair_accessible", "shape_id"], trips_rows)
        _write_csv_into_zip(zf, "stop_times.txt", ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence", "pickup_type", "drop_off_type"], st_rows)
        _write_csv_into_zip(
            zf,
            "shapes.txt",
            ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
            [
                {"shape_id": "SH-R1", "shape_pt_lat": 15.4912, "shape_pt_lon": 73.8165, "shape_pt_sequence": 1},
                {"shape_id": "SH-R1", "shape_pt_lat": 15.4912, "shape_pt_lon": 73.8208, "shape_pt_sequence": 2},
                {"shape_id": "SH-R1", "shape_pt_lat": 15.4912, "shape_pt_lon": 73.8245, "shape_pt_sequence": 3},
                {"shape_id": "SH-R2", "shape_pt_lat": 15.4888, "shape_pt_lon": 73.8142, "shape_pt_sequence": 1},
                {"shape_id": "SH-R2", "shape_pt_lat": 15.4888, "shape_pt_lon": 73.8220, "shape_pt_sequence": 2},
                {"shape_id": "SH-R2", "shape_pt_lat": 15.4888, "shape_pt_lon": 73.8245, "shape_pt_sequence": 3},
            ],
        )
        _write_csv_into_zip(
            zf,
            "transfers.txt",
            ["from_stop_id", "to_stop_id", "transfer_type", "min_transfer_time"],
            [
                {"from_stop_id": "S-CENT", "to_stop_id": "S-BRE", "transfer_type": "2", "min_transfer_time": "180"},
                {"from_stop_id": "S-BRE", "to_stop_id": "S-CENT", "transfer_type": "2", "min_transfer_time": "180"},
            ],
        )

    # Origins & Facilities GeoJSON
    (out / "origins.geojson").write_text(_gj_points([
        {"type": "Feature", "id": "Z-FONT", "properties": {"id": "Z-FONT", "name": "Fontainhas", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8165, 15.4912]}},
        {"type": "Feature", "id": "Z-CAMP", "properties": {"id": "Z-CAMP", "name": "Campal", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8165, 15.4888]}},
        {"type": "Feature", "id": "Z-MIRA", "properties": {"id": "Z-MIRA", "name": "Miramar", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8195, 15.4888]}},
        {"type": "Feature", "id": "Z-DONA", "properties": {"id": "Z-DONA", "name": "Dona Paula", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8142, 15.4888]}},
        {"type": "Feature", "id": "Z-ALTI", "properties": {"id": "Z-ALTI", "name": "Altinho", "step_free": "no"}, "geometry": {"type": "Point", "coordinates": [73.8180, 15.4926]}},
        {"type": "Feature", "id": "Z-PATT", "properties": {"id": "Z-PATT", "name": "Patto East", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8245, 15.4912]}},
    ]), encoding="utf-8")

    (out / "facilities.geojson").write_text(_gj_points([
        {"type": "Feature", "id": "FAC-HOSP", "properties": {"id": "FAC-HOSP", "name": "GMC Medical Hub", "service_type": "hospital", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8245, 15.4912]}},
        {"type": "Feature", "id": "FAC-SCH", "properties": {"id": "FAC-SCH", "name": "Central High School", "service_type": "school", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8220, 15.4888]}},
        {"type": "Feature", "id": "FAC-MKT", "properties": {"id": "FAC-MKT", "name": "Municipal Market", "service_type": "market", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [73.8245, 15.4888]}},
    ]), encoding="utf-8")

    (out / "approved_stops.geojson").write_text(_gj_points([
        {"type": "Feature", "properties": {"stop_id": sid}, "geometry": {"type": "Point", "coordinates": [73.82, 15.49]}}
        for sid in ("S-FONT", "S-CAMP", "S-MIRA", "S-CENT", "S-GMC", "S-MKT", "S-DONA", "S-TRAP")
    ]), encoding="utf-8")

    (out / "failures.json").write_text(json.dumps({
        "failures": [
            {"id": "br-01", "name": "Close Mandovi Relief Bridge (BR-01)", "description": "Closes elevated bridge (layer 1) while keeping Riverbank Underpass (layer 0) open.", "event": {"kind": "bridge_close", "target": "BR-01", "modes": ["walk", "bus"]}},
            {"id": "r1-susp", "name": "Suspend Bridge Express (R1)", "description": "Suspends all scheduled trips on Route 101.", "event": {"kind": "route_suspend", "target": "R1"}},
            {"id": "r2-susp", "name": "Suspend South Loop (R2)", "description": "Suspends all scheduled trips on Route 202.", "event": {"kind": "route_suspend", "target": "R2"}},
            {"id": "br-02", "name": "Close Dona Paula Bridge (BR-02)", "description": "Isolates Dona Paula peninsula if unmitigated.", "event": {"kind": "bridge_close", "target": "BR-02", "modes": ["walk", "bus"]}},
            {"id": "stop-skip", "name": "Skip boarding at Bridge West", "description": "Closes boarding/alighting at S-BRW while allowing through-service.", "event": {"kind": "stop_close", "target": "S-BRW", "stop_mode": "skip_boarding"}},
        ],
        "flood_presets": [
            {
                "id": "flood-causeway",
                "name": "Miramar–School Causeway Flood",
                "polygon": [[73.8201, 15.4884], [73.8214, 15.4884], [73.8214, 15.4893], [73.8201, 15.4893], [73.8201, 15.4884]],
            }
        ],
    }, indent=2), encoding="utf-8")

    (out / "candidates.json").write_text(json.dumps({
        "candidates": [
            {"id": "SH-1", "name": "Campal → GMC Bypass Shuttle", "origin_stop_id": "S-CAMP", "hub_stop_id": "S-GMC", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Uses Outer Coastal Bypass and East Spine Rd.", "synthetic": True},
            {"id": "SH-2", "name": "Fontainhas → Central Hub Shuttle", "origin_stop_id": "S-FONT", "hub_stop_id": "S-CENT", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Reconnects north-west zones to Central School Hub & R2.", "synthetic": True},
            {"id": "SH-3", "name": "Central Hub → GMC Connector", "origin_stop_id": "S-CENT", "hub_stop_id": "S-GMC", "headway_sec": 720, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Short medical shuttle via East Spine.", "synthetic": True},
            {"id": "SH-4", "name": "Dona Paula → GMC Express", "origin_stop_id": "S-DONA", "hub_stop_id": "S-GMC", "headway_sec": 1200, "dwell_sec": 180, "turnaround_sec": 180, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Serves outer peninsula directly to hospital hub.", "synthetic": True},
            {"id": "SH-5", "name": "Canal Lane Shortcut (Unapproved)", "origin_stop_id": "S-MIRA", "hub_stop_id": "S-CENT", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "unknown", "road_suitability": "unsuitable", "approved": False, "notes": "Demonstrates explicit rejection of unsuitable/unapproved corridor.", "synthetic": True},
            {"id": "SH-6", "name": "Harbour One-Way Spur (No Return)", "origin_stop_id": "S-GMC", "hub_stop_id": "S-TRAP", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Demonstrates rejection when no legal return vehicle path exists.", "synthetic": True},
        ]
    }, indent=2), encoding="utf-8")

    (out / "demand.json").write_text(json.dumps({
        "synthetic": True,
        "note": "Illustrative synthetic demand buckets for capacity overload demonstration only.",
        "records": [
            {"origin_id": "Z-FONT", "service_type": "hospital", "departure_bucket_sec": 28800, "passengers": 12, "synthetic": True},
            {"origin_id": "Z-CAMP", "service_type": "hospital", "departure_bucket_sec": 28800, "passengers": 11, "synthetic": True},
            {"origin_id": "Z-MIRA", "service_type": "school", "departure_bucket_sec": 28800, "passengers": 16, "synthetic": True},
            {"origin_id": "Z-DONA", "service_type": "hospital", "departure_bucket_sec": 28800, "passengers": 9, "synthetic": True},
            {"origin_id": "Z-ALTI", "service_type": "market", "departure_bucket_sec": 28800, "passengers": 8, "synthetic": True},
            {"origin_id": "Z-PATT", "service_type": "market", "departure_bucket_sec": 28800, "passengers": 7, "synthetic": True},
        ],
    }, indent=2), encoding="utf-8")

    (out / "metadata.json").write_text(json.dumps({
        "name": "Panjim Vicinity • Synthetic District",
        "description": "Synthetic OSM + GTFS district demonstrating multi-failure masking, elevated bridge over open underpass, scheduled returns, step-free/night profiles, capacity limits, and shuttle optimization.",
        "is_synthetic": True,
        "source": "RouteRelief synthetic generator (backend/fixtures_builder.py)",
        "license": "Team internal synthetic fixture",
        "attribution": "Powered by ImmersiveMap · © OpenStreetMap contributors (fixture geometry is synthetic)",
        "default_service_date": "2027-01-12",
        "available_dates": ["2027-01-12", "2027-01-13", "2027-01-26"],
        "center": [73.82, 15.49],
        "defaults": {
            "departure_sec": 28800,
            "visit_duration_sec": 1800,
            "return_deadline_sec": 43200,
            "max_outbound_sec": 3600,
            "max_walk_sec": 480,
            "max_buses": 3,
            "max_drivers": 3,
            "max_bus_hours": 16.0,
            "bus_capacity": 20,
        },
        "map_assets": {
            "base_pmtiles": "/maps/base.pmtiles",
            "buildings_pmtiles": "/maps/buildings.pmtiles",
            "uses_fixture_tiles": True,
            "zoom": 15,
        },
    }, indent=2), encoding="utf-8")

    return out


def build_harbor_synthetic() -> Path:
    """Alternate dataset with completely different IDs, city, coordinates, and denominator (4x2=8)."""
    out = FIXTURES_DIR / "harbor-synthetic"
    out.mkdir(parents=True, exist_ok=True)

    nodes = [
        ("H1", 72.826, 18.922, {"name": "Dock North"}),
        ("H2", 72.826, 18.918, {"name": "Dock South"}),
        ("H3", 72.833, 18.922, {"name": "East Pier Clinic"}),
        ("H4", 72.833, 18.918, {"name": "Harbor Market"}),
    ]
    ways = [
        ("501", ["H1", "H2"], {"highway": "secondary", "name": "Quay West Rd", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("502", ["H1", "H3"], {"highway": "primary", "name": "North Dock Viaduct", "bridge": "yes", "bridge:id": "HV-01", "bridge:name": "North Dock Viaduct", "layer": "1", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("503", ["H2", "H4"], {"highway": "secondary", "name": "South Quay Causeway", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
        ("504", ["H3", "H4"], {"highway": "secondary", "name": "East Pier Spine", "lit": "yes", "step_free": "yes", "routerelief:suitability": "approved"}),
    ]
    (out / "district.osm").write_text(_build_osm_xml(nodes, ways), encoding="utf-8")

    with zipfile.ZipFile(out / "gtfs.zip", "w", zipfile.ZIP_DEFLATED) as zf:
        _write_csv_into_zip(zf, "agency.txt", ["agency_id", "agency_name", "agency_url", "agency_timezone"], [{"agency_id": "HBT", "agency_name": "Harbor Synthetic Transit", "agency_url": "http://127.0.0.1", "agency_timezone": "Asia/Kolkata"}])
        _write_csv_into_zip(zf, "stops.txt", ["stop_id", "stop_name", "stop_lon", "stop_lat", "wheelchair_boarding", "routerelief_approved"], [
            {"stop_id": "HS-1", "stop_name": "Dock North Stop", "stop_lon": 72.826, "stop_lat": 18.922, "wheelchair_boarding": "1", "routerelief_approved": "1"},
            {"stop_id": "HS-2", "stop_name": "Dock South Stop", "stop_lon": 72.826, "stop_lat": 18.918, "wheelchair_boarding": "1", "routerelief_approved": "1"},
            {"stop_id": "HS-3", "stop_name": "East Pier Clinic Stop", "stop_lon": 72.833, "stop_lat": 18.922, "wheelchair_boarding": "1", "routerelief_approved": "1"},
            {"stop_id": "HS-4", "stop_name": "Harbor Market Stop", "stop_lon": 72.833, "stop_lat": 18.918, "wheelchair_boarding": "1", "routerelief_approved": "1"},
        ])
        _write_csv_into_zip(zf, "routes.txt", ["route_id", "route_short_name", "route_long_name", "route_type", "route_color"], [
            {"route_id": "HR1", "route_short_name": "H1", "route_long_name": "Harbor Loop", "route_type": "3", "route_color": "006B61"},
        ])
        _write_csv_into_zip(zf, "calendar.txt", ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"], [
            {"service_id": "HS-DAILY", "monday": 1, "tuesday": 1, "wednesday": 1, "thursday": 1, "friday": 1, "saturday": 1, "sunday": 1, "start_date": "20270101", "end_date": "20271231"},
        ])
        trips_rows = []
        st_rows = []
        for k, dep in enumerate(range(8 * 3600, 11 * 3600 + 31 * 60, 20 * 60)):
            h, rem = divmod(dep, 3600)
            m, _ = divmod(rem, 60)
            t1 = f"HR1-O-{k}"
            t2 = f"HR1-R-{k}"
            trips_rows.extend([
                {"route_id": "HR1", "service_id": "HS-DAILY", "trip_id": t1, "direction_id": "0", "wheelchair_accessible": "1", "shape_id": ""},
                {"route_id": "HR1", "service_id": "HS-DAILY", "trip_id": t2, "direction_id": "1", "wheelchair_accessible": "1", "shape_id": ""},
            ])
            def f(sec: int) -> str:
                hh, rr = divmod(sec, 3600)
                mm, ss = divmod(rr, 60)
                return f"{hh:02d}:{mm:02d}:{ss:02d}"
            st_rows.extend([
                {"trip_id": t1, "arrival_time": f(dep), "departure_time": f(dep), "stop_id": "HS-1", "stop_sequence": 1, "pickup_type": 0, "drop_off_type": 0},
                {"trip_id": t1, "arrival_time": f(dep + 180), "departure_time": f(dep + 180), "stop_id": "HS-3", "stop_sequence": 2, "pickup_type": 0, "drop_off_type": 0},
                {"trip_id": t1, "arrival_time": f(dep + 360), "departure_time": f(dep + 360), "stop_id": "HS-4", "stop_sequence": 3, "pickup_type": 0, "drop_off_type": 0},
                {"trip_id": t2, "arrival_time": f(dep + 480), "departure_time": f(dep + 480), "stop_id": "HS-4", "stop_sequence": 1, "pickup_type": 0, "drop_off_type": 0},
                {"trip_id": t2, "arrival_time": f(dep + 660), "departure_time": f(dep + 660), "stop_id": "HS-3", "stop_sequence": 2, "pickup_type": 0, "drop_off_type": 0},
                {"trip_id": t2, "arrival_time": f(dep + 840), "departure_time": f(dep + 840), "stop_id": "HS-1", "stop_sequence": 3, "pickup_type": 0, "drop_off_type": 0},
            ])
        _write_csv_into_zip(zf, "trips.txt", ["route_id", "service_id", "trip_id", "direction_id", "wheelchair_accessible", "shape_id"], trips_rows)
        _write_csv_into_zip(zf, "stop_times.txt", ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence", "pickup_type", "drop_off_type"], st_rows)

    (out / "origins.geojson").write_text(_gj_points([
        {"type": "Feature", "id": "HZ-1", "properties": {"id": "HZ-1", "name": "Dock North", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [72.826, 18.922]}},
        {"type": "Feature", "id": "HZ-2", "properties": {"id": "HZ-2", "name": "Dock South", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [72.826, 18.918]}},
        {"type": "Feature", "id": "HZ-3", "properties": {"id": "HZ-3", "name": "East Pier", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [72.833, 18.922]}},
        {"type": "Feature", "id": "HZ-4", "properties": {"id": "HZ-4", "name": "Harbor Market Zone", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [72.833, 18.918]}},
    ]), encoding="utf-8")
    (out / "facilities.geojson").write_text(_gj_points([
        {"type": "Feature", "id": "HF-C", "properties": {"id": "HF-C", "name": "Port Clinic", "service_type": "clinic", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [72.833, 18.922]}},
        {"type": "Feature", "id": "HF-M", "properties": {"id": "HF-M", "name": "Harbor Market", "service_type": "market", "step_free": "yes"}, "geometry": {"type": "Point", "coordinates": [72.833, 18.918]}},
    ]), encoding="utf-8")
    (out / "failures.json").write_text(json.dumps({
        "failures": [
            {"id": "hv-01", "name": "Close North Dock Viaduct (HV-01)", "description": "Blocks viaduct between Dock North and East Pier.", "event": {"kind": "bridge_close", "target": "HV-01", "modes": ["walk", "bus"]}},
            {"id": "hr1-susp", "name": "Suspend Harbor Loop (HR1)", "description": "Cancels Harbor Loop transit service.", "event": {"kind": "route_suspend", "target": "HR1"}},
        ],
        "flood_presets": [],
    }, indent=2), encoding="utf-8")
    (out / "candidates.json").write_text(json.dumps({
        "candidates": [
            {"id": "HSH-1", "name": "South Quay → Market Shuttle", "origin_stop_id": "HS-2", "hub_stop_id": "HS-4", "headway_sec": 900, "dwell_sec": 120, "turnaround_sec": 120, "depot_access_sec": 0, "wheelchair_accessible": "yes", "road_suitability": "approved", "approved": True, "notes": "Alternate harbor relief shuttle.", "synthetic": True},
        ]
    }, indent=2), encoding="utf-8")
    (out / "metadata.json").write_text(json.dumps({
        "name": "Harbor District • Alternate Fixture",
        "description": "Second independent fixture with different IDs, coordinates, and 4×2=8 denominator to verify manifest-driven dataset switching.",
        "is_synthetic": True,
        "source": "RouteRelief alternate fixture (backend/fixtures_builder.py)",
        "license": "Team internal synthetic fixture",
        "attribution": "Powered by ImmersiveMap · © OpenStreetMap contributors (fixture geometry is synthetic)",
        "default_service_date": "2027-01-12",
        "available_dates": ["2027-01-12"],
        "center": [72.8295, 18.920],
        "map_assets": {
            "base_pmtiles": None,
            "buildings_pmtiles": None,
            "uses_fixture_tiles": False,
            "zoom": 15,
        },
    }, indent=2), encoding="utf-8")
    return out


def build_all() -> None:
    for did, fn in (("panjim-synthetic", build_panjim_synthetic), ("harbor-synthetic", build_harbor_synthetic)):
        raw_dir = fn()
        ds = ingest_raw_dataset(raw_dir, DERIVED_DIR / did, did)
        print(f"Built {did}: {ds.manifest['counts']} | eligible={len(ds.eligible_pairs)} | gaps={len(ds.manifest['data_gaps'])} | errors={len(ds.manifest['errors'])}")


if __name__ == "__main__":
    build_all()
