import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';

if (typeof maplibregl.setWorkerUrl === 'function') {
  maplibregl.setWorkerUrl('/assets/maplibre-gl-worker.mjs');
}

import type {
  ActiveShuttleCorridor,
  DatasetManifest,
  FeaturedRoute,
  GeoCollection,
  JourneyRecord,
  LonLat,
  MaskSummary,
  Phase,
} from '../types';
import {
  buildFloodGridGeometry,
  createBarricadeMesh,
  createBusMesh,
  createCarGeometry,
  createChevronMesh,
  createFloodWaterMaterial,
  createHazardBeacon,
} from './scene3dBuilders';
import { EarthquakeController } from '../simulation/earthquake/physics';
import type {
  DebrisFootprintPayload,
  EarthquakeConfig,
  EarthquakeTelemetry,
} from '../simulation/earthquake/types';
import {
  createEmergencyVehicleMesh,
  createStagingMarkerMesh,
  createStationMarkerMesh,
} from '../simulation/response/vehicleModels';
import type {
  ResponseMission,
  ResponseOverlays,
  ResponsePlanData,
  ResponseStation,
} from '../simulation/response/types';

interface Props {
  manifest: DatasetManifest;
  features: GeoCollection | null;
  maskSummary: MaskSummary | null;
  phase: Phase;
  activeShuttles: ActiveShuttleCorridor[];
  previewShuttles: ActiveShuttleCorridor[];
  featuredRoutes: FeaturedRoute[];
  selectedJourney: JourneyRecord | null;
  highlightSegmentIds: string[];
  editMode: 'inspect' | 'flood' | 'transit' | 'presets' | 'earthquake';
  draftPolygon: LonLat[];
  clockSec: number;
  followBus: boolean;
  topDown: boolean;
  dayProgress: number;
  onSelectFeature: (kind: 'bridge' | 'link' | 'stop', target: string) => void;
  onMapClickCoord: (coord: LonLat) => void;
  onSelectBuilding?: (buildingId: string) => void;
  eqCommand?: { seq: number; action: 'preview' | 'simulate' | 'clear' | 'reset'; config?: EarthquakeConfig; simTimeSec?: number } | null;
  onEqDebris?: (phase: 'provisional' | 'settled', footprints: DebrisFootprintPayload[], simTimeSec: number) => void;
  onEqTelemetry?: (t: EarthquakeTelemetry) => void;
  responsePlan?: ResponsePlanData | null;
  responseOverlays?: ResponseOverlays;
  followVehicleId?: string | null;
  focusMissionSeq?: { seq: number; missionId: string } | null;
  activeVehicleStatesRef?: React.MutableRefObject<Record<string, { node_id: string }>>;
}

interface ProjectedRoute {
  id: string;
  name: string;
  colorHex: number;
  kind: 'active' | 'suspended' | 'shuttle';
  pts: THREE.Vector2[];
  cum: number[];
  total: number;
  stopFrac: number;
  startSec: number;
  durationSec: number;
  coords: LonLat[];
}

interface CarAgent {
  laneIdx: number;
  dir: 1 | -1;
  dist: number;
  speed: number;
  color: number;
  laneOffset: number;
}

interface TrafficLane {
  pts: THREE.Vector2[];
  cum: number[];
  total: number;
  oneway: boolean;
}

function buildLocalProjector(originLon: number, originLat: number) {
  const mPerDegLat = 110540.0;
  const mPerDegLon = 111320.0 * Math.cos((originLat * Math.PI) / 180.0);
  return {
    toM: (lon: number, lat: number): [number, number] => [
      (lon - originLon) * mPerDegLon,
      (lat - originLat) * mPerDegLat,
    ],
    toLngLat: (x: number, y: number): LonLat => [
      originLon + x / mPerDegLon,
      originLat + y / mPerDegLat,
    ],
  };
}

function samplePts(
  pts: THREE.Vector2[],
  cum: number[],
  total: number,
  targetDist: number,
  outPos: { x: number; y: number; headingRad: number },
): void {
  if (pts.length === 0) return;
  if (pts.length === 1 || total <= 1e-6) {
    outPos.x = pts[0].x;
    outPos.y = pts[0].y;
    outPos.headingRad = 0;
    return;
  }
  const target = Math.max(0, Math.min(total, targetDist));
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid + 1] < target) lo = mid + 1;
    else hi = mid;
  }
  const segLen = Math.max(1e-6, cum[lo + 1] - cum[lo]);
  const t = (target - cum[lo]) / segLen;
  const a = pts[lo];
  const b = pts[lo + 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  outPos.x = a.x + dx * t;
  outPos.y = a.y + dy * t;
  outPos.headingRad = Math.atan2(-dx, dy);
}

function projectCoords(
  coords: LonLat[],
  toM: (lon: number, lat: number) => [number, number],
): { pts: THREE.Vector2[]; cum: number[]; total: number } {
  const pts: THREE.Vector2[] = [];
  const cum: number[] = [];
  let total = 0;
  for (let i = 0; i < coords.length; i++) {
    const [x, y] = toM(coords[i][0], coords[i][1]);
    const v = new THREE.Vector2(x, y);
    if (pts.length > 0) {
      const d = v.distanceTo(pts[pts.length - 1]);
      if (d < 0.5) continue;
      total += d;
    }
    pts.push(v);
    cum.push(total);
  }
  return { pts, cum, total };
}

function parseHexColor(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const cleaned = raw.replace('#', '');
  const n = parseInt(cleaned, 16);
  return Number.isFinite(n) ? n : fallback;
}

