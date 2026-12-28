import React, { useState } from 'react';
import {
  FACILITY_CATEGORIES,
  FACILITY_CATEGORY_ORDER,
  facilityIconSvgPath,
  type FacilityCategory,
} from '../simulation/facilities/facilityIcons';
import type { FacilityItem, ResponseVehicle } from '../simulation/response/types';
import type { FacilityIncidentType } from '../simulation/diversion/types';

const FACILITY_DISASTERS: { id: FacilityIncidentType; label: string; tone: string }[] = [
  { id: 'fire', label: 'Building Fire', tone: 'red' },
  { id: 'earthquake', label: 'Earthquake', tone: 'red' },
  { id: 'flood', label: 'Flooding', tone: 'blue' },
  { id: 'collapse', label: 'Collapse', tone: 'red' },
  { id: 'evacuation', label: 'Evacuate', tone: 'amber' },
  { id: 'restricted_access', label: 'Restrict Access', tone: 'neutral' },
];

interface Props {
  facilities: FacilityItem[];
  visibleCategories: Record<FacilityCategory, boolean>;
  onToggleCategory: (cat: FacilityCategory) => void;
  selectedFacility: FacilityItem | null;
  onCloseSelected: () => void;
  onFocusFacility: (fac: FacilityItem) => void;
  onToggleStationOperational: (stationId: string, operational: boolean) => void;
  onToggleStationEntrance: (stationId: string, entranceOpen: boolean) => void;
  onTriggerFacilityIncident?: (fac: FacilityItem, incidentType: FacilityIncidentType) => void;
  onCompareRoutesFromFacility?: (fac: FacilityItem) => void;
  fleet: ResponseVehicle[];
  followedVehicleId: string | null;
  onFollowVehicle: (vehicleId: string | null) => void;
  busy?: boolean;
}

