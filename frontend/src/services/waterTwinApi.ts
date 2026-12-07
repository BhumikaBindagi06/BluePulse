import { fetchIngestedEvents, fetchWaterScenarioReadings } from "./ingestionApi";
import {
  getBackendScenarioName,
  getBundledScenarioOptions,
} from "./waterTwinData";
import { buildBackendComparisons } from "./waterTwinComparison";
import type { IngestedWaterReading } from "../types/ingestion";
import type {
  WaterMetric,
  WaterSensorObservation,
  WaterSimulation,
  WaterTwinDataset,
} from "../types/waterTwin";

export async function fetchBackendTwinDataset(
  scenarioId: string,
  signal?: AbortSignal,
): Promise<WaterTwinDataset> {
  const scenarios = getBundledScenarioOptions();
  const scenario = scenarios.find((item) => item.scenario_id === scenarioId);
  if (!scenario) throw new Error(`Unknown scenario '${scenarioId}'.`);
  const scenarioName = await getBackendScenarioName(scenarioId);
  const comparisonPromise =
    scenarioId === "baseline"
      ? Promise.resolve({ readings: null, error: null })
      : getBackendScenarioName("baseline")
          .then((baselineScenarioName) =>
            fetchWaterScenarioReadings(baselineScenarioName, signal),
          )
          .then((readings) => ({ readings, error: null }))
          .catch((cause: unknown) => ({
            readings: null,
            error: cause instanceof Error
              ? cause.message
              : "Could not load persisted baseline readings.",
          }));
  const [readings, events, baselineResult] = await Promise.all([
    fetchWaterScenarioReadings(scenarioName, signal),
    fetchIngestedEvents(
      { domain: "water_distribution", scenario_name: scenarioName, limit: 500 },
      signal,
    ),
    comparisonPromise,
  ]);
  if (readings.length === 0) {
    throw new Error(
      `No ingested water-distribution readings exist for '${scenarioName}'.`,
    );
  }

  const provenance = findSimulationProvenance(readings);
  const simulation = buildBackendSimulation(readings, provenance);
  const sensors = buildBackendSensors(readings, simulation);
  let comparisons: WaterTwinDataset["comparisons"] = [];
  let comparisonError = baselineResult.error;
  if (scenarioId !== "baseline" && !comparisonError) {
    try {
      if (!baselineResult.readings || baselineResult.readings.length === 0) {
        throw new Error("No persisted baseline readings are available for this network.");
      }
      const baselineProvenance = findSimulationProvenance(baselineResult.readings);
      const baselineSimulation = buildBackendSimulation(
        baselineResult.readings,
        baselineProvenance,
      );
      if (
        scenario.start_time_seconds === undefined ||
        scenario.end_time_seconds === undefined
      ) {
        throw new Error("The selected fault scenario has no configured activation window.");
      }
      comparisons = buildBackendComparisons(
        baselineResult.readings,
        readings,
        baselineSimulation,
        simulation,
        scenarioId,
        {
          fault_type: scenario.fault_type,
          start_time_seconds: scenario.start_time_seconds,
          end_time_seconds: scenario.end_time_seconds,
        },
      );
    } catch (cause: unknown) {
      comparisonError = cause instanceof Error
        ? cause.message
        : "Could not compare persisted baseline and fault readings.";
    }
  }
  return {
    simulation,
    scenario,
    sensors,
    comparisons,
    comparison_error: comparisonError,
    events: events.items.map((event) => ({
      event_type: event.event_type,
      asset_id: event.asset_id,
      severity: event.severity,
      status: event.status,
      detected_at: event.detected_at,
      details: event.details,
    })),
    source: "backend",
  };
}

function findSimulationProvenance(
  readings: IngestedWaterReading[],
): Record<string, unknown> {
  for (const reading of readings) {
    const metrics = asRecord(reading.metrics);
    if (metrics.simulation_provenance !== undefined) {
      return asRecord(metrics.simulation_provenance);
    }
  }
  throw new Error(
    "Backend readings have no simulation provenance; they cannot drive timestamped playback.",
  );
}

function buildBackendSimulation(
  readings: IngestedWaterReading[],
  provenance: Record<string, unknown>,
): WaterSimulation {
  const metadata = parseSimulationMetadata(provenance);
  const records = new Map<string, WaterSimulation["records"][number]>();
  for (const reading of readings) {
    const metrics = asRecord(reading.metrics);
    const readingProvenance = metrics.simulation_provenance;
    if (readingProvenance !== undefined) {
      const current = asRecord(readingProvenance);
      if (
        current.simulation_id !== metadata.simulation_id ||
        current.scenario_id !== metadata.scenario_id ||
        current.model_version !== metadata.model_version
      ) {
        throw new Error("Backend scenario readings contain mixed simulation provenance.");
      }
    }
    if (typeof metrics.sensor_id === "string") continue;
    if (!reading.asset_type || !isWaterAssetType(reading.asset_type)) {
      throw new Error(`Backend reading ${reading.id} has an unsupported asset type.`);
    }
    const elapsed = Math.round(
      (Date.parse(reading.recorded_at) - Date.parse(metadata.simulation_start)) / 1000,
    );
    if (!Number.isFinite(elapsed) || elapsed < 0) {
      throw new Error(`Backend reading ${reading.id} has an invalid timestamp.`);
    }
    const key = `${reading.recorded_at}|${reading.asset_type}|${reading.asset_id}`;
    let record = records.get(key);
    if (!record) {
      record = {
        timestamp: reading.recorded_at,
        elapsed_seconds: elapsed,
        asset_type: reading.asset_type,
        asset_id: reading.asset_id,
        metrics: {},
      };
      records.set(key, record);
    }
    let metricCount = 0;
    for (const [name, value] of Object.entries(metrics)) {
      if (name === "simulation_provenance") continue;
      const metric = parseMetric(value);
      if (!metric) continue;
      record.metrics[name] = metric;
      metricCount += 1;
    }
    if (metricCount === 0) {
      throw new Error(`Backend reading ${reading.id} contains no hydraulic metrics.`);
    }
  }
  const hydraulicRecords = [...records.values()].sort(
    (left, right) =>
      Date.parse(left.timestamp) - Date.parse(right.timestamp) ||
      left.asset_id.localeCompare(right.asset_id),
  );
  if (hydraulicRecords.length === 0) {
    throw new Error("Backend scenario has sensor readings but no hydraulic asset records.");
  }
  return {
    metadata,
    records: hydraulicRecords,
    warnings: null,
  };
}

