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
  is_synthetic: boolean;
  source: string;
  attribution: string;
  license: string;
  data_gaps: string[];
  assumptions: string[];
  service_date: string;
  center: [number, number];
  bounds: [number, number, number, number];
  counts: Record<string, number>;
  eligible_pair_count: number;
  origin_names: Record<string, string>;
  facility_names: Record<string, string>;
  bridges: Array<{ id: string; name: string; segment_ids: string[] }>;
  routes: Array<{ id: string; short_name: string; long_name: string; color: string }>;
  stops: Array<{ id: string; name: string }>;
  candidates: Array<{ id: string; name: string; valid?: boolean; rejection_reasons?: string[] }>;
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
    within_threshold: number;
    within_threshold_pct: number;
    complete_served: number;
    complete_pct: number;
    partial_only: number;
    unreachable_count: number;
    isolated_zone_count: number;
    isolated_zones: string[];
    missing_service_zones: string[];
    avg_outbound_min: number | null;
    median_outbound_min: number | null;
    avg_roundtrip_travel_min: number | null;
    by_service: Record<string, { eligible: number; complete_served: number; complete_pct: number | null }>;
    comparison: Record<string, number | string | null | undefined>;
  };
  mask_summary: {
    closed_walk_segment_ids: string[];
    closed_bus_segment_ids: string[];
    closed_bridge_ids: string[];
    skipped_boarding_stop_ids: string[];
    fully_closed_stop_ids: string[];
    cancelled_trip_ids: string[];
    flood_polygons: Array<{ label: string; polygon: [number, number][] }>;
    suspended_route_ids: string[];
  };
};

export type LiveEvent = {
  kind: 'bridge_close' | 'link_close' | 'edge_close' | 'flood_polygon' | 'stop_close' | 'trip_cancel' | 'route_suspend' | 'fleet_override' | 'earthquake_debris';
  target?: string | null;
  label?: string;
  modes?: Array<'walk' | 'bus'>;
  polygon?: [number, number][];
  severity_buffer_m?: number;
  fleet_delta?: number;
  start_sec?: number;
  end_sec?: number;
};

export type LivePlan = {
  plan_id: string;
  scenario_id: string;
  dataset_id: string;
  disrupted_snapshot_id: string;
  plan_revision: number;
  status: string;
  solver_status: string;
  resource_limits: Record<string, number>;
  options: Array<{
    option_id: string;
    rank: number;
    candidate_names: string[];
    candidate_ids: string[];
    buses_used: number;
    drivers_used: number;
    bus_hours: number;
    is_control: boolean;
    explanation: string;
    metrics: LiveSnapshot['metrics'];
  }>;
};

export type LiveScenario = {
  scenario_id: string;
  dataset_id: string;
  name: string;
  service_date: string;
  revision: number;
  baseline_snapshot_id: string | null;
  latest_snapshot_id: string | null;
  events: Array<{ event_id?: string; event: LiveEvent; created_at?: string }>;
};

export type LiveJourney = {
  origin_id: string;
  origin_name: string;
  service_type: string;
  facility_id: string | null;
  facility_name: string | null;
  physically_reachable: boolean;
  outward_ok: boolean;
  complete_ok: boolean;
  outbound_sec: number | null;
  return_sec: number | null;
  total_roundtrip_sec: number | null;
  outbound_legs: Array<{ mode: string; from_label: string; to_label: string; duration_sec: number }>;
  return_legs: Array<{ mode: string; from_label: string; to_label: string; duration_sec: number }>;
  failure_reason: string;
};

export type LiveCriticality = {
  tested_subset_note: string;
  baseline_complete_pairs: number;
  eligible_pairs: number;
  items: Array<{
    rank: number;
    target_id: string;
    name: string;
    kind: string;
    event_kind: string;
    lost_complete_pairs: number;
    lost_complete_pp: number;
    newly_isolated_zones: number;
    avg_added_delay_min: number | null;
    remaining_complete_pairs: number;
  }>;
};

export type LiveStress = {
  isolated_branch: boolean;
  approved_plan_unchanged: boolean;
  tested_option_id: string;
  pre_stress_complete_pct: number;
  lowest_post_failure_pct: number;
  largest_loss_pp: number;
  worst_case_scenario: string;
  scenarios: Array<{ scenario_name: string; complete_pct: number; delta_pp_vs_plan: number; isolated_zone_count: number }>;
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
  getActiveScenario: () => request<{ active_scenario_id: string | null; scenario: LiveScenario | null }>('/api/active-scenario'),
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
  previewEvent: (scenarioId: string, event: LiveEvent) => request<{ valid: boolean; label: string; affected_segments: Array<{ id: string; name: string }> }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/events/preview`, {
    method: 'POST', body: JSON.stringify({ event }),
  }),
  commitEvents: (scenarioId: string, expectedRevision: number, events: LiveEvent[]) => request<{ scenario_id: string; revision: number; snapshot_id: string }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/events`, {
    method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision, events }),
  }),
  undoEvent: (scenarioId: string, expectedRevision: number) => request<{ scenario_id: string; revision: number; snapshot_id: string }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/undo`, {
    method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision }),
  }),
  resetScenario: (scenarioId: string, expectedRevision: number) => request<{ scenario_id: string; revision: number; snapshot_id: string }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/reset`, {
    method: 'POST', body: JSON.stringify({ expected_revision: expectedRevision }),
  }),
  planJourney: (snapshotId: string, originId: string, serviceType: string) => request<{ journey: LiveJourney }>('/api/journeys', {
    method: 'POST', body: JSON.stringify({ snapshot_id: snapshotId, origin_id: originId, service_type: serviceType }),
  }),
  createPlan: (snapshotId: string, limits: { buses: number; drivers: number; capacity: number; hours: number }) =>
    request<{ plan_id: string; plan: LivePlan }>('/api/plans', {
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
  getPlan: (planId: string) => request<LivePlan>(`/api/plans/${encodeURIComponent(planId)}`),
  runCriticality: (snapshotId: string) => request<LiveCriticality>('/api/criticality', {
    method: 'POST', body: JSON.stringify({ snapshot_id: snapshotId, max_items: 25 }),
  }),
  runStress: (planId: string) => request<LiveStress>(`/api/plans/${encodeURIComponent(planId)}/stress`, {
    method: 'POST', body: JSON.stringify({ plan_option_rank: 1, include_default_suite: true }),
  }),
  reportUrl: (snapshotId: string, format: 'pdf' | 'csv' | 'geojson') =>
    `${API_BASE}/api/reports/${encodeURIComponent(snapshotId)}?format=${format}`,
};

