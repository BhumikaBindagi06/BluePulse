import type { IngestedWaterReading } from "../types/ingestion";
import type { WaterMetric, WaterSimulation, WaterTwinDataset } from "../types/waterTwin";

interface ComparisonSample {
  timestamp: string;
  assetType: string;
  assetId: string;
  metric: string;
  value: number | string | null;
  unit: string | null;
  qualityStatus: string;
  isValid: boolean;
}

interface FaultWindow {
  fault_type?: string;
  start_time_seconds: number;
  end_time_seconds: number;
}

const HYDRAULIC_RELATIVE_TOLERANCE = 1e-3;
const ABSOLUTE_NOISE_FLOORS: Record<string, number> = {
  m: 1e-3,
  "m/s": 1e-3,
  "m3/s": 1e-6,
  "m^3/s": 1e-6,
};
const DEFAULT_ABSOLUTE_NOISE_FLOOR = 1e-12;

export function buildBackendComparisons(
  baselineReadings: IngestedWaterReading[],
  scenarioReadings: IngestedWaterReading[],
  baseline: WaterSimulation,
  scenario: WaterSimulation,
  expectedScenarioId: string,
  faultWindow: FaultWindow,
): WaterTwinDataset["comparisons"] {
  if (baseline.metadata.network_id !== scenario.metadata.network_id) {
    throw new Error("Baseline and fault readings belong to different networks.");
  }
  if (baseline.metadata.model_version !== scenario.metadata.model_version) {
    throw new Error("Baseline and fault readings use different model versions.");
  }
  const baselineModelHash = baseline.metadata.input_model_provenance.sha256;
  if (
    !baselineModelHash ||
    baselineModelHash !== scenario.metadata.input_model_provenance.sha256
  ) {
    throw new Error("Baseline and fault readings do not share the same source model hash.");
  }
  if (baseline.metadata.scenario_id !== "baseline") {
    throw new Error("The selected baseline readings do not have baseline provenance.");
  }
  if (scenario.metadata.scenario_id !== expectedScenarioId) {
    throw new Error("The selected fault readings do not have the requested scenario provenance.");
  }
  if (
    !Number.isFinite(faultWindow.start_time_seconds) ||
    !Number.isFinite(faultWindow.end_time_seconds) ||
    faultWindow.start_time_seconds < 0 ||
    faultWindow.end_time_seconds <= faultWindow.start_time_seconds ||
    faultWindow.end_time_seconds > scenario.metadata.duration_seconds
  ) {
    throw new Error("The selected fault scenario has an invalid activation window.");
  }
  const baselineSamples = collectComparisonSamples(baselineReadings, baseline);
  const scenarioSamples = collectComparisonSamples(scenarioReadings, scenario);
  const keys = new Set([...baselineSamples.keys(), ...scenarioSamples.keys()]);
  const startTime = Date.parse(scenario.metadata.simulation_start);
  return [...keys].map((key) => {
    const baselineSample = baselineSamples.get(key);
    const scenarioSample = scenarioSamples.get(key);
    const sample = scenarioSample ?? baselineSample;
    if (!sample) throw new Error("Backend comparison contains an empty sample.");
    const unitsMatch =
      baselineSample !== undefined &&
      scenarioSample !== undefined &&
      baselineSample.unit !== null &&
      baselineSample.unit === scenarioSample.unit;
    let comparisonStatus: NonNullable<
      WaterTwinDataset["comparisons"][number]["comparison_status"]
    >;
    let delta: number | null = null;
    let percentageChange: number | null = null;

    if (!baselineSample) {
      comparisonStatus = "missing_baseline";
    } else if (!scenarioSample) {
      comparisonStatus = "missing_scenario";
    } else if (!unitsMatch) {
      comparisonStatus = "unit_mismatch";
    } else if (!baselineSample.isValid || !scenarioSample.isValid) {
      comparisonStatus = "invalid_value";
    } else if (
      baselineSample.qualityStatus !== "valid" ||
      scenarioSample.qualityStatus !== "valid"
    ) {
      comparisonStatus = "quality_not_valid";
    } else if (
      typeof baselineSample.value === "number" &&
      Number.isFinite(baselineSample.value) &&
      typeof scenarioSample.value === "number" &&
      Number.isFinite(scenarioSample.value)
    ) {
      const difference = scenarioSample.value - baselineSample.value;
      if (Number.isFinite(difference)) {
        comparisonStatus = "comparable";
        delta = difference;
        if (baselineSample.value !== 0) {
          const percentage = (difference / baselineSample.value) * 100;
          if (Number.isFinite(percentage)) percentageChange = percentage;
        }
      } else {
        comparisonStatus = "invalid_value";
      }
    } else if (
      (sample.metric === "status" || sample.unit === "state") &&
      typeof baselineSample.value === "string" &&
      typeof scenarioSample.value === "string"
    ) {
      comparisonStatus = "categorical";
    } else {
      comparisonStatus = "invalid_value";
    }

    const valuesChanged =
      baselineSample !== undefined &&
      scenarioSample !== undefined &&
      areValuesMeaningfullyDifferent(
        baselineSample.value,
        scenarioSample.value,
        baselineSample.unit ?? "",
      );
    const qualityChanged =
      baselineSample !== undefined &&
      scenarioSample !== undefined &&
      baselineSample.qualityStatus !== scenarioSample.qualityStatus;
    const timestamp = scenarioSample?.timestamp ?? sample.timestamp;
    const elapsedSeconds = Math.round(
      (Date.parse(timestamp) - startTime) / 1000,
    );
    if (!Number.isFinite(elapsedSeconds)) {
      throw new Error("Backend comparison contains an invalid simulation timestamp.");
    }
    const changed =
      !baselineSample || !scenarioSample || valuesChanged || qualityChanged;
    const withinFaultWindow =
      elapsedSeconds >= faultWindow.start_time_seconds &&
      elapsedSeconds < faultWindow.end_time_seconds;
    const hasTemporaryTopology =
      faultWindow.fault_type === "pipe_leak" ||
      faultWindow.fault_type === "pipe_burst";
    const unmatchedAsset = !baselineSample || !scenarioSample;
    const affected = changed && (
      hasTemporaryTopology && unmatchedAsset
        ? withinFaultWindow
        : elapsedSeconds >= faultWindow.start_time_seconds
    );
    const changeType = !baselineSample
      ? "added"
      : !scenarioSample
        ? "removed"
        : changed
          ? "changed"
          : "unchanged";
    const statusChanged =
      typeof baselineSample?.value === "string" &&
      typeof scenarioSample?.value === "string"
        ? baselineSample.value !== scenarioSample.value
        : null;

    return {
      timestamp,
      elapsed_seconds: elapsedSeconds,
      asset_type: sample.assetType,
      asset_id: sample.assetId,
      metric: sample.metric,
      unit: baselineSample?.unit ?? scenarioSample?.unit ?? "",
      baseline_unit: baselineSample?.unit,
      scenario_unit: scenarioSample?.unit,
      baseline_value: baselineSample?.value ?? null,
      scenario_value: scenarioSample?.value ?? null,
      baseline_quality_status: baselineSample?.qualityStatus ?? null,
      scenario_quality_status: scenarioSample?.qualityStatus ?? null,
      delta,
      percentage_change: percentageChange,
      comparison_status: comparisonStatus,
      status_changed: statusChanged,
      affected,
      change_type: changeType,
    };
  });
}

