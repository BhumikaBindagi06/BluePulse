import networkJson from "../../../water_distribution_module/config/default_network.json";
import sensorConfigJson from "../../../water_distribution_module/config/default_sensors.json";

import type {
  WaterComparisonRecord,
  WaterMetric,
  WaterNetworkConfig,
  WaterScenario,
  WaterSensorDefinition,
  WaterSensorObservation,
  WaterSimulation,
  WaterTwinDataset,
} from "../types/waterTwin";

const faultMetadataFiles = import.meta.glob<unknown>(
  "../../../water_distribution_module/outputs/four_zone_v1_1/fault_scenarios/*/scenario_metadata.json",
  { eager: true, import: "default" },
);
const faultResultFiles = import.meta.glob<string>(
  "../../../water_distribution_module/outputs/four_zone_v1_1/fault_scenarios/*/fault_simulation_results.csv",
  { query: "?url", import: "default" },
);
const faultComparisonFiles = import.meta.glob<string>(
  "../../../water_distribution_module/outputs/four_zone_v1_1/fault_scenarios/*/baseline_comparison.csv",
  { query: "?url", import: "default" },
);
const faultSensorFiles = import.meta.glob<string>(
  "../../../water_distribution_module/outputs/four_zone_v1_1/fault_scenarios/*/sensor_readings.csv",
  { query: "?url", import: "default" },
);
const baselineSensorCsv = import.meta.glob<string>(
  "../../../water_distribution_module/outputs/four_zone_v1_1/baseline/sensor_readings.csv",
  { query: "?url", import: "default" },
);

interface LocalFaultFiles {
  metadata: Record<string, unknown>;
  results: () => Promise<string>;
  comparisons: () => Promise<string>;
  sensors: () => Promise<string>;
}

const localFaultFiles = buildLocalFaultFiles();
const networkConfig = parseNetworkConfig(networkJson);
const sensorDefinitions = parseSensorDefinitions(sensorConfigJson);
export function getWaterNetworkConfig(): WaterNetworkConfig {
  return networkConfig;
}

export function getWaterSensorDefinitions(): WaterSensorDefinition[] {
  return sensorDefinitions;
}

export function getBundledScenarioOptions(): WaterScenario[] {
  const baseline: WaterScenario = {
    scenario_id: "baseline",
    label: "Baseline network",
    description: "Actual WNTR/EPANET baseline export.",
  };
  const faults = [...localFaultFiles.entries()]
    .map(([scenarioId, files]) => {
      const scenario = asRecord(files.metadata.scenario);
      return {
        scenario_id: scenarioId,
        label: stringValue(scenario.name, scenarioId),
        fault_type: stringValue(scenario.fault_type, "unknown"),
        target_asset_id: stringValue(scenario.target_asset_id, ""),
        description: stringValue(scenario.description, ""),
        start_time_seconds:
          typeof scenario.start_time_seconds === "number"
            ? scenario.start_time_seconds
            : undefined,
        end_time_seconds:
          typeof scenario.end_time_seconds === "number"
            ? scenario.end_time_seconds
            : undefined,
      };
    })
    .sort((left, right) => left.scenario_id.localeCompare(right.scenario_id));
  return [baseline, ...faults];
}

