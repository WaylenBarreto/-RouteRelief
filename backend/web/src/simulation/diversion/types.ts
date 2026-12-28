import type { LonLat } from '../../types';

export type RouteRole =
  | 'operational'
  | 'blocked'
  | 'congested'
  | 'recommended'
  | 'secondary'
  | 'evacuation'
  | 'emergency';

export const DIVERSION_ROUTE_COLORS: Record<RouteRole, string> = {
  operational: '#22C55E',  // Green  - Normal operational route
  blocked: '#EF4444',      // Red    - Blocked or affected road
  congested: '#F97316',    // Orange - Congested road
  recommended: '#3B82F6',  // Blue   - Recommended alternative route
  secondary: '#A855F7',    // Purple - Secondary alternative route
  evacuation: '#06B6D4',   // Cyan   - Evacuation route
  emergency: '#EAB308',    // Yellow - Emergency vehicle access corridor
};

export interface RouteLegDetail {
  edge_id: string;
  name: string;
  highway: string;
  length_m: number;
  duration_s: number;
  capacity: number;
  vc_ratio: number;
  closed: boolean;
  congested: boolean;
  geometry: { type: 'LineString'; coordinates: LonLat[] };
}

export interface EvaluatedRoute {
  route_id: string;
  label: string;
  role: RouteRole | string;
  status: string;
  color: string;
  node_path: string[];
  edge_ids: string[];
  distance_m: number;
  distance_km: number;
  base_time_s: number;
  travel_time_s: number;
  travel_time_min: number;
  avg_vc_ratio: number;
  max_vc_ratio: number;
  remaining_capacity: number;
  exposure_score: number;
  congested_edges: number;
  has_closed_edge: boolean;
  composite_score: number;
  geometry: { type: 'LineString'; coordinates: LonLat[] };
  legs: RouteLegDetail[];
}

export interface RouteAssignmentShare {
  route_id: string;
  label: string;
  color: string;
  share_pct: number;
  vehicles_assigned: number;
  remaining_capacity: number;
  travel_time_min: number;
}

export interface AlternativeRoutesResponse {
  scenario_id: string;
  revision: number;
  start_node: string;
  target_node: string;
  vehicle_type: string;
  isolated: boolean;
  status: string;
  reason: string | null;
  time_saved_s?: number;
  original_route: EvaluatedRoute | null;
  alternatives: EvaluatedRoute[];
  assignments?: RouteAssignmentShare[];
}

export interface RedistributionMetrics {
  vehicles_rerouted: number;
  isolated_od_pairs: number;
  congestion_before_vc: number;
  congestion_after_vc: number;
  roads_above_capacity_before: number;
  roads_above_capacity_after: number;
  total_time_saved_s: number;
  avg_time_saved_s: number;
  alternative_routes_available: number;
}

export interface RedistributionResponse {
  scenario_id: string;
  revision: number;
  plans: (Omit<AlternativeRoutesResponse, 'scenario_id' | 'revision'> & { assignments: RouteAssignmentShare[] })[];
  metrics: RedistributionMetrics;
  heatmap_before: { type: 'FeatureCollection'; features: any[] };
  heatmap_after: { type: 'FeatureCollection'; features: any[] };
}

export type FacilityIncidentType =
  | 'fire'
  | 'earthquake'
  | 'flood'
  | 'collapse'
  | 'evacuation'
  | 'restricted_access';

export interface EvacuationRouteItem {
  evac_route_id: string;
  destination_id: string;
  destination_name: string;
  destination_type: string;
  destination_coord: LonLat;
  exit_label: string;
  exit_node_id: string;
  wheelchair_accessible: boolean;
  occupants_assigned: number;
  destination_capacity: number;
  remaining_destination_capacity: number;
  estimated_duration_s: number;
  recommended_mode: 'ambulance' | 'evac_bus' | string;
  vehicles_needed: number;
  conflict_edges_with_emergency: string[];
  conflict_count: number;
  route: EvaluatedRoute;
}

export interface EvacuationPlan {
  evacuation_id: string;
  facility_id: string;
  facility_name: string;
  facility_category: string;
  facility_coord: LonLat;
  incident_type: string;
  incident_label: string;
  status: string;
  approval_required: boolean;
  approved?: boolean;
  total_occupants: number;
  people_assigned_to_routes: number;
  people_evacuated: number;
  people_awaiting: number;
  occupants_without_route: number;
  remaining_total_capacity: number;
  estimated_completion_sec: number;
  exits_evaluated: number;
  emergency_conflicts_total: number;
  routes: EvacuationRouteItem[];
  isolated: boolean;
  disclaimer: string;
}

export type HeatmapMode = 'off' | 'before' | 'after' | 'live';
export type RouteFocusMode = 'all' | 'original' | 'alt1' | 'alt2' | 'compare' | 'evac';
