import type { FeatureCollection, LineString, Point, Polygon } from 'geojson';

export type NetworkLayerKey =
  | 'roads'
  | 'bridges'
  | 'transit'
  | 'stops'
  | 'hospitals'
  | 'schools'
  | 'markets'
  | 'neighbourhoods'
  | 'flood'
  | 'recovery';

export type AssetTone = 'red' | 'green' | 'blue' | 'yellow' | 'orange';

export interface NetworkAsset {
  id: string;
  name: string;
  category: 'Bridge' | 'Hospital' | 'Transit hub' | 'Interchange' | 'Neighbourhood' | 'Market' | 'School' | 'Bus stop';
  layerKey: 'bridges' | 'hospitals' | 'stops' | 'neighbourhoods' | 'markets' | 'schools';
  status: 'Failed' | 'Accessible' | 'Operational' | 'Delayed' | 'Partial access';
  tone: AssetTone;
  severity: 'Critical' | 'Moderate' | 'Low' | 'None';
  importance: number;
  neighbourhoodsServed: number;
  corridor: string;
  note: string;
  updated: string;
  coords: [number, number];
}

export const NETWORK_CENTER: [number, number] = [-0.118, 51.515];
export const NETWORK_ZOOM = 12.6;

export const DEFAULT_NETWORK_LAYERS: Record<NetworkLayerKey, boolean> = {
  roads: true,
  bridges: true,
  transit: true,
  stops: true,
  hospitals: true,
  schools: false,
  markets: true,
  neighbourhoods: true,
  flood: true,
  recovery: true,
};

export const TONE_HEX: Record<AssetTone, string> = {
  red: '#cf513a',
  green: '#4e7a3a',
  yellow: '#d7a32c',
  orange: '#db7c3b',
  blue: '#5e89b5',
};

/**
 * Illustrative sample network assets positioned around the demo map center
 * (Elm Park sample workspace — not live telemetry).
 */