export async function getBundledTwinDataset(scenarioId: string): Promise<WaterTwinDataset> {
  if (scenarioId === "baseline") {
    const { default: baselineJson } = await import(
      "../../../water_distribution_module/outputs/four_zone_v1_1/baseline/baseline_simulation.json"
    );
    const sensorLoader = Object.values(baselineSensorCsv)[0];
    if (!sensorLoader) {
      throw new Error("The bundled baseline sensor output is unavailable.");
    }
    return {
      simulation: parseSimulation(baselineJson),
      scenario: getBundledScenarioOptions()[0],
      sensors: parseSensorCsv(await loadCsvAsset(sensorLoader)),
      comparisons: [],
      comparison_error: null,
      events: [],
      source: "bundled",
    };
  }
  const files = localFaultFiles.get(scenarioId);
  if (!files) {
    throw new Error(`No bundled hydraulic output is available for '${scenarioId}'.`);
  }
  const [results, comparisons, sensors] = await Promise.all([
    loadCsvAsset(files.results),
    loadCsvAsset(files.comparisons),
    loadCsvAsset(files.sensors),
  ]);
  const scenario = asRecord(files.metadata.scenario);
  const simulationMetadata = asRecord(files.metadata.fault_simulation);
  const scenarioWarnings = Array.isArray(files.metadata.scenario_warnings)
    ? files.metadata.scenario_warnings
    : [];
  return {
    simulation: simulationFromCsv(
      results,
      simulationMetadata,
      scenarioWarnings,
    ),
    scenario: {
      scenario_id: scenarioId,
      label: stringValue(scenario.name, scenarioId),
      fault_type: stringValue(scenario.fault_type, "unknown"),
      target_asset_id: stringValue(scenario.target_asset_id, ""),
      description: stringValue(scenario.description, ""),
      start_time_seconds:
        typeof scenario.start_time_seconds === "number"
          ? scenario.start_time_seconds
          : undefined,
      end_time_seconds:
        typeof scenario.end_time_seconds === "number"
          ? scenario.end_time_seconds
          : undefined,
    },
    sensors: parseSensorCsv(sensors),
    comparisons: parseComparisonCsv(comparisons),
    comparison_error: null,
    events: [],
    source: "bundled",
  };
}

export async function getBackendScenarioName(scenarioId: string): Promise<string> {
  const rawName = `${networkConfig.network_id}:${scenarioId}`;
  if (rawName.length <= 100) return rawName;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(rawName),
  );
  const suffix = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
  return `${rawName.slice(0, 83)}:${suffix}`;
}

export function parseSimulation(value: unknown): WaterSimulation {
  const root = asRecord(value);
  const metadata = asRecord(root.metadata);
  const resolution = asRecord(metadata.time_resolution_seconds);
  if (!Array.isArray(root.records) || !Array.isArray(root.warnings)) {
    throw new Error("Simulation export is missing records or warnings.");
  }
  const records = root.records.map((item) => {
    const record = asRecord(item);
    const rawMetrics = asRecord(record.metrics);
    const metrics: Record<string, WaterMetric> = {};
    for (const [name, rawMetric] of Object.entries(rawMetrics)) {
      const metric = asRecord(rawMetric);
      if (
        (typeof metric.value !== "number" && typeof metric.value !== "string") ||
        typeof metric.unit !== "string"
      ) {
        throw new Error(`Invalid '${name}' metric in simulation export.`);
      }
      metrics[name] = { value: metric.value, unit: metric.unit };
    }
    return {
      timestamp: requiredString(record.timestamp, "record timestamp"),
      elapsed_seconds: requiredNumber(record.elapsed_seconds, "elapsed seconds"),
      asset_type: oneOf(
        record.asset_type,
        ["reservoir", "tank", "junction", "pipe", "pump", "valve"],
        "asset type",
      ),
      asset_id: requiredString(record.asset_id, "asset ID"),
      metrics,
    };
  });
  return {
    metadata: {
      simulation_id: requiredString(metadata.simulation_id, "simulation ID"),
      network_id: requiredString(metadata.network_id, "network ID"),
      scenario_id: requiredString(metadata.scenario_id, "scenario ID"),
      model_version: requiredString(metadata.model_version, "model version"),
      simulation_start: requiredString(metadata.simulation_start, "simulation start"),
      simulation_end: requiredString(metadata.simulation_end, "simulation end"),
      duration_seconds: requiredNumber(metadata.duration_seconds, "duration"),
      time_resolution_seconds: {
        hydraulic: requiredNumber(resolution.hydraulic, "hydraulic timestep"),
        reporting: requiredNumber(resolution.reporting, "reporting timestep"),
      },
      input_model_provenance: asStringRecord(metadata.input_model_provenance),
    },
    records,
    warnings: root.warnings.map((item) => {
      const warning = asRecord(item);
      return {
        code: requiredString(warning.code, "warning code"),
        message: requiredString(warning.message, "warning message"),
        asset_id: requiredString(warning.asset_id, "warning asset ID"),
        timestamp: nullableString(warning.timestamp, "warning timestamp"),
        occurrences: requiredNumber(warning.occurrences, "warning occurrences"),
        scope: warningScope(warning.scope),
      };
    }),
  };
}

