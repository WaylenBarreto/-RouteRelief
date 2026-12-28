export type LonLat = [number, number];

export type ProfileMode = 'standard' | 'step_free' | 'step_free_strict' | 'night_lit';
export type Phase = 'baseline' | 'disrupted' | 'recovered';

export interface BridgeInfo {
  id: string;
  name: string;
  layer: number;
  segment_ids: string[];
}

export interface RouteInfo {
  id: string;
  short_name: string;
  long_name: string;
  route_type: string;
  color: string;
}

export interface StopInfo {
  id: string;
  name: string;
  wheelchair_boarding: string;
  approved_shuttle: boolean;
}

export interface CandidateInfo {
  id: string;
  name: string;
  origin_stop_id: string;
  hub_stop_id: string;
  headway_sec: number;
  dwell_sec: number;
  turnaround_sec: number;
  wheelchair_accessible: string;
  road_suitability: string;
  approved: boolean;
  notes: string;
  synthetic: boolean;
  valid?: boolean;
  rejection_reasons?: string[];
  vehicles_needed?: number;
  bus_hours?: number;
  cycle_sec?: number | null;
}

export interface ScenarioEvent {
  kind:
    | 'bridge_close'
    | 'link_close'
    | 'edge_close'
    | 'flood_polygon'
    | 'stop_close'
    | 'trip_cancel'
    | 'route_suspend'
    | 'fleet_override'
    | 'earthquake_debris'
    | 'congestion'
    | 'facility_incident';
  target?: string | null;
  label?: string | null;
  modes?: ('walk' | 'bus')[];
  stop_mode?: 'skip_boarding' | 'full_close';
  polygon?: LonLat[] | null;
  severity_buffer_m?: number;
  include_elevated?: boolean;
  start_sec?: number;
  end_sec?: number;
  fleet_delta?: number | null;
  removed_vehicle_label?: string | null;
  assumed_closure?: boolean;
  event_id?: string | null;
  collapse_id?: string | null;
  building_id?: string | null;
  eq_phase?: 'provisional' | 'settled';
  simulation_time_sec?: number | null;
  debris_footprints?: Record<string, any>[] | null;
  coordinate_space?: string;
  severity?: number | null;
  congestion_factor?: number | null;
  facility_id?: string | null;
  incident_type?: string | null;
}

export interface PresetFailure {
  id: string;
  name: string;
  description: string;
  event: ScenarioEvent;
  unmapped?: boolean;
}

export interface FloodPreset {
  id: string;
  name: string;
  polygon: LonLat[];
}

export interface DatasetManifest {
  dataset_id: string;
  name: string;
  description: string;
  is_synthetic: boolean;
  source: string;
  license: string;
  attribution: string;
  timezone: string;
  service_date: string;
  available_dates: string[];
  bounds: [number, number, number, number];
  center: LonLat;
  utm_epsg: number;
  data_gaps: string[];
  errors: { file?: string; row?: number; message: string }[];
  assumptions: string[];
  counts: Record<string, number>;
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
  map_assets: {
    base_pmtiles: string | null;
    buildings_pmtiles: string | null;
    uses_fixture_tiles: boolean;
    zoom: number;
    city_layers_url?: string;
  };
  service_types: string[];
  eligible_pair_count: number;
  origin_names: Record<string, string>;
  facility_names: Record<string, string>;
  bridges: BridgeInfo[];
  routes: RouteInfo[];
  stops: StopInfo[];
  candidates: CandidateInfo[];
  preset_failures: PresetFailure[];
  flood_presets: FloodPreset[];
  has_demand: boolean;
  demand_is_synthetic: boolean;
  invalid?: boolean;
  error?: string;
}

export interface GeoFeature {
  type: 'Feature';
  id?: string;
  properties: Record<string, any>;
  geometry:
    | { type: 'Point'; coordinates: LonLat }
    | { type: 'LineString'; coordinates: LonLat[] }
    | { type: 'Polygon'; coordinates: LonLat[][] };
}

export interface GeoCollection {
  type: 'FeatureCollection';
  dataset_id?: string;
  snapshot_id?: string;
  features: GeoFeature[];
}