export const NETWORK_ASSETS: NetworkAsset[] = [
  {
    id: 'bridge-04',
    name: 'Bridge 04',
    category: 'Bridge',
    layerKey: 'bridges',
    status: 'Failed',
    tone: 'red',
    severity: 'Critical',
    importance: 94,
    neighbourhoodsServed: 6,
    corridor: 'Central river crossing',
    note: 'Closed due to structural/flood disruption. Diverts traffic via South crossing (+18 min).',
    updated: '4 min ago',
    coords: [-0.118, 51.515],
  },
  {
    id: 'st-annes-hospital',
    name: 'St Anne’s Hospital',
    category: 'Hospital',
    layerKey: 'hospitals',
    status: 'Accessible',
    tone: 'green',
    severity: 'Low',
    importance: 91,
    neighbourhoodsServed: 6,
    corridor: 'Eastern medical corridor',
    note: 'Reachable within 20 min via East approach; Shuttle S2 maintains backup access.',
    updated: '4 min ago',
    coords: [-0.1045, 51.5105],
  },
  {
    id: 'elm-park-station',
    name: 'Elm Park station',
    category: 'Transit hub',
    layerKey: 'stops',
    status: 'Operational',
    tone: 'blue',
    severity: 'None',
    importance: 84,
    neighbourhoodsServed: 5,
    corridor: 'West rail & bus hub',
    note: 'Primary staging hub for Bus 12 and proposed temporary Shuttle S2.',
    updated: '4 min ago',
    coords: [-0.1305, 51.5205],
  },
  {
    id: 'north-interchange',
    name: 'North interchange',
    category: 'Interchange',
    layerKey: 'stops',
    status: 'Delayed',
    tone: 'yellow',
    severity: 'Moderate',
    importance: 81,
    neighbourhoodsServed: 4,
    corridor: 'Route 7 north junction',
    note: 'Diversion traffic adding ~12 min on northbound buses.',
    updated: '6 min ago',
    coords: [-0.101, 51.5215],
  },
  {
    id: 'linden-quarter',
    name: 'Linden quarter',
    category: 'Neighbourhood',
    layerKey: 'neighbourhoods',
    status: 'Partial access',
    tone: 'orange',
    severity: 'Moderate',
    importance: 78,
    neighbourhoodsServed: 2,
    corridor: 'South-east residential zone',
    note: 'Hospital corridor constrained by Bridge 04 closure; priority candidate for Shuttle S2.',
    updated: '4 min ago',
    coords: [-0.109, 51.5065],
  },
  {
    id: 'old-town-market',
    name: 'Old town market',
    category: 'Market',
    layerKey: 'markets',
    status: 'Operational',
    tone: 'green',
    severity: 'None',
    importance: 64,
    neighbourhoodsServed: 3,
    corridor: 'West civic square',
    note: 'Food and supply distribution point operating normally.',
    updated: '9 min ago',
    coords: [-0.134, 51.5095],
  },
  {
    id: 'bridge-02',
    name: 'Bridge 02',
    category: 'Bridge',
    layerKey: 'bridges',
    status: 'Operational',
    tone: 'green',
    severity: 'Low',
    importance: 79,
    neighbourhoodsServed: 4,
    corridor: 'South river crossing',
    note: 'Carrying diverted cross-river traffic; monitored in stress tests.',
    updated: '5 min ago',
    coords: [-0.1235, 51.507],
  },
  {
    id: 'linden-primary',
    name: 'Linden Primary',
    category: 'School',
    layerKey: 'schools',
    status: 'Delayed',
    tone: 'yellow',
    severity: 'Low',
    importance: 58,
    neighbourhoodsServed: 2,
    corridor: 'Linden lane',
    note: 'Walking access open; bus route delayed ~10 min.',
    updated: '11 min ago',
    coords: [-0.1125, 51.5085],
  },
  {
    id: 'elm-park-academy',
    name: 'Elm Park Academy',
    category: 'School',
    layerKey: 'schools',
    status: 'Operational',
    tone: 'green',
    severity: 'None',
    importance: 54,
    neighbourhoodsServed: 3,
    corridor: 'North-west avenue',
    note: 'Full pedestrian and bus access intact.',
    updated: '12 min ago',
    coords: [-0.1275, 51.5175],
  },
  {
    id: 'central-clinic',
    name: 'Westgate Clinic',
    category: 'Hospital',
    layerKey: 'hospitals',
    status: 'Operational',
    tone: 'green',
    severity: 'None',
    importance: 76,
    neighbourhoodsServed: 3,
    corridor: 'Westgate corridor',
    note: 'Urgent care clinic accessible via West arterial road.',
    updated: '8 min ago',
    coords: [-0.131, 51.514],
  },
  {
    id: 'riverside-stop',
    name: 'Riverside north stop',
    category: 'Bus stop',
    layerKey: 'stops',
    status: 'Partial access',
    tone: 'orange',
    severity: 'Moderate',
    importance: 67,
    neighbourhoodsServed: 2,
    corridor: 'Riverside north',
    note: 'Service reduced due to adjacent flood zone detour.',
    updated: '7 min ago',
    coords: [-0.114, 51.5225],
  },
  {
    id: 'eastside-market',
    name: 'Eastside Market',
    category: 'Market',
    layerKey: 'markets',
    status: 'Operational',
    tone: 'green',
    severity: 'None',
    importance: 52,
    neighbourhoodsServed: 2,
    corridor: 'Market Street east',
    note: 'Normal access along Market Street approach.',
    updated: '10 min ago',
    coords: [-0.1005, 51.5145],
  },
];

export const ROADS_GEOJSON: FeatureCollection<LineString> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { id: 'road-west-east', name: 'Elm Park Arterial', kind: 'primary' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.142, 51.511],
          [-0.131, 51.514],
          [-0.118, 51.515],
          [-0.1005, 51.5145],
          [-0.092, 51.518],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'road-north-south', name: 'Central Spine', kind: 'primary' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.122, 51.526],
          [-0.1195, 51.52],
          [-0.118, 51.515],
          [-0.116, 51.509],
          [-0.112, 51.502],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'road-diag-nw-se', name: 'Station–Linden Link', kind: 'secondary' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.139, 51.524],
          [-0.1305, 51.5205],
          [-0.124, 51.5175],
          [-0.118, 51.515],
          [-0.109, 51.5065],
          [-0.101, 51.502],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'road-south-loop', name: 'South Crossing Approach', kind: 'secondary' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.138, 51.508],
          [-0.134, 51.5095],
          [-0.1235, 51.507],
          [-0.1125, 51.5085],
          [-0.1045, 51.5105],
          [-0.094, 51.511],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'road-north-arc', name: 'North Corridor', kind: 'secondary' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.1305, 51.5205],
          [-0.114, 51.5225],
          [-0.101, 51.5215],
          [-0.095, 51.516],
        ],
      },
    },
  ],
};

