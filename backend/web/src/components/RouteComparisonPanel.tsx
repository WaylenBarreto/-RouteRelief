import React from 'react';
import {
  DIVERSION_ROUTE_COLORS,
  type AlternativeRoutesResponse,
  type EvaluatedRoute,
  type RouteFocusMode,
} from '../simulation/diversion/types';

interface Props {
  data: AlternativeRoutesResponse | null;
  focusMode: RouteFocusMode;
  onChangeFocusMode: (mode: RouteFocusMode) => void;
  onFocusRouteBounds: (route: EvaluatedRoute) => void;
  onApplyDiversion: () => void;
  autoDiversion: boolean;
  onToggleAutoDiversion: (next: boolean) => void;
  selectedVehicleId: string | null;
  followedVehicleId: string | null;
  onFollowVehicle: (vid: string | null) => void;
  onClearHighlights: () => void;
  onClose: () => void;
  busy?: boolean;
}

export const RouteComparisonPanel: React.FC<Props> = ({
  data,
  focusMode,
  onChangeFocusMode,
  onFocusRouteBounds,
  onApplyDiversion,
  autoDiversion,
  onToggleAutoDiversion,
  selectedVehicleId,
  followedVehicleId,
  onFollowVehicle,
  onClearHighlights,
  onClose,
  busy,
}) => {
  if (!data) return null;

  const orig = data.original_route;
  const alts = data.alternatives || [];
  const alt1 = alts[0] || null;
  const alt2 = alts[1] || null;
  const canFollow = Boolean(selectedVehicleId);
  const isFollowing = Boolean(selectedVehicleId && followedVehicleId === selectedVehicleId);

  return (
    <div className="rc-panel" role="dialog" aria-label="Interactive route comparison">
      <div className="row-between">
        <div>
          <strong className="rc-title">Route Comparison</strong>
          <small className="rc-sub">
            {data.vehicle_type.toUpperCase()} · {data.isolated ? 'ISOLATED' : `${alts.length} alternative(s)`}
          </small>
        </div>
        <button className="hud-x" onClick={onClose} aria-label="Close route comparison">×</button>
      </div>

      {data.isolated && (
        <div className="rc-isolated-banner" role="alert">
          <strong>NO ROUTE AVAILABLE</strong>
          <span>{data.reason?.replace(/_/g, ' ') || 'All roads to this destination are blocked or disconnected.'}</span>
        </div>
      )}

      {/* Original Route */}
      {orig && (
        <div
          className={`rc-card ${focusMode === 'original' || focusMode === 'compare' ? 'active' : ''}`}
          style={{ borderLeftColor: orig.has_closed_edge ? DIVERSION_ROUTE_COLORS.blocked : orig.status === 'Congested' ? DIVERSION_ROUTE_COLORS.congested : DIVERSION_ROUTE_COLORS.operational }}
          onClick={() => {
            onChangeFocusMode('original');
            onFocusRouteBounds(orig);
          }}
        >
          <div className="row-between">
            <strong>Original Route</strong>
            <span className={`er-badge ${orig.has_closed_edge ? 'bad' : orig.status === 'Congested' ? 'st-departing' : 'ok'}`}>
              {orig.status}
            </span>
          </div>
          <div className="micro-stats">
            <span>Distance: <b>{orig.distance_km.toFixed(2)} km</b></span>
            <span>Time: <b>{orig.travel_time_min.toFixed(1)} min</b></span>
            <span>v/c: <b>{orig.avg_vc_ratio.toFixed(2)}</b></span>
          </div>
        </div>
      )}

      {/* Alternative Routes (Recommended Blue, Secondary Purple, etc.) */}
      {alts.map((alt, idx) => {
        const modeKey: RouteFocusMode = idx === 0 ? 'alt1' : 'alt2';
        const active = focusMode === modeKey || focusMode === 'compare' || focusMode === 'all';
        const share = data.assignments?.find((a) => a.route_id === alt.route_id);
        return (
          <div
            key={alt.route_id}
            className={`rc-card ${active ? 'active' : ''}`}
            style={{ borderLeftColor: alt.color }}
            onClick={() => {
              onChangeFocusMode(modeKey);
              onFocusRouteBounds(alt);
            }}
          >
            <div className="row-between">
              <strong style={{ color: idx === 0 ? '#1d4ed8' : '#7e22ce' }}>
                Alternative Route {idx + 1}
              </strong>
              <span
                className="er-badge"
                style={{
                  background: `${alt.color}26`,
                  color: idx === 0 ? '#1d4ed8' : '#6b21a8',
                }}
              >
                {alt.status}
              </span>
            </div>
            <div className="micro-stats">
              <span>Distance: <b>{alt.distance_km.toFixed(2)} km</b></span>
              <span>Time: <b>{alt.travel_time_min.toFixed(1)} min</b></span>
              <span>Cap left: <b>{Math.round(alt.remaining_capacity)}</b></span>
              {share && <span>Share: <b>{share.share_pct}%</b></span>}
            </div>
          </div>
        );
      })}

      {/* Time saved summary */}
      {!data.isolated && (data.time_saved_s ?? 0) > 0 && (
        <p className="rc-saved">
          Est. saved vs original: <b>{(data.time_saved_s! / 60).toFixed(1)} min</b> ({Math.round(data.time_saved_s!)} s)
        </p>
      )}

      {/* Required action buttons */}
      <div className="rc-btn-grid">
        <button
          className={`hud-btn ${focusMode === 'original' ? 'active-cyan' : ''}`}
          disabled={!orig}
          onClick={() => {
            onChangeFocusMode('original');
            if (orig) onFocusRouteBounds(orig);
          }}
        >
          View Original Route
        </button>
        <button
          className={`hud-btn ${focusMode === 'alt1' ? 'active-cyan' : ''}`}
          disabled={!alt1}
          onClick={() => {
            onChangeFocusMode('alt1');
            if (alt1) onFocusRouteBounds(alt1);
          }}
        >
          Highlight Alternative Route
        </button>
        <button
          className={`hud-btn ${focusMode === 'compare' ? 'active-cyan' : ''}`}
          disabled={!orig && !alt1 && !alt2}
          onClick={() => {
            onChangeFocusMode('compare');
            if (alt1) onFocusRouteBounds(alt1);
          }}
        >
          Compare Routes
        </button>
        <button
          className="hud-btn-amber"
          disabled={busy || data.isolated || !alt1}
          title={data.isolated ? 'No feasible alternative route available' : 'Divert simulated civilian traffic proportionally across feasible alternatives'}
          onClick={onApplyDiversion}
        >
          Apply Diversion
        </button>
        <button
          className={`hud-btn ${autoDiversion ? 'active-cyan' : ''}`}
          onClick={() => onToggleAutoDiversion(!autoDiversion)}
        >
          Auto Diversion: {autoDiversion ? 'ON' : 'OFF'}
        </button>
        <button
          className={`hud-btn ${isFollowing ? 'active-cyan' : ''}`}
          disabled={!canFollow}
          title={!canFollow ? 'Select a vehicle to follow' : 'Smoothly enter third-person chase camera'}
          onClick={() => selectedVehicleId && onFollowVehicle(selectedVehicleId)}
        >
          Follow Vehicle
        </button>
        <button
          className="hud-btn"
          disabled={!followedVehicleId}
          title={!followedVehicleId ? 'No chase camera active' : 'Exit chase camera and restore free orbit'}
          onClick={() => onFollowVehicle(null)}
        >
          Release Camera
        </button>
        <button
          className="hud-btn"
          onClick={onClearHighlights}
        >
          Clear Route Highlights
        </button>
      </div>
    </div>
  );
};
