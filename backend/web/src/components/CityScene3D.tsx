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
import {
  animateVehicleRig,
  createGlbVehicleRig,
  mapResponseTypeToGlbKey,
  preloadAllGlbVehicles,
  setRigSelected,
  type GlbVehicleKey,
  type VehicleRig,
} from '../simulation/response/glbVehicles';
import {
  RealisticTrafficEngine,
  buildTrafficGraph,
  dampAngle,
  samplePolylinePose,
  wrapAngleRad,
} from '../simulation/traffic/trafficEngine';
import {
  FollowCameraController,
  type FollowPose,
} from '../simulation/camera/followCamera';
import {
  FACILITY_CATEGORIES,
  FACILITY_CATEGORY_ORDER,
  buildFacilityIconImage,
  type FacilityCategory,
} from '../simulation/facilities/facilityIcons';
import type {
  CivilianVehicleSummary,
  FacilityItem,
  LiveVehicleHudInfo,
  ResponseMission,
  ResponseOverlays,
  ResponsePlanData,
  ResponseStation,
  ResponseVehicle,
} from '../simulation/response/types';
import {
  DIVERSION_ROUTE_COLORS,
  type AlternativeRoutesResponse,
  type EvacuationPlan,
  type HeatmapMode,
  type RedistributionResponse,
  type RouteFocusMode,
} from '../simulation/diversion/types';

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
  onFollowVehicle?: (vehicleId: string | null) => void;
  onFollowHudUpdate?: (info: LiveVehicleHudInfo | null) => void;
  onCivilianVehiclesUpdate?: (list: CivilianVehicleSummary[]) => void;
  onLiveDelaysUpdate?: (delays: Record<string, number>) => void;
  focusMissionSeq?: { seq: number; missionId: string } | null;
  activeVehicleStatesRef?: React.MutableRefObject<Record<string, { node_id: string }>>;
  facilities?: FacilityItem[];
  visibleFacilityCategories?: Record<FacilityCategory, boolean>;
  selectedFacilityId?: string | null;
  onSelectFacility?: (facilityId: string) => void;
  focusFacilitySeq?: { seq: number; coord: LonLat; zoom?: number } | null;
  /** Dynamic diversion, 7-color route overlays, heatmap & evacuation props */
  diversionComparison?: AlternativeRoutesResponse | null;
  redistribution?: RedistributionResponse | null;
  evacuationPlan?: EvacuationPlan | null;
  routeFocusMode?: RouteFocusMode;
  heatmapMode?: HeatmapMode;
  autoDiversion?: boolean;
  applyDiversionSeq?: { seq: number; clear?: boolean } | null;
  focusRouteBoundsSeq?: { seq: number; coords: LonLat[] } | null;
  onLiveTrafficStats?: (stats: {
    activeVehicles: number;
    vehiclesRerouted: number;
    noRouteCount: number;
    avgSpeedKmh: number;
    roadsOverCapacity: number;
  }) => void;
  onSelectVehicleForComparison?: (vehicleId: string) => void;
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

interface ProjectedRespLeg {
  pts: THREE.Vector2[];
  cum: number[];
  total: number;
  enter: number;
  exit: number;
  layer: number;
  edgeId: string;
  isDriveway: boolean;
  highway: string;
}

interface ProjectedRespMission {
  mission: ResponseMission;
  legs: ProjectedRespLeg[];
  /** Unified polyline across driveway + all street legs with cumulative arc lengths in metres */
  fullPts: THREE.Vector2[];
  fullCum: number[];
  fullTotalM: number;
  legEndDist: number[];
  stationXY: [number, number];
  parkingXY: [number, number];
  entranceXY: [number, number];
  stagingXY: [number, number];
}

interface RespMotionState {
  distM: number;
  speedMps: number;
  accelMps2: number;
  headingRad: number;
  x: number;
  y: number;
  z: number;
  delaySec: number;
  missionId: string;
  initialized: boolean;
  wheelSpinRad: number;
}

interface BgCar {
  edgeIdx: number;
  dist: number;
  speed: number;
  color: number;
}