export function parseRuntimeTwinDataset(value: unknown): WaterTwinDataset {
  const root = asRecord(value);
  if (!Array.isArray(root.sensors) || !Array.isArray(root.comparisons)) {
    throw new Error("Runtime simulation response is missing sensors or comparisons.");
  }
  const scenario = asRecord(root.scenario);
  const optionalString = (item: unknown, label: string) =>
    item === null || item === undefined ? undefined : requiredString(item, label);
  const optionalNumber = (item: unknown, label: string) =>
    item === null || item === undefined ? undefined : requiredNumber(item, label);

  return {
    simulation: parseSimulation(root.simulation),
    scenario: {
      scenario_id: requiredString(scenario.scenario_id, "scenario ID"),
      label: requiredString(scenario.label, "scenario label"),
      fault_type: optionalString(scenario.fault_type, "fault type"),
      target_asset_id: optionalString(scenario.target_asset_id, "target asset ID"),
      description: optionalString(scenario.description, "scenario description"),
      start_time_seconds: optionalNumber(scenario.start_time_seconds, "fault start time"),
      end_time_seconds: optionalNumber(scenario.end_time_seconds, "fault end time"),
    },
    sensors: root.sensors.map((item) => {
      const sensor = asRecord(item);
      return {
        timestamp: requiredString(sensor.timestamp, "sensor timestamp"),
        elapsed_seconds: requiredNumber(sensor.elapsed_seconds, "sensor elapsed seconds"),
        sensor_id: requiredString(sensor.sensor_id, "sensor ID"),
        sensor_type: oneOf(
          sensor.sensor_type,
          ["pressure", "flow", "tank_level", "pump_status", "valve_status"],
          "sensor type",
        ),
        asset_id: requiredString(sensor.asset_id, "sensor asset ID"),
        ground_truth_value: parseJsonMetricValue(
          sensor.ground_truth_value,
          "sensor ground truth",
        ),
        observed_value:
          sensor.observed_value === null
            ? null
            : parseJsonMetricValue(sensor.observed_value, "sensor reading"),
        measurement_unit: requiredString(sensor.measurement_unit, "sensor unit"),
        noise_contribution: parseJsonNullableNumber(sensor.noise_contribution),
        drift_contribution: parseJsonNullableNumber(sensor.drift_contribution),
        sensor_status: requiredString(sensor.sensor_status, "sensor status"),
        quality_status: oneOf(
          sensor.quality_status,
          ["valid", "noisy", "missing", "failed"],
          "sensor quality status",
        ),
        scenario_id: requiredString(sensor.scenario_id, "sensor scenario ID"),
        model_version: requiredString(sensor.model_version, "sensor model version"),
        random_seed: requiredNumber(sensor.random_seed, "sensor random seed"),
        sensor_seed: parseJsonMetricValue(sensor.sensor_seed, "sensor seed"),
      };
    }),
    comparisons: root.comparisons.map((item) => {
      const comparison = asRecord(item);
      return {
        timestamp: requiredString(comparison.timestamp, "comparison timestamp"),
        elapsed_seconds: requiredNumber(
          comparison.elapsed_seconds,
          "comparison elapsed seconds",
        ),
        asset_type: requiredString(comparison.asset_type, "comparison asset type"),
        asset_id: requiredString(comparison.asset_id, "comparison asset ID"),
        metric: requiredString(comparison.metric, "comparison metric"),
        unit: requiredString(comparison.unit, "comparison unit"),
        baseline_unit: nullableString(comparison.baseline_unit, "baseline unit"),
        scenario_unit: nullableString(comparison.scenario_unit, "scenario unit"),
        baseline_value: parseJsonNullableMetricValue(comparison.baseline_value),
        scenario_value: parseJsonNullableMetricValue(comparison.scenario_value),
        baseline_quality_status: nullableString(
          comparison.baseline_quality_status,
          "baseline quality status",
        ),
        scenario_quality_status: nullableString(
          comparison.scenario_quality_status,
          "scenario quality status",
        ),
        delta: parseJsonNullableNumber(comparison.delta),
        percentage_change: parseJsonNullableNumber(comparison.percentage_change),
        comparison_status:
          comparison.comparison_status === null
            ? undefined
            : oneOf(
                comparison.comparison_status,
                [
                  "comparable",
                  "categorical",
                  "missing_baseline",
                  "missing_scenario",
                  "unit_mismatch",
                  "quality_not_valid",
                  "invalid_value",
                ],
                "comparison status",
              ),
        status_changed:
          comparison.status_changed === null
            ? null
            : requiredBoolean(comparison.status_changed, "status changed"),
        affected: requiredBoolean(comparison.affected, "comparison affected"),
        change_type: oneOf(
          comparison.change_type,
          ["added", "removed", "changed", "unchanged"],
          "comparison change type",
        ),
      };
    }),
    comparison_error: nullableString(root.comparison_error, "comparison error"),
    events: arrayOfRecords(root.events).map((event) => ({
      event_type: requiredString(event.event_type, "event type"),
      asset_id: requiredString(event.asset_id, "event asset ID"),
      severity: requiredString(event.severity, "event severity"),
      status: requiredString(event.status, "event status"),
      detected_at: requiredString(event.detected_at, "event timestamp"),
      details: asRecord(event.details),
    })),
    source: oneOf(root.source, ["simulation"], "runtime data source"),
  };
}

