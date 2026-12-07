import type { WaterMetric, WaterSensorObservation } from "../../types/waterTwin";

export type SensorHealth = "healthy" | "noisy" | "drifting" | "missing" | "failed";

export function sensorHealth(observation: WaterSensorObservation): SensorHealth {
  const status = observation.sensor_status.toLowerCase();
  if (
    observation.quality_status === "failed" ||
    status.includes("fail") ||
    status.includes("disconnect") ||
    status.includes("out_of_range")
  ) {
    return "failed";
  }
  if (
    observation.quality_status === "missing" ||
    observation.observed_value === null ||
    status.includes("missing")
  ) {
    return "missing";
  }
  if (
    (typeof observation.drift_contribution === "number" &&
      observation.drift_contribution !== 0) ||
    status.includes("drift")
  ) {
    return "drifting";
  }
  if (observation.quality_status === "noisy") return "noisy";
  return "healthy";
}

export function formatValue(
  value: number | string | null | undefined,
  unit?: string,
  precision = 3,
): string {
  if (value === null || value === undefined || value === "") return "Unavailable";
  const formatted =
    typeof value === "number" && Number.isFinite(value)
      ? new Intl.NumberFormat(undefined, { maximumFractionDigits: precision }).format(value)
      : String(value);
  return unit ? `${formatted} ${unit}` : formatted;
}

export function metricValue(
  metrics: Record<string, WaterMetric>,
  key: string,
): number | string | null {
  return metrics[key]?.value ?? null;
}

export function metricUnit(
  metrics: Record<string, WaterMetric>,
  key: string,
): string {
  return metrics[key]?.unit ?? "";
}

export function formatTimestamp(timestamp: string | null | undefined): string {
  if (!timestamp) return "Unavailable";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "Invalid timestamp";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
}