function buildLocalProjector(originLon: number, originLat: number) {
  const m0 = maplibregl.MercatorCoordinate.fromLngLat([originLon, originLat], 0);
  const scale = m0.meterInMercatorCoordinateUnits();
  return {
    toM: (lon: number, lat: number): [number, number] => {
      const m = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
      return [(m.x - m0.x) / scale, -(m.y - m0.y) / scale];
    },
    toLngLat: (x: number, y: number): LonLat => {
      const m = new maplibregl.MercatorCoordinate(m0.x + x * scale, m0.y - y * scale, 0);
      const ll = m.toLngLat();
      return [ll.lng, ll.lat];
    },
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
      if (d < 0.3) continue;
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

const BG_CAR_COLORS = [0xeef6fa, 0xcbd5e1, 0xfacc15, 0xf59e0b, 0x38bdf8, 0x94a3b8, 0xe2e8f0, 0x64748b];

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
  labelColor: string;
  labelHalo: string;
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
      majorRoad: '#6b828a',
      bridge: '#28718e',
      fallbackRoad: '#718890',
      buildings: ['#f0eee6', '#dfe1d7', '#cbd5cf', '#b8c8c3'],
      majorRoadGlowOpacity: 0.12,
      labelColor: '#132f3a',
      labelHalo: 'rgba(255,255,255,0.92)',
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
      majorRoad: '#7d756c',
      bridge: '#39798b',
      fallbackRoad: '#817970',
      buildings: ['#f1e7d5', '#e3d8c6', '#d3cbbb', '#c3c4b8'],
      majorRoadGlowOpacity: 0.1,
      labelColor: '#2c2218',
      labelHalo: 'rgba(255,250,240,0.92)',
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
      labelColor: '#ffffff',
      labelHalo: 'rgba(15,23,42,0.88)',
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
      labelColor: '#eef8fc',
      labelHalo: 'rgba(4,12,20,0.92)',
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
  const color = (key: 'background' | 'parks' | 'parksOutline' | 'water' | 'waterGlow' | 'minorRoad' | 'majorRoadGlow' | 'majorRoad' | 'bridge' | 'fallbackRoad' | 'labelColor') =>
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
    labelColor: value >= 55 ? '#f8fafc' : '#132f3a',
    labelHalo: value >= 55 ? 'rgba(6,16,26,0.92)' : 'rgba(255,255,255,0.92)',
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
  onFollowVehicle,
  onFollowHudUpdate,
  onCivilianVehiclesUpdate,
  onLiveDelaysUpdate,
  focusMissionSeq,
  activeVehicleStatesRef,
  facilities = [],
  visibleFacilityCategories,
  selectedFacilityId,
  onSelectFacility,
  focusFacilitySeq,
  diversionComparison,
  redistribution,
  evacuationPlan,
  routeFocusMode = 'all',
  heatmapMode = 'off',
  autoDiversion = true,
  applyDiversionSeq,
  focusRouteBoundsSeq,
  onLiveTrafficStats,
  onSelectVehicleForComparison,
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
  const onFollowVehicleRef = useRef(onFollowVehicle);
  onFollowVehicleRef.current = onFollowVehicle;
  const onFollowHudUpdateRef = useRef(onFollowHudUpdate);
  onFollowHudUpdateRef.current = onFollowHudUpdate;
  const onCivUpdateRef = useRef(onCivilianVehiclesUpdate);
  onCivUpdateRef.current = onCivilianVehiclesUpdate;
  const onDelaysRef = useRef(onLiveDelaysUpdate);
  onDelaysRef.current = onLiveDelaysUpdate;
  const onSelectFacilityRef = useRef(onSelectFacility);
  onSelectFacilityRef.current = onSelectFacility;
  const onLiveTrafficStatsRef = useRef(onLiveTrafficStats);
  onLiveTrafficStatsRef.current = onLiveTrafficStats;
  const onSelectVehCompRef = useRef(onSelectVehicleForComparison);
  onSelectVehCompRef.current = onSelectVehicleForComparison;

  const followCamRef = useRef<FollowCameraController>(new FollowCameraController());
  const trafficRef = useRef<RealisticTrafficEngine>(new RealisticTrafficEngine());
  const prevFollowPropRef = useRef<string | null>(null);
  const prevClockRef = useRef<number>(clockSec);

  const lastEqSeqRef = useRef<number>(-1);
  const [hiddenBuildingIds, setHiddenBuildingIds] = useState<string[]>([]);
  const lastCalloutRef = useRef({ bx: -999, by: -999, bl: '', fx: -999, fy: -999, fl: '', rx: -999, ry: -999, rl: '' });
  const versionRef = useRef({ flood: 0, hazard: 0, routes: 0, response: 0 });
  const floodStartRef = useRef<number>(0);

  // Live screen-pickable vehicle registry updated every frame for click-to-follow!
  const pickableVehiclesRef = useRef<{ vehicleId: string; coord: LonLat; z: number }[]>([]);
  // Live followable pose cache for debug/inspection
  const livePosesRef = useRef<Map<string, FollowPose>>(new Map());
  const respMotionRef = useRef<Map<string, RespMotionState>>(new Map());
  const divLayerCountsRef = useRef({ orig: 0, alts: 0, evac: 0, heatmap: 0, facInc: 0 });

  const stateRef = useRef({
    routes: [] as ProjectedRoute[],
    floodPolys: [] as LonLat[][],
    floodPolysM: [] as [number, number][][],
    closedSegsM: [] as [number, number, number, number][],
    congestedSegsM: [] as [number, number, number, number][],
    diversionChevrons: [] as { pts: THREE.Vector2[]; cum: number[]; total: number; colorHex: number; speed: number }[],
    hazardPoints: [] as { coord: LonLat; headingRad: number; label: string }[],
    phase,
    clockSec,
    followBus,
    followVehicleId: followVehicleId ?? null,
    editMode,
    bgCars: [] as BgCar[],
    respMissions: [] as ProjectedRespMission[],
    respStations: [] as ResponseStation[],
    respFleet: [] as ResponseVehicle[],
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

  const hasCityLayers = Boolean(manifest.map_assets.city_layers_url);
  const cityUrl = manifest.map_assets.city_layers_url || '/city';
  const centerKey = manifest.center.join(',');

  // Load road graph for GLB civilian traffic + distant instanced traffic + building footprints for chase camera wall check
  useEffect(() => {
    void preloadAllGlbVehicles();
    if (!hasCityLayers) {
      trafficRef.current.loadGraph({ nodes: [], edges: [] }, 0);
      stateRef.current.bgCars = [];
      return;
    }
    let cancelled = false;
    fetch(`${cityUrl}/traffic_lanes.json`)
      .then((r) => (r.ok ? r.json() : []))
      .then((raw: { coords: LonLat[]; oneway: boolean; hw: string }[]) => {
        if (cancelled) return;
        const projectedLanes: { pts: THREE.Vector2[]; cum: number[]; total: number; oneway: boolean; hw: string }[] = [];
        for (const item of raw) {
          if (!item.coords || item.coords.length < 2) continue;
          const pr = projectCoords(item.coords, proj.toM);
          if (pr.total >= 28) {
            projectedLanes.push({ ...pr, oneway: item.oneway, hw: item.hw });
          }
        }
        const graph = buildTrafficGraph(projectedLanes);
        trafficRef.current.loadGraph(graph, 44);

        // Background distant instanced fleet (lightweight silhouettes on outer lanes)
        const bg: BgCar[] = [];
        if (graph.edges.length > 0) {
          const totalBg = Math.min(48, Math.max(20, Math.floor(graph.edges.length * 0.1)));
          for (let i = 0; i < totalBg; i++) {
            const edgeIdx = (i * 11 + 5) % graph.edges.length;
            const edge = graph.edges[edgeIdx];
            bg.push({
              edgeIdx,
              dist: edge.total * (((i * 0.41) % 0.86) + 0.07),
              speed: 7.5 + (i % 6) * 1.1,
              color: BG_CAR_COLORS[i % BG_CAR_COLORS.length],
            });
          }
        }
        stateRef.current.bgCars = bg;
      })
      .catch(() => {});

    fetch(`${cityUrl}/buildings.geojson`)
      .then((r) => (r.ok ? r.json() : null))
      .then((gj) => {
        if (!cancelled && gj) {
          followCamRef.current.setBuildingFootprints(gj, proj.toM);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [hasCityLayers, cityUrl, proj]);

  // Update flood/debris hazard state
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
    stateRef.current.closedSegsM = closedSegs.map((f) => {
      const cs = (f.geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates;
      const [ax, ay] = proj.toM(cs[0][0], cs[0][1]);
      const [bx, by] = proj.toM(cs[cs.length - 1][0], cs[cs.length - 1][1]);
      return [ax, ay, bx, by];
    });
    // Also record congested road segments (orange) so civilian traffic slows & redistributes around them
    const congIds = new Set(maskSummary?.congested_segment_ids || []);
    const congM: [number, number, number, number][] = [];
    if (congIds.size > 0 && features) {
      for (const f of features.features) {
        if (f.geometry.type !== 'LineString') continue;
        const sid = String(f.id || f.properties.id);
        if (!congIds.has(sid)) continue;
        const cs = (f.geometry as { type: 'LineString'; coordinates: LonLat[] }).coordinates;
        if (cs.length < 2) continue;
        const [ax, ay] = proj.toM(cs[0][0], cs[0][1]);
        const [bx, by] = proj.toM(cs[cs.length - 1][0], cs[cs.length - 1][1]);
        congM.push([ax, ay, bx, by]);
      }
    }
    stateRef.current.congestedSegsM = congM;
    versionRef.current.flood++;
  }, [phase, maskSummary, closedSegs, proj]);

  // Project emergency response missions, stations, fleet & unified cumulative arc lengths
  useEffect(() => {
    const stations = responsePlan?.stations || [];
    const fleet = responsePlan?.fleet || [];
    const missions = (responsePlan?.missions || []).filter((m) => m.status !== 'cleared');
    const stagingPts = (responsePlan?.incidents || []).flatMap((inc) =>
      (inc.staging_points || []).map((sp) => ({
        coord: sp.location.coordinates as LonLat,
        label: sp.label,
      })),
    );
    stateRef.current.respStations = stations;
    stateRef.current.respFleet = fleet;
    stateRef.current.respStaging = stagingPts;
    stateRef.current.respMissions = missions.map((m) => {
      const legs: ProjectedRespLeg[] = (m.legs || []).map((lg) => {
        const pr = projectCoords(lg.geometry.coordinates, proj.toM);
        return {
          ...pr,
          enter: lg.enter_sim_time,
          exit: lg.exit_sim_time,
          layer: lg.layer || 0,
          edgeId: lg.edge_id,
          isDriveway: Boolean(lg.is_driveway || lg.highway === 'driveway'),
          highway: lg.highway || 'road',
        };
      });

      const fullPts: THREE.Vector2[] = [];
      const fullCum: number[] = [];
      const legEndDist: number[] = [];
      let totalM = 0;
      for (const lg of legs) {
        for (const p of lg.pts) {
          if (fullPts.length > 0) {
            const d = p.distanceTo(fullPts[fullPts.length - 1]);
            if (d < 0.25) continue;
            totalM += d;
          }
          fullPts.push(p.clone());
          fullCum.push(totalM);
        }
        legEndDist.push(totalM);
      }

      const parkCoord = m.parking_coord || m.entrance_coord || m.station_coord;
      const entCoord = m.entrance_coord || m.station_coord;
      return {
        mission: m,
        legs,
        fullPts,
        fullCum,
        fullTotalM: totalM,
        legEndDist,
        stationXY: proj.toM(m.station_coord[0], m.station_coord[1]),
        parkingXY: proj.toM(parkCoord[0], parkCoord[1]),
        entranceXY: proj.toM(entCoord[0], entCoord[1]),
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

  // Detect timeline seek/reset jumps -> snap follow camera & response vehicle smoothing!
  useEffect(() => {
    const jump = Math.abs(clockSec - prevClockRef.current);
    prevClockRef.current = clockSec;
    stateRef.current.phase = phase;
    stateRef.current.clockSec = clockSec;
    stateRef.current.followBus = followBus;
    stateRef.current.editMode = editMode;
    if (jump > 8) {
      followCamRef.current.snap();
      for (const ms of respMotionRef.current.values()) {
        ms.initialized = false;
        ms.delaySec = 0;
      }
    }
  }, [phase, clockSec, followBus, editMode]);

  // Sync single authoritative FollowCameraController with followedVehicleId prop
  useEffect(() => {
    const map = mapRef.current;
    const nextId = followVehicleId ?? null;
    const prevId = prevFollowPropRef.current;
    if (nextId === prevId) return;
    prevFollowPropRef.current = nextId;
    if (!map) return;

    if (nextId) {
      followCamRef.current.follow(map, nextId);
    } else {
      followCamRef.current.release(map, true);
      onFollowHudUpdateRef.current?.(null);
    }
  }, [followVehicleId, mapReady]);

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
        glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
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
          rr_heatmap: { type: 'geojson', data: EMPTY_FC as any },
          rr_diversion_orig: { type: 'geojson', data: EMPTY_FC as any },
          rr_diversion_alts: { type: 'geojson', data: EMPTY_FC as any },
          rr_evacuation: { type: 'geojson', data: EMPTY_FC as any },
          rr_fac_incident_zone: { type: 'geojson', data: EMPTY_FC as any },
          rr_driveways: { type: 'geojson', data: EMPTY_FC as any },
          rr_flood: { type: 'geojson', data: EMPTY_FC as any },
          rr_debris: { type: 'geojson', data: EMPTY_FC as any },
          rr_draft: { type: 'geojson', data: EMPTY_FC as any },
          rr_facilities: {
            type: 'geojson',
            data: EMPTY_FC as any,
            cluster: true,
            clusterMaxZoom: 15,
            clusterRadius: 42,
          },
          rr_facilities_pinned: {
            type: 'geojson',
            data: EMPTY_FC as any,
          },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': initialPalette.background } },
          ...(hasCityLayers
            ? ([
                { id: 'parks-fill', type: 'fill', source: 'city_parks', paint: { 'fill-color': initialPalette.parks, 'fill-opacity': 0.88 } },
                { id: 'parks-outline', type: 'line', source: 'city_parks', paint: { 'line-color': initialPalette.parksOutline, 'line-width': 1, 'line-opacity': 0.55 } },
                { id: 'water-fill', type: 'fill', source: 'city_water', paint: { 'fill-color': initialPalette.water, 'fill-opacity': 0.96 } },
                { id: 'water-glow', type: 'line', source: 'city_water', paint: { 'line-color': initialPalette.waterGlow, 'line-width': 2.5, 'line-opacity': 0.65 } },
                {
                  id: 'roads-minor',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['!', ['in', ['get', 'highway'], ['literal', ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']]]],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.minorRoad, 'line-width': ['interpolate', ['exponential', 1.8], ['zoom'], 13, 1.8, 16, 6.8, 19, 26, 21, 68] },
                },
                {
                  id: 'roads-major-glow',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['in', ['get', 'highway'], ['literal', ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']]],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.majorRoadGlow, 'line-width': ['interpolate', ['exponential', 1.8], ['zoom'], 13, 6.0, 16, 16.0, 20, 62], 'line-blur': 4, 'line-opacity': initialPalette.majorRoadGlowOpacity },
                },
                {
                  id: 'roads-major',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['in', ['get', 'highway'], ['literal', ['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']]],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.majorRoad, 'line-width': ['interpolate', ['exponential', 1.8], ['zoom'], 13, 3.6, 16, 12.0, 19, 44, 21, 108] },
                },
                {
                  id: 'roads-bridges',
                  type: 'line',
                  source: 'city_roads',
                  filter: ['==', ['get', 'bridge'], true],
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': initialPalette.bridge, 'line-width': ['interpolate', ['exponential', 1.8], ['zoom'], 13, 4.0, 16, 13.0, 19, 46, 21, 112] },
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
                { id: 'rr-roads-base', type: 'line', source: 'rr_roads', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': initialPalette.fallbackRoad, 'line-width': 6 } },
              ] as maplibregl.LayerSpecification[])),
          { id: 'rr-draft-fill', type: 'fill', source: 'rr_draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#2ca8ff', 'fill-opacity': 0.25 } },
          { id: 'rr-draft-line', type: 'line', source: 'rr_draft', paint: { 'line-color': '#6ad0ff', 'line-width': 2.5, 'line-dasharray': [2, 2] } },
          { id: 'rr-flood-rim', type: 'line', source: 'rr_flood', paint: { 'line-color': '#8ee4ff', 'line-width': 4, 'line-blur': 4, 'line-opacity': 0.85 } },
          { id: 'rr-debris-fill', type: 'fill', source: 'rr_debris', paint: { 'fill-color': '#ff6b35', 'fill-opacity': 0.28 } },
          { id: 'rr-debris-rim', type: 'line', source: 'rr_debris', paint: { 'line-color': '#ffaa44', 'line-width': 2.5, 'line-dasharray': [2, 1.5] } },
          { id: 'rr-active-glow', type: 'line', source: 'rr_active', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 13, 'line-blur': 7, 'line-opacity': 0.28 } },
          { id: 'rr-active-core', type: 'line', source: 'rr_active', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.6, 'line-opacity': 0.88 } },
          { id: 'rr-shuttle-glow', type: 'line', source: 'rr_shuttle', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff9d00', 'line-width': 18, 'line-blur': 10, 'line-opacity': 0.5 } },
          { id: 'rr-shuttle-core', type: 'line', source: 'rr_shuttle', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffd166', 'line-width': 5.8, 'line-opacity': 0.96 } },
          { id: 'rr-driveways', type: 'line', source: 'rr_driveways', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.0, 'line-dasharray': [1.6, 1.2], 'line-opacity': 0.94 } },
          // Dynamic before/after/live traffic congestion heatmap
          { id: 'rr-heatmap-glow', type: 'line', source: 'rr_heatmap', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 8, 17, 22], 'line-blur': 6, 'line-opacity': 0.58 } },
          { id: 'rr-heatmap-core', type: 'line', source: 'rr_heatmap', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.5, 17, 9], 'line-opacity': 0.9 } },
          // Facility disaster highlight zone polygon
          { id: 'rr-fac-inc-fill', type: 'fill', source: 'rr_fac_incident_zone', paint: { 'fill-color': '#EF4444', 'fill-opacity': 0.22 } },
          { id: 'rr-fac-inc-rim', type: 'line', source: 'rr_fac_incident_zone', paint: { 'line-color': '#F97316', 'line-width': 3.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.95 } },
          // Original affected route (faded dashed red/orange so user sees WHY vehicle diverted!)
          { id: 'rr-div-orig-casing', type: 'line', source: 'rr_diversion_orig', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.45 } },
          { id: 'rr-div-orig-core', type: 'line', source: 'rr_diversion_orig', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.8, 'line-dasharray': [2.2, 1.8], 'line-opacity': 0.78 } },
          // Alternative routes (Blue = Recommended, Purple = Secondary) with crisp white outlines & labels!
          { id: 'rr-div-alt-casing', type: 'line', source: 'rr_diversion_alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 11, 'line-opacity': 0.85 } },
          { id: 'rr-div-alt-glow', type: 'line', source: 'rr_diversion_alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 18, 'line-blur': 7, 'line-opacity': 0.4 } },
          { id: 'rr-div-alt-core', type: 'line', source: 'rr_diversion_alts', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 6.0, 'line-opacity': 0.98 } },
          {
            id: 'rr-div-alt-labels',
            type: 'symbol',
            source: 'rr_diversion_alts',
            layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-size': 11, 'text-offset': [0, -1.0], 'text-keep-upright': true },
            paint: { 'text-color': '#0f172a', 'text-halo-color': '#ffffff', 'text-halo-width': 2.0 },
          },
          // Intelligent Evacuation routes (Cyan #06B6D4)
          { id: 'rr-evac-casing', type: 'line', source: 'rr_evacuation', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 10.5, 'line-opacity': 0.88 } },
          { id: 'rr-evac-glow', type: 'line', source: 'rr_evacuation', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': DIVERSION_ROUTE_COLORS.evacuation, 'line-width': 18, 'line-blur': 7, 'line-opacity': 0.45 } },
          { id: 'rr-evac-core', type: 'line', source: 'rr_evacuation', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': DIVERSION_ROUTE_COLORS.evacuation, 'line-width': 5.8, 'line-opacity': 0.98 } },
          {
            id: 'rr-evac-labels',
            type: 'symbol',
            source: 'rr_evacuation',
            layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-size': 11, 'text-offset': [0, -1.0], 'text-keep-upright': true },
            paint: { 'text-color': '#083344', 'text-halo-color': '#ecfeff', 'text-halo-width': 2.0 },
          },
          // Emergency vehicle access corridor (Yellow #EAB308 with crisp dark outline!)
          { id: 'rr-resp-casing', type: 'line', source: 'rr_resp_routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0f172a', 'line-width': 9.5, 'line-opacity': 0.55 } },
          { id: 'rr-resp-glow', type: 'line', source: 'rr_resp_routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': DIVERSION_ROUTE_COLORS.emergency, 'line-width': 16, 'line-blur': 6, 'line-opacity': 0.42 } },
          { id: 'rr-resp-core', type: 'line', source: 'rr_resp_routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': DIVERSION_ROUTE_COLORS.emergency, 'line-width': 5.2, 'line-opacity': 0.98 } },
          { id: 'rr-closed-glow', type: 'line', source: 'rr_closed', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff2222', 'line-width': 18, 'line-blur': 8, 'line-opacity': 0.5 } },
          { id: 'rr-closed-core', type: 'line', source: 'rr_closed', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff4848', 'line-width': 6.0, 'line-dasharray': [2.2, 1.4], 'line-opacity': 0.98 } },
          // Facility cluster circles
          {
            id: 'rr-fac-clusters',
            type: 'circle',
            source: 'rr_facilities',
            filter: ['has', 'point_count'],
            paint: {
              'circle-color': ['step', ['get', 'point_count'], '#0891B2', 5, '#6366F1', 10, '#183a27'],
              'circle-radius': ['step', ['get', 'point_count'], 16, 5, 20, 10, 24],
              'circle-stroke-width': 2.5,
              'circle-stroke-color': '#ffffff',
            },
          },
          {
            id: 'rr-fac-cluster-count',
            type: 'symbol',
            source: 'rr_facilities',
            filter: ['has', 'point_count'],
            layout: {
              'text-field': '{point_count_abbreviated}',
              'text-size': 12,
              'text-allow-overlap': true,
            },
            paint: { 'text-color': '#ffffff' },
          },
          // Unclustered facility sprite markers (offline canvas icons!)
          {
            id: 'rr-fac-symbols',
            type: 'symbol',
            source: 'rr_facilities',
            filter: ['!', ['has', 'point_count']],
            layout: {
              'icon-image': ['concat', 'fac-', ['get', 'category']],
              'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.34, 16, 0.48, 19, 0.58],
              'icon-anchor': 'bottom',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': ['step', ['zoom'], '', 15, ['get', 'name']],
              'text-size': 11,
              'text-offset': [0, 0.35],
              'text-anchor': 'top',
              'text-max-width': 12,
              'text-optional': true,
            },
            paint: {
              'text-color': initialPalette.labelColor,
              'text-halo-color': initialPalette.labelHalo,
              'text-halo-width': 1.6,
            },
          },
          // Always-visible pinned/selected/dispatching facility markers (bypasses filter & clustering!)
          {
            id: 'rr-fac-pinned-ring',
            type: 'circle',
            source: 'rr_facilities_pinned',
            paint: {
              'circle-radius': 18,
              'circle-color': ['get', 'color'],
              'circle-opacity': 0.25,
              'circle-stroke-width': 2.5,
              'circle-stroke-color': ['get', 'color'],
            },
          },
          {
            id: 'rr-fac-pinned-symbols',
            type: 'symbol',
            source: 'rr_facilities_pinned',
            layout: {
              'icon-image': ['concat', 'fac-', ['get', 'category']],
              'icon-size': 0.56,
              'icon-anchor': 'bottom',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
              'text-field': ['get', 'name'],
              'text-size': 11.5,
              'text-offset': [0, 0.45],
              'text-anchor': 'top',
              'text-allow-overlap': true,
            },
            paint: {
              'text-color': initialPalette.labelColor,
              'text-halo-color': initialPalette.labelHalo,
              'text-halo-width': 2.0,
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
        maxPitch: 85, // Allow true third-person chase camera pitch (~79-82°)
        maxZoom: 24,  // Allow true 9 m / 14 m close chase distance without clamping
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

        scene.add(new THREE.AmbientLight(0xffffff, 1.15));
        const key = new THREE.DirectionalLight(0xfffdf5, 1.75);
        key.position.set(160, -140, 280);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xc7e8ff, 0.85);
        rim.position.set(-180, 220, 140);
        scene.add(rim);

        const floodGroup = new THREE.Group();
        const arrowGroup = new THREE.Group();
        const hazardGroup = new THREE.Group();
        const busGroup = new THREE.Group();
        const stationGroup = new THREE.Group();
        const stagingGroup = new THREE.Group();
        const respGroup = new THREE.Group();
        const civGroup = new THREE.Group();

        const eqCtrl = new EarthquakeController();
        eqCtrl.setCallbacks(
          (ph, fps, st) => eqDebrisCbRef.current?.(ph, fps, st),
          (tel) => eqTelCbRef.current?.(tel),
        );
        eqCtrl.root.rotation.x = Math.PI / 2;
        eqCtrlRef.current = eqCtrl;
        scene.add(floodGroup, arrowGroup, hazardGroup, busGroup, stationGroup, stagingGroup, respGroup, civGroup, eqCtrl.root);

        // Lightweight instanced mesh for distant background fleet
        const MAX_BG = 60;
        const carGeo = createCarGeometry(1.1);
        const carMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
        const bgCarMesh = new THREE.InstancedMesh(carGeo, carMat, MAX_BG);
        bgCarMesh.count = 0;
        bgCarMesh.frustumCulled = false;
        scene.add(bgCarMesh);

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
        ctx.civGroup = civGroup;
        ctx.bgCarMesh = bgCarMesh;
        ctx.waterMat = waterMat;
        ctx.buses = new Map<string, THREE.Group>();
        ctx.respRigs = new Map<string, VehicleRig>();
        ctx.respPending = new Set<string>();
        ctx.respProcedural = new Map<string, THREE.Group>();
        ctx.civRigs = new Map<string, VehicleRig>();
        ctx.civPending = new Set<string>();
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
        ctx.lastUiSyncT = 0;
        ctx.bgColorsAssigned = false;
        ctx.disposed = false;
      },
      onRemove() {
        ctx.disposed = true;
      },
      render(_gl: WebGLRenderingContext | WebGL2RenderingContext, options: any) {
        if (ctx.disposed) return;
        const nowMs = performance.now();
        const dt = Math.min(0.08, Math.max(0.001, (nowMs - ctx.lastFrameMs) * 0.001));
        ctx.lastFrameMs = nowMs;
        const t = (nowMs - ctx.t0) * 0.001;
        const st = stateRef.current;

        // Helper: spawn a GLB rig asynchronously once per unique vehicleId
        const ensureRespGlb = (vid: string, key: GlbVehicleKey, haloColor: number) => {
          if (ctx.respRigs.has(vid) || ctx.respPending.has(vid)) return;
          ctx.respPending.add(vid);
          createGlbVehicleRig(key, { isEmergency: true, haloColor, vehicleId: vid })
            .then((rig) => {
              ctx.respPending.delete(vid);
              if (ctx.disposed) return;
              ctx.respRigs.set(vid, rig);
              ctx.respGroup.add(rig.root);
            })
            .catch(() => {
              ctx.respPending.delete(vid);
            });
        };

        const ensureCivGlb = (vid: string, key: GlbVehicleKey) => {
          if (ctx.civRigs.has(vid) || ctx.civPending.has(vid)) return;
          ctx.civPending.add(vid);
          createGlbVehicleRig(key, { isEmergency: false, vehicleId: vid })
            .then((rig) => {
              ctx.civPending.delete(vid);
              if (ctx.disposed) return;
              ctx.civRigs.set(vid, rig);
              ctx.civGroup.add(rig.root);
            })
            .catch(() => {
              ctx.civPending.delete(vid);
            });
        };

        // 0. Step Rapier 3D earthquake collapse physics
        const eq = eqCtrlRef.current;
        if (eq) {
          eq.step(dt);
          const sh = eq.getCameraShake();
          eq.root.position.set(sh[0], -sh[2], sh[1]);
        }

        // 1. Rebuild floodwater mesh when dirty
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
            if (geo) ctx.floodGroup.add(new THREE.Mesh(geo, ctx.waterMat));
            const rimPts = [...ring, ring[0]].map(([x, y]) => new THREE.Vector3(x, y, 4.6));
            ctx.floodGroup.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints(rimPts),
                new THREE.LineBasicMaterial({ color: 0xcff6ff, transparent: true, opacity: 0.92 }),
              ),
            );
          }
        }
        const surgeElapsed = Math.max(0, (nowMs - floodStartRef.current) * 0.001);
        ctx.waterMat.uniforms.uTime.value = t;
        ctx.waterMat.uniforms.uSurge.value = st.floodPolysM.length > 0 ? Math.min(1, 0.25 + surgeElapsed / 2.2) : 0;

        // 2. Rebuild hazard beacons & barricades
        if (ctx.vHazard !== versionRef.current.hazard) {
          ctx.vHazard = versionRef.current.hazard;
          while (ctx.hazardGroup.children.length) ctx.hazardGroup.remove(ctx.hazardGroup.children[0]);
          ctx.hazardMeshes.length = 0;
          for (const hp of st.hazardPoints) {
            const [x, y] = localProj.toM(hp.coord[0], hp.coord[1]);
            const beacon = createHazardBeacon(1.2);
            beacon.position.set(x, y, 0);
            ctx.hazardGroup.add(beacon);
            ctx.hazardMeshes.push(beacon);
            if (hp.label !== 'FLOOD HAZARD') {
              const bar = createBarricadeMesh(1.25);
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
            r1.scale.set(0.6 + p1 * 1.55, 0.6 + p1 * 1.55, 1);
            (r1.material as THREE.MeshBasicMaterial).opacity = (1 - p1) * 0.9;
          }
          if (r2) {
            const p2 = (p1 + 0.5) % 1;
            r2.scale.set(0.6 + p2 * 1.65, 0.6 + p2 * 1.65, 1);
            (r2.material as THREE.MeshBasicMaterial).opacity = (1 - p2) * 0.6;
          }
          if (tri) {
            tri.position.z = Math.sin(t * 3.2) * 3.8;
            tri.rotation.z = Math.sin(t * 1.3) * 0.3;
          }
        }

        // 3. Rebuild animated chevron arrows for active transit + diversion/evacuation/emergency routes
        if (ctx.vRoutes !== versionRef.current.routes) {
          ctx.vRoutes = versionRef.current.routes;
          while (ctx.arrowGroup.children.length) ctx.arrowGroup.remove(ctx.arrowGroup.children[0]);
          ctx.chevrons.length = 0;
          st.routes.forEach((r, rIdx) => {
            if (r.kind === 'suspended' || r.total < 90) return;
            const count = r.kind === 'shuttle' ? Math.min(18, Math.max(5, Math.floor(r.total / 100))) : Math.min(6, Math.max(3, Math.floor(r.total / 360)));
            const col = r.kind === 'shuttle' ? 0xffe066 : r.colorHex;
            for (let k = 0; k < count; k++) {
              const ch = createChevronMesh(col, r.kind === 'shuttle' ? 13 : 9.5);
              ch.position.z = 0.25;
              ctx.arrowGroup.add(ch);
              ctx.chevrons.push({ mesh: ch, routeIdx: rIdx, offsetFrac: k / count, divIdx: -1 });
            }
          });
          // Also add directional chevrons along blue/purple alternatives, cyan evacuation & yellow emergency routes!
          st.diversionChevrons.forEach((dr, dIdx) => {
            if (dr.total < 60) return;
            const count = Math.min(14, Math.max(3, Math.floor(dr.total / 115)));
            for (let k = 0; k < count; k++) {
              const ch = createChevronMesh(dr.colorHex, 11.5);
              ch.position.z = 0.35;
              ctx.arrowGroup.add(ch);
              ctx.chevrons.push({ mesh: ch, routeIdx: -1, offsetFrac: k / count, divIdx: dIdx });
            }
          });
        }
        for (const ch of ctx.chevrons) {
          if (ch.divIdx >= 0) {
            const dr = st.diversionChevrons[ch.divIdx];
            if (!dr) continue;
            const speedFrac = dr.speed / Math.max(90, dr.total);
            const f = (ch.offsetFrac + t * speedFrac) % 1;
            samplePts(dr.pts, dr.cum, dr.total, f * dr.total, tmpPos);
            ch.mesh.position.set(tmpPos.x, tmpPos.y, 0.35);
            ch.mesh.rotation.z = tmpPos.headingRad;
            continue;
          }
          const r = st.routes[ch.routeIdx];
          if (!r) continue;
          const speedFrac = (r.kind === 'shuttle' ? 88 : 58) / Math.max(120, r.total);
          const f = (ch.offsetFrac + t * speedFrac) % 1;
          samplePts(r.pts, r.cum, r.total, f * r.total, tmpPos);
          ch.mesh.position.set(tmpPos.x, tmpPos.y, 0.25);
          ch.mesh.rotation.z = tmpPos.headingRad;
        }

        // 4. Rebuild 3D station pads & staging markers when response plan changes
        if (ctx.vResp !== versionRef.current.response) {
          ctx.vResp = versionRef.current.response;
          while (ctx.stationGroup.children.length) ctx.stationGroup.remove(ctx.stationGroup.children[0]);
          while (ctx.stagingGroup.children.length) ctx.stagingGroup.remove(ctx.stagingGroup.children[0]);
          ctx.stationMeshes.length = 0;
          ctx.stagingMeshes.length = 0;

          if (st.respOverlays.showStations) {
            for (const base of st.respStations) {
              const [sx, sy] = localProj.toM(base.location.coordinates[0], base.location.coordinates[1]);
              const sm = createStationMarkerMesh(base.station_type, 0.72);
              sm.position.set(sx, sy, 0);
              ctx.stationGroup.add(sm);
              ctx.stationMeshes.push(sm);
            }
          }
          if (st.respOverlays.showStaging) {
            for (const sp of st.respStaging) {
              const [sx, sy] = localProj.toM(sp.coord[0], sp.coord[1]);
              const sm = createStagingMarkerMesh(0.85);
              sm.position.set(sx, sy, 0);
              ctx.stagingGroup.add(sm);
              ctx.stagingMeshes.push(sm);
            }
          }
        }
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

        // 5. Update Emergency Vehicles (active missions + parked idle fleet at distinct station bays!)
        const activeRespVids = new Set<string>();
        const activeFleetVids = new Set<string>();
        const liveNodeStates: Record<string, { node_id: string }> = {};
        const emergencyAvoidPositions: { x: number; y: number; headingRad: number; lengthM: number }[] = [];
        const pickList: { vehicleId: string; coord: LonLat; z: number }[] = [];
        livePosesRef.current.clear();

        let focusRespCoord: LonLat | null = null;
        let focusRespLabel = '';
        let focusRespColor = '#0891B2';
        const flashPhase = Math.floor(t * 6.5) % 2 === 0;
        const reduceFx = st.respOverlays.reduceEffects;
        const delaysOut: Record<string, number> = {};

        // Hide tall 3D rings/cones during close third-person chase camera so nothing slices the lens!
        const inChase = Boolean(followCamRef.current.activeVehicleId);
        ctx.stationGroup.visible = !inChase;
        ctx.stagingGroup.visible = !inChase;

        // Track per-staging-node slot indices so multiple arrived responders NEVER overlap!
        const stagingSlotCursor = new Map<string, number>();

        for (const pm of st.respMissions) {
          const m = pm.mission;
          const vid = m.vehicle_id;
          activeRespVids.add(vid);
          activeFleetVids.add(vid);

          const glbKey = mapResponseTypeToGlbKey(m.vehicle_type);
          if (glbKey) {
            ensureRespGlb(vid, glbKey, parseHexColor(m.route_color, 0x0891b2));
          } else if (!ctx.respProcedural.has(vid)) {
            const procMesh = createEmergencyVehicleMesh(m.vehicle_type, 1.0);
            ctx.respProcedural.set(vid, procMesh);
            ctx.respGroup.add(procMesh);
          }

          // Maintain smooth physics & delay state keyed strictly by unique vehicle_id!
          let ms = respMotionRef.current.get(vid);
          if (!ms || ms.missionId !== m.mission_id) {
            ms = {
              distM: 0,
              speedMps: 0,
              accelMps2: 0,
              headingRad: 0,
              x: pm.parkingXY[0],
              y: pm.parkingXY[1],
              z: 0.08,
              delaySec: 0,
              missionId: m.mission_id,
              initialized: false,
              wheelSpinRad: 0,
            };
            respMotionRef.current.set(vid, ms);
          }

          let targetDistM = 0;
          let targetX = pm.parkingXY[0];
          let targetY = pm.parkingXY[1];
          let targetHeading = ms.headingRad;
          let turnAheadRad = 0;
          let zElev = 0.08;
          let statusWord = 'STANDBY';
          let curNodeId = m.origin_node_id;
          let braking = false;
          let isDriveway = true;

          const effectiveEta = m.eta_sim_s + ms.delaySec;

          if (m.status === 'awaiting_access' || pm.fullPts.length < 2 || pm.fullTotalM < 0.5) {
            targetDistM = 0;
            statusWord = m.status === 'awaiting_access' ? 'AWAITING ACCESS' : 'STANDBY';
            const entDx = pm.entranceXY[0] - pm.parkingXY[0];
            const entDy = pm.entranceXY[1] - pm.parkingXY[1];
            if (Math.hypot(entDx, entDy) > 0.5) targetHeading = Math.atan2(-entDx, entDy);
            targetX = pm.parkingXY[0];
            targetY = pm.parkingXY[1];
          } else if (st.clockSec < m.depart_sim_s || m.status === 'assigned') {
            targetDistM = 0;
            const s0 = samplePolylinePose(pm.fullPts, pm.fullCum, pm.fullTotalM, 0);
            targetX = s0.x;
            targetY = s0.y;
            targetHeading = s0.headingRad;
            statusWord = m.status === 'assigned' ? 'READY AT BAY' : `PREP ${Math.max(0, Math.ceil(m.depart_sim_s - st.clockSec))}s`;
          } else if (st.clockSec >= effectiveEta) {
            const slotIdx = stagingSlotCursor.get(m.staging_node_id) ?? 0;
            stagingSlotCursor.set(m.staging_node_id, slotIdx + 1);
            // Pull back each subsequent responder ~9.5 m behind the previous one along the route so zero overlap!
            targetDistM = Math.max(0, pm.fullTotalM - slotIdx * 9.5);
            const sEnd = samplePolylinePose(pm.fullPts, pm.fullCum, pm.fullTotalM, targetDistM);
            targetX = sEnd.x;
            targetY = sEnd.y;
            targetHeading = sEnd.headingRad;
            curNodeId = m.staging_node_id;
            statusWord = 'ARRIVED ON SCENE';
            braking = true;
            isDriveway = false;
          } else {
            // Map exact simulation clock to target cumulative distance along ordered legs (driveway -> road!)
            let activeLegIdx = 0;
            for (let li = 0; li < pm.legs.length; li++) {
              const lg = pm.legs[li];
              if (st.clockSec >= lg.enter && st.clockSec <= lg.exit) {
                activeLegIdx = li;
                break;
              }
              if (st.clockSec > lg.exit) activeLegIdx = li;
            }
            const activeLeg = pm.legs[activeLegIdx];
            const prevEnd = activeLegIdx > 0 ? pm.legEndDist[activeLegIdx - 1] : 0;
            const span = Math.max(0.05, activeLeg.exit - activeLeg.enter);
            const frac = Math.max(0, Math.min(1, (st.clockSec - activeLeg.enter) / span));
            targetDistM = prevEnd + (pm.legEndDist[activeLegIdx] - prevEnd) * frac;
            isDriveway = activeLeg.isDriveway;
            zElev = activeLeg.layer >= 1 ? 0.16 : 0.08;

            const sCur = samplePolylinePose(pm.fullPts, pm.fullCum, pm.fullTotalM, targetDistM, 5.0);
            targetX = sCur.x;
            targetY = sCur.y;
            targetHeading = sCur.headingRad;
            turnAheadRad = sCur.turnAheadRad;
            statusWord = isDriveway
              ? `DEPARTING BAY · T-${Math.max(0, Math.round(effectiveEta - st.clockSec))}s`
              : `EN ROUTE · T-${Math.max(0, Math.round(effectiveEta - st.clockSec))}s`;
          }

          // Smooth bounded acceleration, braking & turn slowing (with instant snap on seek/init!)
          let deltaDistM = 0;
          const isHeavy = m.vehicle_type === 'fire_engine' || m.vehicle_type === 'evac_bus' || m.vehicle_type === 'clearance_truck';
          const maxAccel = isHeavy ? 2.2 : 3.6;
          const maxBrake = isHeavy ? 4.2 : 5.8;

          if (!ms.initialized) {
            ms.distM = targetDistM;
            ms.x = targetX;
            ms.y = targetY;
            ms.z = zElev;
            ms.headingRad = targetHeading;
            ms.speedMps = 0;
            ms.accelMps2 = 0;
            ms.initialized = true;
          } else if (pm.fullPts.length >= 2 && pm.fullTotalM >= 0.5) {
            const distErr = targetDistM - ms.distM;
            if (Math.abs(distErr) > 35) {
              // Seek / large clock step -> snap cleanly with zero bogus velocity spike!
              ms.distM = targetDistM;
              ms.headingRad = targetHeading;
              ms.speedMps = 0;
              ms.accelMps2 = 0;
            } else {
              // Compute desired speed keeping up with schedule, damped before sharp turns!
              const turnFactor = 1 - 0.55 * Math.min(1, turnAheadRad / 1.0);
              const nominalSpeed = Math.max(0, distErr * 2.2);
              const maxVehSpeed = (isHeavy ? 18 : 24) * turnFactor;
              const desiredSpeed = Math.min(maxVehSpeed, Math.max(0, nominalSpeed));
              const spErr = desiredSpeed - ms.speedMps;
              ms.accelMps2 = spErr >= 0 ? Math.min(maxAccel, spErr * 2.4) : Math.max(-maxBrake, spErr * 3.0);
              ms.speedMps = Math.max(0, ms.speedMps + ms.accelMps2 * dt);
              deltaDistM = ms.speedMps * dt;
              ms.distM = Math.max(0, Math.min(pm.fullTotalM, ms.distM + deltaDistM));

              // Track schedule delay fed back into ETA
              if (statusWord.startsWith('EN ROUTE') && distErr > 12 && ms.speedMps < 6) {
                ms.delaySec = Math.min(45, ms.delaySec + dt * 0.6);
              }
            }

            const sLive = samplePolylinePose(pm.fullPts, pm.fullCum, pm.fullTotalM, ms.distM, 5.0);
            const prevH = ms.headingRad;
            if (ms.speedMps > 0.25) {
              ms.headingRad = dampAngle(ms.headingRad, sLive.headingRad, 8.5, dt);
            } else {
              ms.headingRad = prevH; // Preserve heading at zero speed!
            }

            // Indian left-hand lane offset on street edges (never on driveways!)
            const leftOff = isDriveway ? 0 : 1.15;
            ms.x = sLive.x - Math.cos(ms.headingRad) * leftOff;
            ms.y = sLive.y - Math.sin(ms.headingRad) * leftOff;
            ms.z = zElev;
            braking = braking || ms.accelMps2 < -0.6 || (ms.speedMps < 0.3 && statusWord.includes('ARRIVED'));
          }

          delaysOut[vid] = ms.delaySec;
          const yawRate = wrapAngleRad(ms.headingRad - (ms.headingRad)) ;
          void yawRate;
          const sProbe = pm.fullPts.length >= 2 ? samplePolylinePose(pm.fullPts, pm.fullCum, pm.fullTotalM, ms.distM, 5.0) : null;
          const steerRad = sProbe && ms.speedMps > 0.3 ? Math.max(-0.48, Math.min(0.48, wrapAngleRad(sProbe.headingRad - ms.headingRad) * 1.4)) : 0;

          const glbRig = ctx.respRigs.get(vid) as VehicleRig | undefined;
          let lengthM = isHeavy ? 8.6 : 5.4;
          let heightM = isHeavy ? 3.2 : 2.2;
          if (glbRig) {
            glbRig.root.position.set(ms.x, ms.y, ms.z);
            glbRig.root.rotation.z = ms.headingRad;
            animateVehicleRig(glbRig, deltaDistM, steerRad, braking, flashPhase, reduceFx);
            setRigSelected(glbRig, st.followVehicleId === vid);
            lengthM = glbRig.lengthM;
            heightM = glbRig.heightM;
          }
          const procMesh = ctx.respProcedural.get(vid) as THREE.Group | undefined;
          if (procMesh) {
            procMesh.position.set(ms.x, ms.y, ms.z);
            procMesh.rotation.z = ms.headingRad;
            const wr = Number(procMesh.userData.wheelRadiusM || 0.52);
            ms.wheelSpinRad += deltaDistM / wr;
            const wheels = procMesh.userData.wheels as THREE.Mesh[] | undefined;
            if (wheels && !reduceFx) for (const w of wheels) w.rotation.x = ms.wheelSpinRad;
            const bmats = procMesh.userData.brakeLightMats as THREE.MeshBasicMaterial[] | undefined;
            if (bmats) for (const bm of bmats) bm.color.setHex(braking ? 0xff2b2b : 0x6b1111);
            const sA = procMesh.userData.strobesA as THREE.Mesh[] | undefined;
            const sB = procMesh.userData.strobesB as THREE.Mesh[] | undefined;
            if (sA) sA.forEach((sm) => (sm.visible = reduceFx || flashPhase));
            if (sB) sB.forEach((sm) => (sm.visible = reduceFx || !flashPhase));
            lengthM = Number(procMesh.userData.lengthM || lengthM);
            heightM = Number(procMesh.userData.heightM || heightM);
          }

          liveNodeStates[vid] = { node_id: curNodeId };
          emergencyAvoidPositions.push({ x: ms.x, y: ms.y, headingRad: ms.headingRad, lengthM });
          const coord = localProj.toLngLat(ms.x, ms.y);
          pickList.push({ vehicleId: vid, coord, z: ms.z + heightM * 0.5 });

          livePosesRef.current.set(vid, {
            vehicleId: vid,
            label: `${m.callsign} · ${m.vehicle_label}`,
            x: ms.x,
            y: ms.y,
            z: ms.z,
            headingRad: ms.headingRad,
            speedMps: ms.speedMps,
            lengthM,
            heightM,
            isHeavy,
            statusText: statusWord,
            color: m.route_color || '#0891B2',
          });

          if (st.followVehicleId === vid || (!focusRespCoord && ms.speedMps > 0.3)) {
            focusRespCoord = coord;
            focusRespLabel = `${m.callsign} · ${statusWord}`;
            focusRespColor = m.route_color || '#0891B2';
          }
        }

        // Also render ALL idle/parked fleet units at their distinct parking bays beside station entrances!
        for (const v of st.respFleet) {
          const vid = v.vehicle_id;
          if (activeRespVids.has(vid)) continue;
          activeFleetVids.add(vid);

          const homeSt = st.respStations.find((s) => s.station_id === (v.home_station_id || v.station_id));
          const parkCoord = v.parking_coord || homeSt?.entrance_coord || homeSt?.access_coord;
          if (!parkCoord) continue;
          const [px, py] = localProj.toM(parkCoord[0], parkCoord[1]);
          const entCoord = v.entrance_coord || homeSt?.access_coord || parkCoord;
          const [ex, ey] = localProj.toM(entCoord[0], entCoord[1]);
          const headingRad = Math.hypot(ex - px, ey - py) > 0.5 ? Math.atan2(-(ex - px), ey - py) : 0;

          const glbKey = mapResponseTypeToGlbKey(v.type);
          const colorHex = v.type === 'fire_engine' ? 0xf97316 : v.type === 'ambulance' ? 0x0891b2 : 0x3b82f6;
          if (glbKey) {
            ensureRespGlb(vid, glbKey, colorHex);
          } else if (!ctx.respProcedural.has(vid)) {
            const pm = createEmergencyVehicleMesh(v.type, 1.0);
            ctx.respProcedural.set(vid, pm);
            ctx.respGroup.add(pm);
          }

          const isHeavy = v.type === 'fire_engine' || v.type === 'evac_bus' || v.type === 'clearance_truck';
          const glbRig = ctx.respRigs.get(vid) as VehicleRig | undefined;
          let lengthM = isHeavy ? 8.6 : 5.4;
          let heightM = isHeavy ? 3.2 : 2.2;
          if (glbRig) {
            glbRig.root.position.set(px, py, 0.08);
            glbRig.root.rotation.z = headingRad;
            animateVehicleRig(glbRig, 0, 0, false, flashPhase, true);
            setRigSelected(glbRig, st.followVehicleId === vid);
            lengthM = glbRig.lengthM;
            heightM = glbRig.heightM;
          }
          const procMesh = ctx.respProcedural.get(vid) as THREE.Group | undefined;
          if (procMesh) {
            procMesh.position.set(px, py, 0.08);
            procMesh.rotation.z = headingRad;
            lengthM = Number(procMesh.userData.lengthM || lengthM);
            heightM = Number(procMesh.userData.heightM || heightM);
          }

          const coord = localProj.toLngLat(px, py);
          pickList.push({ vehicleId: vid, coord, z: heightM * 0.5 });
          livePosesRef.current.set(vid, {
            vehicleId: vid,
            label: `${v.callsign} · ${v.station_name}`,
            x: px,
            y: py,
            z: 0.08,
            headingRad,
            speedMps: 0,
            lengthM,
            heightM,
            isHeavy,
            statusText: `PARKED AT ${v.station_name.toUpperCase()}`,
            color: v.type === 'fire_engine' ? '#F97316' : v.type === 'ambulance' ? '#0891B2' : '#3B82F6',
          });
        }

        // Prune removed response vehicles cleanly
        for (const [vid, rig] of ctx.respRigs.entries()) {
          if (!activeFleetVids.has(vid)) {
            ctx.respGroup.remove(rig.root);
            ctx.respRigs.delete(vid);
            respMotionRef.current.delete(vid);
          }
        }
        for (const [vid, mesh] of ctx.respProcedural.entries()) {
          if (!activeFleetVids.has(vid)) {
            ctx.respGroup.remove(mesh);
            ctx.respProcedural.delete(vid);
            respMotionRef.current.delete(vid);
          }
        }
        if (activeVehicleStatesRef) activeVehicleStatesRef.current = liveNodeStates;

        // 6. Step realistic civilian GLB traffic (mixed sedan, suv, taxi, van!) with congestion & diversion
        const traffic = trafficRef.current;
        if (traffic.agents.length > 0) {
          traffic.step(dt, st.floodPolysM, st.closedSegsM, emergencyAvoidPositions, st.congestedSegsM);
          const camCenter = map.getCenter();
          const [camCX, camCY] = localProj.toM(camCenter.lng, camCenter.lat);

          for (const ag of traffic.agents) {
            ensureCivGlb(ag.vehicleId, ag.modelKey);
            const rig = ctx.civRigs.get(ag.vehicleId) as VehicleRig | undefined;
            if (rig) {
              rig.root.position.set(ag.pose.x, ag.pose.y, ag.pose.z);
              rig.root.rotation.z = ag.pose.headingRad;
              // Skip wheel animation for far distant cars (>480m) unless followed
              const distCam = Math.hypot(ag.pose.x - camCX, ag.pose.y - camCY);
              if (distCam < 480 || st.followVehicleId === ag.vehicleId) {
                animateVehicleRig(rig, ag.pose.deltaDistM, ag.pose.steerRad, ag.pose.braking, false, false);
              }
            }
            const coord = localProj.toLngLat(ag.pose.x, ag.pose.y);
            pickList.push({ vehicleId: ag.vehicleId, coord, z: 0.9 });
            livePosesRef.current.set(ag.vehicleId, {
              vehicleId: ag.vehicleId,
              label: `${ag.label} (${ag.modelKey.toUpperCase()})`,
              x: ag.pose.x,
              y: ag.pose.y,
              z: ag.pose.z,
              headingRad: ag.pose.headingRad,
              speedMps: ag.pose.speedMps,
              lengthM: ag.lengthM,
              heightM: 1.65,
              isHeavy: false,
              statusText: ag.noRouteAvailable
                ? 'NO ROUTE AVAILABLE'
                : ag.stoppedAtHazard
                  ? 'STOPPED (HAZARD)'
                  : ag.diverted
                    ? 'DIVERTED (ALT ROUTE)'
                    : ag.waitingAtJunction
                      ? 'STOP LINE (YIELD)'
                      : ag.queueing
                        ? 'QUEUEING'
                        : 'DRIVING',
              color: ag.noRouteAvailable ? '#EF4444' : ag.diverted ? '#3B82F6' : ag.modelKey === 'taxi' ? '#eab308' : '#38bdf8',
            });
          }
        }

        // 6b. Update distant instanced background cars
        const bgCarMesh = ctx.bgCarMesh as THREE.InstancedMesh;
        const bgCars = st.bgCars;
        if (traffic.graph.edges.length > 0 && bgCars.length > 0) {
          if (!ctx.bgColorsAssigned) {
            for (let i = 0; i < bgCars.length; i++) {
              bgCarMesh.setColorAt(i, tmpColor.setHex(bgCars[i].color));
            }
            if (bgCarMesh.instanceColor) bgCarMesh.instanceColor.needsUpdate = true;
            ctx.bgColorsAssigned = true;
          }
          for (let i = 0; i < bgCars.length; i++) {
            const bc = bgCars[i];
            const e = traffic.graph.edges[bc.edgeIdx % traffic.graph.edges.length];
            bc.dist = (bc.dist + bc.speed * dt) % Math.max(10, e.total);
            samplePts(e.pts, e.cum, e.total, bc.dist, tmpPos);
            const ox = -Math.cos(tmpPos.headingRad) * e.leftOffsetM;
            const oy = -Math.sin(tmpPos.headingRad) * e.leftOffsetM;
            tmpVec.set(tmpPos.x + ox, tmpPos.y + oy, 0.08);
            tmpQuat.setFromAxisAngle(zAxis, tmpPos.headingRad);
            tmpMat.compose(tmpVec, tmpQuat, tmpScale);
            bgCarMesh.setMatrixAt(i, tmpMat);
          }
          bgCarMesh.count = bgCars.length;
          bgCarMesh.instanceMatrix.needsUpdate = true;
        } else {
          bgCarMesh.count = 0;
        }

        pickableVehiclesRef.current = pickList;

        // 7. Update KTCL EV 3D buses & recovery shuttles (flush on road surface!)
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
            bus = createBusMesh(accent, 1.35);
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
          bus.position.set(tmpPos.x, tmpPos.y, 0.12);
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

        // 8. UPDATE THIRD-PERSON CHASE CAMERA AFTER ALL VEHICLES HAVE UPDATED!
        const followId = followCamRef.current.activeVehicleId;
        if (followId) {
          const fp = livePosesRef.current.get(followId);
          if (fp) {
            followCamRef.current.update(map, fp, dt, localProj.toLngLat);
          }
        } else if (st.followBus && focusBusCoord) {
          map.easeTo({ center: focusBusCoord, duration: 280, easing: (x: number) => x });
        }

        // 9. Throttled pixel callouts (~10fps) & HUD telemetry (~4fps)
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
          if (focusBusCoord && !followId) {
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
          if (focusRespCoord && !followId) {
            const sp = map.project(focusRespCoord);
            const rx = Math.round(sp.x), ry = Math.round(sp.y - 42);
            if (Math.abs(rx - lc.rx) >= 2 || Math.abs(ry - lc.ry) >= 2 || lc.rl !== focusRespLabel) {
              lc.rx = rx; lc.ry = ry; lc.rl = focusRespLabel;
              setRespCallout({ x: rx, y: ry, label: focusRespLabel, color: focusRespColor });
            }
          } else if (lc.rl !== '') {
            lc.rl = '';
            setRespCallout(null);
          }
        }

        if (nowMs - ctx.lastUiSyncT > 350) {
          ctx.lastUiSyncT = nowMs;
          if (followId) {
            const fp = livePosesRef.current.get(followId);
            if (fp) {
              onFollowHudUpdateRef.current?.({
                vehicleId: fp.vehicleId,
                label: fp.label,
                kind: fp.vehicleId.startsWith('CIV-') ? 'civilian' : 'emergency',
                statusText: fp.statusText || 'TRACKING',
                speedKmh: Math.round(fp.speedMps * 3.6),
                color: fp.color || '#0891B2',
              });
            }
          }
          if (onCivUpdateRef.current && traffic.agents.length > 0) {
            onCivUpdateRef.current(
              traffic.agents.map((a) => ({
                vehicleId: a.vehicleId,
                label: a.label,
                modelKey: a.modelKey,
                speedKmh: Math.round(a.pose.speedMps * 3.6),
                status: a.noRouteAvailable ? 'NO ROUTE AVAILABLE' : a.stoppedAtHazard ? 'hazard stop' : a.diverted ? 'diverted' : a.waitingAtJunction ? 'stop line' : a.queueing ? 'queueing' : 'driving',
              })),
            );
          }
          if (onLiveTrafficStatsRef.current) {
            onLiveTrafficStatsRef.current(traffic.getLiveTrafficStats());
          }
          if (onDelaysRef.current) {
            onDelaysRef.current(delaysOut);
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
      // Register crisp offline canvas icons for all 4 facility categories!
      for (const cat of FACILITY_CATEGORY_ORDER) {
        const key = `fac-${cat}`;
        if (!map.hasImage(key)) {
          const img = buildFacilityIconImage(cat, 96);
          map.addImage(key, img, { pixelRatio: 2 });
        }
      }
      map.addLayer(threeLayer as any);
      map.resize();
      setMapReady(true);
    });

    map.on('error', (ev) => {
      console.warn('[RouteRelief 3D map error]', ev?.error || ev);
    });

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          map.resize();
        })
      : null;
    resizeObserver?.observe(el);
    const resizeT1 = window.setTimeout(() => map.resize(), 120);
    const resizeT2 = window.setTimeout(() => map.resize(), 600);

    map.on('click', (ev: maplibregl.MapMouseEvent) => {
      // 1. Check facility cluster click -> zoom in
      if (map.getLayer('rr-fac-clusters')) {
        const clusters = map.queryRenderedFeatures(ev.point, { layers: ['rr-fac-clusters'] });
        if (clusters.length) {
          const clusterId = clusters[0].properties?.cluster_id;
          const src = map.getSource('rr_facilities') as maplibregl.GeoJSONSource | undefined;
          if (src && clusterId !== undefined) {
            src.getClusterExpansionZoom(clusterId).then((z) => {
              const coords = (clusters[0].geometry as any).coordinates as LonLat;
              map.easeTo({ center: coords, zoom: z + 0.5, duration: 500 });
            }).catch(() => {});
          }
          return;
        }
      }

      // 2. Check pinned or unclustered facility marker click -> open details & focus!
      const facLayers = ['rr-fac-pinned-symbols', 'rr-fac-symbols'].filter((id) => map.getLayer(id));
      if (facLayers.length) {
        const hits = map.queryRenderedFeatures(ev.point, { layers: facLayers });
        if (hits.length) {
          const fid = String(hits[0].properties?.facility_id || hits[0].id || '');
          if (fid) {
            onSelectFacilityRef.current?.(fid);
            const coords = (hits[0].geometry as any).coordinates as LonLat;
            if (!followCamRef.current.activeVehicleId) {
              map.easeTo({ center: coords, zoom: Math.max(map.getZoom(), 16.5), duration: 600 });
            }
            return;
          }
        }
      }

      // 3. Check 3D vehicle screen-proximity pick -> Follow clicked vehicle directly!
      if (stateRef.current.editMode !== 'flood' && stateRef.current.editMode !== 'earthquake') {
        let bestVid: string | null = null;
        let bestD = 28;
        for (const pv of pickableVehiclesRef.current) {
          const sp = map.project(pv.coord);
          const d = Math.hypot(sp.x - ev.point.x, sp.y - ev.point.y);
          if (d < bestD) {
            bestD = d;
            bestVid = pv.vehicleId;
          }
        }
        if (bestVid) {
          onSelectVehCompRef.current?.(bestVid);
          onFollowVehicleRef.current?.(bestVid);
          return;
        }
      }

      // 4. Earthquake building selection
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
    (window as any).__rrSim = {
      getFollowedId: () => followCamRef.current.activeVehicleId,
      listVehicles: () => Array.from(livePosesRef.current.values()).map((p) => ({
        vehicleId: p.vehicleId,
        label: p.label,
        speedKmh: Math.round(p.speedMps * 3.6),
        headingDeg: Math.round(((p.headingRad * 180) / Math.PI + 360) % 360),
        isHeavy: p.isHeavy,
        status: p.statusText,
      })),
      getCameraState: () => ({
        center: map.getCenter(),
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      }),
      follow: (vid: string | null) => onFollowVehicleRef.current?.(vid),
      getVehiclePose: (vid: string) => livePosesRef.current.get(vid) || null,
      getTrafficStats: () => trafficRef.current.getLiveTrafficStats(),
      getDiversionLayersCount: () => ({ ...divLayerCountsRef.current }),
    };

    return () => {
      window.clearTimeout(resizeT1);
      window.clearTimeout(resizeT2);
      resizeObserver?.disconnect();
      setMapReady(false);
      followCamRef.current.release(map, false);
      prevFollowPropRef.current = null;
      delete (window as any).__rrMap;
      delete (window as any).__rrSim;
      eqCtrlRef.current?.dispose();
      eqCtrlRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [centerKey, hasCityLayers, cityUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || followCamRef.current.activeVehicleId) return;
    map.easeTo({ pitch: topDown ? 0 : 62, bearing: topDown ? 0 : -26, duration: 600 });
  }, [topDown, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const palette = getDayPalette(dayProgress);
    map.setPaintProperty('bg', 'background-color', palette.background);
    if (map.getLayer('rr-fac-symbols')) {
      map.setPaintProperty('rr-fac-symbols', 'text-color', palette.labelColor);
      map.setPaintProperty('rr-fac-symbols', 'text-halo-color', palette.labelHalo);
    }
    if (map.getLayer('rr-fac-pinned-symbols')) {
      map.setPaintProperty('rr-fac-pinned-symbols', 'text-color', palette.labelColor);
      map.setPaintProperty('rr-fac-pinned-symbols', 'text-halo-color', palette.labelHalo);
    }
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
      map.setPaintProperty('buildings-3d', 'fill-extrusion-color', [
        'interpolate', ['linear'], ['get', 'height'],
        0, palette.buildings[0], 12, palette.buildings[1], 24, palette.buildings[2], 40, palette.buildings[3],
      ]);
    } else {
      map.setPaintProperty('rr-roads-base', 'line-color', palette.fallbackRoad);
    }
  }, [dayProgress, mapReady, hasCityLayers]);

  // Sync GeoJSON layers including unified clustered facilities + pinned dispatching bases + driveways!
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
    const activeMissions = (responsePlan?.missions || []).filter((m) => m.status !== 'cleared');
    setSrc('rr_resp_routes', {
      type: 'FeatureCollection',
      features: showRespRoutes
        ? activeMissions
            .filter((m) => m.route_geometry?.coordinates?.length >= 2)
            .map((m) => ({
              type: 'Feature',
              id: m.mission_id,
              properties: { vehicle: m.callsign, type: m.vehicle_type, color: m.route_color || '#0891B2' },
              geometry: m.route_geometry,
            }))
        : [],
    });

    // Driveway connector lines for active missions & selected facility
    const driveFeatures: any[] = [];
    for (const m of activeMissions) {
      if ((m.driveway_geometry?.coordinates?.length ?? 0) >= 2) {
        driveFeatures.push({
          type: 'Feature',
          properties: { color: m.route_color || '#0891B2', label: `${m.callsign} driveway` },
          geometry: m.driveway_geometry,
        });
      }
    }
    const selFac = facilities.find((f) => f.facility_id === selectedFacilityId);
    if (selFac && selFac.driveway_connector?.coordinates?.length >= 2) {
      driveFeatures.push({
        type: 'Feature',
        properties: { color: selFac.color, label: `${selFac.name} entrance` },
        geometry: { type: 'LineString', coordinates: selFac.driveway_connector.coordinates },
      });
    }
    setSrc('rr_driveways', { type: 'FeatureCollection', features: driveFeatures });

    // Facilities: keep selected OR actively dispatching station visible even if category is hidden or clustered!
    const dispatchingStationIds = new Set(activeMissions.map((m) => m.home_station_id || m.origin_station_id));
    if (followVehicleId) {
      const fv = (responsePlan?.fleet || []).find((v) => v.vehicle_id === followVehicleId);
      if (fv?.home_station_id || fv?.station_id) dispatchingStationIds.add(fv.home_station_id || fv.station_id);
    }

    const toFacFeature = (f: FacilityItem) => ({
      type: 'Feature',
      id: f.facility_id,
      properties: {
        facility_id: f.facility_id,
        station_id: f.station_id,
        name: f.name,
        category: f.category,
        color: f.color || FACILITY_CATEGORIES[f.category]?.color || '#0891B2',
        operational: f.operational,
        available_count: f.available_count,
        busy_count: f.busy_count,
      },
      geometry: { type: 'Point', coordinates: f.location.coordinates },
    });

    const vis = visibleFacilityCategories ?? {
      fire_station: true,
      hospital: true,
      school: true,
      market: true,
    };
    const pinnedFacs = facilities.filter(
      (f) => f.facility_id === selectedFacilityId || dispatchingStationIds.has(f.station_id),
    );
    const pinnedIds = new Set(pinnedFacs.map((f) => f.facility_id));
    const regularFacs = facilities.filter((f) => vis[f.category] !== false && !pinnedIds.has(f.facility_id));

    setSrc('rr_facilities', { type: 'FeatureCollection', features: regularFacs.map(toFacFeature) });
    setSrc('rr_facilities_pinned', { type: 'FeatureCollection', features: pinnedFacs.map(toFacFeature) });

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
    // Sync dynamic diversion, evacuation, facility incident & heatmap GeoJSON overlays!
    const origFeatures: any[] = [];
    const altFeatures: any[] = [];
    const evacFeatures: any[] = [];
    const facIncFeatures: any[] = [];
    const divChevrons: { pts: THREE.Vector2[]; cum: number[]; total: number; colorHex: number; speed: number }[] = [];

    const addChev = (coords: LonLat[], colorHexStr: string, speed: number) => {
      if (coords.length < 2) return;
      const pr = projectCoords(coords, proj.toM);
      if (pr.total >= 50) {
        divChevrons.push({ ...pr, colorHex: parseHexColor(colorHexStr, 0x3b82f6), speed });
      }
    };

    const showOrig = routeFocusMode === 'all' || routeFocusMode === 'original' || routeFocusMode === 'compare';
    const showAlt1 = routeFocusMode === 'all' || routeFocusMode === 'alt1' || routeFocusMode === 'compare';
    const showAlt2 = routeFocusMode === 'all' || routeFocusMode === 'alt2' || routeFocusMode === 'compare';
    const showEvac = routeFocusMode === 'all' || routeFocusMode === 'evac' || routeFocusMode === 'compare';

    if (diversionComparison) {
      const orig = diversionComparison.original_route;
      if (showOrig && orig && (orig.geometry?.coordinates?.length ?? 0) >= 2) {
        origFeatures.push({
          type: 'Feature',
          properties: {
            color: orig.has_closed_edge ? DIVERSION_ROUTE_COLORS.blocked : orig.status === 'Congested' ? DIVERSION_ROUTE_COLORS.congested : DIVERSION_ROUTE_COLORS.operational,
            label: `Original (${orig.status})`,
          },
          geometry: orig.geometry,
        });
      }
      diversionComparison.alternatives.forEach((alt, idx) => {
        if (idx === 0 && !showAlt1) return;
        if (idx >= 1 && !showAlt2) return;
        if (alt.geometry?.coordinates?.length >= 2) {
          altFeatures.push({
            type: 'Feature',
            id: alt.route_id,
            properties: {
              color: alt.color || (idx === 0 ? DIVERSION_ROUTE_COLORS.recommended : DIVERSION_ROUTE_COLORS.secondary),
              label: `${idx === 0 ? 'Alt 1 (Recommended)' : `Alt ${idx + 1} (${alt.status})`} · ${alt.travel_time_min.toFixed(1)}m`,
            },
            geometry: alt.geometry,
          });
          addChev(alt.geometry.coordinates, alt.color || (idx === 0 ? '#3B82F6' : '#A855F7'), idx === 0 ? 68 : 52);
        }
      });
    } else if (redistribution?.plans?.length) {
      // Show clean aggregated alternative routes for top affected OD corridors when no single route selected
      const topPlans = redistribution.plans.slice(0, 2);
      for (const pl of topPlans) {
        const orig = pl.original_route;
        if (showOrig && orig && (orig.geometry?.coordinates?.length ?? 0) >= 2) {
          origFeatures.push({
            type: 'Feature',
            properties: {
              color: orig.has_closed_edge ? DIVERSION_ROUTE_COLORS.blocked : orig.status === 'Congested' ? DIVERSION_ROUTE_COLORS.congested : DIVERSION_ROUTE_COLORS.operational,
              label: 'Original Affected',
            },
            geometry: orig.geometry,
          });
        }
        pl.alternatives.slice(0, 2).forEach((alt, idx) => {
          if (idx === 0 && !showAlt1) return;
          if (idx >= 1 && !showAlt2) return;
          if (alt.geometry?.coordinates?.length >= 2) {
            altFeatures.push({
              type: 'Feature',
              properties: {
                color: alt.color || (idx === 0 ? DIVERSION_ROUTE_COLORS.recommended : DIVERSION_ROUTE_COLORS.secondary),
                label: idx === 0 ? `Recommended · ${alt.travel_time_min.toFixed(1)}m` : `Secondary · ${alt.travel_time_min.toFixed(1)}m`,
              },
              geometry: alt.geometry,
            });
            addChev(alt.geometry.coordinates, alt.color || (idx === 0 ? '#3B82F6' : '#A855F7'), 62);
          }
        });
      }
    }

    if (showEvac && evacuationPlan?.routes?.length) {
      for (const er of evacuationPlan.routes) {
        if (er.route?.geometry?.coordinates?.length >= 2) {
          evacFeatures.push({
            type: 'Feature',
            id: er.evac_route_id,
            properties: {
              label: `Evac → ${er.destination_name} (${er.occupants_assigned})`,
            },
            geometry: er.route.geometry,
          });
          addChev(er.route.geometry.coordinates, DIVERSION_ROUTE_COLORS.evacuation, 58);
        }
      }
    }

    // Highlight emergency vehicle access corridors with animated yellow chevrons too
    if (showRespRoutes) {
      for (const m of activeMissions) {
        if (m.route_geometry?.coordinates?.length >= 2) {
          addChev(m.route_geometry.coordinates, DIVERSION_ROUTE_COLORS.emergency, 76);
        }
      }
    }

    // Highlight any facility disaster polygons
    for (const fi of maskSummary?.facility_incidents || []) {
      if ((fi.polygon?.length ?? 0) >= 3) {
        facIncFeatures.push({
          type: 'Feature',
          properties: { label: fi.label || fi.incident_type },
          geometry: { type: 'Polygon', coordinates: [fi.polygon] },
        });
      }
    }

    setSrc('rr_diversion_orig', { type: 'FeatureCollection', features: origFeatures });
    setSrc('rr_diversion_alts', { type: 'FeatureCollection', features: altFeatures });
    setSrc('rr_evacuation', { type: 'FeatureCollection', features: evacFeatures });
    setSrc('rr_fac_incident_zone', { type: 'FeatureCollection', features: facIncFeatures });

    // Traffic heatmap layer (before / after / live / off)
    let hmCount = 0;
    if (heatmapMode === 'before' && redistribution?.heatmap_before) {
      setSrc('rr_heatmap', redistribution.heatmap_before);
      hmCount = redistribution.heatmap_before.features.length;
    } else if (heatmapMode === 'after' && redistribution?.heatmap_after) {
      setSrc('rr_heatmap', redistribution.heatmap_after);
      hmCount = redistribution.heatmap_after.features.length;
    } else if (heatmapMode === 'live' && features) {
      const congMap = maskSummary?.congested_factors || {};
      const closedSet = new Set(maskSummary?.closed_bus_segment_ids || []);
      const liveFeats: any[] = [];
      for (const f of features.features) {
        if (f.geometry.type !== 'LineString') continue;
        const sid = String(f.id || f.properties.id);
        const cf = Number(congMap[sid] || 1);
        const isClosed = closedSet.has(sid);
        if (!isClosed && cf <= 1.15) continue;
        liveFeats.push({
          type: 'Feature',
          properties: {
            color: isClosed ? DIVERSION_ROUTE_COLORS.blocked : cf >= 2.2 ? DIVERSION_ROUTE_COLORS.congested : DIVERSION_ROUTE_COLORS.emergency,
          },
          geometry: f.geometry,
        });
      }
      setSrc('rr_heatmap', { type: 'FeatureCollection', features: liveFeats });
      hmCount = liveFeats.length;
    } else {
      setSrc('rr_heatmap', EMPTY_FC);
    }

    divLayerCountsRef.current = {
      orig: origFeatures.length,
      alts: altFeatures.length,
      evac: evacFeatures.length,
      heatmap: hmCount,
      facInc: facIncFeatures.length,
    };

    stateRef.current.diversionChevrons = divChevrons;
    versionRef.current.routes++;
  }, [
    mapReady,
    features,
    closedSegs,
    projectedRoutes,
    maskSummary,
    phase,
    editMode,
    draftPolygon,
    hasCityLayers,
    highlightSegmentIds,
    responsePlan,
    responseOverlays,
    facilities,
    visibleFacilityCategories,
    selectedFacilityId,
    followVehicleId,
    diversionComparison,
    redistribution,
    evacuationPlan,
    routeFocusMode,
    heatmapMode,
    proj,
  ]);

  // Sync autoDiversion flag directly into RealisticTrafficEngine
  useEffect(() => {
    trafficRef.current.autoDiversion = autoDiversion;
  }, [autoDiversion]);

  // Apply or clear physical diversion routes onto live civilian GLB vehicles!
  const lastApplyDivSeqRef = useRef(-1);
  useEffect(() => {
    if (!applyDiversionSeq || applyDiversionSeq.seq === lastApplyDivSeqRef.current) return;
    lastApplyDivSeqRef.current = applyDiversionSeq.seq;
    if (applyDiversionSeq.clear) {
      trafficRef.current.clearDiversionRoutes();
      return;
    }
    const routeList: { routeId: string; color: string; pts: THREE.Vector2[]; cum: number[]; total: number; sharePct: number }[] = [];
    if (diversionComparison?.alternatives?.length) {
      const shares = diversionComparison.assignments || [];
      diversionComparison.alternatives.forEach((alt, i) => {
        if (!alt.geometry?.coordinates?.length) return;
        const pr = projectCoords(alt.geometry.coordinates, proj.toM);
        const sh = shares.find((s) => s.route_id === alt.route_id)?.share_pct ?? (i === 0 ? 60 : 40 / Math.max(1, diversionComparison.alternatives.length - 1));
        routeList.push({ routeId: alt.route_id, color: alt.color, ...pr, sharePct: sh });
      });
    } else if (redistribution?.plans?.length) {
      for (const pl of redistribution.plans) {
        pl.alternatives.slice(0, 2).forEach((alt, i) => {
          if (!alt.geometry?.coordinates?.length) return;
          const pr = projectCoords(alt.geometry.coordinates, proj.toM);
          routeList.push({ routeId: alt.route_id, color: alt.color, ...pr, sharePct: i === 0 ? 55 : 45 });
        });
      }
    }
    if (routeList.length) {
      trafficRef.current.applyDiversionRoutes(routeList);
    }
  }, [applyDiversionSeq, diversionComparison, redistribution, proj]);

  // Smoothly frame the complete geographical route when clicked in Route Comparison!
  const lastRouteBoundsSeqRef = useRef(-1);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusRouteBoundsSeq || focusRouteBoundsSeq.seq === lastRouteBoundsSeqRef.current) return;
    lastRouteBoundsSeqRef.current = focusRouteBoundsSeq.seq;
    if (focusRouteBoundsSeq.coords.length < 2) return;
    const bounds = new maplibregl.LngLatBounds(focusRouteBoundsSeq.coords[0], focusRouteBoundsSeq.coords[0]);
    for (const c of focusRouteBoundsSeq.coords) bounds.extend(c);
    map.fitBounds(bounds, { padding: { top: 96, bottom: 110, left: 310, right: 360 }, maxZoom: 17.2, duration: 750 });
  }, [focusRouteBoundsSeq, mapReady]);

  // Smooth camera focus when clicking a mission card
  const lastFocusMissionSeq = useRef(-1);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusMissionSeq || focusMissionSeq.seq === lastFocusMissionSeq.current) return;
    lastFocusMissionSeq.current = focusMissionSeq.seq;
    if (followCamRef.current.activeVehicleId) return; // Don't yank active chase camera!
    const m = (responsePlan?.missions || []).find((x) => x.mission_id === focusMissionSeq.missionId);
    if (!m) return;
    const target = m.parking_coord || m.station_coord || m.staging_coord;
    if (target) {
      map.easeTo({ center: target, zoom: 16.8, pitch: 60, bearing: -30, duration: 700 });
    }
  }, [focusMissionSeq, responsePlan, mapReady]);

  // Smooth camera focus when zooming to a facility entrance
  const lastFocusFacSeq = useRef(-1);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !focusFacilitySeq || focusFacilitySeq.seq === lastFocusFacSeq.current) return;
    lastFocusFacSeq.current = focusFacilitySeq.seq;
    if (followCamRef.current.activeVehicleId) return;
    map.easeTo({ center: focusFacilitySeq.coord, zoom: focusFacilitySeq.zoom ?? 17.5, pitch: 58, bearing: -25, duration: 650 });
  }, [focusFacilitySeq, mapReady]);

  // Earthquake commands
  useEffect(() => {
    const eq = eqCtrlRef.current;
    const map = mapRef.current;
    if (!eq || !mapReady || !eqCommand || eqCommand.seq === lastEqSeqRef.current) return;
    lastEqSeqRef.current = eqCommand.seq;

    if (eqCommand.action === 'preview' && eqCommand.config) {
      eq.previewBuilding(eqCommand.config);
      const bs = eqCommand.config.buildings;
      setHiddenBuildingIds(bs.map((b) => b.buildingId));
      if (bs.length > 0 && !followCamRef.current.activeVehicleId) {
        const avgLon = bs.reduce((s, b) => s + b.centroid[0], 0) / bs.length;
        const avgLat = bs.reduce((s, b) => s + b.centroid[1], 0) / bs.length;
        map?.easeTo({ center: [avgLon, avgLat], zoom: bs.length > 1 ? 16.25 : 17.0, pitch: 62, bearing: -35, duration: 850 });
      }
    } else if (eqCommand.action === 'simulate' && eqCommand.config) {
      const bs = eqCommand.config.buildings;
      setHiddenBuildingIds(bs.map((b) => b.buildingId));
      if (bs.length > 0 && !followCamRef.current.activeVehicleId) {
        const avgLon = bs.reduce((s, b) => s + b.centroid[0], 0) / bs.length;
        const avgLat = bs.reduce((s, b) => s + b.centroid[1], 0) / bs.length;
        map?.easeTo({ center: [avgLon, avgLat], zoom: bs.length > 1 ? 16.35 : 17.15, pitch: 64, bearing: -38, duration: 750 });
      }
      void eq.prepareAndStart(eqCommand.config, eqCommand.simTimeSec ?? clockSec);
    } else if (eqCommand.action === 'clear') {
      eq.markCleared();
    } else if (eqCommand.action === 'reset') {
      eq.reset();
      setHiddenBuildingIds([]);
    }
  }, [eqCommand, mapReady, clockSec]);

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
      {respCallout && !followVehicleId && (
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
      {busCallout && !blockedCallout && !respCallout && !followVehicleId && (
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