// Fast deterministic point-in-polygon check for halting cars at flooded zones
function inAnyPoly(x: number, y: number, polys: [number, number][][]): boolean {
  for (let p = 0; p < polys.length; p++) {
    const ring = polys[p];
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) {
        inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}

const EMPTY_FC: GeoCollection = { type: 'FeatureCollection', features: [] };

// Authentic Goa / Panjim car palette (white/silver sedans, cobalt SUVs, classic yellow-black taxis!)
const CAR_COLORS = [
  0xeef6fa, // white sedan
  0xcbd5e1, // silver hatchback
  0xfacc15, // Goa yellow-black taxi
  0xf59e0b, // amber cab
  0x38bdf8, // cyan-blue SUV
  0x94a3b8, // slate metallic
  0xe2e8f0, // pearl white
  0x64748b, // gunmetal
];

interface DayPalette {
  background: string;
  parks: string;
  parksOutline: string;
  water: string;
  waterGlow: string;
  minorRoad: string;
  majorRoadGlow: string;
  majorRoad: string;
  bridge: string;
  fallbackRoad: string;
  buildings: [string, string, string, string];
  majorRoadGlowOpacity: number;
}

const DAY_PALETTE_STOPS: { at: number; palette: DayPalette }[] = [
  {
    at: 0,
    palette: {
      background: '#dcebf1',
      parks: '#b7d4b5',
      parksOutline: '#789c76',
      water: '#acd5e5',
      waterGlow: '#6aaec8',
      minorRoad: '#9aabb0',
      majorRoadGlow: '#587e8c',
      majorRoad: '#718890',
      bridge: '#28718e',
      fallbackRoad: '#718890',
      buildings: ['#f0eee6', '#dfe1d7', '#cbd5cf', '#b8c8c3'],
      majorRoadGlowOpacity: 0.12,
    },
  },
  {
    at: 35,
    palette: {
      background: '#f0dfc8',
      parks: '#c6d1a9',
      parksOutline: '#9b9b70',
      water: '#b6d5dc',
      waterGlow: '#80b3bf',
      minorRoad: '#a99d8d',
      majorRoadGlow: '#88796b',
      majorRoad: '#817970',
      bridge: '#39798b',
      fallbackRoad: '#817970',
      buildings: ['#f1e7d5', '#e3d8c6', '#d3cbbb', '#c3c4b8'],
      majorRoadGlowOpacity: 0.1,
    },
  },
  {
    at: 68,
    palette: {
      background: '#777d8e',
      parks: '#536958',
      parksOutline: '#829080',
      water: '#527b8b',
      waterGlow: '#78a8b8',
      minorRoad: '#687782',
      majorRoadGlow: '#617b88',
      majorRoad: '#82939b',
      bridge: '#80afc0',
      fallbackRoad: '#82939b',
      buildings: ['#8c9295', '#7d888d', '#6c7a82', '#5b6d77'],
      majorRoadGlowOpacity: 0.24,
    },
  },
  {
    at: 100,
    palette: {
      background: '#061018',
      parks: '#0d2925',
      parksOutline: '#1f5e52',
      water: '#0a293d',
      waterGlow: '#2c88b3',
      minorRoad: '#214254',
      majorRoadGlow: '#164d63',
      majorRoad: '#36657d',
      bridge: '#62a4c4',
      fallbackRoad: '#2c5b69',
      buildings: ['#10202b', '#183242', '#22475e', '#2f617f'],
      majorRoadGlowOpacity: 0.45,
    },
  },
];

function blendHexColor(from: string, to: string, amount: number): string {
  const channel = (offset: number) => {
    const start = Number.parseInt(from.slice(offset, offset + 2), 16);
    const end = Number.parseInt(to.slice(offset, offset + 2), 16);
    return Math.round(start + (end - start) * amount).toString(16).padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

function getDayPalette(progress: number): DayPalette {
  const value = Math.max(0, Math.min(100, progress));
  const stopIndex = DAY_PALETTE_STOPS.findIndex((stop, index) => (
    index < DAY_PALETTE_STOPS.length - 1 && value <= DAY_PALETTE_STOPS[index + 1].at
  ));
  const left = DAY_PALETTE_STOPS[Math.max(0, stopIndex)];
  const right = DAY_PALETTE_STOPS[Math.min(DAY_PALETTE_STOPS.length - 1, Math.max(0, stopIndex) + 1)];
  const amount = (value - left.at) / (right.at - left.at);
  const color = (key: Exclude<keyof DayPalette, 'buildings' | 'majorRoadGlowOpacity'>) =>
    blendHexColor(left.palette[key], right.palette[key], amount);

  return {
    background: color('background'),
    parks: color('parks'),
    parksOutline: color('parksOutline'),
    water: color('water'),
    waterGlow: color('waterGlow'),
    minorRoad: color('minorRoad'),
    majorRoadGlow: color('majorRoadGlow'),
    majorRoad: color('majorRoad'),
    bridge: color('bridge'),
    fallbackRoad: color('fallbackRoad'),
    buildings: [
      blendHexColor(left.palette.buildings[0], right.palette.buildings[0], amount),
      blendHexColor(left.palette.buildings[1], right.palette.buildings[1], amount),
      blendHexColor(left.palette.buildings[2], right.palette.buildings[2], amount),
      blendHexColor(left.palette.buildings[3], right.palette.buildings[3], amount),
    ],
    majorRoadGlowOpacity:
      left.palette.majorRoadGlowOpacity +
      (right.palette.majorRoadGlowOpacity - left.palette.majorRoadGlowOpacity) * amount,
  };
}

export const CityScene3D: React.FC<Props> = ({
  manifest,
  features,
  maskSummary,
  phase,
  activeShuttles,
  previewShuttles,
  featuredRoutes,
  selectedJourney,
  highlightSegmentIds,
  editMode,
  draftPolygon,
  clockSec,
  followBus,
  topDown,
  dayProgress,
  onSelectFeature,
  onMapClickCoord,
  onSelectBuilding,
  eqCommand,
  onEqDebris,
  onEqTelemetry,
  responsePlan,
  responseOverlays,
  followVehicleId,
  focusMissionSeq,
  activeVehicleStatesRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const dayProgressRef = useRef(dayProgress);
  dayProgressRef.current = dayProgress;
  const [mapReady, setMapReady] = useState(false);
  const [blockedCallout, setBlockedCallout] = useState<{ x: number; y: number; text: string } | null>(null);
  const [busCallout, setBusCallout] = useState<{ x: number; y: number; label: string; color: string } | null>(null);
  const [respCallout, setRespCallout] = useState<{ x: number; y: number; label: string; color: string } | null>(null);
  const [webglError, setWebglError] = useState('');

  const eqCtrlRef = useRef<EarthquakeController | null>(null);
  const eqDebrisCbRef = useRef(onEqDebris);
  eqDebrisCbRef.current = onEqDebris;
  const eqTelCbRef = useRef(onEqTelemetry);
  eqTelCbRef.current = onEqTelemetry;
  const eqSelectBuildRef = useRef(onSelectBuilding);
  eqSelectBuildRef.current = onSelectBuilding;
  const lastEqSeqRef = useRef<number>(-1);
  const [hiddenBuildingIds, setHiddenBuildingIds] = useState<string[]>([]);

  // Track last projected pixel coords to avoid redundant React re-renders
  const lastCalloutRef = useRef({ bx: -999, by: -999, bl: '', fx: -999, fy: -999, fl: '', rx: -999, ry: -999, rl: '' });

  // Dirty counters instead of JSON.stringify per frame!
  const versionRef = useRef({ flood: 0, hazard: 0, routes: 0, response: 0 });
  const floodStartRef = useRef<number>(0);

  interface ProjectedRespLeg {
    pts: THREE.Vector2[];
    cum: number[];
    total: number;
    enter: number;
    exit: number;
    layer: number;
    edgeId: string;
  }
  interface ProjectedRespMission {
    mission: ResponseMission;
    legs: ProjectedRespLeg[];
    stationXY: [number, number];
    stagingXY: [number, number];
  }

  const stateRef = useRef({
    routes: [] as ProjectedRoute[],
    floodPolys: [] as LonLat[][],
    floodPolysM: [] as [number, number][][],
    closedSegsM: [] as [number, number, number, number][],
    hazardPoints: [] as { coord: LonLat; headingRad: number; label: string }[],
    phase,
    clockSec,
    followBus,
    followVehicleId: followVehicleId ?? null,
    editMode,
    trafficLanes: [] as TrafficLane[],
    cars: [] as CarAgent[],
    respMissions: [] as ProjectedRespMission[],
    respStations: [] as ResponseStation[],
    respStaging: [] as { coord: LonLat; label: string }[],
    respOverlays: responseOverlays ?? { showRoutes: true, showStaging: true, showStations: true, reduceEffects: false },
  });

  const origin = manifest.center;
  const proj = useMemo(() => buildLocalProjector(origin[0], origin[1]), [origin[0], origin[1]]);

  const closedSegs = useMemo(() => {
    if (phase === 'baseline' || !features || !maskSummary) return [];
    const cSet = new Set([...maskSummary.closed_walk_segment_ids, ...maskSummary.closed_bus_segment_ids]);
    const bSet = new Set(maskSummary.closed_bridge_ids);
    return features.features.filter((f) => {
      if (f.geometry.type !== 'LineString' || !f.properties.is_primary_direction) return false;
      const sid = String(f.id || f.properties.id);
      const bid = f.properties.bridge_id as string | null;
      return cSet.has(sid) || (bid && bSet.has(bid));
    });
  }, [phase, features, maskSummary]);

  const projectedRoutes = useMemo<ProjectedRoute[]>(() => {
    const out: ProjectedRoute[] = [];
    const closedCoords = closedSegs.flatMap((f) => (f.geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates);

    if (selectedJourney && selectedJourney.outbound_legs.length > 0) {
      const coords = selectedJourney.outbound_legs.flatMap((l) => l.coords || []);
      if (coords.length >= 2) {
        const pr = projectCoords(coords, proj.toM);
        const isShuttle = selectedJourney.outbound_legs.some((l) => l.mode === 'shuttle');
        out.push({
          id: `J-${selectedJourney.origin_id}-${selectedJourney.service_type}`,
          name: `${selectedJourney.origin_name} → ${selectedJourney.service_type}`,
          colorHex: isShuttle ? 0xffb703 : 0x00f5a0,
          kind: isShuttle ? 'shuttle' : 'active',
          ...pr,
          stopFrac: 1,
          startSec: selectedJourney.outbound_legs[0].start_sec,
          durationSec: Math.max(60, selectedJourney.outbound_sec || 300),
          coords,
        });
      }
    }

    const shs = phase === 'recovered' ? activeShuttles : phase === 'disrupted' ? previewShuttles : [];
    for (const sh of shs) {
      if (sh.outbound_coords?.length >= 2) {
        const pr = projectCoords(sh.outbound_coords, proj.toM);
        out.push({
          id: `SH-${sh.id}`,
          name: sh.name,
          colorHex: 0xffb703,
          kind: 'shuttle',
          ...pr,
          stopFrac: 1,
          startSec: 28800,
          durationSec: Math.max(120, (sh.cycle_sec || 600) * 0.45),
          coords: sh.outbound_coords,
        });
      }
    }

    for (const fr of featuredRoutes) {
      if (fr.is_shuttle || fr.coords.length < 2) continue;
      const pr = projectCoords(fr.coords, proj.toM);
      let stopFrac = 1;
      if (fr.status === 'suspended' && closedCoords.length > 0 && pr.pts.length >= 2) {
        let hitIdx = Math.floor(pr.pts.length * 0.42);
        const step = Math.max(1, Math.floor(closedCoords.length / 32));
        for (let i = 0; i < fr.coords.length; i++) {
          const [rx, ry] = proj.toM(fr.coords[i][0], fr.coords[i][1]);
          let near = false;
          for (let j = 0; j < closedCoords.length; j += step) {
            const [cx, cy] = proj.toM(closedCoords[j][0], closedCoords[j][1]);
            if (Math.hypot(rx - cx, ry - cy) < 55) {
              near = true;
              break;
            }
          }
          if (near) {
            hitIdx = Math.max(1, Math.min(pr.pts.length - 1, i - 1));
            break;
          }
        }
        stopFrac = Math.max(0.15, Math.min(0.85, pr.cum[Math.min(pr.cum.length - 1, hitIdx)] / Math.max(1, pr.total)));
      }
      out.push({
        id: fr.route_id,
        name: fr.route_name,
        colorHex: fr.status === 'suspended' ? 0xff3b3b : parseHexColor(fr.route_color, 0x00e676),
        kind: fr.status === 'suspended' ? 'suspended' : 'active',
        ...pr,
        stopFrac,
        startSec: fr.start_sec,
        durationSec: Math.max(180, fr.duration_sec * 0.65),
        coords: fr.coords,
      });
    }
    return out;
  }, [featuredRoutes, selectedJourney, activeShuttles, previewShuttles, closedSegs, phase, proj]);

  const hazardPoints = useMemo(() => {
    if (phase === 'baseline' || !maskSummary) return [];
    const pts: { coord: LonLat; headingRad: number; label: string }[] = [];
    const seenBridges = new Set<string>();
    for (const f of closedSegs) {
      const bid = f.properties.bridge_id as string | null;
      const coords = (f.geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates;
      if (coords.length < 2) continue;
      if (bid && !seenBridges.has(bid)) {
        seenBridges.add(bid);
        const mid = coords[Math.floor(coords.length * 0.5)];
        const [ax, ay] = proj.toM(coords[0][0], coords[0][1]);
        const [bx, by] = proj.toM(coords[coords.length - 1][0], coords[coords.length - 1][1]);
        pts.push({ coord: mid, headingRad: Math.atan2(-(bx - ax), by - ay), label: `${bid} CLOSED` });
      }
    }
    for (const fp of maskSummary.flood_polygons) {
      if (fp.polygon.length >= 3) {
        const ring = fp.polygon.slice(0, -1);
        const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
        const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        pts.push({ coord: [cx, cy], headingRad: 0, label: 'FLOOD HAZARD' });
      }
    }
    for (const df of maskSummary.debris_footprints || []) {
      const p0 = df.polygons_wgs84?.[0]?.coordinates?.[0];
      if (p0 && p0.length >= 3) {
        const ring = p0.slice(0, -1);
        const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
        const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
        pts.push({ coord: [cx, cy], headingRad: 0, label: 'EQ DEBRIS' });
      }
    }
    if (!pts.length && closedSegs.length) {
      const coords = (closedSegs[0].geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates;
      const [ax, ay] = proj.toM(coords[0][0], coords[0][1]);
      const [bx, by] = proj.toM(coords[coords.length - 1][0], coords[coords.length - 1][1]);
      pts.push({ coord: coords[0], headingRad: Math.atan2(-(bx - ax), by - ay), label: 'ROUTE BLOCKED' });
    }
    return pts.slice(0, 6);
  }, [phase, maskSummary, closedSegs, proj]);

  // Load real Panjim drivable road lanes once for 110 ambient 3D cars (ALL possible routes!)
  const hasCityLayers = Boolean(manifest.map_assets.city_layers_url);
  const cityUrl = manifest.map_assets.city_layers_url || '/city';
  const centerKey = manifest.center.join(',');

  useEffect(() => {
    if (!hasCityLayers) {
      stateRef.current.trafficLanes = [];
      stateRef.current.cars = [];
      return;
    }
    let cancelled = false;
    fetch(`${cityUrl}/traffic_lanes.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((raw: { coords: LonLat[]; oneway: boolean; hw: string }[]) => {
        if (cancelled) return;
        const lanes: TrafficLane[] = [];
        for (const item of raw) {
          if (!item.coords || item.coords.length < 2) continue;
          const pr = projectCoords(item.coords, proj.toM);
          if (pr.total >= 60) {
            lanes.push({ ...pr, oneway: item.oneway });
          }
        }
        // Spawn 110 deterministic cars distributed across ALL drivable lanes
        const cars: CarAgent[] = [];
        if (lanes.length > 0) {
          const totalCars = Math.min(115, Math.max(40, lanes.length));
          for (let i = 0; i < totalCars; i++) {
            const laneIdx = (i * 7 + Math.floor(i / 3)) % lanes.length;
            const lane = lanes[laneIdx];
            const dir: 1 | -1 = lane.oneway ? 1 : i % 2 === 0 ? 1 : -1;
            const startFrac = ((i * 0.37) % 0.92) + 0.04;
            cars.push({
              laneIdx,
              dir,
              dist: lane.total * startFrac,
              speed: 11 + (i % 9) * 1.9, // ~40–65 km/h visual speed
              color: CAR_COLORS[i % CAR_COLORS.length],
              laneOffset: dir === 1 ? 2.6 : -2.6,
            });
          }
        }
        stateRef.current.trafficLanes = lanes;
        stateRef.current.cars = cars;
      })
      .catch(() => {
        /* ambient cars optional */
      });
    return () => {
      cancelled = true;
    };
  }, [hasCityLayers, cityUrl, proj]);

  // Update mutable refs + bump dirty counters (O(1), no JSON.stringify in render loop!)
  useEffect(() => {
    const prevFloodLen = stateRef.current.floodPolys.length;
    const nextPolys = phase !== 'baseline' && maskSummary ? maskSummary.flood_polygons.map((fp) => fp.polygon) : [];
    const debrisPolys =
      phase !== 'baseline' && maskSummary?.debris_footprints
        ? maskSummary.debris_footprints.flatMap((d) => d.polygons_wgs84.map((p) => p.coordinates[0] as LonLat[]))
        : [];
    const nextPolysM = [...nextPolys, ...debrisPolys].map((ring) => ring.map(([lon, lat]) => proj.toM(lon, lat)));
    if (nextPolys.length > 0 && prevFloodLen === 0) {
      floodStartRef.current = performance.now();
    }
    stateRef.current.floodPolys = nextPolys;
    stateRef.current.floodPolysM = nextPolysM;
    // Also record closed road segment endpoints so ambient civilian cars actively reroute around them!
    stateRef.current.closedSegsM = closedSegs.map((f) => {
      const cs = (f.geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates;
      const [ax, ay] = proj.toM(cs[0][0], cs[0][1]);
      const [bx, by] = proj.toM(cs[cs.length - 1][0], cs[cs.length - 1][1]);
      return [ax, ay, bx, by];
    });
    versionRef.current.flood++;
  }, [phase, maskSummary, closedSegs, proj]);

  // Project emergency response missions, stations, and safe-side staging points once per plan update
  useEffect(() => {
    const stations = responsePlan?.stations || [];
    const missions = (responsePlan?.missions || []).filter((m) => m.status !== 'cleared');
    const stagingPts = (responsePlan?.incidents || []).flatMap((inc) =>
      (inc.staging_points || []).map((sp) => ({
        coord: sp.location.coordinates as LonLat,
        label: sp.label,
      })),
    );
    stateRef.current.respStations = stations;
    stateRef.current.respStaging = stagingPts;
    stateRef.current.respMissions = missions.map((m) => {
      const legs = (m.legs || []).map((lg) => {
        const pr = projectCoords(lg.geometry.coordinates, proj.toM);
        return {
          ...pr,
          enter: lg.enter_sim_time,
          exit: lg.exit_sim_time,
          layer: lg.layer || 0,
          edgeId: lg.edge_id,
        };
      });
      return {
        mission: m,
        legs,
        stationXY: proj.toM(m.station_coord[0], m.station_coord[1]),
        stagingXY: proj.toM(m.staging_coord[0], m.staging_coord[1]),
      };
    });
    versionRef.current.response++;
  }, [responsePlan, proj]);

  useEffect(() => {
    stateRef.current.respOverlays = responseOverlays ?? {
      showRoutes: true,
      showStaging: true,
      showStations: true,
      reduceEffects: false,
    };
    stateRef.current.followVehicleId = followVehicleId ?? null;
    versionRef.current.response++;
  }, [responseOverlays, followVehicleId]);

  useEffect(() => {
    stateRef.current.hazardPoints = hazardPoints;
    versionRef.current.hazard++;
  }, [hazardPoints]);

  useEffect(() => {
    stateRef.current.routes = projectedRoutes;
    versionRef.current.routes++;
  }, [projectedRoutes]);

  useEffect(() => {
    stateRef.current.phase = phase;
    stateRef.current.clockSec = clockSec;
    stateRef.current.followBus = followBus;
    stateRef.current.editMode = editMode;
  }, [phase, clockSec, followBus, editMode]);

  const clickCoordRef = useRef(onMapClickCoord);
  clickCoordRef.current = onMapClickCoord;
  void onSelectFeature;

  // Initialize MapLibre GL JS + Three.js CustomLayer ONCE per dataset
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialPalette = getDayPalette(dayProgressRef.current);
    let map: maplibregl.Map;
    try {
      const style: maplibregl.StyleSpecification = {
        version: 8,
        name: 'RouteRelief Day Cycle',
        sources: {
          ...(hasCityLayers
            ? {
                city_parks: { type: 'geojson', data: `${cityUrl}/parks.geojson` },
                city_water: { type: 'geojson', data: `${cityUrl}/water.geojson` },
                city_roads: { type: 'geojson', data: `${cityUrl}/roads.geojson` },
                city_buildings: { type: 'geojson', data: `${cityUrl}/buildings.geojson` },
              }
            : {}),
          rr_roads: { type: 'geojson', data: EMPTY_FC as any },
          rr_closed: { type: 'geojson', data: EMPTY_FC as any },
          rr_active: { type: 'geojson', data: EMPTY_FC as any },
          rr_shuttle: { type: 'geojson', data: EMPTY_FC as any },
          rr_resp_routes: { type: 'geojson', data: EMPTY_FC as any },
          rr_flood: { type: 'geojson', data: EMPTY_FC as any },
          rr_debris: { type: 'geojson', data: EMPTY_FC as any },
          rr_draft: { type: 'geojson', data: EMPTY_FC as any },
          rr_pois: { type: 'geojson', data: EMPTY_FC as any },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': initialPalette.background } },
          ...(hasCityLayers
            ? ([
                { id: 'parks-fill', type: 'fill', source: 'city_parks', paint: { 'fill-color': initialPalette.parks, 'fill-opacity': 0.88 } },
                { id: 'parks-outline', type: 'line', source: 'city_parks', paint: { 'line-color': initialPalette.parksOutline, 'line-width': 1, 'line-opacity': 0.55 } },
                { id: 'water-fill', type: 'fill', source: 'city_water', paint: { 'fill-color': initialPalette.water, 'fill-opacity': 0.96 } },
                { id: 'water-glow', type: 'line', source: 'city_water', paint: { 'line-color': initialPalette.waterGlow, 'line-width': 2.5, 'line-opacity': 0.65 } },
                // Open ALL possible roads visibly with subtle illuminated teal/cyan network glow!
                {
                  id: 'roads-minor',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['!', ['in', ['get', 'highway'], ['literal', ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']]]],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.minorRoad, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.2, 16, 4.4] },
                },
                {
                  id: 'roads-major-glow',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['in', ['get', 'highway'], ['literal', ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']]],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.majorRoadGlow, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 6.0, 16, 16.0], 'line-blur': 4, 'line-opacity': initialPalette.majorRoadGlowOpacity },
                },
                {
                  id: 'roads-major',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['in', ['get', 'highway'], ['literal', ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']]],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.majorRoad, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2.8, 16, 9.5] },
                },
                {
                  id: 'roads-bridges',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['==', ['get', 'bridge'], true],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.bridge, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.6, 16, 11.5] },
                },
                {
                  id: 'buildings-3d',
                  type: 'fill-extrusion',
                  source: 'city_buildings',
                  paint: {
                    'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'height'], 0, initialPalette.buildings[0], 12, initialPalette.buildings[1], 24, initialPalette.buildings[2], 40, initialPalette.buildings[3]],
                    'fill-extrusion-height': ['get', 'height'],
                    'fill-extrusion-base': ['get', 'min_height'],
                    'fill-extrusion-opacity': 0.92,
                    'fill-extrusion-vertical-gradient': true,
                  },
                },
              ] as maplibregl.LayerSpecification[])
            : ([
                { id: 'rr-roads-base', type: 'line', source: 'rr_roads', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': initialPalette.fallbackRoad, 'line-width': 5 } },
              ] as maplibregl.LayerSpecification[])),
          { id: 'rr-draft-fill', type: 'fill', source: 'rr_draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#2ca8ff', 'fill-opacity': 0.25 } },
          { id: 'rr-draft-line', type: 'line', source: 'rr_draft', paint: { 'line-color': '#6ad0ff', 'line-width': 2.5, 'line-dasharray': [2, 2] } },
          { id: 'rr-flood-rim', type: 'line', source: 'rr_flood', paint: { 'line-color': '#8ee4ff', 'line-width': 4, 'line-blur': 4, 'line-opacity': 0.85 } },
          { id: 'rr-debris-fill', type: 'fill', source: 'rr_debris', paint: { 'fill-color': '#ff6b35', 'fill-opacity': 0.28 } },
          { id: 'rr-debris-rim', type: 'line', source: 'rr_debris', paint: { 'line-color': '#ffaa44', 'line-width': 2.5, 'line-dasharray': [2, 1.5] } },
          { id: 'rr-active-glow', type: 'line', source: 'rr_active', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 15, 'line-blur': 8, 'line-opacity': 0.34 } },
          { id: 'rr-active-core', type: 'line', source: 'rr_active', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.2, 'line-opacity': 0.92 } },
          { id: 'rr-shuttle-glow', type: 'line', source: 'rr_shuttle', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff9d00', 'line-width': 22, 'line-blur': 11, 'line-opacity': 0.56 } },
          { id: 'rr-shuttle-core', type: 'line', source: 'rr_shuttle', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffd166', 'line-width': 6.5, 'line-opacity': 0.98 } },
          // Emergency response solid color-coded routes (visually distinct from red dashed closed roads!)
          { id: 'rr-resp-glow', type: 'line', source: 'rr_resp_routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 16, 'line-blur': 7, 'line-opacity': 0.48 } },
          { id: 'rr-resp-core', type: 'line', source: 'rr_resp_routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5.2, 'line-opacity': 0.96 } },
          { id: 'rr-closed-glow', type: 'line', source: 'rr_closed', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff2222', 'line-width': 20, 'line-blur': 8, 'line-opacity': 0.55 } },
          { id: 'rr-closed-core', type: 'line', source: 'rr_closed', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff4848', 'line-width': 6.5, 'line-dasharray': [2.2, 1.4], 'line-opacity': 0.98 } },
          {
            id: 'rr-pois-circle',
            type: 'circle',
            source: 'rr_pois',
            paint: {
              'circle-radius': 10,
              'circle-color': ['match', ['get', 'service_type'], 'hospital', '#d92626', 'clinic', '#d92626', 'school', '#1d6ce0', 'market', '#00a878', '#38bdf8'],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 2,
            },
          },
        ],
      };

      map = new maplibregl.Map({
        container: el,
        style,
        center: manifest.center,
        zoom: manifest.map_assets.zoom || 15.6,
        pitch: 62,
        bearing: -26,
        maxPitch: 75,
        canvasContextAttributes: { antialias: true },
        attributionControl: false,
      });
    } catch (err: any) {
      setWebglError(`WebGL 3D unavailable: ${err?.message || err}`);
      return;
    }

    mapRef.current = map;

    const modelOrigin = manifest.center;
    const merc = maplibregl.MercatorCoordinate.fromLngLat(modelOrigin, 0);
    const scale = merc.meterInMercatorCoordinateUnits();
    const localProj = buildLocalProjector(modelOrigin[0], modelOrigin[1]);

    // Preallocated scratch objects for ZERO per-frame allocations in 60fps loop!
    const tmpPos = { x: 0, y: 0, headingRad: 0 };
    const tmpMat = new THREE.Matrix4();
    const tmpQuat = new THREE.Quaternion();
    const tmpVec = new THREE.Vector3();
    const tmpScale = new THREE.Vector3(1, 1, 1);
    const zAxis = new THREE.Vector3(0, 0, 1);
    const tmpColor = new THREE.Color();

    const ctx: Record<string, any> = {};
    const threeLayer: maplibregl.CustomLayerInterface = {
      id: 'rr-three-layer',
      type: 'custom',
      renderingMode: '3d',
      onAdd(m: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
        const scene = new THREE.Scene();
        const camera = new THREE.Camera();

        scene.add(new THREE.AmbientLight(0x9acde3, 0.85));
        const key = new THREE.DirectionalLight(0xe4f9ff, 1.45);
        key.position.set(160, -140, 260);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xffb470, 0.55);
        rim.position.set(-180, 220, 120);
        scene.add(rim);

        const floodGroup = new THREE.Group();
        const arrowGroup = new THREE.Group();
        const hazardGroup = new THREE.Group();
        const busGroup = new THREE.Group();
        const stationGroup = new THREE.Group();
        const stagingGroup = new THREE.Group();
        const respGroup = new THREE.Group();
        // Earthquake Rapier controller uses (x=East, y=Up, z=South).
        // Rotate +90 deg around X so it maps EXACTLY onto MapLibre scene (x=East, y=North, z=Up)!
        const eqCtrl = new EarthquakeController();
        eqCtrl.setCallbacks(
          (ph, fps, st) => eqDebrisCbRef.current?.(ph, fps, st),
          (tel) => eqTelCbRef.current?.(tel),
        );
        eqCtrl.root.rotation.x = Math.PI / 2;
        eqCtrlRef.current = eqCtrl;
        scene.add(floodGroup, arrowGroup, hazardGroup, busGroup, stationGroup, stagingGroup, respGroup, eqCtrl.root);

        // Single GPU draw call InstancedMesh for ALL 120 ambient 3D cars!
        const MAX_CARS = 120;
        const carGeo = createCarGeometry(2.8);
        const carMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
        const carMesh = new THREE.InstancedMesh(carGeo, carMat, MAX_CARS);
        carMesh.count = 0;
        carMesh.frustumCulled = false;
        scene.add(carMesh);

        const waterMat = createFloodWaterMaterial();
        const renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false;

        ctx.scene = scene;
        ctx.camera = camera;
        ctx.renderer = renderer;
        ctx.busGroup = busGroup;
        ctx.arrowGroup = arrowGroup;
        ctx.hazardGroup = hazardGroup;
        ctx.floodGroup = floodGroup;
        ctx.stationGroup = stationGroup;
        ctx.stagingGroup = stagingGroup;
        ctx.respGroup = respGroup;
        ctx.carMesh = carMesh;
        ctx.waterMat = waterMat;
        ctx.buses = new Map<string, THREE.Group>();
        ctx.respVehicles = new Map<string, THREE.Group>();
        ctx.stationMeshes = [] as THREE.Group[];
        ctx.stagingMeshes = [] as THREE.Group[];
        ctx.hazardMeshes = [] as THREE.Group[];
        ctx.chevrons = [] as { mesh: THREE.Mesh; routeIdx: number; offsetFrac: number }[];
        ctx.vFlood = -1;
        ctx.vHazard = -1;
        ctx.vRoutes = -1;
        ctx.vResp = -1;
        ctx.lastFrameMs = performance.now();
        ctx.t0 = performance.now();
        ctx.lastCalloutT = 0;
        ctx.colorsAssigned = false;
      },
      render(_gl: WebGLRenderingContext | WebGL2RenderingContext, options: any) {
        const nowMs = performance.now();
        const dt = Math.min(0.1, (nowMs - ctx.lastFrameMs) * 0.001);
        ctx.lastFrameMs = nowMs;
        const t = (nowMs - ctx.t0) * 0.001;
        const st = stateRef.current;

        // 0. Step Rapier 3D earthquake collapse physics (fixed 1/60s accumulator)
        const eq = eqCtrlRef.current;
        if (eq) {
          eq.step(dt);
          const sh = eq.getCameraShake();
          eq.root.position.set(sh[0], -sh[2], sh[1]);
        }

        // 1. Rebuild subdivided 3D rolling floodwater mesh only when mask dirty
        if (ctx.vFlood !== versionRef.current.flood) {
          ctx.vFlood = versionRef.current.flood;
          while (ctx.floodGroup.children.length) {
            const c = ctx.floodGroup.children[0] as THREE.Mesh;
            c.geometry?.dispose();
            ctx.floodGroup.remove(c);
          }
          for (const polyM of st.floodPolysM) {
            if (polyM.length < 3) continue;
            const ring =
              polyM[0][0] === polyM[polyM.length - 1][0] && polyM[0][1] === polyM[polyM.length - 1][1]
                ? polyM.slice(0, -1)
                : polyM;
            const geo = buildFloodGridGeometry(ring, 30);
            if (geo) {
              ctx.floodGroup.add(new THREE.Mesh(geo, ctx.waterMat));
            }
            const rimPts = [...ring, ring[0]].map(([x, y]) => new THREE.Vector3(x, y, 4.6));
            ctx.floodGroup.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(rimPts),
                new THREE.LineBasicMaterial({ color: 0xcff6ff, transparent: true, opacity: 0.92 }),
              ),
            );
          }
        }
        // Smooth animated rising storm surge level (0 -> 1 over 2.2s)
        const surgeElapsed = Math.max(0, (nowMs - floodStartRef.current) * 0.001);
        const surgeTarget = st.floodPolysM.length > 0 ? Math.min(1, 0.25 + surgeElapsed / 2.2) : 0;
        ctx.waterMat.uniforms.uTime.value = t;
        ctx.waterMat.uniforms.uSurge.value = surgeTarget;

        // 2. Rebuild hazard beacons & barricades only when dirty
        if (ctx.vHazard !== versionRef.current.hazard) {
          ctx.vHazard = versionRef.current.hazard;
          while (ctx.hazardGroup.children.length) ctx.hazardGroup.remove(ctx.hazardGroup.children[0]);
          ctx.hazardMeshes.length = 0;
          for (const hp of st.hazardPoints) {
            const [x, y] = localProj.toM(hp.coord[0], hp.coord[1]);
            const beacon = createHazardBeacon(1.3);
            beacon.position.set(x, y, 0);
            ctx.hazardGroup.add(beacon);
            ctx.hazardMeshes.push(beacon);
            if (hp.label !== 'FLOOD HAZARD') {
              const bar = createBarricadeMesh(1.35);
              bar.position.set(x, y, 0);
              bar.rotation.z = hp.headingRad;
              ctx.hazardGroup.add(bar);
            }
          }
        }
        for (const bm of ctx.hazardMeshes) {
          const p1 = (t * 0.9) % 1;
          const r1 = bm.userData.ring1 as THREE.Mesh;
          const r2 = bm.userData.ring2 as THREE.Mesh;
          const tri = bm.userData.triGroup as THREE.Group;
          if (r1) {
            const s1 = 0.6 + p1 * 1.55;
            r1.scale.set(s1, s1, 1);
            (r1.material as THREE.MeshBasicMaterial).opacity = (1 - p1) * 0.9;
          }
          if (r2) {
            const p2 = (p1 + 0.5) % 1;
            const s2 = 0.6 + p2 * 1.65;
            r2.scale.set(s2, s2, 1);
            (r2.material as THREE.MeshBasicMaterial).opacity = (1 - p2) * 0.6;
          }
          if (tri) {
            tri.position.z = Math.sin(t * 3.2) * 3.8;
            tri.rotation.z = Math.sin(t * 1.3) * 0.3;
          }
        }

        // 3. Rebuild animated chevron arrow meshes only when routes dirty
        if (ctx.vRoutes !== versionRef.current.routes) {
          ctx.vRoutes = versionRef.current.routes;
          while (ctx.arrowGroup.children.length) ctx.arrowGroup.remove(ctx.arrowGroup.children[0]);
          ctx.chevrons.length = 0;
          st.routes.forEach((r, rIdx) => {
            if (r.kind === 'suspended' || r.total < 90) return;
            const count = r.kind === 'shuttle' ? Math.min(20, Math.max(6, Math.floor(r.total / 95))) : Math.min(8, Math.max(3, Math.floor(r.total / 340)));
            const col = r.kind === 'shuttle' ? 0xffe066 : r.colorHex;
            for (let k = 0; k < count; k++) {
              const ch = createChevronMesh(col, r.kind === 'shuttle' ? 16 : 11);
              ch.position.z = r.kind === 'shuttle' ? 6.0 : 5.0;
              ctx.arrowGroup.add(ch);
              ctx.chevrons.push({ mesh: ch, routeIdx: rIdx, offsetFrac: k / count });
            }
          });
        }
        for (const ch of ctx.chevrons) {
          const r = st.routes[ch.routeIdx];
          if (!r) continue;
          const speedFrac = (r.kind === 'shuttle' ? 88 : 58) / Math.max(120, r.total);
          const f = (ch.offsetFrac + t * speedFrac) % 1;
          samplePts(r.pts, r.cum, r.total, f * r.total, tmpPos);
          ch.mesh.position.set(tmpPos.x, tmpPos.y, r.kind === 'shuttle' ? 6.0 : 5.0);
          ch.mesh.rotation.z = tmpPos.headingRad;
        }

        // 4. Update 110+ ambient 3D cars on ALL real Panjim OSM roads with SIMULTANEOUS REROUTING!
        const carMesh = ctx.carMesh as THREE.InstancedMesh;
        const lanes = st.trafficLanes;
        const cars = st.cars;
        if (lanes.length > 0 && cars.length > 0) {
          if (!ctx.colorsAssigned) {
            for (let i = 0; i < cars.length; i++) {
              carMesh.setColorAt(i, tmpColor.setHex(cars[i].color));
            }
            if (carMesh.instanceColor) carMesh.instanceColor.needsUpdate = true;
            ctx.colorsAssigned = true;
          }
          const hasHazard = st.floodPolysM.length > 0 || st.closedSegsM.length > 0;
          const isNearClosedSeg = (px: number, py: number) => {
            for (let s = 0; s < st.closedSegsM.length; s++) {
              const [ax, ay, bx, by] = st.closedSegsM[s];
              const abx = bx - ax, aby = by - ay;
              const u = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / Math.max(1e-4, abx * abx + aby * aby)));
              const d = Math.hypot(px - (ax + u * abx), py - (ay + u * aby));
              if (d < 20) return true;
            }
            return false;
          };
          for (let i = 0; i < cars.length; i++) {
            const c = cars[i];
            const lane = lanes[c.laneIdx];
            samplePts(lane.pts, lane.cum, lane.total, c.dist, tmpPos);
            const hit =
              hasHazard &&
              ((st.floodPolysM.length > 0 && inAnyPoly(tmpPos.x, tmpPos.y, st.floodPolysM)) ||
                (st.closedSegsM.length > 0 && isNearClosedSeg(tmpPos.x, tmpPos.y)));
            if (hit) {
              // Actively reroute civilian car onto an open alternative Panjim OSM lane!
              let rerouted = false;
              for (let attempt = 1; attempt <= 6; attempt++) {
                const altIdx = (c.laneIdx + attempt * 13) % lanes.length;
                const alt = lanes[altIdx];
                samplePts(alt.pts, alt.cum, alt.total, alt.total * 0.15, tmpPos);
                const altHit =
                  (st.floodPolysM.length > 0 && inAnyPoly(tmpPos.x, tmpPos.y, st.floodPolysM)) ||
                  (st.closedSegsM.length > 0 && isNearClosedSeg(tmpPos.x, tmpPos.y));
                if (!altHit) {
                  c.laneIdx = altIdx;
                  c.dist = alt.total * 0.15;
                  rerouted = true;
                  break;
                }
              }
              if (!rerouted) {
                samplePts(lane.pts, lane.cum, lane.total, c.dist, tmpPos);
              }
            } else {
              c.dist += c.speed * c.dir * dt;
              if (c.dist > lane.total) c.dist = 0;
              else if (c.dist < 0) c.dist = lane.total;
            }
            const nx = Math.cos(tmpPos.headingRad) * c.laneOffset;
            const ny = Math.sin(tmpPos.headingRad) * c.laneOffset;
            tmpVec.set(tmpPos.x + nx, tmpPos.y + ny, 2.5);
            const angle = c.dir === 1 ? tmpPos.headingRad : tmpPos.headingRad + Math.PI;
            tmpQuat.setFromAxisAngle(zAxis, angle);
            tmpMat.compose(tmpVec, tmpQuat, tmpScale);
            carMesh.setMatrixAt(i, tmpMat);
          }
          carMesh.count = cars.length;
          carMesh.instanceMatrix.needsUpdate = true;
        } else {
          carMesh.count = 0;
        }

        // 4b. Update Emergency Response Stations, Staging Perimeter Markers & 3D Vehicles!
        if (ctx.vResp !== versionRef.current.response) {
          ctx.vResp = versionRef.current.response;
          while (ctx.stationGroup.children.length) ctx.stationGroup.remove(ctx.stationGroup.children[0]);
          while (ctx.stagingGroup.children.length) ctx.stagingGroup.remove(ctx.stagingGroup.children[0]);
          ctx.stationMeshes.length = 0;
          ctx.stagingMeshes.length = 0;

          if (st.respOverlays.showStations) {
            for (const base of st.respStations) {
              const [sx, sy] = localProj.toM(base.location.coordinates[0], base.location.coordinates[1]);
              const sm = createStationMarkerMesh(base.station_type, 0.9);
              sm.position.set(sx, sy, 0);
              ctx.stationGroup.add(sm);
              ctx.stationMeshes.push(sm);
            }
          }
          if (st.respOverlays.showStaging) {
            for (const sp of st.respStaging) {
              const [sx, sy] = localProj.toM(sp.coord[0], sp.coord[1]);
              const sm = createStagingMarkerMesh(1.0);
              sm.position.set(sx, sy, 0);
              ctx.stagingGroup.add(sm);
              ctx.stagingMeshes.push(sm);
            }
          }
        }
        // Subtle station cap bob & staging diamond pulse
        if (!st.respOverlays.reduceEffects) {
          for (let i = 0; i < ctx.stationMeshes.length; i++) {
            const cap = ctx.stationMeshes[i].userData.cap as THREE.Mesh | undefined;
            if (cap) cap.rotation.z = t * 1.4 + i;
          }
          for (let i = 0; i < ctx.stagingMeshes.length; i++) {
            const ring = ctx.stagingMeshes[i].userData.ring as THREE.Mesh | undefined;
            if (ring) {
              const s = 0.85 + Math.sin(t * 3.5 + i) * 0.22;
              ring.scale.set(s, s, 1);
            }
          }
        }

        const activeRespIds = new Set<string>();
        const liveNodeStates: Record<string, { node_id: string }> = {};
        let focusRespCoord: LonLat | null = null;
        let focusRespLabel = '';
        let focusRespColor = '#2dd4bf';
        const flashPhase = Math.floor(t * 6.5) % 2 === 0;

        for (const pm of st.respMissions) {
          const m = pm.mission;
          activeRespIds.add(m.mission_id);
          let vMesh = ctx.respVehicles.get(m.mission_id) as THREE.Group | undefined;
          if (!vMesh) {
            vMesh = createEmergencyVehicleMesh(m.vehicle_type, 3.8);
            ctx.respVehicles.set(m.mission_id, vMesh);
            ctx.respGroup.add(vMesh);
          }

          let vx = pm.stationXY[0];
          let vy = pm.stationXY[1];
          let heading = 0;
          let zElev = 4.4;
          let moving = false;
          let statusWord = 'DISPATCHING';
          let curNodeId = m.origin_node_id;

          if (m.status === 'awaiting_access' || m.legs.length === 0) {
            vx = pm.stationXY[0];
            vy = pm.stationXY[1];
            statusWord = m.status === 'awaiting_access' ? 'AWAITING ACCESS' : 'STANDBY';
          } else if (st.clockSec < m.depart_sim_s || m.status === 'assigned') {
            vx = pm.stationXY[0];
            vy = pm.stationXY[1];
            statusWord = m.status === 'assigned' ? 'READY' : `PREP ${Math.max(0, Math.ceil(m.depart_sim_s - st.clockSec))}s`;
          } else if (st.clockSec >= m.eta_sim_s) {
            vx = pm.stagingXY[0];
            vy = pm.stagingXY[1];
            curNodeId = m.staging_node_id;
            const lastLeg = pm.legs[pm.legs.length - 1];
            samplePts(lastLeg.pts, lastLeg.cum, lastLeg.total, lastLeg.total, tmpPos);
            heading = tmpPos.headingRad;
            zElev = lastLeg.layer >= 1 ? 8.2 : 4.4;
            statusWord = 'ARRIVED ON SCENE';
          } else {
            moving = true;
            // Interpolate exact cumulative distance within the active backend leg!
            let activeLeg = pm.legs[0];
            for (let li = 0; li < pm.legs.length; li++) {
              const lg = pm.legs[li];
              if (st.clockSec >= lg.enter && st.clockSec <= lg.exit) {
                activeLeg = lg;
                break;
              }
              if (st.clockSec > lg.exit) activeLeg = lg;
            }
            const span = Math.max(0.01, activeLeg.exit - activeLeg.enter);
            const frac = Math.max(0, Math.min(1, (st.clockSec - activeLeg.enter) / span));
            samplePts(activeLeg.pts, activeLeg.cum, activeLeg.total, frac * activeLeg.total, tmpPos);
            vx = tmpPos.x;
            vy = tmpPos.y;
            heading = tmpPos.headingRad;
            zElev = activeLeg.layer >= 1 ? 8.2 : 4.4;
            statusWord = `EN ROUTE · T-${Math.max(0, Math.round(m.eta_sim_s - st.clockSec))}s`;
          }

          vMesh.position.set(vx, vy, zElev);
          vMesh.rotation.z = heading;
          liveNodeStates[m.vehicle_id] = { node_id: curNodeId };

          // Rotate wheels when moving + alternate flashing emergency strobes!
          if (moving && !st.respOverlays.reduceEffects) {
            const wheels = vMesh.userData.wheels as THREE.Mesh[] | undefined;
            if (wheels) {
              for (const w of wheels) w.rotation.x += dt * 11;
            }
          }
          const sA = vMesh.userData.strobesA as THREE.Mesh[] | undefined;
          const sB = vMesh.userData.strobesB as THREE.Mesh[] | undefined;
          const showAll = st.respOverlays.reduceEffects;
          if (sA) sA.forEach((sm) => (sm.visible = showAll || flashPhase));
          if (sB) sB.forEach((sm) => (sm.visible = showAll || !flashPhase));

          const coord = localProj.toLngLat(vx, vy);
          if (st.followVehicleId === m.vehicle_id || (!focusRespCoord && moving)) {
            focusRespCoord = coord;
            focusRespLabel = `${m.callsign} · ${statusWord}`;
            focusRespColor = m.route_color || '#2dd4bf';
          }
        }
        if (activeVehicleStatesRef) {
          activeVehicleStatesRef.current = liveNodeStates;
        }
        for (const [mid, mesh] of ctx.respVehicles.entries()) {
          if (!activeRespIds.has(mid)) {
            ctx.respGroup.remove(mesh);
            ctx.respVehicles.delete(mid);
          }
        }

        // 5. Update all 6 KTCL EV 3D buses + emergency recovery shuttles
        const activeIds = new Set<string>();
        let focusBusCoord: LonLat | null = null;
        let focusBusLabel = '';
        let focusBusColor = '#00ff9d';
        let blockedPos: { coord: LonLat; text: string } | null = null;

        for (const r of st.routes) {
          if (r.pts.length < 2) continue;
          activeIds.add(r.id);
          const accent = r.colorHex;
          let bus = ctx.buses.get(r.id) as THREE.Group | undefined;
          if (!bus) {
            bus = createBusMesh(accent, 3.8);
            ctx.buses.set(r.id, bus);
            ctx.busGroup.add(bus);
          } else {
            (bus.userData.accentMat as THREE.MeshBasicMaterial).color.setHex(accent);
            (bus.userData.glassMat as THREE.MeshStandardMaterial).emissive.setHex(accent);
            (bus.userData.roofMat as THREE.MeshStandardMaterial).emissive.setHex(accent);
            (bus.userData.glowMat as THREE.MeshBasicMaterial).color.setHex(accent);
          }

          const rawProg = ((st.clockSec - r.startSec) % Math.max(60, r.durationSec) + r.durationSec) % Math.max(60, r.durationSec);
          let frac = rawProg / Math.max(60, r.durationSec);
          if (r.kind === 'suspended') {
            frac = r.stopFrac;
            samplePts(r.pts, r.cum, r.total, frac * r.total, tmpPos);
            blockedPos = { coord: localProj.toLngLat(tmpPos.x, tmpPos.y), text: 'ROUTE BLOCKED' };
          } else {
            frac = Math.min(r.stopFrac, frac);
            samplePts(r.pts, r.cum, r.total, frac * r.total, tmpPos);
          }
          bus.position.set(tmpPos.x, tmpPos.y, 4.4);
          bus.rotation.z = tmpPos.headingRad;

          if (!focusBusCoord || r.kind === 'shuttle') {
            focusBusCoord = localProj.toLngLat(tmpPos.x, tmpPos.y);
            focusBusLabel = r.kind === 'shuttle' ? `SHUTTLE · ${r.name}` : r.kind === 'suspended' ? `STOPPED · ${r.name}` : `KTCL · ${r.name}`;
            focusBusColor = r.kind === 'shuttle' ? '#ffd166' : r.kind === 'suspended' ? '#ff5555' : `#${accent.toString(16).padStart(6, '0')}`;
          }
        }
        for (const [bid, mesh] of ctx.buses.entries()) {
          if (!activeIds.has(bid)) {
            ctx.busGroup.remove(mesh);
            ctx.buses.delete(bid);
          }
        }

        // Throttled pixel-delta callout updates (~10fps, zero redundant React renders)
        if (nowMs - ctx.lastCalloutT > 100) {
          ctx.lastCalloutT = nowMs;
          const lc = lastCalloutRef.current;
          if (blockedPos) {
            const sp = map.project(blockedPos.coord);
            const rx = Math.round(sp.x), ry = Math.round(sp.y - 44);
            if (Math.abs(rx - lc.bx) >= 2 || Math.abs(ry - lc.by) >= 2 || lc.bl !== blockedPos.text) {
              lc.bx = rx; lc.by = ry; lc.bl = blockedPos.text;
              setBlockedCallout({ x: rx, y: ry, text: blockedPos.text });
            }
          } else if (lc.bl !== '') {
            lc.bl = '';
            setBlockedCallout(null);
          }
          if (focusBusCoord) {
            const sp = map.project(focusBusCoord);
            const rx = Math.round(sp.x), ry = Math.round(sp.y - 38);
            if (Math.abs(rx - lc.fx) >= 2 || Math.abs(ry - lc.fy) >= 2 || lc.fl !== focusBusLabel) {
              lc.fx = rx; lc.fy = ry; lc.fl = focusBusLabel;
              setBusCallout({ x: rx, y: ry, label: focusBusLabel, color: focusBusColor });
            }
          } else if (lc.fl !== '') {
            lc.fl = '';
            setBusCallout(null);
          }
          if (st.followVehicleId && focusRespCoord) {
            map.easeTo({ center: focusRespCoord, duration: 280, easing: (x: number) => x });
          } else if (st.followBus && focusBusCoord) {
            map.easeTo({ center: focusBusCoord, duration: 280, easing: (x: number) => x });
          }
          if (focusRespCoord) {
            const sp = map.project(focusRespCoord);
            const rx = Math.round(sp.x), ry = Math.round(sp.y - 46);
            if (Math.abs(rx - lc.rx) >= 2 || Math.abs(ry - lc.ry) >= 2 || lc.rl !== focusRespLabel) {
              lc.rx = rx; lc.ry = ry; lc.rl = focusRespLabel;
              setRespCallout({ x: rx, y: ry, label: focusRespLabel, color: focusRespColor });
            }
          } else if (lc.rl !== '') {
            lc.rl = '';
            setRespCallout(null);
          }
        }

        const m = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix);
        const l = new THREE.Matrix4().makeTranslation(merc.x, merc.y, merc.z).scale(new THREE.Vector3(scale, -scale, scale));
        ctx.camera.projectionMatrix = m.multiply(l);

        ctx.renderer.resetState();
        ctx.renderer.render(ctx.scene, ctx.camera);
        map.triggerRepaint();
      },
    };

    map.on('load', () => {
      map.addLayer(threeLayer as any);
      setMapReady(true);
    });
    map.on('click', (ev: maplibregl.MapMouseEvent) => {
      if (stateRef.current.editMode === 'earthquake' && map.getLayer('buildings-3d')) {
        const feats = map.queryRenderedFeatures(ev.point, { layers: ['buildings-3d'] });
        if (feats.length && feats[0].id !== undefined) {
          eqSelectBuildRef.current?.(String(feats[0].id));
          return;
        }
      }
      clickCoordRef.current([ev.lngLat.lng, ev.lngLat.lat]);
    });
    (window as any).__rrMap = map;

    return () => {
      setMapReady(false);
      delete (window as any).__rrMap;
      eqCtrlRef.current?.dispose();
      eqCtrlRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [centerKey, hasCityLayers, cityUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.easeTo({ pitch: topDown ? 0 : 62, bearing: topDown ? 0 : -26, duration: 600 });
  }, [topDown, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const palette = getDayPalette(dayProgress);
    map.setPaintProperty('bg', 'background-color', palette.background);
    if (hasCityLayers) {
      map.setPaintProperty('parks-fill', 'fill-color', palette.parks);
      map.setPaintProperty('parks-outline', 'line-color', palette.parksOutline);
      map.setPaintProperty('water-fill', 'fill-color', palette.water);
      map.setPaintProperty('water-glow', 'line-color', palette.waterGlow);
      map.setPaintProperty('roads-minor', 'line-color', palette.minorRoad);
      map.setPaintProperty('roads-major-glow', 'line-color', palette.majorRoadGlow);
      map.setPaintProperty('roads-major-glow', 'line-opacity', palette.majorRoadGlowOpacity);
      map.setPaintProperty('roads-major', 'line-color', palette.majorRoad);
      map.setPaintProperty('roads-bridges', 'line-color', palette.bridge);
      map.setPaintProperty(
        'buildings-3d',
        'fill-extrusion-color',
        [
          'interpolate',
          ['linear'],
          ['get', 'height'],
          0,
          palette.buildings[0],
          12,
          palette.buildings[1],
          24,
          palette.buildings[2],
          40,
          palette.buildings[3],
        ],
      );
    } else {
      map.setPaintProperty('rr-roads-base', 'line-color', palette.fallbackRoad);
    }
  }, [dayProgress, mapReady, hasCityLayers]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const setSrc = (id: string, data: any) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data);
    };
    if (!hasCityLayers && features) {
      setSrc('rr_roads', {
        type: 'FeatureCollection',
        features: features.features.filter((f) => f.geometry.type === 'LineString' && f.properties.is_primary_direction),
      });
    }
    setSrc('rr_closed', { type: 'FeatureCollection', features: closedSegs });
    setSrc('rr_active', {
      type: 'FeatureCollection',
      features: projectedRoutes
        .filter((r) => r.kind === 'active' && r.coords.length >= 2)
        .map((r) => ({
          type: 'Feature',
          properties: { name: r.name, color: `#${r.colorHex.toString(16).padStart(6, '0')}` },
          geometry: { type: 'LineString', coordinates: r.coords },
        })),
    });
    setSrc('rr_shuttle', {
      type: 'FeatureCollection',
      features: projectedRoutes
        .filter((r) => r.kind === 'shuttle' && r.coords.length >= 2)
        .map((r) => ({ type: 'Feature', properties: { name: r.name }, geometry: { type: 'LineString', coordinates: r.coords } })),
    });
    const showRespRoutes = responseOverlays?.showRoutes ?? true;
    setSrc('rr_resp_routes', {
      type: 'FeatureCollection',
      features: showRespRoutes
        ? (responsePlan?.missions || [])
            .filter((m) => m.status !== 'cleared' && m.route_geometry?.coordinates?.length >= 2)
            .map((m) => ({
              type: 'Feature',
              id: m.mission_id,
              properties: { vehicle: m.callsign, type: m.vehicle_type, color: m.route_color || '#2dd4bf' },
              geometry: m.route_geometry,
            }))
        : [],
    });
    setSrc('rr_flood', {
      type: 'FeatureCollection',
      features:
        phase !== 'baseline' && maskSummary
          ? maskSummary.flood_polygons.map((fp, i) => ({
              type: 'Feature',
              id: i,
              properties: {},
              geometry: { type: 'Polygon', coordinates: [fp.polygon] },
            }))
          : [],
    });
    setSrc('rr_draft', {
      type: 'FeatureCollection',
      features:
        editMode === 'flood' && draftPolygon.length >= 2
          ? [
              {
                type: 'Feature',
                properties: {},
                geometry:
                  draftPolygon.length >= 3
                    ? { type: 'Polygon', coordinates: [[...draftPolygon, draftPolygon[0]]] }
                    : { type: 'LineString', coordinates: draftPolygon },
              },
            ]
          : [],
    });
    // Sync MapLibre debris union overlay polygons
    setSrc('rr_debris', {
      type: 'FeatureCollection',
      features:
        phase !== 'baseline' && maskSummary?.debris_footprints
          ? maskSummary.debris_footprints.flatMap((d) =>
              d.polygons_wgs84.map((poly, idx) => ({
                type: 'Feature',
                id: `${d.collapse_id}-${idx}`,
                properties: { collapse_id: d.collapse_id },
                geometry: poly,
              })),
            )
          : [],
    });

    setSrc('rr_pois', {
      type: 'FeatureCollection',
      features: features ? features.features.filter((f) => f.properties.feature_kind === 'facility') : [],
    });
  }, [mapReady, features, closedSegs, projectedRoutes, maskSummary, phase, editMode, draftPolygon, hasCityLayers, highlightSegmentIds, responsePlan, responseOverlays]);

  // Smooth camera focus when clicking a mission card in the Emergency Response panel
  const lastFocusMissionSeq = useRef(-1);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusMissionSeq || focusMissionSeq.seq === lastFocusMissionSeq.current) return;
    lastFocusMissionSeq.current = focusMissionSeq.seq;
    const m = (responsePlan?.missions || []).find((x) => x.mission_id === focusMissionSeq.missionId);
    if (!m) return;
    const target = m.staging_coord || m.station_coord;
    if (target) {
      map.easeTo({ center: target, zoom: 16.5, pitch: 60, bearing: -30, duration: 700 });
    }
  }, [focusMissionSeq, responsePlan, mapReady]);

  // Execute earthquake commands cleanly on the mounted EarthquakeController
  useEffect(() => {
    const eq = eqCtrlRef.current;
    const map = mapRef.current;
    if (!eq || !mapReady || !eqCommand || eqCommand.seq === lastEqSeqRef.current) return;
    lastEqSeqRef.current = eqCommand.seq;

    if (eqCommand.action === 'preview' && eqCommand.config) {
      eq.previewBuilding(eqCommand.config);
      const bs = eqCommand.config.buildings;
      setHiddenBuildingIds(bs.map((b) => b.buildingId));
      if (bs.length > 0) {
        const avgLon = bs.reduce((s, b) => s + b.centroid[0], 0) / bs.length;
        const avgLat = bs.reduce((s, b) => s + b.centroid[1], 0) / bs.length;
        map?.easeTo({
          center: [avgLon, avgLat],
          zoom: bs.length > 1 ? 16.25 : 17.0,
          pitch: 62,
          bearing: -35,
          duration: 850,
        });
      }
    } else if (eqCommand.action === 'simulate' && eqCommand.config) {
      const bs = eqCommand.config.buildings;
      setHiddenBuildingIds(bs.map((b) => b.buildingId));
      if (bs.length > 0) {
        const avgLon = bs.reduce((s, b) => s + b.centroid[0], 0) / bs.length;
        const avgLat = bs.reduce((s, b) => s + b.centroid[1], 0) / bs.length;
        map?.easeTo({
          center: [avgLon, avgLat],
          zoom: bs.length > 1 ? 16.35 : 17.15,
          pitch: 64,
          bearing: -38,
          duration: 750,
        });
      }
      void eq.prepareAndStart(eqCommand.config, eqCommand.simTimeSec ?? clockSec);
    } else if (eqCommand.action === 'clear') {
      eq.markCleared();
      // Deliberately keep ruined buildings hidden/absent until full reset per spec!
    } else if (eqCommand.action === 'reset') {
      eq.reset();
      setHiddenBuildingIds([]);
    }
  }, [eqCommand, mapReady, clockSec]);

  // Atomic hide/restore of selected building(s) inside the static MapLibre extrusion layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.getLayer('buildings-3d')) return;
    if (hiddenBuildingIds.length > 0) {
      map.setFilter('buildings-3d', ['!', ['in', ['to-string', ['id']], ['literal', hiddenBuildingIds]]]);
    } else {
      map.setFilter('buildings-3d', null);
    }
  }, [hiddenBuildingIds, mapReady]);

  if (webglError) {
    return (
      <div className="webgl-fallback">
        <p>{webglError}</p>
      </div>
    );
  }

  return (
    <div className="city3d-wrap">
      <div ref={containerRef} className={`city3d-canvas ${editMode === 'flood' ? 'cursor-crosshair' : ''}`} />
      <div className="city3d-vignette" style={{ opacity: dayProgress / 100 }} />
      {blockedCallout && (
        <div
          className="callout-blocked"
          style={{ transform: `translate(${blockedCallout.x}px, ${blockedCallout.y}px) translate(-50%, -100%)` }}
        >
          ▲ {blockedCallout.text}
        </div>
      )}
      {respCallout && (
        <div
          className="callout-bus"
          style={{
            borderColor: respCallout.color,
            color: respCallout.color,
            background: 'rgba(6, 16, 26, 0.90)',
            fontWeight: 700,
            transform: `translate(${respCallout.x}px, ${respCallout.y}px) translate(-50%, -100%)`,
          }}
        >
          {respCallout.label}
        </div>
      )}
      {busCallout && !blockedCallout && !respCallout && (
        <div
          className="callout-bus"
          style={{
            borderColor: busCallout.color,
            color: busCallout.color,
            transform: `translate(${busCallout.x}px, ${busCallout.y}px) translate(-50%, -100%)`,
          }}
        >
          {busCallout.label}
        </div>
      )}
    </div>
  );
};
