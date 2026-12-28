import React from 'react';
import {
  DIVERSION_ROUTE_COLORS,
  type EvacuationPlan,
  type HeatmapMode,
  type RedistributionMetrics,
} from '../simulation/diversion/types';

interface Props {
  redistributionMetrics: RedistributionMetrics | null;
  liveStats: {
    activeVehicles: number;
    vehiclesRerouted: number;
    noRouteCount: number;
    avgSpeedKmh: number;
    roadsOverCapacity: number;
  };
  emergencyMedianEtaS: number | null;
  evacuation: EvacuationPlan | null;
  heatmapMode: HeatmapMode;
  onChangeHeatmapMode: (mode: HeatmapMode) => void;
  onRunCorridorDiversion: () => void;
  onSimulateCongestion: () => void;
  onApproveEvacuation?: () => void;
  busy?: boolean;
}

const LEGEND_ITEMS: { label: string; color: string; dashed?: boolean }[] = [
  { label: 'Operational', color: DIVERSION_ROUTE_COLORS.operational },
  { label: 'Blocked / Affected', color: DIVERSION_ROUTE_COLORS.blocked, dashed: true },
  { label: 'Congested', color: DIVERSION_ROUTE_COLORS.congested },
  { label: 'Recommended Alt', color: DIVERSION_ROUTE_COLORS.recommended },
  { label: 'Secondary Alt', color: DIVERSION_ROUTE_COLORS.secondary },
  { label: 'Evacuation', color: DIVERSION_ROUTE_COLORS.evacuation },
  { label: 'Emergency Corridor', color: DIVERSION_ROUTE_COLORS.emergency },
];