export const FacilityPanel: React.FC<Props> = ({
  facilities,
  visibleCategories,
  onToggleCategory,
  selectedFacility,
  onCloseSelected,
  onFocusFacility,
  onToggleStationOperational,
  onToggleStationEntrance,
  onTriggerFacilityIncident,
  onCompareRoutesFromFacility,
  fleet,
  followedVehicleId,
  onFollowVehicle,
  busy,
}) => {
  const [expanded, setExpanded] = useState(true);

  const counts: Record<FacilityCategory, number> = {
    fire_station: 0,
    hospital: 0,
    school: 0,
    market: 0,
  };
  for (const f of facilities) {
    if (f.category in counts) counts[f.category]++;
  }

  const assignedUnits = selectedFacility
    ? fleet.filter(
        (v) =>
          v.home_station_id === selectedFacility.station_id ||
          v.station_id === selectedFacility.station_id ||
          v.home_facility_id === selectedFacility.facility_id,
      )
    : [];

  return (
    <>
      {/* Compact bottom-left facility legend & category filter toggles */}
      <div className="fac-legend-card" role="region" aria-label="Facility markers legend and filters">
        <button
          className="fac-legend-toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          title="Show or hide facility category filters"
        >
          <strong>Facilities ({facilities.length})</strong>
          <span>{expanded ? '▾' : '▸'}</span>
        </button>
        {expanded && (
          <div className="fac-legend-list">
            {FACILITY_CATEGORY_ORDER.map((cat) => {
              const meta = FACILITY_CATEGORIES[cat];
              const on = visibleCategories[cat] !== false;
              return (
                <button
                  key={cat}
                  type="button"
                  className={`fac-chip ${on ? 'on' : 'off'}`}
                  style={{ '--fac-col': meta.color } as React.CSSProperties}
                  aria-pressed={on}
                  aria-label={`${on ? 'Hide' : 'Show'} ${meta.label} markers (${counts[cat]})`}
                  onClick={() => onToggleCategory(cat)}
                >
                  <span className="fac-dot-icon" style={{ background: meta.color }}>
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="#fff" aria-hidden="true">
                      <path d={facilityIconSvgPath(cat)} />
                    </svg>
                  </span>
                  <span className="fac-chip-label">{meta.label}</span>
                  <b className="fac-chip-count">{counts[cat]}</b>
                </button>
              );
            })}
            <span className="fac-legend-note">Filter hides markers only · Dispatching bases stay visible</span>
          </div>
        )}
      </div>

      {/* Click-to-focus facility detail card */}
      {selectedFacility && (
        <div
          className="fac-detail-card"
          role="dialog"
          aria-label={`${selectedFacility.name} details`}
        >
          <div className="row-between">
            <div className="fac-detail-title">
              <span
                className="fac-dot-icon lg"
                style={{ background: selectedFacility.color || FACILITY_CATEGORIES[selectedFacility.category]?.color }}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="#fff" aria-hidden="true">
                  <path d={facilityIconSvgPath(selectedFacility.category)} />
                </svg>
              </span>
              <div>
                <strong>{selectedFacility.name}</strong>
                <small>{selectedFacility.category_label} · {selectedFacility.source.toUpperCase()}</small>
              </div>
            </div>
            <button className="hud-x" onClick={onCloseSelected} aria-label="Close facility details">×</button>
          </div>

          <div className="fac-meta-grid">
            <div className="fac-stat">
              <span>Status</span>
              <b className={selectedFacility.operational ? 'txt-green' : 'txt-red'}>
                {selectedFacility.operational ? 'Operational' : 'Offline'}
              </b>
            </div>
            <div className="fac-stat">
              <span>Vehicle Access</span>
              <b className={selectedFacility.access_valid ? 'txt-green' : 'txt-red'}>
                {selectedFacility.access_valid ? 'Verified' : 'Blocked'}
              </b>
            </div>
            <div className="fac-stat">
              <span>Available</span>
              <b>{selectedFacility.available_count}</b>
            </div>
            <div className="fac-stat">
              <span>Busy</span>
              <b>{selectedFacility.busy_count}</b>
            </div>
          </div>

          <p className="fac-detail-line">
            <span>Marker:</span> {selectedFacility.lat.toFixed(5)}, {selectedFacility.lon.toFixed(5)}
          </p>
          <p className="fac-detail-line">
            <span>Entrance:</span> {selectedFacility.entrance_coord[1].toFixed(5)}, {selectedFacility.entrance_coord[0].toFixed(5)} ({selectedFacility.driveway_connector.length_m.toFixed(0)} m connector)
          </p>
          <p className="fac-detail-line">
            <span>Source:</span> {selectedFacility.source_label}
          </p>
          {selectedFacility.access_reason && (
            <p className="txt-red" style={{ fontSize: 10.5, margin: '3px 0' }}>
              Access issue: {selectedFacility.access_reason.replace(/_/g, ' ')}
            </p>
          )}
          {selectedFacility.notes && (
            <p className="hud-hint" style={{ fontStyle: 'italic' }}>{selectedFacility.notes}</p>
          )}

          {/* Operational / entrance controls for hospitals & fire stations */}
          {(selectedFacility.category === 'hospital' || selectedFacility.category === 'fire_station') && (
            <div className="btn-row" style={{ marginTop: 6 }}>
              <button
                className="hud-btn"
                style={{ padding: '3px 8px', fontSize: 10.5 }}
                onClick={() => onFocusFacility(selectedFacility)}
              >
                Zoom to entrance
              </button>
              <button
                className={`hud-btn ${!selectedFacility.operational ? 'active-red' : ''}`}
                style={{ padding: '3px 8px', fontSize: 10.5 }}
                disabled={busy}
                onClick={() => onToggleStationOperational(selectedFacility.station_id, !selectedFacility.operational)}
              >
                {selectedFacility.operational ? 'Mark offline' : 'Set operational'}
              </button>
              <button
                className={`hud-btn ${!selectedFacility.entrance_open ? 'active-red' : ''}`}
                style={{ padding: '3px 8px', fontSize: 10.5 }}
                disabled={busy}
                onClick={() => onToggleStationEntrance(selectedFacility.station_id, !selectedFacility.entrance_open)}
              >
                {selectedFacility.entrance_open ? 'Close entrance' : 'Open entrance'}
              </button>
            </div>
          )}

          {/* Contextual Facility Disaster Launcher (Hospital, School, Market) */}
          {onTriggerFacilityIncident && selectedFacility.category !== 'fire_station' && (
            <div className="fac-disaster-box">
              <div className="row-between">
                <span className="hud-mini-label">Simulate Facility Incident</span>
                {onCompareRoutesFromFacility && (
                  <button
                    className="btn-reset-link"
                    style={{ color: '#1d4ed8', fontSize: 10 }}
                    disabled={busy}
                    onClick={() => onCompareRoutesFromFacility(selectedFacility)}
                  >
                    Compare Routes
                  </button>
                )}
              </div>
              <div className="fac-disaster-grid">
                {FACILITY_DISASTERS.map((d) => (
                  <button
                    key={d.id}
                    className={`hud-btn fac-dis-btn tone-${d.tone}`}
                    disabled={busy}
                    onClick={() => onTriggerFacilityIncident(selectedFacility, d.id)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Assigned fleet units */}
          {assignedUnits.length > 0 && (
            <div className="fac-unit-list">
              <span className="hud-mini-label">Stationed Units ({assignedUnits.length})</span>
              {assignedUnits.map((u) => {
                const isF = followedVehicleId === u.vehicle_id;
                return (
                  <div key={u.vehicle_id} className="fac-unit-row">
                    <span>
                      <b>{u.callsign}</b> · {u.status.replace('_', ' ')}
                    </span>
                    <button
                      className={`hud-btn ${isF ? 'active-cyan' : ''}`}
                      style={{ padding: '2px 7px', fontSize: 10 }}
                      onClick={() => onFollowVehicle(isF ? null : u.vehicle_id)}
                    >
                      {isF ? 'Following' : 'Follow'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
};
