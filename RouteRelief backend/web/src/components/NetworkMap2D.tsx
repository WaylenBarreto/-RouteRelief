import React, { useMemo } from 'react';
import type {
  ActiveShuttleCorridor,
  DatasetManifest,
  GeoCollection,
  JourneyRecord,
  LonLat,
  MaskSummary,
  Phase,
} from '../types';
import { sampleJourneyVehicles } from '../utils';

interface Props {
  manifest: DatasetManifest;
  features: GeoCollection | null;
  maskSummary: MaskSummary | null;
  phase: Phase;
  activeShuttles: ActiveShuttleCorridor[];
  previewShuttles: ActiveShuttleCorridor[];
  selectedJourney: JourneyRecord | null;
  highlightSegmentIds: string[];
  editMode: 'inspect' | 'flood' | 'transit' | 'presets';
  draftPolygon: LonLat[];
  clockSec: number;
  onSelectFeature: (kind: 'bridge' | 'link' | 'stop', target: string) => void;
  onMapClickCoord: (coord: LonLat) => void;
}

export const NetworkMap2D: React.FC<Props> = ({
  manifest,
  features,
  maskSummary,
  phase,
  activeShuttles,
  previewShuttles,
  selectedJourney,
  highlightSegmentIds,
  editMode,
  draftPolygon,
  clockSec,
  onSelectFeature,
  onMapClickCoord,
}) => {
  const width = 900;
  const height = 560;
  const pad = 62;

  const project = useMemo(() => {
    const [w, s, e, n] = manifest.bounds;
    const spanLon = Math.max(0.002, e - w);
    const spanLat = Math.max(0.002, n - s);
    const cosLat = Math.cos((((s + n) * 0.5) * Math.PI) / 180);
    const scaleX = (width - pad * 2) / (spanLon * cosLat);
    const scaleY = (height - pad * 2) / spanLat;
    const scale = Math.min(scaleX, scaleY);
    const drawnW = spanLon * cosLat * scale;
    const drawnH = spanLat * scale;
    const offX = (width - drawnW) * 0.5;
    const offY = (height - drawnH) * 0.5;
    return {
      toXY: (lon: number, lat: number): [number, number] => [
        offX + (lon - w) * cosLat * scale,
        height - (offY + (lat - s) * scale),
      ],
      toLonLat: (x: number, y: number): LonLat => [
        w + (x - offX) / (cosLat * scale),
        s + (height - y - offY) / scale,
      ],
    };
  }, [manifest.bounds]);

  const closedSet = useMemo(() => {
    const set = new Set<string>();
    if (phase !== 'baseline' && maskSummary) {
      for (const id of maskSummary.closed_walk_segment_ids) set.add(id);
      for (const id of maskSummary.closed_bus_segment_ids) set.add(id);
    }
    return set;
  }, [phase, maskSummary]);

  const underpassSet = useMemo(() => {
    return new Set(phase !== 'baseline' && maskSummary ? maskSummary.kept_open_underpasses : []);
  }, [phase, maskSummary]);

  const hlSet = useMemo(() => new Set(highlightSegmentIds), [highlightSegmentIds]);

  const segFeatures = useMemo(
    () => (features?.features || []).filter((f) => f.geometry.type === 'LineString' && f.properties.is_primary_direction),
    [features],
  );
  const originFeatures = useMemo(
    () => (features?.features || []).filter((f) => f.properties.feature_kind === 'origin'),
    [features],
  );
  const facFeatures = useMemo(
    () => (features?.features || []).filter((f) => f.properties.feature_kind === 'facility'),
    [features],
  );
  const stopFeatures = useMemo(
    () => (features?.features || []).filter((f) => f.properties.feature_kind === 'stop'),
    [features],
  );

  const vehicles = useMemo(() => sampleJourneyVehicles(selectedJourney, clockSec), [selectedJourney, clockSec]);

  const handleSvgClick = (ev: React.MouseEvent<SVGSVGElement>) => {
    if (editMode !== 'flood') return;
    const svg = ev.currentTarget;
    const rect = svg.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * width;
    const y = ((ev.clientY - rect.top) / rect.height) * height;
    onMapClickCoord(project.toLonLat(x, y));
  };

  const toPoints = (coords: LonLat[]) =>
    coords
      .map((c) => project.toXY(c[0], c[1]).join(','))
      .join(' ');

  const shuttlesToShow = phase === 'recovered' ? activeShuttles : phase === 'disrupted' ? previewShuttles : [];

  return (
    <div className="map2d-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={`map2d ${editMode === 'flood' ? 'cursor-crosshair' : ''}`}
        onClick={handleSvgClick}
        role="img"
        aria-label={`Projected 2D network map of ${manifest.name}`}
      >
        <defs>
          <pattern id="grid2d" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#173040" strokeWidth="1" />
          </pattern>
          <pattern id="floodHatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="10" stroke="#61c8f4" strokeWidth="2" strokeOpacity="0.42" />
          </pattern>
        </defs>
        <rect x="0" y="0" width={width} height={height} fill="#081722" />
        <rect x="0" y="0" width={width} height={height} fill="url(#grid2d)" />

        {/* Committed flood polygons */}
        {phase !== 'baseline' &&
          maskSummary?.flood_polygons.map((fp, i) => (
            <g key={`fp-${i}`}>
              <polygon
                points={toPoints(fp.polygon)}
                fill="rgba(56, 168, 224, 0.24)"
                stroke="#61c8f4"
                strokeWidth="2"
                strokeDasharray="6,4"
              />
              <polygon points={toPoints(fp.polygon)} fill="url(#floodHatch)" pointerEvents="none" />
            </g>
          ))}

        {/* Draft flood polygon */}
        {editMode === 'flood' && draftPolygon.length > 0 && (
          <g>
            {draftPolygon.length >= 3 ? (
              <polygon
                points={toPoints(draftPolygon)}
                fill="rgba(56, 168, 224, 0.18)"
                stroke="#61c8f4"
                strokeWidth="2.5"
                strokeDasharray="5,4"
              />
            ) : (
              <polyline
                points={toPoints(draftPolygon)}
                fill="none"
                stroke="#61c8f4"
                strokeWidth="2.5"
                strokeDasharray="5,4"
              />
            )}
            {draftPolygon.map((pt, idx) => {
              const [x, y] = project.toXY(pt[0], pt[1]);
              return <circle key={idx} cx={x} cy={y} r={5} fill="#61c8f4" stroke="#e8f3f7" strokeWidth="2" />;
            })}
          </g>
        )}

        {/* Base road & bridge segments (underpasses drawn BEFORE elevated bridges) */}
        {[...segFeatures]
          .sort((a, b) => (a.properties.layer || 0) - (b.properties.layer || 0))
          .map((f) => {
            const coords = (f.geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates;
            const sid = String(f.id || f.properties.id);
            const phys = String(f.properties.physical_id || sid);
            const bid = f.properties.bridge_id as string | null;
            const isClosed = closedSet.has(sid) || (phase !== 'baseline' && bid && maskSummary?.closed_bridge_ids.includes(bid));
            const isUnderpass = underpassSet.has(sid);
            const isHl = hlSet.has(sid);
            const isSteps = f.properties.kind === 'steps';
            const isBridge = Boolean(bid);
            const stroke = isClosed
              ? '#ff7180'
              : isHl
                ? '#ffc36b'
                : isUnderpass
                  ? '#39d6a0'
                  : isSteps
                    ? '#91a8b5'
                    : isBridge
                      ? '#74b7ca'
                      : '#3b8290';
            const dash = isClosed ? '9,6' : isSteps ? '3,4' : f.properties.oneway ? '10,3,2,3' : undefined;
            const sw = isHl ? 9 : isClosed ? 7 : isBridge ? 7 : 4.5;
            const pts = coords.map((c) => project.toXY(c[0], c[1]));
            const mx = (pts[0][0] + pts[pts.length - 1][0]) * 0.5;
            const my = (pts[0][1] + pts[pts.length - 1][1]) * 0.5;

            return (
              <g
                key={sid}
                className={editMode === 'flood' ? '' : 'clickable-edge'}
                onClick={(ev) => {
                  if (editMode === 'flood') return;
                  ev.stopPropagation();
                  if (bid) onSelectFeature('bridge', bid);
                  else onSelectFeature('link', phys);
                }}
              >
                <title>
                  {f.properties.name} ({isBridge ? `Bridge ${bid} · layer ${f.properties.layer}` : `layer ${f.properties.layer}`})
                  {f.properties.oneway ? ' • one-way' : ''}
                  {f.properties.step_free === 'no' ? ' • steps' : ''}
                  {isClosed ? ' • CLOSED' : isUnderpass ? ' • UNDERPASS OPEN' : ' • open'}
                </title>
                {/* Wide invisible hit target for easy tapping */}
                <polyline points={toPoints(coords)} fill="none" stroke="transparent" strokeWidth={18} strokeLinecap="round" />
                {isBridge && (
                  <polyline
                    points={toPoints(coords)}
                    fill="none"
                    stroke="#c6e8f1"
                    strokeWidth={sw + 4}
                    strokeLinecap="round"
                  />
                )}
                <polyline
                  points={toPoints(coords)}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={sw}
                  strokeDasharray={dash}
                  strokeLinecap="round"
                  opacity={isClosed ? 0.95 : 0.88}
                />
                {isClosed && (
                  <g transform={`translate(${mx}, ${my})`}>
                    <circle r={9} fill="#ff7180" stroke="#fff" strokeWidth="2" />
                    <path d="M-3.5,-3.5 L3.5,3.5 M3.5,-3.5 L-3.5,3.5" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
                  </g>
                )}
                {!isClosed && isUnderpass && (
                  <g transform={`translate(${mx}, ${my + 16})`}>
                    <rect x="-46" y="-9" width="92" height="17" rx="4" fill="#0b2929" stroke="#39d6a0" strokeWidth="1" />
                    <text textAnchor="middle" y="3" fontSize="9.5" fill="#8af0ca" fontWeight="700">
                      Underpass OPEN
                    </text>
                  </g>
                )}
                {isBridge && !isClosed && (
                  <g transform={`translate(${mx}, ${my - 14})`}>
                    <rect x="-28" y="-9" width="56" height="16" rx="4" fill="#102635" stroke="#4b7689" strokeWidth="0.8" />
                    <text textAnchor="middle" y="2.5" fontSize="9.5" fill="#e8f3f7" fontWeight="700">
                      {bid}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

        {/* Proposed/Active shuttles */}
        {shuttlesToShow.map((sh) => {
          if (!sh.outbound_coords?.length) return null;
          const isPreview = phase !== 'recovered';
          return (
            <g key={`sh-${sh.id}`} pointerEvents="none">
              <polyline
                points={toPoints(sh.outbound_coords)}
                fill="none"
                stroke="#ffc36b"
                strokeWidth={isPreview ? 5 : 6.5}
                strokeDasharray={isPreview ? '10,6' : undefined}
                strokeLinecap="round"
                opacity={0.92}
              />
            </g>
          );
        })}

        {/* Selected journey highlight (outbound + return) */}
        {selectedJourney &&
          [...selectedJourney.outbound_legs, ...selectedJourney.return_legs].map((leg, i) => {
            if (!leg.coords || leg.coords.length < 2) return null;
            const col = leg.mode === 'shuttle' ? '#ffc36b' : leg.mode === 'walk' ? '#61c8f4' : '#39d6a0';
            return (
              <polyline
                key={`jleg-${i}`}
                points={toPoints(leg.coords)}
                fill="none"
                stroke={col}
                strokeWidth={5.5}
                strokeDasharray={leg.mode === 'walk' ? '4,5' : undefined}
                strokeLinecap="round"
                pointerEvents="none"
              />
            );
          })}

        {/* Stops */}
        {stopFeatures.map((f) => {
          const [x, y] = project.toXY((f.geometry as { type: 'Point'; coordinates: LonLat }).coordinates[0], (f.geometry as { type: 'Point'; coordinates: LonLat }).coordinates[1]);
          const sid = String(f.id || f.properties.id);
          const skipped = phase !== 'baseline' && maskSummary?.skipped_boarding_stop_ids.includes(sid);
          const fullClosed = phase !== 'baseline' && maskSummary?.fully_closed_stop_ids.includes(sid);
          return (
            <g
              key={`st-${sid}`}
              className="clickable-edge"
              onClick={(ev) => {
                if (editMode === 'flood') return;
                ev.stopPropagation();
                onSelectFeature('stop', sid);
              }}
            >
              <title>Stop: {f.properties.name} ({sid}){skipped ? ' • skip_boarding' : fullClosed ? ' • CLOSED' : ''}</title>
              <circle
                cx={x}
                cy={y}
                r={5.5}
                fill={fullClosed ? '#ff7180' : skipped ? '#ffc36b' : '#dff3f7'}
                stroke={fullClosed ? '#5b1c29' : skipped ? '#725022' : '#0c1c26'}
                strokeWidth="2"
              />
            </g>
          );
        })}

        {/* Facilities (Hospital / School / Market / Clinic) */}
        {facFeatures.map((f) => {
          const [lon, lat] = (f.geometry as { type: 'Point'; coordinates: LonLat }).coordinates;
          const [x, y] = project.toXY(lon, lat);
          const stype = String(f.properties.service_type);
          const badge = stype === 'hospital' || stype === 'clinic' ? 'H' : stype === 'school' ? 'S' : 'M';
          const bg = stype === 'hospital' || stype === 'clinic' ? '#f05f72' : stype === 'school' ? '#5aa8ef' : '#31bd91';
          return (
            <g key={`fac-${f.id}`} transform={`translate(${x + 18}, ${y - 20})`} pointerEvents="none">
              <rect x="-10" y="-10" width="20" height="20" rx="5" fill={bg} stroke="#fff" strokeWidth="2" />
              <text textAnchor="middle" y="4" fontSize="11" fontWeight="800" fill="#fff">{badge}</text>
            </g>
          );
        })}

        {/* Origin zones */}
        {originFeatures.map((f) => {
          const [lon, lat] = (f.geometry as { type: 'Point'; coordinates: LonLat }).coordinates;
          const [x, y] = project.toXY(lon, lat);
          const oid = String(f.id || f.properties.id);
          const isTopEdge = f.properties.name === 'Altinho';
          const isPatto = f.properties.name === 'Patto East';
          const labelY = isTopEdge ? -18 : isPatto ? 24 : 22;
          return (
            <g key={`orig-${oid}`} transform={`translate(${x}, ${y})`} pointerEvents="none">
              <circle r="8" fill="#3bd9f2" opacity="0.13" />
              <rect x="-42" y={labelY - 11} width="84" height="15" rx="3" fill="rgba(7, 19, 29, 0.88)" stroke="rgba(120, 180, 200, 0.4)" />
              <text y={labelY} textAnchor="middle" fontSize="11" fontWeight="700" fill="#d7e9ef" className="map-label">
                {f.properties.name}
              </text>
            </g>
          );
        })}

        {/* Animated vehicle / traveler marker driven by shared simulation clock */}
        {vehicles.map((v) => {
          const [x, y] = project.toXY(v.coord[0], v.coord[1]);
          return (
            <g key={v.id} transform={`translate(${x}, ${y})`} pointerEvents="none">
              <circle r="11" fill={v.mode === 'shuttle' ? '#ffc36b' : '#39d6a0'} stroke="#07131d" strokeWidth="2.5" />
              <text textAnchor="middle" y="3.5" fontSize="8" fontWeight="800" fill="#fff">
                {v.mode === 'walk' ? 'W' : v.mode === 'wait' || v.mode === 'transfer' ? '⏳' : 'B'}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
