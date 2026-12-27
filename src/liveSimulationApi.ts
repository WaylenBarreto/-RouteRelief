const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export type LiveFeature = {
  type: 'Feature';
  id?: string | number;
  properties: Record<string, any>;
  geometry: { type: string; coordinates: any };
};

export type LiveFeatureCollection = {
  type: 'FeatureCollection';
  dataset_id: string;
  features: LiveFeature[];
};

export type LiveManifest = {
  dataset_id: string;
  name: string;
  description: string;
  service_date: string;
  center: [number, number];
  bounds: [number, number, number, number];
  counts: Record<string, number>;
  service_types: string[];
  has_demand: boolean;
  defaults: {
    departure_sec: number;
    visit_duration_sec: number;
    return_deadline_sec: number;
    max_outbound_sec: number;
    max_walk_sec: number;
    max_buses: number;
    max_drivers: number;
    max_bus_hours: number;
    bus_capacity: number;
  };
};

export type LiveSnapshot = {
  snapshot_id: string;
  scenario_id: string;
  dataset_id: string;
  revision: number;
  phase: 'baseline' | 'disrupted' | 'recovered';
  featured_routes?: Array<{ route_id: string; route_name: string; route_color?: string; status: string; coords: [number, number][] }>;
  metrics: {
    eligible_pairs: number;
    outward_served: number;
    outward_pct: number;
    complete_served: number;
    complete_pct: number;
    isolated_zone_count: number;
    isolated_zones: string[];
    by_service: Record<string, { eligible: number; complete_served: number; complete_pct: number | null }>;
  };
  mask_summary: {
    closed_walk_segment_ids: string[];
    closed_bus_segment_ids: string[];
    closed_bridge_ids: string[];
    flood_polygons: Array<{ label: string; polygon: [number, number][] }>;
    suspended_route_ids: string[];
  };
};

export type LiveScenario = {
  scenario_id: string;
  dataset_id: string;
  name: string;
  service_date: string;
  revision: number;
  baseline_snapshot_id: string | null;
  latest_snapshot_id: string | null;
  events: Array<{ event_id?: string; event: Record<string, any>; created_at?: string }>;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try { detail = (await response.json()).detail || detail; } catch { /* keep status */ }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}

export const liveSimulationApi = {
  async getDataset(): Promise<LiveManifest> {
    const list = await request<{ default_dataset_id: string }>('/api/datasets');
    return request<LiveManifest>(`/api/dataset?dataset_id=${encodeURIComponent(list.default_dataset_id)}`);
  },
  getFeatures: (datasetId: string) => request<LiveFeatureCollection>(`/api/features?dataset_id=${encodeURIComponent(datasetId)}&kind=all`),
  getScenario: (scenarioId: string) => request<LiveScenario>(`/api/scenarios/${encodeURIComponent(scenarioId)}`),
  getSnapshot: (snapshotId: string) => request<LiveSnapshot>(`/api/snapshots/${encodeURIComponent(snapshotId)}`),
  getResponseFleet: (datasetId: string, scenarioId: string) =>
    request<{ fleet: Array<{ available?: number; count?: number; status?: string }> }>(`/api/response/stations?dataset_id=${encodeURIComponent(datasetId)}&scenario_id=${encodeURIComponent(scenarioId)}`),
  createScenario: (dataset: LiveManifest) => request<{ scenario_id: string; snapshot_id: string }>('/api/scenarios', {
    method: 'POST',
    body: JSON.stringify({
      dataset_id: dataset.dataset_id,
      name: `${dataset.name} dashboard scenario`,
      service_date: dataset.service_date,
      departure_sec: dataset.defaults.departure_sec,
      visit_duration_sec: dataset.defaults.visit_duration_sec,
      return_deadline_sec: dataset.defaults.return_deadline_sec,
      max_outbound_sec: dataset.defaults.max_outbound_sec,
      max_walk_sec: dataset.defaults.max_walk_sec,
      profile: 'standard',
      use_demand: dataset.has_demand,
    }),
  }),
  createPlan: (snapshotId: string, limits: { buses: number; drivers: number; capacity: number; hours: number }) =>
    request<any>('/api/plans', {
      method: 'POST',
      body: JSON.stringify({
        snapshot_id: snapshotId,
        max_buses: limits.buses,
        max_drivers: limits.drivers,
        max_bus_hours: limits.hours,
        operating_hours: Math.max(0.5, Math.min(18, limits.hours)),
        bus_capacity: limits.capacity,
        use_demand: true,
      }),
    }),
  reportUrl: (snapshotId: string, format: 'pdf' | 'csv' | 'geojson') =>
    `${API_BASE}/api/reports/${encodeURIComponent(snapshotId)}?format=${format}`,
};