export const BRIDGES_GEOJSON: FeatureCollection<LineString> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { id: 'bridge-04-span', name: 'Bridge 04', status: 'Failed', tone: 'red', colorHex: TONE_HEX.red },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.1205, 51.5154],
          [-0.1155, 51.5146],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'bridge-02-span', name: 'Bridge 02', status: 'Operational', tone: 'green', colorHex: TONE_HEX.green },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.126, 51.5073],
          [-0.121, 51.5067],
        ],
      },
    },
  ],
};

export const TRANSIT_GEOJSON: FeatureCollection<LineString> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { id: 'transit-bus12', name: 'Bus 12', status: 'Operational' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.1305, 51.5205],
          [-0.1275, 51.5175],
          [-0.131, 51.514],
          [-0.134, 51.5095],
          [-0.1235, 51.507],
          [-0.1045, 51.5105],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'transit-route7', name: 'Route 7 · North corridor', status: 'Delayed' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.1305, 51.5205],
          [-0.114, 51.5225],
          [-0.101, 51.5215],
          [-0.1005, 51.5145],
        ],
      },
    },
  ],
};

export const FLOOD_GEOJSON: FeatureCollection<Polygon | LineString> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { id: 'flood-river-basin', name: 'Central river flood zone', severity: 'Major' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.1225, 51.5178],
            [-0.1145, 51.5174],
            [-0.1125, 51.5122],
            [-0.1215, 51.5124],
            [-0.1225, 51.5178],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'disruption-linden-link', name: 'Bridge 04 → Linden disrupted corridor', severity: 'Major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.118, 51.515],
          [-0.113, 51.512],
          [-0.109, 51.5065],
        ],
      },
    },
  ],
};

export const RECOVERY_GEOJSON: FeatureCollection<LineString> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { id: 'shuttle-s2', name: 'Proposed Shuttle S2 (Essential links)' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-0.1305, 51.5205],
          [-0.131, 51.514],
          [-0.1235, 51.507],
          [-0.1125, 51.5085],
          [-0.109, 51.5065],
          [-0.1045, 51.5105],
        ],
      },
    },
  ],
};

export const NEIGHBOURHOOD_ZONES_GEOJSON: FeatureCollection<Polygon> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { id: 'zone-linden', name: 'Linden quarter', status: 'Partial access', fill: '#db7c3b' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.114, 51.5095],
            [-0.104, 51.5095],
            [-0.104, 51.504],
            [-0.114, 51.504],
            [-0.114, 51.5095],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'zone-riverside', name: 'Riverside north', status: 'Partial access', fill: '#d7a32c' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.121, 51.5245],
            [-0.108, 51.5245],
            [-0.108, 51.5195],
            [-0.121, 51.5195],
            [-0.121, 51.5245],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { id: 'zone-elmpark', name: 'Elm Park central', status: 'Accessible', fill: '#4e7a3a' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-0.136, 51.5215],
            [-0.1245, 51.5215],
            [-0.1245, 51.5155],
            [-0.136, 51.5155],
            [-0.136, 51.5215],
          ],
        ],
      },
    },
  ],
};

export const ASSETS_GEOJSON: FeatureCollection<Point> = {
  type: 'FeatureCollection',
  features: NETWORK_ASSETS.map(asset => ({
    type: 'Feature',
    properties: {
      id: asset.id,
      name: asset.name,
      category: asset.category,
      layerKey: asset.layerKey,
      status: asset.status,
      tone: asset.tone,
      severity: asset.severity,
      colorHex: TONE_HEX[asset.tone],
    },
    geometry: {
      type: 'Point',
      coordinates: asset.coords,
    },
  })),
};

export function findNetworkAsset(nameOrQuery: string): NetworkAsset | undefined {
  const q = nameOrQuery.trim().toLowerCase();
  if (!q) return undefined;
  return (
    NETWORK_ASSETS.find(a => a.name.toLowerCase() === q) ??
    NETWORK_ASSETS.find(a => a.name.toLowerCase().includes(q) || a.category.toLowerCase().includes(q) || a.corridor.toLowerCase().includes(q))
  );
}