export interface JourneyLeg {
  mode: 'walk' | 'wait' | 'ride' | 'shuttle' | 'transfer';
  route_id?: string;
  route_name?: string;
  trip_id?: string;
  from_id: string;
  to_id: string;
  from_label: string;
  to_label: string;
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  unlit_m?: number;
  is_shuttle?: boolean;
  is_estimated_frequency?: boolean;
  coords: LonLat[];
}

export interface JourneyRecord {
  origin_id: string;
  origin_name: string;
  service_type: string;
  facility_id: string | null;
  facility_name: string | null;
  physically_reachable: boolean;
  outward_ok: boolean;
  complete_ok: boolean;
  within_threshold: boolean;
  outbound_sec: number | null;
  return_sec: number | null;
  total_travel_sec: number | null;
  total_roundtrip_sec: number | null;
  outbound_legs: JourneyLeg[];
  return_legs: JourneyLeg[];
  unlit_walk_m: number;
  unknown_step_free: boolean;
  failure_reason: string;
}

export interface MetricsSummary {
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
  sample_size_outbound: number;
  sample_size_complete: number;
  unlit_walk_m_total: number;
  unknown_step_free_pairs: number;
  failure_reasons: Record<string, number>;
  by_service: Record<
    string,
    {
      eligible: number;
      outward_served: number;
      complete_served: number;
      complete_pct: number | null;
      avg_outbound_min: number | null;
      unreachable_count: number;
    }
  >;
  comparison: {
    gain_pp_vs_disrupted?: number | null;
    gain_pairs_vs_disrupted?: number;
    loss_restored_pct?: number | null;
    lost_pairs?: number;
    restored_from_lost?: number;
    same_pair_sample_size: number;
    same_pair_delta_min: number | null;
    same_pair_unreachable_count?: number;
    resource_efficiency: string | number | null;
    baseline_complete_served?: number;
    baseline_complete_pct?: number;
    disrupted_complete_served?: number;
    disrupted_complete_pct?: number;
  };
}

export interface ActiveShuttleCorridor {
  id: string;
  name: string;
  origin_stop_id: string;
  hub_stop_id: string;
  vehicles_needed: number;
  drivers_needed: number;
  bus_hours: number;
  cycle_sec: number;
  headway_sec: number;
  departure_count: number;
  outbound_coords: LonLat[];
  return_coords: LonLat[];
}

export interface MaskSummary {
  closed_walk_segment_ids: string[];
  closed_bus_segment_ids: string[];
  closed_bridge_ids: string[];
  skipped_boarding_stop_ids: string[];
  fully_closed_stop_ids: string[];
  cancelled_trip_ids: string[];
  suspended_route_ids: string[];
  congested_segment_ids?: string[];
  congested_factors?: Record<string, number>;
  facility_incidents?: {
    facility_id: string;
    incident_type: string;
    label: string;
    severity: number;
    polygon?: LonLat[];
    affected_segment_ids: string[];
  }[];
  flood_polygons: {
    label: string;
    polygon: LonLat[];
    severity_buffer_m: number;
    assumed_closure: boolean;
    affected_segment_ids: string[];
    skipped_elevated_ids: string[];
  }[];
  debris_footprints?: {
    collapse_id: string | null;
    building_id: string | null;
    eq_phase: string;
    label: string;
    polygons_wgs84: { type: 'Polygon'; coordinates: LonLat[][] }[];
    debris_area_m2: number;
    blocked_bus_segment_ids: string[];
    blocked_walk_segment_ids: string[];
    kept_open_elevated_ids: string[];
    segment_details: { segment_id: string; name: string; min_clear_width_m: number; width_m: number; reason: string }[];
    hypothetical: boolean;
  }[];
  fleet_delta: number;
  kept_open_underpasses: string[];
  events_applied: {
    kind: string;
    target: string | null;
    label: string;
    modes: string[];
    affected_segment_ids: string[];
    affected_trip_ids: string[];
    assumed_closure: boolean;
  }[];
}

export interface FeaturedRoute {
  route_id: string;
  route_name: string;
  route_color?: string;
  trip_id: string;
  is_shuttle: boolean;
  status: 'active' | 'suspended';
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  coords: LonLat[];
}

