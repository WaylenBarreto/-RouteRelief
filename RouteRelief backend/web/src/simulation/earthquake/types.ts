import type { LonLat } from '../../types';

export type EarthquakePhase =
  | 'idle'
  | 'intact'
  | 'shaking'
  | 'failing'
  | 'collapsing'
  | 'settling'
  | 'blocked'
  | 'cleared';

export interface BuildingSpec {
  buildingId: string;
  datasetId: string;
  name: string;
  zone?: string;
  architecturalStyle?: 'office' | 'heritage' | 'commercial' | 'civic' | 'residential';
  footprint: LonLat[];
  localFootprintXZ: [number, number][]; // Rapier/backend axes: x=East, z=South (m)
  estimatedHeightM: number;
  levels: number;
  minHeightM: number;
  centroid: LonLat;
  localCentroidXZ: [number, number];
  elevationM: number;
  heightSource: string;
  materialPreset: string;
  utmEpsg: number;
  isDemonstrator: boolean;
  suggestedCollapseHeadingRad?: number;
  disclaimer?: string;
}

export interface EarthquakeZonePreset {
  id: string;
  name: string;
  description: string;
  building_ids: string[];
}

export interface DebrisFootprintPayload {
  type: 'Polygon';
  coordinates: [number, number][][];
  minY: number;
  maxY: number;
  fragmentId: string;
}

export interface EarthquakeConfig {
  collapseId: string;
  buildings: BuildingSpec[];
  severity: number; // 0..1 illustrative damage level (NOT Richter magnitude)
  durationSec: number; // shaking duration in seconds
  seed: number;
  noShake?: boolean;
}

export interface EarthquakeTelemetry {
  collapseId: string | null;
  buildingIds: string[];
  buildingLabel: string;
  phase: EarthquakePhase;
  elapsedSec: number;
  fragmentCount: number;
  settledCount: number;
  provisionalSent: boolean;
  settledSent: boolean;
  debrisCount: number;
  cameraShake: [number, number, number];
  statusText: string;
}

export interface FragmentSpec {
  id: string;
  halfExtents: [number, number, number]; // (hx, hy, hz) in metres (Y-up)
  localOffset: [number, number, number];
  density: number;
  kind: 'slab' | 'wall' | 'column' | 'roof';
  colorHex: number;
}
