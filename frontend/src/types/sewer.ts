/** TypeScript types matching Member 3 (`/api/v1/sewer/*`) responses. */

export interface SewerHealthResponse {
  module: string;
  status: string;
  configured_scenarios: string[];
  simulated_scenarios_ready: string[];
}

export interface ScenarioInfo {
  name: string;
  title: string;
  description: string;
  is_baseline: boolean;
  modifications: string[];
  assumptions: string[];
  conduit_diameters_m: Record<string, number>;
}

export interface SimulationReadingRecord {
  timestamp: string;
  scenario: string;
  J1_depth_m: number;
  J2_depth_m: number;
  J3_depth_m: number;
  O1_depth_m: number;
  C1_flow_cms: number;
  C2_flow_cms: number;
  C3_flow_cms: number;
  C1_velocity_mps: number;
  C2_velocity_mps: number;
  C3_velocity_mps: number;
}

export interface SewerReadingsResponse {
  scenario: string;
  resolution: "step" | "report";
  total_records: number;
  offset: number;
  returned_records: number;
  records: SimulationReadingRecord[];
}

export interface AnomalyAlertRecord {
  timestamp: string;
  scenario: string;
  asset_id: string;
  asset_type: string;
  metric: string;
  observed_value: number;
  baseline_value: number;
  threshold: number;
  z_score: number;
  detection_method: string;
  severity: string;
  suspected_condition: string;
  disclaimer: string;
}

export interface SewerAnomaliesResponse {
  scenario: string;
  total_matching_alerts: number;
  returned_alerts: number;
  alerts: AnomalyAlertRecord[];
}

export interface AssetRiskSummary {
  asset_id: string;
  scenario: string;
  baseline_depth_m: number;
  max_depth_m_observed: number;
  manhole_rim_depth_m: number;
  max_depth_fill_pct: number;
  connected_downstream_conduit: string;
  crown_height_m: number;
  surcharged_minutes: number;
  flooded_minutes: number;
  max_flooding_cms: number;
  max_risk_score: number;
  mean_risk_score: number;
  highest_hydraulic_state: string;
}

export interface SewerRiskResponse {
  network_max_risk_score?: number;
  network_highest_status?: string;
  asset_summaries?: AssetRiskSummary[];
  // Fallback shape if master_integration_summary.json is absent
  scenario?: string;
  records?: number;
  max_risk_score?: number;
}

export interface SpatialProximityResponse {
  status: string;
  message: string;
  sewer_inp_coordinate_metadata?: {
    map_units: string;
    is_schematic_unprojected: boolean;
    nodes_found: string[];
    note: string;
  };
  required_member1_schema?: {
    format: string;
    crs: string;
    required_feature_properties: string[];
    geometry_types: string[];
  };
  proximity_pairs: Array<Record<string, unknown>>;
}

export interface CrossContaminationRequest {
  sewer_asset_id: string;
  timestamp: string;
  sewer_hydraulic_state: string;
  sewer_risk_score: number;
  nearest_water_pipe_id?: string | null;
  distance_to_water_pipe_m?: number | null;
  water_pressure_bar?: number | null;
  chlorine_residual_mg_l?: number | null;
  turbidity_ntu?: number | null;
}

export interface CrossContaminationResponse {
  timestamp: string;
  sewer_asset_id: string;
  nearest_water_pipe_id: string | null;
  status_label: string;
  potential_risk_score: number;
  investigation_priority: string;
  uncertainty_level: string;
  input_completeness_pct: number;
  score_breakdown: {
    sewer_hazard_pts: number;
    spatial_proximity_pts: number;
    water_pressure_pts: number;
    water_quality_pts: number;
  };
  available_inputs: string[];
  missing_inputs: string[];
  contributing_factors: string[];
  disclaimer: string;
}