export const AnalyticsPanel: React.FC<Props> = ({
  redistributionMetrics,
  liveStats,
  emergencyMedianEtaS,
  evacuation,
  heatmapMode,
  onChangeHeatmapMode,
  onRunCorridorDiversion,
  onSimulateCongestion,
  onApproveEvacuation,
  busy,
}) => {
  const m = redistributionMetrics;
  const evacPct = evacuation && evacuation.total_occupants > 0
    ? Math.round((evacuation.people_evacuated / evacuation.total_occupants) * 100)
    : 0;

  return (
    <div className="stack-xs">
      <div className="tag-synth">Live Simulated Analytics · No hardcoded improvements</div>

      {/* Quick Diversion & Congestion Controls */}
      <div className="hud-subcard">
        <div className="row-between">
          <strong>Traffic Diversion Engine</strong>
        </div>
        <div className="btn-row" style={{ marginTop: 6 }}>
          <button
            className="hud-btn-amber"
            style={{ flex: 1, fontSize: 10.5 }}
            disabled={busy}
            onClick={onSimulateCongestion}
          >
            Simulate Congestion
          </button>
          <button
            className="hud-btn active-cyan"
            style={{ flex: 1, fontSize: 10.5 }}
            disabled={busy}
            onClick={onRunCorridorDiversion}
          >
            Redistribute Traffic
          </button>
        </div>

        {/* Before / After Traffic Heatmap Toggle */}
        <div style={{ marginTop: 8 }}>
          <span className="hud-mini-label">Traffic Heatmap</span>
          <div className="hud-tabs" style={{ marginTop: 3, marginBottom: 0 }}>
            {([['off', 'Off'], ['before', 'Before'], ['after', 'After'], ['live', 'Live']] as const).map(([id, label]) => (
              <button
                key={id}
                className={`hud-tab ${heatmapMode === id ? 'active' : ''}`}
                style={{ fontSize: 10, padding: '3px 4px' }}
                onClick={() => onChangeHeatmapMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dynamically calculated metrics */}
      <div className="hud-subcard">
        <strong>Traffic & Recovery Metrics</strong>
        <div className="an-kpi-grid">
          <div className="an-kpi">
            <span>Vehicles rerouted</span>
            <b>{m ? Math.max(m.vehicles_rerouted, liveStats.vehiclesRerouted) : liveStats.vehiclesRerouted}</b>
          </div>
          <div className="an-kpi">
            <span>Avg speed</span>
            <b>{liveStats.avgSpeedKmh} km/h</b>
          </div>
          <div className="an-kpi">
            <span>Congestion before</span>
            <b>{m ? `${m.congestion_before_vc.toFixed(2)} v/c` : '—'}</b>
          </div>
          <div className="an-kpi">
            <span>Congestion after</span>
            <b className="txt-green">{m ? `${m.congestion_after_vc.toFixed(2)} v/c` : '—'}</b>
          </div>
          <div className="an-kpi">
            <span>Time saved</span>
            <b className="txt-green">{m ? `${m.avg_time_saved_s.toFixed(0)} s/veh` : '—'}</b>
          </div>
          <div className="an-kpi">
            <span>Alt routes avail.</span>
            <b>{m ? m.alternative_routes_available : '—'}</b>
          </div>
          <div className="an-kpi">
            <span>Roads &gt; capacity</span>
            <b className={((m?.roads_above_capacity_after ?? liveStats.roadsOverCapacity) > 0) ? 'txt-red' : ''}>
              {m ? `${m.roads_above_capacity_before} → ${m.roads_above_capacity_after}` : liveStats.roadsOverCapacity}
            </b>
          </div>
          <div className="an-kpi">
            <span>Emergency ETA</span>
            <b>{emergencyMedianEtaS != null ? `${Math.round(emergencyMedianEtaS)} s` : '—'}</b>
          </div>
        </div>
        {liveStats.noRouteCount > 0 && (
          <p className="txt-red" style={{ fontSize: 10.5, margin: '6px 0 0' }}>
            NO ROUTE AVAILABLE: {liveStats.noRouteCount} vehicle(s) holding safely.
          </p>
        )}
      </div>

      {/* Evacuation Summary Card */}
      {evacuation && (
        <div className="hud-subcard" style={{ borderLeft: `3px solid ${DIVERSION_ROUTE_COLORS.evacuation}` }}>
          <div className="row-between">
            <strong>Evacuation: {evacuation.facility_name}</strong>
            <span className={`er-badge ${evacuation.isolated ? 'bad' : evacuation.approved ? 'ok' : 'st-departing'}`}>
              {evacuation.isolated ? 'NO ROUTE' : evacuation.approved ? 'APPROVED' : 'PENDING'}
            </span>
          </div>
          <div className="micro-stats" style={{ marginTop: 4 }}>
            <span>Occupants: <b>{evacuation.total_occupants}</b></span>
            <span>Evacuated: <b>{evacuation.people_evacuated} ({evacPct}%)</b></span>
            <span>Awaiting: <b>{evacuation.people_awaiting}</b></span>
            <span>No route: <b className={evacuation.occupants_without_route > 0 ? 'txt-red' : ''}>{evacuation.occupants_without_route}</b></span>
            <span>Cap left: <b>{evacuation.remaining_total_capacity}</b></span>
            <span>Est. done: <b>{Math.round(evacuation.estimated_completion_sec / 60)} min</b></span>
          </div>
          {evacuation.emergency_conflicts_total > 0 && (
            <p className="txt-amber" style={{ fontSize: 10, margin: '4px 0 0' }}>
              {evacuation.emergency_conflicts_total} edge overlap(s) with emergency corridors flagged for coordination.
            </p>
          )}
          <div className="evac-bar"><div className="evac-bar-fill" style={{ width: `${evacPct}%` }} /></div>
          {!evacuation.approved && !evacuation.isolated && onApproveEvacuation && (
            <button className="hud-btn-amber full" style={{ marginTop: 6 }} onClick={onApproveEvacuation}>
              Approve Simulated Evacuation
            </button>
          )}
        </div>
      )}

      {/* 7-Color Route Legend */}
      <div className="hud-subcard">
        <strong>Route Colour Legend</strong>
        <div className="route-legend-grid">
          {LEGEND_ITEMS.map((it) => (
            <div key={it.label} className="route-legend-row">
              <span
                className={`route-swatch ${it.dashed ? 'dashed' : ''}`}
                style={{ borderColor: it.color, background: it.dashed ? 'transparent' : it.color }}
              />
              <span>{it.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
