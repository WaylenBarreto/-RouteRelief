import type { LonLat } from '../../types';

export type ResponseVehicleType =
  | 'ambulance'
  | 'fire_engine'
  | 'police'
  | 'rescue'
  | 'clearance_truck'
  | 'evac_bus';

export type ResponseMissionStatus =
  | 'available'
  | 'assigned'
  | 'departing'
  | 'en_route'
  | 'delayed'
  | 'awaiting_access'
  | 'arrived'
  | 'returning'
  | 'cleared'
  | 'unassigned';

export interface DrivewayConnector {
  coordinates: LonLat[];
  length_m: number;
  valid: boolean;
  reason: string | null;
}

export interface FacilityItem {
  facility_id: string;
  station_id: string;
  name: string;
  category: 'fire_station' | 'hospital' | 'school' | 'market';
  category_label: string;
  color: string;
  icon: string;
  lon: number;
  lat: number;
  location: { type: 'Point'; coordinates: LonLat };
  entrance_coord: LonLat;
  access_coord: LonLat;
  graph_access_node_id: string | null;
  access_edge_id: string | null;
  snap_distance_m: number;
  driveway_connector: DrivewayConnector;
  parking_slots: LonLat[];
  access_valid: boolean;
  access_reason: string | null;
  operational: boolean;
  entrance_open: boolean;
  source: string;
  source_label: string;
  is_synthetic: boolean;
  osm_id: string | null;
  geometry_kind: string;
  notes?: string | null;
  supported_vehicle_types: ResponseVehicleType[];
  merged_sources?: string[];
  vehicle_count: number;
  available_count: number;
  busy_count: number;
  vehicles: string[];
}

export interface ResponseStation {
  station_id: string;
  facility_id?: string;
  name: string;
  station_type: string;
  category?: string;
  source?: string;
  location: { type: 'Point'; coordinates: LonLat };
  entrance_coord?: LonLat;
  access_coord: LonLat;
  graph_access_node_id: string;
  access_edge_id?: string | null;
  snap_distance_m: number;
  driveway_connector?: DrivewayConnector;
  parking_slots?: LonLat[];
  access_valid?: boolean;
  access_reason?: string | null;
  entrance_open?: boolean;
  operational: boolean;
  provenance: string;
  supported_vehicle_types: ResponseVehicleType[];
  vehicle_count: number;
  available_count: number;
  busy_count?: number;
  vehicles: string[];
}

export interface ResponseVehicle {
  vehicle_id: string;
  callsign: string;
  type: ResponseVehicleType;
  station_id: string;
  home_station_id?: string;
  homeStationId?: string;
  home_facility_id?: string;
  station_name: string;
  initial_node_id: string;
  current_node_id: string;
  parking_slot_index?: number;
  parking_coord?: LonLat;
  entrance_coord?: LonLat;
  status: string;
  profile_id: string;
  available_at_sim_time: number;
  asset_key: string;
  active_mission_id: string | null;
  provenance: string;
}

export interface ResponseStagingPoint {
  staging_id: string;
  label: string;
  node_id: string;
  location: { type: 'Point'; coordinates: LonLat };
  open_incoming_edges: number;
  safe_perimeter: boolean;
}

export interface ResponseIncident {
  incident_id: string;
  scenario_id: string;
  event_revision: number;
  kind: string;
  collapse_id?: string;
  title: string;
  urgency: string;
  urgency_weight: number;
  affected_segment_ids: string[];
  required_vehicle_counts: Record<string, number>;
  staging_points: ResponseStagingPoint[];
  candidate_staging_point_ids: string[];
  reachable: boolean;
  creation_sim_time: number;
}

export interface ResponseLeg {
  edge_id: string;
  name: string;
  highway: string;
  bridge_id: string | null;
  layer: number;
  geometry: { type: 'LineString'; coordinates: LonLat[] };
  length_m: number;
  duration_s: number;
  enter_sim_time: number;
  exit_sim_time: number;
  is_driveway?: boolean;
}