function areValuesMeaningfullyDifferent(
  left: number | string | null,
  right: number | string | null,
  unit: string,
): boolean {
  if (
    typeof left === "number" &&
    Number.isFinite(left) &&
    typeof right === "number" &&
    Number.isFinite(right)
  ) {
    const scale = Math.max(Math.abs(left), Math.abs(right));
    return (
      Math.abs(right - left) >
      Math.max(
        ABSOLUTE_NOISE_FLOORS[unit] ?? DEFAULT_ABSOLUTE_NOISE_FLOOR,
        HYDRAULIC_RELATIVE_TOLERANCE * scale,
      )
    );
  }
  return left !== right;
}

function collectComparisonSamples(
  readings: IngestedWaterReading[],
  simulation: WaterSimulation,
): Map<string, ComparisonSample> {
  const samples = new Map<string, ComparisonSample>();
  const startTime = Date.parse(simulation.metadata.simulation_start);
  for (const reading of readings) {
    const metrics = asRecord(reading.metrics);
    if (typeof metrics.sensor_id === "string") continue;
    if (!reading.asset_type || !isWaterAssetType(reading.asset_type)) {
      throw new Error(`Backend reading ${reading.id} has an unsupported asset type.`);
    }
    const readingTimestamp = Date.parse(reading.recorded_at);
    if (!Number.isFinite(readingTimestamp)) {
      throw new Error(`Backend reading ${reading.id} has an invalid timestamp.`);
    }
    const provenance = metrics.simulation_provenance;
    if (provenance === undefined) {
      throw new Error(`Backend reading ${reading.id} has no simulation provenance.`);
    }
    const readingProvenance = asRecord(provenance);
    const readingInputProvenance = asRecord(readingProvenance.input_model_provenance);
    if (
      readingProvenance.simulation_id !== simulation.metadata.simulation_id ||
      readingProvenance.scenario_id !== simulation.metadata.scenario_id ||
      readingProvenance.model_version !== simulation.metadata.model_version ||
      readingProvenance.network_id !== simulation.metadata.network_id ||
      readingInputProvenance.sha256 !== simulation.metadata.input_model_provenance.sha256
    ) {
      throw new Error("Backend scenario readings contain mixed simulation provenance.");
    }
    const elapsedSeconds = Math.round(
      (readingTimestamp - startTime) / 1000,
    );
    if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
      throw new Error(`Backend reading ${reading.id} has an invalid simulation timestamp.`);
    }

    for (const [metricName, rawMetric] of Object.entries(metrics)) {
      if (metricName === "simulation_provenance") continue;
      const metric = parseMetric(rawMetric);
      const rawRecord =
        typeof rawMetric === "object" && rawMetric !== null && !Array.isArray(rawMetric)
          ? (rawMetric as Record<string, unknown>)
          : null;
      const rawValue = rawRecord?.value;
      const value =
        typeof rawValue === "number" && Number.isFinite(rawValue)
          ? rawValue
          : typeof rawValue === "string"
            ? rawValue
            : null;
      const unit =
        metric?.unit ??
        (typeof rawRecord?.unit === "string" ? rawRecord.unit : null);
      const key = JSON.stringify([
        readingTimestamp,
        reading.asset_type,
        reading.asset_id,
        metricName,
      ]);
      if (samples.has(key)) {
        throw new Error(
          `Backend scenario has duplicate '${metricName}' readings for ${reading.asset_id} at ${reading.recorded_at}.`,
        );
      }
      samples.set(key, {
        timestamp: reading.recorded_at,
        assetType: reading.asset_type,
        assetId: reading.asset_id,
        metric: metricName,
        value: metric?.value ?? value,
        unit,
        qualityStatus: reading.quality_status,
        isValid:
          metric !== null ||
          (rawRecord !== null &&
            (typeof rawValue === "number" || typeof rawValue === "string") &&
            typeof rawRecord.unit === "string"),
      });
    }
  }
  return samples;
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

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Backend response contains an invalid object.");
  }
  return value as Record<string, unknown>;
}

function isWaterAssetType(
  value: string,
): value is WaterSimulation["records"][number]["asset_type"] {
  return ["reservoir", "tank", "junction", "pipe", "pump", "valve"].includes(value);
}