export interface SnapshotData {
  snapshot_id: string;
  scenario_id: string;
  dataset_id: string;
  revision: number;
  phase: Phase;
  service_date: string;
  departure_sec: number;
  visit_duration_sec: number;
  return_deadline_sec: number;
  max_outbound_sec: number;
  max_walk_sec: number;
  profile: ProfileMode;
  mask_summary: MaskSummary;
  active_trip_count: number;
  suspended_trip_count: number;
  active_shuttles: ActiveShuttleCorridor[];
  featured_routes?: FeaturedRoute[];
  metrics: MetricsSummary;
  journeys: JourneyRecord[];
  decision?: Record<string, any>;
}

export interface StoredEvent {
  event_id: string;
  event_index: number;
  event: ScenarioEvent;
  created_at: string;
}

export interface ScenarioData {
  scenario_id: string;
  dataset_id: string;
  name: string;
  service_date: string;
  departure_sec: number;
  visit_duration_sec: number;
  return_deadline_sec: number;
  profile: ProfileMode;
  revision: number;
  baseline_snapshot_id: string | null;
  latest_snapshot_id: string | null;
  events: StoredEvent[];
}

export interface EventPreview {
  valid: boolean;
  label: string;
  kind: string;
  target: string | null;
  modes: string[];
  assumed_closure: boolean;
  affected_segments: { id: string; physical_id: string; name: string; direction: string; layer: number; kind: string }[];
  affected_route_ids: string[];
  affected_trip_count: number;
  kept_open_underpasses: { id: string; name: string; layer: number }[];
  skipped_elevated_ids: string[];
}

export interface PlanOption {
  rank: number;
  option_id: string;
  candidate_ids: string[];
  candidate_names: string[];
  corridors: ActiveShuttleCorridor[];
  buses_used: number;
  drivers_used: number;
  bus_hours: number;
  weighted_served: number;
  marginal_gain_pairs: number;
  is_control: boolean;
  explanation: string;
  metrics: MetricsSummary;
  capacity_loads: {
    modeled: boolean;
    synthetic: boolean;
    note?: string;
    total_demand: number;
    boarded: number;
    stranded: number;
    overloaded_legs: { origin_id: string; service_type: string; trip_id: string; route_id: string; capacity: number; boarded: number; stranded: number }[];
  };
  journeys: JourneyRecord[];
}

export interface PlanData {
  plan_id: string;
  scenario_id: string;
  dataset_id: string;
  disrupted_snapshot_id: string;
  plan_revision: number;
  status: string;
  binding_constraint: string;
  evaluated_subset_count: number;
  skipped_over_budget_count: number;
  solver_status: string;
  optimality_note: string;
  resource_limits: {
    max_buses: number;
    max_drivers: number;
    max_bus_hours: number;
    operating_hours: number;
    bus_capacity: number;
  };
  invalid_candidates: { id: string; name: string; origin_stop_id: string; hub_stop_id: string; rejection_reasons: string[]; road_suitability: string }[];
  options: PlanOption[];
  decisions?: Record<string, any>[];
}

export interface StressResult {
  isolated_branch: boolean;
  approved_plan_unchanged: boolean;
  tested_option_id: string;
  pre_stress_complete_pct: number;
  lowest_post_failure_pct: number;
  largest_loss_pp: number;
  worst_case_scenario: string;
  scenarios: {
    scenario_name: string;
    complete_served: number;
    eligible_pairs: number;
    complete_pct: number;
    delta_pp_vs_plan: number;
    lost_pairs_vs_plan: number;
    isolated_zone_count: number;
    removed_bus_assignments: string[];
    invalidated_shuttles: { id: string; name: string; reasons: string[] }[];
  }[];
}

export interface CriticalityResult {
  tested_subset_note: string;
  baseline_complete_pairs: number;
  eligible_pairs: number;
  items: {
    rank: number;
    target_id: string;
    name: string;
    kind: string;
    event_kind: string;
    is_topological_bridge: boolean;
    lost_complete_pairs: number;
    lost_complete_pp: number;
    lost_outward_pairs: number;
    newly_isolated_zones: number;
    avg_added_delay_min: number | null;
    remaining_complete_pairs: number;
    eligible_pairs: number;
  }[];
}

export interface NearbyCandidate {
  feature_kind: 'bridge' | 'link' | 'stop';
  target: string;
  name: string;
  distance_m: number;
  layer?: number;
  walk_allowed?: boolean;
  bus_allowed?: boolean;
  oneway?: boolean;
  wheelchair_boarding?: string;
}
