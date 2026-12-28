import React, { useMemo, useState } from 'react';
import {
  VEHICLE_META,
  type CivilianVehicleSummary,
  type ResponseOverlays,
  type ResponsePlanData,
  type ResponseVehicleType,
} from '../simulation/response/types';
import { formatSecHHMM } from '../utils';

interface Props {
  responsePlan: ResponsePlanData | null;
  autoResponse: boolean;
  onToggleAutoResponse: (next: boolean) => void;
  overlays: ResponseOverlays;
  onChangeOverlays: (next: ResponseOverlays) => void;
  followVehicleId: string | null;
  onFollowVehicle: (vid: string | null) => void;
  onFocusMission: (missionId: string) => void;
  onPlanNow: () => void;
  onUpdateFleet: (counts: Record<string, number>) => void;
  onStartMission: (missionId: string) => void;
  onReleaseMission: (missionId: string) => void;
  clockSec: number;
  strictClearance: boolean;
  onToggleStrictClearance: (v: boolean) => void;
  trafficYield: boolean;
  onToggleTrafficYield: (v: boolean) => void;
  busy: boolean;
  civilianVehicles?: CivilianVehicleSummary[];
  liveDelays?: Record<string, number>;
}

const FLEET_TYPES: ResponseVehicleType[] = [
  'ambulance',
  'fire_engine',
  'police',
  'rescue',
  'clearance_truck',
  'evac_bus',
];

