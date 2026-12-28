import type {
  CriticalityResult,
  DatasetManifest,
  EventPreview,
  GeoCollection,
  JourneyRecord,
  NearbyCandidate,
  PlanData,
  ProfileMode,
  ScenarioData,
  ScenarioEvent,
  SnapshotData,
  StressResult,
} from './types';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
export const apiUrl = (path: string) => `${API_BASE_URL}${path}`;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(url), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      msg = body.detail || msg;
      if (Array.isArray(body.errors) && body.errors.length) {
        msg += ` (${body.errors.map((e: any) => e.message).join('; ')})`;
      }
    } catch {
      // keep default HTTP status message
    }
    const err = new Error(msg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export const api = {
  health: () => requestJson<{ status: string }>('/api/health'),

  listDatasets: () =>
    requestJson<{ default_dataset_id: string; datasets: DatasetManifest[] }>('/api/datasets'),

  getDataset: (datasetId: string) =>
    requestJson<DatasetManifest>(`/api/dataset?dataset_id=${encodeURIComponent(datasetId)}`),

  ingestDataset: (datasetId: string, serviceDate?: string) =>
    requestJson<DatasetManifest>('/api/datasets/ingest', {
      method: 'POST',
      body: JSON.stringify({ dataset_id: datasetId, service_date: serviceDate }),
    }),

  getFeatures: (datasetId: string, kind = 'all') =>
    requestJson<GeoCollection>(`/api/features?dataset_id=${encodeURIComponent(datasetId)}&kind=${encodeURIComponent(kind)}`),

  findNearby: (datasetId: string, lon: number, lat: number, maxDistanceM = 200) =>
    requestJson<{ candidates: NearbyCandidate[] }>('/api/features/nearby', {
      method: 'POST',
      body: JSON.stringify({ dataset_id: datasetId, lon, lat, max_distance_m: maxDistanceM }),
    }),

  createScenario: (params: {
    dataset_id: string;
    name: string;
    service_date: string;
    departure_sec: number;
    visit_duration_sec: number;
    return_deadline_sec: number;
    max_outbound_sec: number;
    max_walk_sec: number;
    profile: ProfileMode;
    use_demand: boolean;
  }) =>
    requestJson<{ scenario_id: string; revision: number; job_id: string; snapshot_id: string }>('/api/scenarios', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  getScenario: (scenarioId: string) =>
    requestJson<ScenarioData>(`/api/scenarios/${encodeURIComponent(scenarioId)}`),

  getJob: (jobId: string) =>
    requestJson<{ job_id: string; status: string; progress: number; result_url?: string; result_id?: string; error_message?: string }>(
      `/api/jobs/${encodeURIComponent(jobId)}`,
    ),

  previewEvent: (scenarioId: string, event: ScenarioEvent) =>
    requestJson<EventPreview>(`/api/scenarios/${encodeURIComponent(scenarioId)}/events/preview`, {
      method: 'POST',
      body: JSON.stringify({ event }),
    }),

  commitEvents: (scenarioId: string, expectedRevision: number, events: ScenarioEvent[]) =>
    requestJson<{ scenario_id: string; revision: number; job_id: string; snapshot_id: string }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/events`, {
      method: 'POST',
      body: JSON.stringify({ expected_revision: expectedRevision, events }),
    }),

  undoEvent: (scenarioId: string, expectedRevision: number, eventId?: string) =>
    requestJson<{ scenario_id: string; revision: number; job_id: string; snapshot_id: string }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/undo`, {
      method: 'POST',
      body: JSON.stringify({ expected_revision: expectedRevision, event_id: eventId ?? null }),
    }),

  resetScenario: (scenarioId: string, expectedRevision: number) =>
    requestJson<{ scenario_id: string; revision: number; job_id: string; snapshot_id: string }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/reset`, {
      method: 'POST',
      body: JSON.stringify({ expected_revision: expectedRevision }),
    }),

  getSnapshot: (snapshotId: string) =>
    requestJson<SnapshotData>(`/api/snapshots/${encodeURIComponent(snapshotId)}`),

  getSnapshotGeoJson: (snapshotId: string) =>
    requestJson<GeoCollection>(`/api/snapshots/${encodeURIComponent(snapshotId)}/geojson`),

  planJourneys: (params: {
    snapshot_id: string;
    origin_id: string;
    service_type: string;
    departure_sec?: number;
    visit_duration_sec?: number;
    return_deadline_sec?: number;
    profile?: ProfileMode;
  }) => requestJson<{ snapshot_id: string; dataset_id: string; journey: JourneyRecord }>('/api/journeys', {
    method: 'POST',
    body: JSON.stringify(params),
  }),

  createPlan: (params: {
    snapshot_id: string;
    max_buses: number;
    max_drivers: number;
    max_bus_hours: number;
    operating_hours: number;
    bus_capacity: number;
    weights?: Record<string, number>;
    use_demand: boolean;
  }) =>
    requestJson<{ job_id: string; plan_id: string; plan: PlanData }>('/api/plans', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  getPlan: (planId: string) => requestJson<PlanData>(`/api/plans/${encodeURIComponent(planId)}`),

  runStress: (planId: string, planOptionRank = 1) =>
    requestJson<StressResult>(`/api/plans/${encodeURIComponent(planId)}/stress`, {
      method: 'POST',
      body: JSON.stringify({ plan_option_rank: planOptionRank, include_default_suite: true }),
    }),

  submitDecision: (
    planId: string,
    payload: {
      plan_revision: number;
      plan_option_id: string;
      action: 'approve' | 'reject';
      operator: string;
      notes: string;
    },
  ) =>
    requestJson<{ decision: Record<string, any>; recovered_snapshot_id: string | null }>(
      `/api/plans/${encodeURIComponent(planId)}/decision`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  runCriticality: (snapshotId: string, maxItems = 25) =>
    requestJson<CriticalityResult>('/api/criticality', {
      method: 'POST',
      body: JSON.stringify({ snapshot_id: snapshotId, max_items: maxItems }),
    }),

  reportUrl: (snapshotId: string, format: 'pdf' | 'csv' | 'geojson') =>
    apiUrl(`/api/reports/${encodeURIComponent(snapshotId)}?format=${format}`),

  getBuildings: (datasetId: string, demonstratorsOnly = false) =>
    requestJson<{
      dataset_id: string;
      origin: [number, number];
      origin_utm: [number, number];
      utm_epsg: number;
      coordinate_space: string;
      demonstrator_ids: string[];
      zone_presets: import('./simulation/earthquake/types').EarthquakeZonePreset[];
      buildings: import('./simulation/earthquake/types').BuildingSpec[];
      disclaimer: string;
    }>(`/api/buildings?dataset_id=${encodeURIComponent(datasetId)}&demonstrators_only=${demonstratorsOnly}`),

  startEarthquake: (
    scenarioId: string,
    params: {
      expected_revision: number;
      building_ids: string[];
      severity: number;
      duration_sec: number;
      seed: number;
      simulation_time_sec?: number;
    },
  ) =>
    requestJson<{
      collapse_id: string;
      scenario_id: string;
      dataset_id: string;
      revision: number;
      origin: [number, number];
      utm_epsg: number;
      coordinate_space: string;
      severity: number;
      duration_sec: number;
      seed: number;
      buildings: import('./simulation/earthquake/types').BuildingSpec[];
      disclaimer: string;
    }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/earthquakes`, {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  clearDebris: (scenarioId: string, expectedRevision: number, collapseId: string) =>
    requestJson<{ scenario_id: string; collapse_id: string; revision: number; job_id: string; snapshot_id: string; note: string }>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/clear-debris`,
      {
        method: 'POST',
        body: JSON.stringify({ expected_revision: expectedRevision, collapse_id: collapseId }),
      },
    ),

  getFacilities: (datasetId: string, scenarioId?: string) =>
    requestJson<{
      dataset_id: string;
      scenario_id: string | null;
      categories: Record<string, any>;
      counts: Record<string, number>;
      facilities: import('./simulation/response/types').FacilityItem[];
      disclaimer: string;
    }>(
      `/api/facilities?dataset_id=${encodeURIComponent(datasetId)}${
        scenarioId ? `&scenario_id=${encodeURIComponent(scenarioId)}` : ''
      }`,
    ),

  getResponseStations: (datasetId: string, scenarioId?: string) =>
    requestJson<{
      dataset_id: string;
      scenario_id: string | null;
      stations: import('./simulation/response/types').ResponseStation[];
      facilities?: import('./simulation/response/types').FacilityItem[];
      fleet: import('./simulation/response/types').ResponseVehicle[];
      profiles: Record<string, any>;
      disclaimer: string;
    }>(
      `/api/response/stations?dataset_id=${encodeURIComponent(datasetId)}${
        scenarioId ? `&scenario_id=${encodeURIComponent(scenarioId)}` : ''
      }`,
    ),

  updateResponseStation: (
    scenarioId: string,
    stationId: string,
    params: { operational?: boolean; entrance_open?: boolean },
  ) =>
    requestJson<{
      scenario_id: string;
      station_id: string;
      stations: import('./simulation/response/types').ResponseStation[];
      facilities: import('./simulation/response/types').FacilityItem[];
      fleet: import('./simulation/response/types').ResponseVehicle[];
    }>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/response/stations/${encodeURIComponent(stationId)}`,
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
    ),

  updateResponseFleet: (scenarioId: string, counts: Record<string, number>) =>
    requestJson<{
      scenario_id: string;
      stations: import('./simulation/response/types').ResponseStation[];
      facilities?: import('./simulation/response/types').FacilityItem[];
      fleet: import('./simulation/response/types').ResponseVehicle[];
    }>(`/api/scenarios/${encodeURIComponent(scenarioId)}/response/fleet`, {
      method: 'POST',
      body: JSON.stringify({ counts }),
    }),

  planResponse: (
    scenarioId: string,
    params: {
      expected_revision: number;
      incident_ids?: string[];
      requested_counts?: Record<string, number>;
      auto_response?: boolean;
      strict_clearance?: boolean;
      traffic_yield?: boolean;
      current_sim_time_sec?: number;
      active_vehicle_positions?: Record<string, { node_id: string }>;
    },
  ) =>
    requestJson<import('./simulation/response/types').ResponsePlanData>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/response/plan`,
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
    ),

  getResponseMissions: (scenarioId: string, revision?: number) =>
    requestJson<import('./simulation/response/types').ResponsePlanData>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/response/missions${
        revision !== undefined ? `?revision=${revision}` : ''
      }`,
    ),

  startResponseMission: (scenarioId: string, missionId: string, expectedRevision: number) =>
    requestJson<{ scenario_id: string; mission: import('./simulation/response/types').ResponseMission }>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/response/${encodeURIComponent(missionId)}/start`,
      {
        method: 'POST',
        body: JSON.stringify({ expected_revision: expectedRevision }),
      },
    ),

  releaseResponseMission: (scenarioId: string, missionId: string, expectedRevision: number, availableAtSimTime?: number) =>
    requestJson<{ scenario_id: string; mission: import('./simulation/response/types').ResponseMission }>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/response/${encodeURIComponent(missionId)}/release`,
      {
        method: 'POST',
        body: JSON.stringify({ expected_revision: expectedRevision, available_at_sim_time: availableAtSimTime }),
      },
    ),

  getAlternativeRoutes: (
    scenarioId: string,
    params: {
      start_node?: string;
      target_node?: string;
      start_coord?: [number, number];
      target_coord?: [number, number];
      vehicle_type?: string;
      k?: number;
      avoid_edges?: string[];
      live_loads?: Record<string, number>;
    },
  ) =>
    requestJson<import('./simulation/diversion/types').AlternativeRoutesResponse>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/diversion/alternatives`,
      { method: 'POST', body: JSON.stringify(params) },
    ),

  redistributeTraffic: (
    scenarioId: string,
    params?: {
      od_pairs?: { start_node?: string; target_node?: string; start_coord?: [number, number]; target_coord?: [number, number] }[];
      vehicles_per_od?: number;
      avoid_edges?: string[];
      base_loads?: Record<string, number>;
    },
  ) =>
    requestJson<import('./simulation/diversion/types').RedistributionResponse>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/diversion/redistribute`,
      { method: 'POST', body: JSON.stringify(params || {}) },
    ),

  triggerFacilityIncident: (
    scenarioId: string,
    facilityId: string,
    params: {
      expected_revision: number;
      incident_type: import('./simulation/diversion/types').FacilityIncidentType;
      severity?: number;
      occupants?: number;
      auto_dispatch?: boolean;
      current_sim_time_sec?: number;
    },
  ) =>
    requestJson<{
      scenario_id: string;
      revision: number;
      snapshot_id: string;
      facility_id: string;
      incident_type: string;
      snapshot: SnapshotData;
      response_plan: import('./simulation/response/types').ResponsePlanData | null;
      evacuation: import('./simulation/diversion/types').EvacuationPlan;
      diversion: import('./simulation/diversion/types').RedistributionResponse | null;
      facilities: import('./simulation/response/types').FacilityItem[];
    }>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/facilities/${encodeURIComponent(facilityId)}/incident`,
      { method: 'POST', body: JSON.stringify(params) },
    ),

  planEvacuation: (
    scenarioId: string,
    params: {
      facility_id: string;
      incident_type: string;
      occupants?: number;
      emergency_edge_ids?: string[];
      live_loads?: Record<string, number>;
    },
  ) =>
    requestJson<import('./simulation/diversion/types').EvacuationPlan>(
      `/api/scenarios/${encodeURIComponent(scenarioId)}/evacuation/plan`,
      { method: 'POST', body: JSON.stringify(params) },
    ),
};
