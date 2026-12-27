"""Immutable report exports in PDF (ReportLab), CSV, and GeoJSON formats (M5)."""
from __future__ import annotations

import csv
import io
import json
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from backend.dataset import Dataset, format_sec_hhmm


def build_snapshot_geojson(dataset: Dataset, snapshot: dict[str, Any], response_plan: dict[str, Any] | None = None) -> dict[str, Any]:
    """Export one frozen snapshot as a GeoJSON FeatureCollection with exact IDs and statuses."""
    mask_sum = snapshot.get("mask_summary", {})
    closed_walk = set(mask_sum.get("closed_walk_segment_ids", []))
    closed_bus = set(mask_sum.get("closed_bus_segment_ids", []))
    underpasses = set(mask_sum.get("kept_open_underpasses", []))
    features: list[dict[str, Any]] = []

    for seg in dataset.segments:
        sid = seg["id"]
        if sid in closed_walk or sid in closed_bus:
            status = "closed"
        elif sid in underpasses:
            status = "open_underpass"
        else:
            status = "open"
        features.append({
            "type": "Feature",
            "id": sid,
            "properties": {
                "snapshot_id": snapshot["snapshot_id"],
                "feature_kind": "bridge" if seg.get("bridge_id") else "segment",
                "id": sid,
                "physical_id": seg.get("physical_id", sid),
                "name": seg.get("name", sid),
                "kind": seg.get("kind", "road"),
                "status": status,
                "layer": seg.get("layer", 0),
                "bridge_id": seg.get("bridge_id"),
                "walk_allowed": seg.get("walk_allowed", True),
                "bus_allowed": seg.get("bus_allowed", False),
                "oneway": seg.get("oneway", False),
                "lit": seg.get("lit", "unknown"),
                "step_free": seg.get("step_free", "unknown"),
                "length_m": round(seg.get("length_m", 0.0), 1),
            },
            "geometry": {"type": "LineString", "coordinates": seg["coords"]},
        })

    for fp in mask_sum.get("flood_polygons", []):
        features.append({
            "type": "Feature",
            "properties": {
                "snapshot_id": snapshot["snapshot_id"],
                "feature_kind": "flood",
                "label": fp.get("label", "Flood polygon"),
                "assumed_closure": fp.get("assumed_closure", True),
                "severity_buffer_m": fp.get("severity_buffer_m", 0),
            },
            "geometry": {"type": "Polygon", "coordinates": [fp["polygon"]]},
        })

    for corridor in snapshot.get("active_shuttles", []):
        if corridor.get("outbound_coords"):
            features.append({
                "type": "Feature",
                "id": f"SH-{corridor['id']}-out",
                "properties": {
                    "snapshot_id": snapshot["snapshot_id"],
                    "feature_kind": "shuttle",
                    "direction": "outbound",
                    "id": corridor["id"],
                    "name": corridor["name"],
                    "status": snapshot.get("phase", "recovered"),
                    "vehicles_needed": corridor.get("vehicles_needed", 0),
                    "bus_hours": corridor.get("bus_hours", 0),
                },
                "geometry": {"type": "LineString", "coordinates": corridor["outbound_coords"]},
            })

    for orig in dataset.origins:
        features.append({
            "type": "Feature",
            "id": orig["id"],
            "properties": {
                "snapshot_id": snapshot["snapshot_id"],
                "feature_kind": "origin",
                "id": orig["id"],
                "name": orig["name"],
            },
            "geometry": {"type": "Point", "coordinates": [orig["lon"], orig["lat"]]},
        })

    for fac in dataset.facilities:
        features.append({
            "type": "Feature",
            "id": fac["id"],
            "properties": {
                "snapshot_id": snapshot["snapshot_id"],
                "feature_kind": "facility",
                "id": fac["id"],
                "name": fac["name"],
                "service_type": fac["service_type"],
            },
            "geometry": {"type": "Point", "coordinates": [fac["lon"], fac["lat"]]},
        })

    if response_plan:
        for m in response_plan.get("missions", []):
            if m.get("route_geometry"):
                features.append({
                    "type": "Feature",
                    "id": m["mission_id"],
                    "properties": {
                        "snapshot_id": snapshot["snapshot_id"],
                        "feature_kind": "response_route",
                        "vehicle_id": m["vehicle_id"],
                        "vehicle_type": m["vehicle_type"],
                        "status": m["status"],
                        "eta_sim_s": m.get("eta_sim_s"),
                        "duration_s": m.get("duration_s"),
                        "simulated": True,
                    },
                    "geometry": m["route_geometry"],
                })

    return {
        "type": "FeatureCollection",
        "snapshot_id": snapshot["snapshot_id"],
        "dataset_id": dataset.dataset_id,
        "phase": snapshot.get("phase"),
        "revision": snapshot.get("revision"),
        "attribution": dataset.manifest.get("attribution", ""),
        "features": features,
    }