export interface ResponseMission {
  mission_id: string;
  incident_id: string;
  incident_title: string;
  vehicle_id: string;
  callsign: string;
  vehicle_type: ResponseVehicleType;
  vehicle_label: string;
  route_color: string;
  asset_key: string;
  origin_station_id: string;
  home_station_id?: string;
  homeStationId?: string;
  origin_station_name: string;
  origin_node_id: string;
  station_coord: LonLat;
  entrance_coord?: LonLat;
  parking_coord?: LonLat;
  driveway_geometry?: { type: 'LineString'; coordinates: LonLat[] } | null;
  destination_staging_id: string;
  destination_staging_label: string;
  staging_node_id: string;
  staging_coord: LonLat;
  snapshot_id: string;
  route_revision: number;
  directed_edge_ids: string[];
  route_geometry: { type: 'LineString'; coordinates: LonLat[] };
  legs: ResponseLeg[];
  total_length_m: number;
  duration_s: number;
  prep_sec: number;
  depart_sim_s: number;
  eta_sim_s: number;
  status: ResponseMissionStatus;
  failure_reason: string | null;
  review_flags: string[];
  replan_from_node_id: string | null;
  replan_count: number;
  assumptions: string[];
}

export interface UnassignedRequirement {
  incident_id: string;
  incident_title: string;
  vehicle_type: ResponseVehicleType;
  slot_index: number;
  reason: string;
  status: string;
}

export interface ResponseMetrics {
  total_incidents: number;
  reachable_incidents: number;
  unreachable_incidents: number;
  total_missions: number;
  active_or_planned_missions: number;
  arrived_count: number;
  unfilled_slots: number;
  delayed_or_replanned: number;
  awaiting_access_count: number;
  median_response_time_s: number | null;
  mean_response_time_s: number | null;
  road_access_gaps: { incident_id: string; title: string; reason: string }[];
  modeled_assumptions: string[];
}

export interface ResponsePlanData {
  response_plan_id?: string;
  scenario_id: string;
  snapshot_id?: string;
  revision: number;
  status: string;
  auto_response?: boolean;
  strict_clearance?: boolean;
  traffic_yield?: boolean;
  incidents: ResponseIncident[];
  missions: ResponseMission[];
  unassigned_requirements: UnassignedRequirement[];
  stations: ResponseStation[];
  facilities?: FacilityItem[];
  fleet: ResponseVehicle[];
  metrics: ResponseMetrics | null;
  history?: { mission_id: string; route_revision: number; status: string; reason: string; created_at: string }[];
  disclaimer?: string;
}

export interface ActiveVehicleState {
  vehicle_id: string;
  mission_id: string;
  node_id: string;
  coord: LonLat;
  progress: number;
  arrived: boolean;
}

export interface ResponseOverlays {
  showRoutes: boolean;
  showStaging: boolean;
  showStations: boolean;
  reduceEffects: boolean;
}

export interface CivilianVehicleSummary {
  vehicleId: string;
  label: string;
  modelKey: string;
  speedKmh: number;
  status: string;
}

export interface LiveVehicleHudInfo {
  vehicleId: string;
  label: string;
  kind: 'emergency' | 'civilian';
  statusText: string;
  speedKmh: number;
  color: string;
  missionId?: string;
}

export const VEHICLE_META: Record<
  ResponseVehicleType,
  { label: string; short: string; color: string; icon: string }
> = {
  ambulance: { label: 'Ambulance', short: 'AMB', color: '#2dd4bf', icon: '✚' },
  fire_engine: { label: 'Fire Engine', short: 'FIRE', color: '#ef4444', icon: '🔥' },
  police: { label: 'Police Control', short: 'POL', color: '#3b82f6', icon: '🛡' },
  rescue: { label: 'Search & Rescue', short: 'RES', color: '#60a5fa', icon: '⛑' },
  clearance_truck: { label: 'Debris Clearance', short: 'CLR', color: '#f59e0b', icon: '🚧' },
  evac_bus: { label: 'Evac Shuttle', short: 'EVAC', color: '#fbbf24', icon: '🚌' },
};