export const EmergencyResponsePanel: React.FC<Props> = ({
  responsePlan,
  autoResponse,
  onToggleAutoResponse,
  overlays,
  onChangeOverlays,
  followVehicleId,
  onFollowVehicle,
  onFocusMission,
  onPlanNow,
  onUpdateFleet,
  onStartMission,
  onReleaseMission,
  clockSec,
  strictClearance,
  onToggleStrictClearance,
  trafficYield,
  onToggleTrafficYield,
  busy,
  civilianVehicles = [],
  liveDelays = {},
}) => {
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [incidentFilter, setIncidentFilter] = useState<string>('all');
  const [showFleetEdit, setShowFleetEdit] = useState(false);
  const [showCivilian, setShowCivilian] = useState(true);

  const fleetCounts = useMemo(() => {
    const counts: Record<string, number> = {
      ambulance: 2,
      fire_engine: 1,
      police: 1,
      rescue: 1,
      clearance_truck: 1,
      evac_bus: 1,
    };
    if (responsePlan?.fleet?.length) {
      FLEET_TYPES.forEach((t) => (counts[t] = 0));
      for (const v of responsePlan.fleet) {
        counts[v.type] = (counts[v.type] || 0) + 1;
      }
    }
    return counts;
  }, [responsePlan?.fleet]);

  const missions = useMemo(() => {
    const list = responsePlan?.missions || [];
    return list.filter((m) => {
      if (typeFilter !== 'all' && m.vehicle_type !== typeFilter) return false;
      if (incidentFilter !== 'all' && m.incident_id !== incidentFilter) return false;
      return true;
    });
  }, [responsePlan?.missions, typeFilter, incidentFilter]);

  const activeMissionVehicleIds = useMemo(
    () => new Set((responsePlan?.missions || []).filter((m) => m.status !== 'cleared').map((m) => m.vehicle_id)),
    [responsePlan?.missions],
  );

  const parkedFleet = useMemo(
    () => (responsePlan?.fleet || []).filter((v) => !activeMissionVehicleIds.has(v.vehicle_id)),
    [responsePlan?.fleet, activeMissionVehicleIds],
  );

  const metrics = responsePlan?.metrics;

  const liveStatus = (m: NonNullable<ResponsePlanData['missions']>[number]): string => {
    if (m.status === 'cleared' || m.status === 'awaiting_access' || m.status === 'assigned') return m.status;
    const delay = liveDelays[m.vehicle_id] || 0;
    if (clockSec < m.depart_sim_s) return 'departing';
    if (clockSec >= m.eta_sim_s + delay) return 'arrived';
    return 'en_route';
  };

  // Pick one representative of each civilian GLB type first so sedan/suv/taxi/van are easy to test
  const featuredCivilians = useMemo(() => {
    const byType = new Map<string, CivilianVehicleSummary>();
    for (const c of civilianVehicles) {
      if (!byType.has(c.modelKey)) byType.set(c.modelKey, c);
    }
    const primary = Array.from(byType.values());
    const rest = civilianVehicles.filter((c) => !primary.includes(c)).slice(0, 4);
    return [...primary, ...rest];
  }, [civilianVehicles]);

  return (
    <div className="stack-xs">
      <div className="tag-synth">Simulated Exercise · No real dispatch or certified safe routes</div>

      {/* Controls & Toggles */}
      <div className="hud-subcard">
        <div className="row-between">
          <strong>Dispatch Controls</strong>
          <button
            className="hud-btn-amber"
            style={{ padding: '4px 9px', fontSize: 11 }}
            disabled={busy}
            onClick={onPlanNow}
          >
            {responsePlan?.missions?.length ? 'Replan Response' : 'Plan Response'}
          </button>
        </div>

        <div className="er-toggle-grid">
          <label className="check-inline">
            <input type="checkbox" checked={autoResponse} onChange={(e) => onToggleAutoResponse(e.target.checked)} />
            <span>Auto-dispatch on disaster</span>
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={overlays.showRoutes}
              onChange={(e) => onChangeOverlays({ ...overlays, showRoutes: e.target.checked })}
            />
            <span>Route overlays</span>
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={overlays.showStaging}
              onChange={(e) => onChangeOverlays({ ...overlays, showStaging: e.target.checked })}
            />
            <span>Staging points</span>
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={overlays.showStations}
              onChange={(e) => onChangeOverlays({ ...overlays, showStations: e.target.checked })}
            />
            <span>Stations</span>
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={overlays.reduceEffects}
              onChange={(e) => onChangeOverlays({ ...overlays, reduceEffects: e.target.checked })}
            />
            <span>Reduce strobe/motion</span>
          </label>
          <label className="check-inline">
            <input type="checkbox" checked={trafficYield} onChange={(e) => onToggleTrafficYield(e.target.checked)} />
            <span>Synthetic traffic yield</span>
          </label>
          <label className="check-inline">
            <input type="checkbox" checked={strictClearance} onChange={(e) => onToggleStrictClearance(e.target.checked)} />
            <span>Strict width clearance</span>
          </label>
        </div>

        <button
          className="btn-reset-link"
          style={{ marginTop: 4 }}
          onClick={() => setShowFleetEdit((v) => !v)}
        >
          {showFleetEdit ? 'Hide fleet editor' : `Edit synthetic fleet (${responsePlan?.fleet?.length ?? 7} units)`}
        </button>

        {showFleetEdit && (
          <div className="er-fleet-grid">
            {FLEET_TYPES.map((vt) => (
              <div key={vt} className="er-fleet-row">
                <span style={{ color: VEHICLE_META[vt].color }}>
                  {VEHICLE_META[vt].short}
                </span>
                <div className="er-stepper">
                  <button
                    disabled={busy || (fleetCounts[vt] || 0) <= 0}
                    onClick={() => onUpdateFleet({ ...fleetCounts, [vt]: Math.max(0, (fleetCounts[vt] || 0) - 1) })}
                  >
                    −
                  </button>
                  <b>{fleetCounts[vt] || 0}</b>
                  <button
                    disabled={busy || (fleetCounts[vt] || 0) >= 6}
                    onClick={() => onUpdateFleet({ ...fleetCounts, [vt]: Math.min(6, (fleetCounts[vt] || 0) + 1) })}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Response-Access Metrics */}
      {metrics && (
        <div className="hud-subcard">
          <strong>Response Access Metrics</strong>
          <div className="micro-stats" style={{ marginTop: 4 }}>
            <span>Reachable: <b>{metrics.reachable_incidents}/{metrics.total_incidents}</b></span>
            <span>Median ETA: <b>{metrics.median_response_time_s != null ? `${Math.round(metrics.median_response_time_s)}s` : 'N/A'}</b></span>
            <span>Unfilled: <b className={metrics.unfilled_slots > 0 ? 'txt-red' : ''}>{metrics.unfilled_slots}</b></span>
            <span>Replanned: <b>{metrics.delayed_or_replanned}</b></span>
          </div>
        </div>
      )}

      {/* Incidents */}
      {(responsePlan?.incidents?.length ?? 0) > 0 && (
        <div className="stack-xs">
          <span className="hud-mini-label">Active Incidents ({responsePlan!.incidents.length})</span>
          {responsePlan!.incidents.map((inc) => {
            const incMissions = (responsePlan?.missions || []).filter((m) => m.incident_id === inc.incident_id);
            const arrived = incMissions.filter((m) => liveStatus(m) === 'arrived').length;
            const reqTotal = Object.values(inc.required_vehicle_counts).reduce((s, n) => s + n, 0);
            const unfilled = (responsePlan?.unassigned_requirements || []).filter((u) => u.incident_id === inc.incident_id);
            return (
              <div key={inc.incident_id} className="er-incident-card">
                <div className="row-between">
                  <strong style={{ fontSize: 11.5 }}>{inc.title}</strong>
                  <span className={`er-badge ${inc.reachable ? 'ok' : 'bad'}`}>
                    {inc.reachable ? 'REACHABLE' : 'ISOLATED'}
                  </span>
                </div>
                <div className="micro-stats">
                  <span>Req: <b>{reqTotal}</b></span>
                  <span>Assigned: <b>{incMissions.length}</b></span>
                  <span>Arrived: <b>{arrived}</b></span>
                  <span>Stages: <b>{inc.staging_points.length}</b></span>
                </div>
                {unfilled.length > 0 && (
                  <p className="txt-red" style={{ fontSize: 10.5, margin: '3px 0 0' }}>
                    Unfilled ({unfilled.length}): {unfilled.map((u) => `${VEHICLE_META[u.vehicle_type]?.short || u.vehicle_type}`).join(', ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Filters */}
      {(responsePlan?.missions?.length ?? 0) > 0 && (
        <div className="grid-2">
          <select className="hud-input" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="all">All vehicle types</option>
            {FLEET_TYPES.map((vt) => (
              <option key={vt} value={vt}>{VEHICLE_META[vt].label}</option>
            ))}
          </select>
          <select className="hud-input" value={incidentFilter} onChange={(e) => setIncidentFilter(e.target.value)}>
            <option value="all">All incidents</option>
            {(responsePlan?.incidents || []).map((inc) => (
              <option key={inc.incident_id} value={inc.incident_id}>{inc.title}</option>
            ))}
          </select>
        </div>
      )}

      {/* Active Mission Cards */}
      {!missions.length ? (
        <p className="hud-hint">
          {responsePlan?.incidents?.length
            ? 'No missions match the selected filter.'
            : 'Trigger a flood, bridge closure, or earthquake to automatically dispatch ambulances from hospitals and fire engines from fire stations.'}
        </p>
      ) : (
        <div className="stack-xs">
          <span className="hud-mini-label">Active Missions ({missions.length})</span>
          {missions.map((m) => {
            const meta = VEHICLE_META[m.vehicle_type] || VEHICLE_META.police;
            const st = liveStatus(m);
            const isFollow = followVehicleId === m.vehicle_id;
            const delayS = Math.round(liveDelays[m.vehicle_id] || 0);
            const effEta = m.eta_sim_s + delayS;
            const remSec = Math.max(0, Math.round(effEta - clockSec));
            const canReleaseUnit = m.status !== 'cleared' && !busy;
            return (
              <div
                key={m.mission_id}
                className={`er-mission-card ${isFollow ? 'selected' : ''}`}
                style={{ borderLeftColor: m.route_color || meta.color }}
                onClick={() => onFocusMission(m.mission_id)}
              >
                <div className="row-between">
                  <strong style={{ color: m.route_color || meta.color, fontSize: 11.5 }}>
                    {meta.icon} {m.callsign} · {meta.label}
                  </strong>
                  <span className={`er-badge st-${st}`}>{st.replace('_', ' ').toUpperCase()}</span>
                </div>
                <p className="hud-hint" style={{ margin: '2px 0' }}>
                  {m.origin_station_name} → {m.destination_staging_label}
                </p>
                <div className="micro-stats">
                  <span>Dist: <b>{(m.total_length_m / 1000).toFixed(2)}km</b></span>
                  <span>ETA: <b>{formatSecHHMM(effEta)}</b>{delayS > 2 ? <em className="txt-amber"> (+{delayS}s)</em> : null}</span>
                  <span>{st === 'arrived' ? 'On scene' : `T-${remSec}s`}</span>
                  {m.replan_count > 0 && <span className="txt-amber">R{m.replan_count}</span>}
                </div>
                {m.review_flags.length > 0 && (
                  <p style={{ fontSize: 9.5, color: '#92400e', margin: '2px 0 0' }}>
                    Review: {m.review_flags[0]}
                  </p>
                )}
                <div className="btn-row" style={{ marginTop: 4 }} onClick={(e) => e.stopPropagation()}>
                  <button
                    className={`hud-btn ${isFollow ? 'active-cyan' : ''}`}
                    style={{ padding: '2px 7px', fontSize: 10 }}
                    title={isFollow ? 'Exit chase camera (leaves mission active)' : `Chase ${m.callsign} in third-person 3D view`}
                    onClick={() => onFollowVehicle(isFollow ? null : m.vehicle_id)}
                  >
                    {isFollow ? 'Release camera' : 'Follow'}
                  </button>
                  {m.status === 'assigned' && (
                    <button
                      className="hud-btn-amber"
                      style={{ padding: '2px 7px', fontSize: 10 }}
                      disabled={busy}
                      onClick={() => onStartMission(m.mission_id)}
                    >
                      Dispatch
                    </button>
                  )}
                  <button
                    className="hud-btn"
                    style={{ padding: '2px 7px', fontSize: 10 }}
                    disabled={!canReleaseUnit}
                    title={
                      m.status === 'cleared'
                        ? 'Unit already released from this mission'
                        : busy
                          ? 'Wait for current request to finish'
                          : 'Release this vehicle from active mission duty and mark it available'
                    }
                    onClick={() => onReleaseMission(m.mission_id)}
                  >
                    Release unit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Parked / Standby Station Fleet (followable right from home hospitals / stations!) */}
      {parkedFleet.length > 0 && (
        <div className="stack-xs">
          <span className="hud-mini-label">Stationed / Available Fleet ({parkedFleet.length})</span>
          {parkedFleet.map((v) => {
            const meta = VEHICLE_META[v.type] || VEHICLE_META.police;
            const isFollow = followVehicleId === v.vehicle_id;
            return (
              <div key={v.vehicle_id} className={`er-standby-row ${isFollow ? 'selected' : ''}`}>
                <div>
                  <strong style={{ fontSize: 11, color: meta.color }}>
                    {meta.icon} {v.callsign} · {meta.label}
                  </strong>
                  <div className="hud-hint" style={{ fontSize: 10 }}>{v.station_name} · {v.status.replace('_', ' ')}</div>
                </div>
                <button
                  className={`hud-btn ${isFollow ? 'active-cyan' : ''}`}
                  style={{ padding: '2px 7px', fontSize: 10 }}
                  onClick={() => onFollowVehicle(isFollow ? null : v.vehicle_id)}
                >
                  {isFollow ? 'Release camera' : 'Follow'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Civilian Traffic (mixed GLB sedan/suv/taxi/van) */}
      {featuredCivilians.length > 0 && (
        <div className="hud-subcard">
          <div className="row-between">
            <strong>Civilian Traffic ({civilianVehicles.length})</strong>
            <button className="btn-reset-link" onClick={() => setShowCivilian((v) => !v)}>
              {showCivilian ? 'Hide' : 'Show'}
            </button>
          </div>
          {showCivilian && (
            <div className="stack-xs" style={{ marginTop: 4 }}>
              {featuredCivilians.map((c) => {
                const isFollow = followVehicleId === c.vehicleId;
                return (
                  <div key={c.vehicleId} className={`er-standby-row ${isFollow ? 'selected' : ''}`}>
                    <div>
                      <strong style={{ fontSize: 11 }}>{c.label} ({c.modelKey.toUpperCase()})</strong>
                      <div className="hud-hint" style={{ fontSize: 10 }}>{c.speedKmh} km/h · {c.status}</div>
                    </div>
                    <button
                      className={`hud-btn ${isFollow ? 'active-cyan' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 10 }}
                      onClick={() => onFollowVehicle(isFollow ? null : c.vehicleId)}
                    >
                      {isFollow ? 'Release camera' : 'Follow'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Unassigned Requirements */}
      {(responsePlan?.unassigned_requirements?.length ?? 0) > 0 && (
        <div className="hud-subcard">
          <strong className="txt-red">Unfilled Requirements ({responsePlan!.unassigned_requirements.length})</strong>
          <ul className="hud-rejects">
            {responsePlan!.unassigned_requirements.map((u, i) => (
              <li key={`${u.incident_id}-${u.vehicle_type}-${i}`}>
                <b>{VEHICLE_META[u.vehicle_type]?.label || u.vehicle_type}:</b> {u.reason.replace(/_/g, ' ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