export const LAYER_CONTROLS: { key: NetworkLayerKey; label: string; swatch: string; shape?: 'line' | 'dot' | 'zone' }[] = [
  { key: 'roads', label: 'Road network', swatch: '#cfc1a5', shape: 'line' },
  { key: 'bridges', label: 'Bridges', swatch: '#cf513a', shape: 'line' },
  { key: 'transit', label: 'Public transport routes', swatch: '#4e7a3a', shape: 'line' },
  { key: 'stops', label: 'Bus stops & hubs', swatch: '#5e89b5', shape: 'dot' },
  { key: 'hospitals', label: 'Hospitals', swatch: '#4e7a3a', shape: 'dot' },
  { key: 'schools', label: 'Schools', swatch: '#d7a32c', shape: 'dot' },
  { key: 'markets', label: 'Markets', swatch: '#6b9c4f', shape: 'dot' },
  { key: 'neighbourhoods', label: 'Neighbourhoods', swatch: '#db7c3b', shape: 'zone' },
  { key: 'flood', label: 'Flood & disruption zones', swatch: '#cf513a', shape: 'zone' },
  { key: 'recovery', label: 'Proposed recovery routes', swatch: '#3f6fa1', shape: 'line' },
];

export const LAYER_ID_MAP: Record<NetworkLayerKey, string[]> = {
  roads: ['rr-roads-casing', 'rr-roads-line'],
  bridges: ['rr-bridges-line', 'rr-assets-bridges'],
  transit: ['rr-transit-line'],
  stops: ['rr-assets-stops'],
  hospitals: ['rr-assets-hospitals'],
  schools: ['rr-assets-schools'],
  markets: ['rr-assets-markets'],
  neighbourhoods: ['rr-neighbourhoods-fill', 'rr-neighbourhoods-outline', 'rr-assets-neighbourhoods'],
  flood: ['rr-flood-fill', 'rr-flood-outline'],
  recovery: ['rr-recovery-line'],
};

/** Generate crisp 2x Canvas icons for MapLibre symbol layers without requiring font glyphs. */
export function createAssetMarkerImage(
  kind: NetworkAsset['layerKey'],
  fillHex: string,
): { width: number; height: number; data: Uint8ClampedArray } {
  const size = 44;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) };

  const c = size / 2;
  const r = kind === 'bridges' || kind === 'hospitals' ? 16 : 14;

  // Soft drop shadow
  ctx.beginPath();
  ctx.arc(c, c + 1.5, r + 2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(30, 33, 36, 0.18)';
  ctx.fill();

  // Ivory halo
  ctx.beginPath();
  ctx.arc(c, c, r + 2.5, 0, Math.PI * 2);
  ctx.fillStyle = '#fffdf8';
  ctx.fill();

  // Category fill
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fillStyle = fillHex;
  ctx.fill();

  // Inner symbol
  ctx.strokeStyle = '#fffdf8';
  ctx.fillStyle = '#fffdf8';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.6;

  if (kind === 'hospitals') {
    ctx.fillRect(c - 2.2, c - 7, 4.4, 14);
    ctx.fillRect(c - 7, c - 2.2, 14, 4.4);
  } else if (kind === 'bridges') {
    ctx.beginPath();
    ctx.moveTo(c - 8, c - 2);
    ctx.lineTo(c + 8, c - 2);
    ctx.moveTo(c - 7, c + 5);
    ctx.quadraticCurveTo(c, c - 1, c + 7, c + 5);
    ctx.stroke();
  } else if (kind === 'stops') {
    ctx.strokeRect(c - 5.5, c - 6, 11, 10.5);
    ctx.beginPath();
    ctx.moveTo(c - 5.5, c - 0.5);
    ctx.lineTo(c + 5.5, c - 0.5);
    ctx.stroke();
  } else if (kind === 'schools') {
    ctx.beginPath();
    ctx.moveTo(c, c - 6.5);
    ctx.lineTo(c + 7, c - 1.5);
    ctx.lineTo(c, c + 3.5);
    ctx.lineTo(c - 7, c - 1.5);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(c - 4.5, c + 2.5);
    ctx.lineTo(c, c + 6);
    ctx.lineTo(c + 4.5, c + 2.5);
    ctx.stroke();
  } else if (kind === 'markets') {
    ctx.strokeRect(c - 6, c - 2, 12, 7.5);
    ctx.beginPath();
    ctx.moveTo(c - 7, c - 2);
    ctx.lineTo(c - 4.5, c - 6.5);
    ctx.lineTo(c + 4.5, c - 6.5);
    ctx.lineTo(c + 7, c - 2);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(c, c, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const img = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8ClampedArray(img.data.buffer) };
}