function buildLocalFaultFiles(): Map<string, LocalFaultFiles> {
  const metadataById = new Map<string, Record<string, unknown>>();
  for (const [path, metadata] of Object.entries(faultMetadataFiles)) {
    const id = scenarioDirectory(path);
    if (id) metadataById.set(id, asRecord(metadata));
  }
  const resultsById = filesByScenario(faultResultFiles);
  const comparisonsById = filesByScenario(faultComparisonFiles);
  const sensorsById = filesByScenario(faultSensorFiles);
  const files = new Map<string, LocalFaultFiles>();
  for (const [id, metadata] of metadataById) {
    const results = resultsById.get(id);
    const comparisons = comparisonsById.get(id);
    const sensors = sensorsById.get(id);
    if (!results || !comparisons || !sensors) continue;
    files.set(id, { metadata, results, comparisons, sensors });
  }
  return files;
}

function filesByScenario(
  files: Record<string, () => Promise<string>>,
): Map<string, () => Promise<string>> {
  const result = new Map<string, () => Promise<string>>();
  for (const [path, load] of Object.entries(files)) {
    const id = scenarioDirectory(path);
    if (id) result.set(id, load);
  }
  return result;
}

function scenarioDirectory(path: string): string | null {
  return path.match(/fault_scenarios\/([^/]+)\//)?.[1] ?? null;
}

async function loadCsvAsset(loadUrl: () => Promise<string>): Promise<string> {
  const url = await loadUrl();
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load bundled CSV asset (${response.status}): ${url}`);
  }
  return response.text();
}

function simulationFromCsv(
  csv: string,
  metadataValue: unknown,
  warningValues: unknown[],
): WaterSimulation {
  const metadata = asRecord(metadataValue);
  const groups = new Map<string, WaterSimulation["records"][number]>();
  for (const row of parseCsv(csv)) {
    const timestamp = requiredString(row.timestamp, "CSV timestamp");
    const assetType = oneOf(
      row.asset_type,
      ["reservoir", "tank", "junction", "pipe", "pump", "valve"],
      "CSV asset type",
    );
    const assetId = requiredString(row.asset_id, "CSV asset ID");
    const key = `${timestamp}|${assetType}|${assetId}`;
    let record = groups.get(key);
    if (!record) {
      record = {
        timestamp,
        elapsed_seconds: requiredCsvNumber(row.elapsed_seconds, "CSV elapsed seconds"),
        asset_type: assetType,
        asset_id: assetId,
        metrics: {},
      };
      groups.set(key, record);
    }
    const name = requiredString(row.metric, "CSV metric name");
    record.metrics[name] = {
      value: parseMetricValue(row.value),
      unit: requiredString(row.unit, "CSV metric unit"),
    };
  }
  return {
    metadata: parseMetadata(metadata),
    records: [...groups.values()].sort(
      (left, right) =>
        Date.parse(left.timestamp) - Date.parse(right.timestamp) ||
        left.asset_id.localeCompare(right.asset_id),
    ),
    warnings: warningValues.map((item) => {
      const warning = asRecord(item);
      return {
        code: requiredString(warning.code, "scenario warning code"),
        message: requiredString(warning.message, "scenario warning message"),
        asset_id: requiredString(warning.asset_id, "scenario warning asset ID"),
        timestamp: nullableString(warning.timestamp, "scenario warning timestamp"),
        occurrences: requiredNumber(warning.occurrences, "scenario warning count"),
        scope: warningScope(warning.scope),
      };
    }),
  };
}

function parseMetadata(value: Record<string, unknown>): WaterSimulation["metadata"] {
  const resolution = asRecord(value.time_resolution_seconds);
  return {
    simulation_id: requiredString(value.simulation_id, "simulation ID"),
    network_id: requiredString(value.network_id, "network ID"),
    scenario_id: requiredString(value.scenario_id, "scenario ID"),
    model_version: requiredString(value.model_version, "model version"),
    simulation_start: requiredString(value.simulation_start, "simulation start"),
    simulation_end: requiredString(value.simulation_end, "simulation end"),
    duration_seconds: requiredNumber(value.duration_seconds, "duration"),
    time_resolution_seconds: {
      hydraulic: requiredNumber(resolution.hydraulic, "hydraulic timestep"),
      reporting: requiredNumber(resolution.reporting, "reporting timestep"),
    },
    input_model_provenance: asStringRecord(value.input_model_provenance),
  };
}

function parseSensorCsv(csv: string): WaterSensorObservation[] {
  return parseCsv(csv).map((row) => ({
    timestamp: requiredString(row.timestamp, "sensor timestamp"),
    elapsed_seconds: requiredCsvNumber(row.elapsed_seconds, "sensor elapsed seconds"),
    sensor_id: requiredString(row.sensor_id, "sensor ID"),
    sensor_type: oneOf(
      row.sensor_type,
      ["pressure", "flow", "tank_level", "pump_status", "valve_status"],
      "sensor type",
    ),
    asset_id: requiredString(row.asset_id, "sensor asset ID"),
    ground_truth_value: parseMetricValue(row.ground_truth_value),
    observed_value: parseNullableMetricValue(row.observed_value),
    measurement_unit: requiredString(row.measurement_unit, "sensor unit"),
    noise_contribution: parseNullableNumber(row.noise_contribution),
    drift_contribution: parseNullableNumber(row.drift_contribution),
    sensor_status: requiredString(row.sensor_status, "sensor status"),
    quality_status: oneOf(
      row.quality_status,
      ["valid", "noisy", "missing", "failed"],
      "sensor quality status",
    ),
    scenario_id: requiredString(row.scenario_id, "sensor scenario ID"),
    model_version: requiredString(row.model_version, "sensor model version"),
    random_seed: requiredCsvNumber(row.random_seed, "sensor random seed"),
    sensor_seed: requiredString(row.sensor_seed, "per-sensor random seed"),
  }));
}

function parseComparisonCsv(csv: string): WaterComparisonRecord[] {
  return parseCsv(csv).map((row) => ({
    timestamp: requiredString(row.timestamp, "comparison timestamp"),
    elapsed_seconds: requiredCsvNumber(row.elapsed_seconds, "comparison elapsed seconds"),
    asset_type: requiredString(row.asset_type, "comparison asset type"),
    asset_id: requiredString(row.asset_id, "comparison asset ID"),
    metric: requiredString(row.metric, "comparison metric"),
    unit: requiredString(row.unit, "comparison unit"),
    baseline_value: parseNullableMetricValue(row.baseline_value),
    scenario_value: parseNullableMetricValue(row.scenario_value),
    delta: parseNullableNumber(row.delta),
    status_changed: parseNullableBoolean(row.status_changed),
    affected: row.affected === "True",
    change_type: oneOf(
      row.change_type,
      ["added", "removed", "changed", "unchanged"],
      "comparison change type",
    ),
  }));
}

function parseCsv(csv: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && csv[index + 1] === "\n") index += 1;
      row.push(value);
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      value = "";
    } else {
      value += character;
    }
  }
  if (value !== "" || row.length > 0) {
    row.push(value);
    rows.push(row);
  }
  const headers = rows.shift();
  if (!headers) return [];
  return rows.map((cells) =>
    Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? ""])),
  );
}

function parseNetworkConfig(value: unknown): WaterNetworkConfig {
  const config = asRecord(value);
  return {
    network_id: requiredString(config.network_id, "network ID"),
    model_version: requiredString(config.model_version, "model version"),
    description: requiredString(config.description, "network description"),
    data_classification: oneOf(
      config.data_classification,
      ["synthetic_example", "field_calibrated"],
      "data classification",
    ),
    reservoirs: arrayOfRecords(config.reservoirs).map((item) => ({
      id: requiredString(item.id, "reservoir ID"),
      base_head_m: requiredNumber(item.base_head_m, "reservoir head"),
    })),
    tanks: arrayOfRecords(config.tanks).map((item) => ({
      id: requiredString(item.id, "tank ID"),
      elevation_m: requiredNumber(item.elevation_m, "tank elevation"),
      initial_level_m: requiredNumber(item.initial_level_m, "tank initial level"),
      minimum_level_m: requiredNumber(item.minimum_level_m, "tank minimum level"),
      maximum_level_m: requiredNumber(item.maximum_level_m, "tank maximum level"),
      diameter_m: requiredNumber(item.diameter_m, "tank diameter"),
    })),
    junctions: arrayOfRecords(config.junctions).map((item) => ({
      id: requiredString(item.id, "junction ID"),
      elevation_m: requiredNumber(item.elevation_m, "junction elevation"),
      base_demand_m3_s: requiredNumber(item.base_demand_m3_s, "junction base demand"),
      zone_id: nullableString(item.zone_id ?? null, "junction zone ID"),
      demand_pattern_id: nullableString(
        item.demand_pattern_id ?? null,
        "junction demand pattern ID",
      ),
    })),
    pipes: arrayOfRecords(config.pipes).map((item) => ({
      id: requiredString(item.id, "pipe ID"),
      start_node_id: requiredString(item.start_node_id, "pipe start node"),
      end_node_id: requiredString(item.end_node_id, "pipe end node"),
      length_m: requiredNumber(item.length_m, "pipe length"),
      diameter_m: requiredNumber(item.diameter_m, "pipe diameter"),
      roughness: requiredNumber(item.roughness, "pipe roughness"),
    })),
    pumps: arrayOfRecords(config.pumps).map((item) => ({
      id: requiredString(item.id, "pump ID"),
      start_node_id: requiredString(item.start_node_id, "pump start node"),
      end_node_id: requiredString(item.end_node_id, "pump end node"),
      curve_id: requiredString(item.curve_id, "pump curve ID"),
      speed: requiredNumber(item.speed, "pump speed"),
    })),
    valves: arrayOfRecords(config.valves).map((item) => ({
      id: requiredString(item.id, "valve ID"),
      start_node_id: requiredString(item.start_node_id, "valve start node"),
      end_node_id: requiredString(item.end_node_id, "valve end node"),
      diameter_m: requiredNumber(item.diameter_m, "valve diameter"),
      valve_type: requiredString(item.valve_type, "valve type"),
      initial_setting: requiredNumber(item.initial_setting, "valve setting"),
    })),
    zones: arrayOfRecords(config.zones).map((item) => ({
      id: requiredString(item.id, "zone ID"),
      name: requiredString(item.name, "zone name"),
      zone_type: oneOf(
        item.zone_type,
        ["residential", "commercial", "industrial", "mixed_use"],
        "zone type",
      ),
      demand_pattern_id: requiredString(
        item.demand_pattern_id,
        "zone demand pattern ID",
      ),
      junction_ids: stringArray(item.junction_ids, "zone junction IDs"),
      link_ids: stringArray(item.link_ids, "zone link IDs"),
      shared_link_ids: stringArray(item.shared_link_ids, "shared zone link IDs"),
    })),
  };
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`Network ${label} are missing or invalid.`);
  return value.map((item) => requiredString(item, label));
}

function parseSensorDefinitions(value: unknown): WaterSensorDefinition[] {
  const config = asRecord(value);
  return arrayOfRecords(config.sensors).map((sensor) => {
    const noise = asRecord(
      sensor.noise ?? { distribution: "gaussian", standard_deviation: 0 },
    );
    const drift = asRecord(sensor.drift ?? { rate_per_hour: 0 });
    const failure = asRecord(sensor.failure ?? { mode: "none" });
    const calibration = asRecord(
      sensor.calibration ?? { status: "uncalibrated", reference: null },
    );
    return {
      sensor_id: requiredString(sensor.sensor_id, "sensor ID"),
      sensor_type: oneOf(
        sensor.sensor_type,
        ["pressure", "flow", "tank_level", "pump_status", "valve_status"],
        "sensor type",
      ),
      asset_id: requiredString(sensor.asset_id, "sensor asset ID"),
      unit: requiredString(sensor.unit, "sensor unit"),
      sampling_interval_seconds: requiredNumber(
        sensor.sampling_interval_seconds,
        "sensor sampling interval",
      ),
      noise: {
        distribution: stringValue(noise.distribution, "gaussian"),
        standard_deviation: requiredNumber(
          noise.standard_deviation,
          "noise standard deviation",
        ),
      },
      drift: {
        rate_per_hour: requiredNumber(drift.rate_per_hour, "sensor drift rate"),
      },
      failure: {
        mode: requiredString(failure.mode, "sensor failure mode"),
        start_elapsed_seconds:
          typeof failure.start_elapsed_seconds === "number"
            ? failure.start_elapsed_seconds
            : undefined,
        end_elapsed_seconds:
          typeof failure.end_elapsed_seconds === "number"
            ? failure.end_elapsed_seconds
            : undefined,
      },
      calibration: {
        status: requiredString(calibration.status, "sensor calibration status"),
        reference:
          typeof calibration.reference === "string" || calibration.reference === null
            ? calibration.reference
            : undefined,
      },
    };
  });
}

function parseMetricValue(value: string | undefined): number | string {
  if (value === undefined || value.trim() === "") {
    throw new Error("A simulation metric is missing.");
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : value;
}

function requiredCsvNumber(value: string | undefined, label: string): number {
  if (value === undefined || value.trim() === "") {
    throw new Error(`Missing or invalid ${label}.`);
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) throw new Error(`Missing or invalid ${label}.`);
  return numeric;
}

function parseNullableMetricValue(value: string | undefined): number | string | null {
  if (value === undefined || value.trim() === "") return null;
  return parseMetricValue(value);
}

function parseNullableNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseNullableBoolean(value: string | undefined): boolean | null {
  if (value === undefined || value.trim() === "") return null;
  if (value === "True") return true;
  if (value === "False") return false;
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object in water-network data.");
  }
  return value as Record<string, unknown>;
}

function arrayOfRecords(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) {
    throw new Error("Expected a list in water-network configuration.");
  }
  return value.map(asRecord);
}

function asStringRecord(value: unknown): Record<string, string> {
  const record = asRecord(value);
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [
      key,
      requiredString(item, `provenance ${key}`),
    ]),
  );
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing or invalid ${label}.`);
  }
  return value;
}

function requiredNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Missing or invalid ${label}.`);
  }
  return value;
}

function requiredBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Missing or invalid ${label}.`);
  return value;
}

function parseJsonMetricValue(value: unknown, label: string): number | string {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.length > 0) return value;
  throw new Error(`Missing or invalid ${label}.`);
}

function parseJsonNullableMetricValue(value: unknown): number | string | null {
  return value === null ? null : parseJsonMetricValue(value, "comparison value");
}

function parseJsonNullableNumber(value: unknown): number | null {
  return value === null ? null : requiredNumber(value, "numeric value");
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return requiredString(value, label);
}

function warningScope(value: unknown): "timestep" | "run" {
  if (value === undefined) return "timestep";
  return oneOf(value, ["timestep", "run"], "warning scope");
}

function oneOf<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
  label: string,
): T[number] {
  const match = allowed.find((item) => item === value);
  if (!match) throw new Error(`Unsupported ${label}: ${String(value)}.`);
  return match;
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}
