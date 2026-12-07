export type WaterAssetType =
  | "reservoir"
  | "tank"
  | "junction"
  | "pipe"
  | "pump"
  | "valve";

export interface WaterMetric {
  value: number | string;
  unit: string;
}

export interface WaterRecord {
  timestamp: string;
  elapsed_seconds: number;
  asset_type: WaterAssetType;
  asset_id: string;
  metrics: Record<string, WaterMetric>;
}

export interface WaterSimulationMetadata {
  simulation_id: string;
  network_id: string;
  scenario_id: string;
  model_version: string;
  simulation_start: string;
  simulation_end: string;
  duration_seconds: number;
  time_resolution_seconds: {
    hydraulic: number;
    reporting: number;
  };
  input_model_provenance: Record<string, string>;
}

export interface WaterSimulation {
  metadata: WaterSimulationMetadata;
  records: WaterRecord[];
  warnings: Array<{
    code: string;
    message: string;
    asset_id: string;
    timestamp: string | null;
    occurrences: number;
    scope: "timestep" | "run";
  }> | null;
}

export interface WaterSensorObservation {
  timestamp: string;
  elapsed_seconds: number;
  sensor_id: string;
  sensor_type: "pressure" | "flow" | "tank_level" | "pump_status" | "valve_status";
  asset_id: string;
  ground_truth_value: number | string;
  observed_value: number | string | null;
  measurement_unit: string;
  noise_contribution: number | null;
  drift_contribution: number | null;
  sensor_status: string;
  quality_status: "valid" | "noisy" | "missing" | "failed";
  scenario_id: string;
  model_version: string;
  random_seed: number;
  sensor_seed: number | string;
}

export interface WaterScenario {
  scenario_id: string;
  label: string;
  fault_type?: string;
  target_asset_id?: string;
  description?: string;
  start_time_seconds?: number;
  end_time_seconds?: number;
}

export interface WaterComparisonRecord {
  timestamp: string;
  elapsed_seconds: number;
  asset_type: string;
  asset_id: string;
  metric: string;
  unit: string;
  baseline_unit?: string | null;
  scenario_unit?: string | null;
  baseline_value: number | string | null;
  scenario_value: number | string | null;
  baseline_quality_status?: string | null;
  scenario_quality_status?: string | null;
  delta: number | null;
  percentage_change?: number | null;
  comparison_status?:
    | "comparable"
    | "categorical"
    | "missing_baseline"
    | "missing_scenario"
    | "unit_mismatch"
    | "quality_not_valid"
    | "invalid_value";
  status_changed: boolean | null;
  affected: boolean;
  change_type: "added" | "removed" | "changed" | "unchanged";
}

export interface WaterTwinDataset {
  simulation: WaterSimulation;
  scenario: WaterScenario;
  sensors: WaterSensorObservation[];
  comparisons: WaterComparisonRecord[];
  comparison_error: string | null;
  events: Array<{
    event_type: string;
    asset_id: string;
    severity: string;
    status: string;
    detected_at: string;
    details: Record<string, unknown>;
  }>;
  source: "bundled" | "backend" | "simulation";
}

export interface WaterNetworkConfig {
  network_id: string;
  model_version: string;
  description: string;
  data_classification: "synthetic_example" | "field_calibrated";
  reservoirs: Array<{ id: string; base_head_m: number }>;
  tanks: Array<{
    id: string;
    elevation_m: number;
    initial_level_m: number;
    minimum_level_m: number;
    maximum_level_m: number;
    diameter_m: number;
  }>;
  junctions: Array<{
    id: string;
    elevation_m: number;
    base_demand_m3_s: number;
    zone_id?: string | null;
    demand_pattern_id?: string | null;
  }>;
  pipes: Array<{
    id: string;
    start_node_id: string;
    end_node_id: string;
    length_m: number;
    diameter_m: number;
    roughness: number;
  }>;
  pumps: Array<{
    id: string;
    start_node_id: string;
    end_node_id: string;
    curve_id: string;
    speed: number;
  }>;
  valves: Array<{
    id: string;
    start_node_id: string;
    end_node_id: string;
    diameter_m: number;
    valve_type: string;
    initial_setting: number;
  }>;
  zones?: Array<{
    id: string;
    name: string;
    zone_type: "residential" | "commercial" | "industrial" | "mixed_use";
    demand_pattern_id: string;
    junction_ids: string[];
    link_ids: string[];
    shared_link_ids: string[];
  }>;
}

export interface WaterSensorDefinition {
  sensor_id: string;
  sensor_type: WaterSensorObservation["sensor_type"];
  asset_id: string;
  unit: string;
  sampling_interval_seconds: number;
  noise: { distribution: string; standard_deviation: number };
  drift: { rate_per_hour: number };
  failure: { mode: string; start_elapsed_seconds?: number; end_elapsed_seconds?: number };
  calibration: { status: string; reference?: string | null };
}