function buildBackendSensors(
  readings: IngestedWaterReading[],
  simulation: WaterSimulation,
): WaterSensorObservation[] {
  return readings.flatMap((reading) => {
    const metrics = asRecord(reading.metrics);
    if (typeof metrics.sensor_id !== "string") return [];
    const timestamp = reading.recorded_at;
    return [
      {
        timestamp,
        elapsed_seconds: Math.round(
          (Date.parse(timestamp) - Date.parse(simulation.metadata.simulation_start)) /
            1000,
        ),
        sensor_id: metrics.sensor_id,
        sensor_type: oneOf(
          metrics.sensor_type,
          ["pressure", "flow", "tank_level", "pump_status", "valve_status"],
          "sensor type",
        ),
        asset_id: reading.asset_id,
        ground_truth_value: metricValue(metrics.ground_truth_value),
        observed_value: nullableMetricValue(metrics.observed_value),
        measurement_unit: requiredString(metrics.measurement_unit, "sensor unit"),
        noise_contribution: nullableNumber(metrics.noise_contribution),
        drift_contribution: nullableNumber(metrics.drift_contribution),
        sensor_status: requiredString(metrics.sensor_status, "sensor status"),
        quality_status: oneOf(
          metrics.sensor_quality_status,
          ["valid", "noisy", "missing", "failed"],
          "sensor quality status",
        ),
        scenario_id: simulation.metadata.scenario_id,
        model_version: simulation.metadata.model_version,
        random_seed: requiredNumber(metrics.random_seed, "sensor random seed"),
        sensor_seed: numberOrString(metrics.sensor_seed, "sensor seed"),
      },
    ];
  });
}

function parseSimulationMetadata(
  provenance: Record<string, unknown>,
): WaterSimulation["metadata"] {
  const resolution = asRecord(provenance.time_resolution_seconds);
  return {
    simulation_id: requiredString(provenance.simulation_id, "simulation ID"),
    network_id: requiredString(provenance.network_id, "network ID"),
    scenario_id: requiredString(provenance.scenario_id, "scenario ID"),
    model_version: requiredString(provenance.model_version, "model version"),
    simulation_start: requiredString(provenance.simulation_start, "simulation start"),
    simulation_end: requiredString(provenance.simulation_end, "simulation end"),
    duration_seconds: requiredNumber(provenance.duration_seconds, "duration"),
    time_resolution_seconds: {
      hydraulic: requiredNumber(resolution.hydraulic, "hydraulic timestep"),
      reporting: requiredNumber(resolution.reporting, "reporting timestep"),
    },
    input_model_provenance: asStringRecord(provenance.input_model_provenance),
  };
}

function parseMetric(value: unknown): WaterMetric | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const metric = value as Record<string, unknown>;
  if (
    (typeof metric.value !== "number" && typeof metric.value !== "string") ||
    typeof metric.unit !== "string"
  ) {
    return null;
  }
  return { value: metric.value, unit: metric.unit };
}

function metricValue(value: unknown): number | string {
  if (typeof value !== "number" && typeof value !== "string") {
    throw new Error("Backend sensor ground truth is missing or invalid.");
  }
  return value;
}

function nullableMetricValue(value: unknown): number | string | null {
  if (value === null) return null;
  return metricValue(value);
}

function nullableNumber(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Backend sensor contribution is missing or invalid.");
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Backend response contains an invalid object.");
  }
  return value as Record<string, unknown>;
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
    throw new Error(`Backend ${label} is missing or invalid.`);
  }
  return value;
}

function requiredNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Backend ${label} is missing or invalid.`);
  }
  return value;
}

function numberOrString(value: unknown, label: string): number | string {
  if (typeof value !== "number" && typeof value !== "string") {
    throw new Error(`Backend ${label} is missing or invalid.`);
  }
  return value;
}

function oneOf<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
  label: string,
): T[number] {
  const match = allowed.find((item) => item === value);
  if (!match) throw new Error(`Backend ${label} is unsupported.`);
  return match;
}

function isWaterAssetType(
  value: string,
): value is WaterSimulation["records"][number]["asset_type"] {
  return ["reservoir", "tank", "junction", "pipe", "pump", "valve"].includes(value);
}