def build_report_csv(dataset: Dataset, snapshot: dict[str, Any], response_plan: dict[str, Any] | None = None) -> str:
    """Export per-pair journey outcomes with exact snapshot ID and units."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "snapshot_id",
        "dataset_id",
        "revision",
        "phase",
        "origin_id",
        "origin_name",
        "service_type",
        "facility_id",
        "facility_name",
        "outward_ok",
        "complete_ok",
        "within_threshold",
        "outbound_min",
        "return_min",
        "total_travel_min",
        "unlit_walk_m",
        "unknown_step_free",
        "failure_reason",
    ])
    for j in snapshot.get("journeys", []):
        writer.writerow([
            snapshot["snapshot_id"],
            dataset.dataset_id,
            snapshot.get("revision"),
            snapshot.get("phase"),
            j["origin_id"],
            j.get("origin_name", j["origin_id"]),
            j["service_type"],
            j.get("facility_id") or "",
            j.get("facility_name") or "",
            j["outward_ok"],
            j["complete_ok"],
            j["within_threshold"],
            round(j["outbound_sec"] / 60.0, 2) if j.get("outbound_sec") is not None else "UNREACHABLE",
            round(j["return_sec"] / 60.0, 2) if j.get("return_sec") is not None else "UNREACHABLE",
            round(j["total_travel_sec"] / 60.0, 2) if j.get("total_travel_sec") is not None else "UNREACHABLE",
            j.get("unlit_walk_m", 0.0),
            j.get("unknown_step_free", False),
            j.get("failure_reason", ""),
        ])
    return buf.getvalue()


def build_report_pdf(
    dataset: Dataset,
    snapshot: dict[str, Any],
    plan: dict[str, Any] | None = None,
    response_plan: dict[str, Any] | None = None,
) -> bytes:
    """Render an immutable transport authority recovery report PDF using ReportLab."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"RouteRelief Report {snapshot['snapshot_id']}",
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "RRTitle",
        parent=styles["Heading1"],
        fontSize=19,
        textColor=colors.HexColor("#183338"),
        spaceAfter=4,
    )
    h2 = ParagraphStyle(
        "RRH2",
        parent=styles["Heading2"],
        fontSize=12,
        textColor=colors.HexColor("#006B61"),
        spaceBefore=10,
        spaceAfter=4,
    )
    body = ParagraphStyle("RRBody", parent=styles["Normal"], fontSize=9, leading=12, textColor=colors.HexColor("#223438"))
    small = ParagraphStyle("RRSmall", parent=styles["Normal"], fontSize=7.5, leading=10, textColor=colors.HexColor("#526567"))

    metrics = snapshot.get("metrics", {})
    comp = metrics.get("comparison", {})
    story: list[Any] = []

    story.append(Paragraph("RouteRelief · Recovery Decision Report", title_style))
    approval_status = "UNAPPROVED / PREVIEW"
    if snapshot.get("phase") == "recovered" and snapshot.get("decision"):
        dec = snapshot["decision"]
        approval_status = f"APPROVED by {dec.get('operator')} ({dec.get('decision_id')})"
    elif plan and plan.get("status"):
        approval_status = f"PLAN STATUS: {plan['status'].upper()}"

    story.append(Paragraph(
        f"<b>Snapshot ID:</b> {snapshot['snapshot_id']} &nbsp;|&nbsp; "
        f"<b>Dataset:</b> {dataset.manifest['name']} ({dataset.dataset_id}) &nbsp;|&nbsp; "
        f"<b>Revision:</b> {snapshot.get('revision')} &nbsp;|&nbsp; "
        f"<b>Phase:</b> {snapshot.get('phase', '').upper()}<br/>"
        f"<b>Service Date:</b> {snapshot.get('service_date', dataset.manifest['service_date'])} &nbsp;|&nbsp; "
        f"<b>Window:</b> {format_sec_hhmm(snapshot.get('departure_sec'))} – {format_sec_hhmm(snapshot.get('return_deadline_sec'))} "
        f"(visit {int(snapshot.get('visit_duration_sec', 0)) // 60} min) &nbsp;|&nbsp; "
        f"<b>Profile:</b> {snapshot.get('profile', 'standard')}<br/>"
        f"<b>Approval Status:</b> {approval_status}",
        body,
    ))
    story.append(Spacer(1, 6))

    # Summary KPI table
    story.append(Paragraph("1. Access & Connectivity Summary", h2))
    kpi_rows = [
        ["Metric", "Value", "Metric", "Value"],
        [
            "Eligible pairs (frozen)", str(metrics.get("eligible_pairs", 0)),
            "Complete out+return", f"{metrics.get('complete_served', 0)}/{metrics.get('eligible_pairs', 0)} ({metrics.get('complete_pct', 0)}%)",
        ],
        [
            "Outward reachable", f"{metrics.get('outward_served', 0)}/{metrics.get('eligible_pairs', 0)} ({metrics.get('outward_pct', 0)}%)",
            "Partial (outward only)", str(metrics.get("partial_only", 0)),
        ],
        [
            "Isolated zones", str(metrics.get("isolated_zone_count", 0)),
            "Unreachable pairs", str(metrics.get("unreachable_count", 0)),
        ],
        [
            "Avg outbound (reachable)", f"{metrics['avg_outbound_min']} min (n={metrics.get('sample_size_outbound', 0)})" if metrics.get("avg_outbound_min") is not None else "N/A",
            "Avg roundtrip (complete)", f"{metrics['avg_roundtrip_travel_min']} min (n={metrics.get('sample_size_complete', 0)})" if metrics.get("avg_roundtrip_travel_min") is not None else "N/A",
        ],
        [
            "Gain vs disrupted (pp)", f"{comp['gain_pp_vs_disrupted']:+.1f} pp" if comp.get("gain_pp_vs_disrupted") is not None else "N/A",
            "Loss restored (%)", f"{comp['loss_restored_pct']}%" if comp.get("loss_restored_pct") is not None else "N/A",
        ],
        [
            "Resource efficiency", str(comp.get("resource_efficiency", "N/A")),
            "Unlit walk total", f"{metrics.get('unlit_walk_m_total', 0)} m",
        ],
    ]
    kpi_tbl = Table(kpi_rows, colWidths=[45 * mm, 44 * mm, 45 * mm, 44 * mm])
    kpi_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#006B61")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5D2")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F6F5EF")]),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("PADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(kpi_tbl)

    # Active events
    events_applied = snapshot.get("mask_summary", {}).get("events_applied", [])
    story.append(Paragraph("2. Active Disruption Events", h2))
    if not events_applied:
        story.append(Paragraph("None (baseline network).", body))
    else:
        ev_rows = [["Kind", "Target", "Description", "Modes", "Assumed Closure"]]
        for ev in events_applied:
            ev_rows.append([
                ev.get("kind", ""),
                str(ev.get("target") or "polygon"),
                str(ev.get("label", ""))[:48],
                ",".join(ev.get("modes", [])),
                "Yes" if ev.get("assumed_closure") else "No",
            ])
        ev_tbl = Table(ev_rows, colWidths=[28 * mm, 24 * mm, 76 * mm, 24 * mm, 26 * mm])
        ev_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#BD3522")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 7.5),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#E0D2CF")),
            ("PADDING", (0, 0), (-1, -1), 3.5),
        ]))
        story.append(ev_tbl)

    # Active shuttles / recovery options
    shuttles = snapshot.get("active_shuttles", [])
    story.append(Paragraph("3. Recovery Shuttle Services", h2))
    if not shuttles:
        story.append(Paragraph("No temporary shuttle services active in this snapshot.", body))
    else:
        sh_rows = [["ID", "Corridor", "Buses", "Drivers", "Bus-hrs", "Cycle (min)", "Headway (min)"]]
        for s in shuttles:
            sh_rows.append([
                s.get("id", ""),
                s.get("name", "")[:40],
                str(s.get("vehicles_needed", 0)),
                str(s.get("drivers_needed", 0)),
                str(s.get("bus_hours", 0)),
                f"{s.get('cycle_sec', 0)/60.0:.1f}",
                f"{s.get('headway_sec', 0)/60.0:.0f}",
            ])
        sh_tbl = Table(sh_rows, colWidths=[18 * mm, 64 * mm, 16 * mm, 18 * mm, 18 * mm, 22 * mm, 22 * mm])
        sh_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#144DBB")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 7.5),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CFD7E6")),
            ("PADDING", (0, 0), (-1, -1), 3.5),
        ]))
        story.append(sh_tbl)

    # Per-pair outcomes
    story.append(Paragraph("4. Per-Origin Essential Service Outcomes", h2))
    j_rows = [["Origin", "Service", "Facility", "Out (min)", "Ret (min)", "Status / Reason"]]
    for j in snapshot.get("journeys", []):
        out_m = f"{j['outbound_sec']/60.0:.1f}" if j.get("outbound_sec") is not None else "×"
        ret_m = f"{j['return_sec']/60.0:.1f}" if j.get("return_sec") is not None else "×"
        status = "Complete" if j["complete_ok"] else ("Partial (no return)" if j["outward_ok"] else j.get("failure_reason", "unreachable"))
        j_rows.append([
            j.get("origin_name", j["origin_id"])[:24],
            j["service_type"],
            (j.get("facility_name") or "—")[:26],
            out_m,
            ret_m,
            status,
        ])
    j_tbl = Table(j_rows, colWidths=[38 * mm, 20 * mm, 42 * mm, 18 * mm, 18 * mm, 42 * mm])
    j_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#183338")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.2),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#CBD5D2")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F8F5")]),
        ("PADDING", (0, 0), (-1, -1), 3),
    ]))
    story.append(j_tbl)

    # Optional Emergency Response Accessibility section (distinct from PT accessibility)
    if response_plan and response_plan.get("metrics"):
        rm = response_plan["metrics"]
        story.append(Paragraph("5. Emergency Response Accessibility (Simulated Exercise)", h2))
        story.append(Paragraph(
            f"<b>Reachable incidents:</b> {rm.get('reachable_incidents', 0)}/{rm.get('total_incidents', 0)} &nbsp;|&nbsp; "
            f"<b>Median response ETA:</b> {rm.get('median_response_time_s')} s &nbsp;|&nbsp; "
            f"<b>Unfilled slots:</b> {rm.get('unfilled_slots', 0)} &nbsp;|&nbsp; "
            f"<b>Replanned/delayed:</b> {rm.get('delayed_or_replanned', 0)} &nbsp;|&nbsp; "
            f"<b>Awaiting access:</b> {rm.get('awaiting_access_count', 0)}",
            body,
        ))
        story.append(Paragraph(
            "Kept separate from public transport accessibility. Vehicle inventories, speeds, and staging points are synthetic; no real dispatch occurred.",
            small,
        ))

    # Assumptions, gaps, attribution
    story.append(Paragraph("6. Assumptions, Data Gaps & Attribution", h2))
    gap_lines = list(dataset.manifest.get("assumptions", [])) + list(dataset.manifest.get("data_gaps", []))
    if dataset.manifest.get("is_synthetic"):
        gap_lines.insert(0, "SYNTHETIC DATASET: No real passenger counts, traffic feeds, or organizer GIS snapshot were supplied.")
    for line in gap_lines[:10]:
        story.append(Paragraph(f"• {line}", small))
    story.append(Spacer(1, 4))
    story.append(Paragraph(
        f"Attribution: {dataset.manifest.get('attribution', '')} · License: {dataset.manifest.get('license', '')}. "
        "No live dispatch or real-time telemetry is performed. Authority sign-off is simulated locally.",
        small,
    ))

    doc.build(story)
    return buf.getvalue()
