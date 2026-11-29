import type {
  CrossContaminationRequest,
  CrossContaminationResponse,
  ScenarioInfo,
  SewerAnomaliesResponse,
  SewerHealthResponse,
  SewerReadingsResponse,
  SewerRiskResponse,
  SpatialProximityResponse,
} from "../types/sewer";
import { getJson, postJson } from "./api";

export function fetchSewerHealth(signal?: AbortSignal): Promise<SewerHealthResponse> {
  return getJson<SewerHealthResponse>("/api/v1/sewer/health", signal);
}

export function fetchSewerScenarios(signal?: AbortSignal): Promise<ScenarioInfo[]> {
  return getJson<ScenarioInfo[]>("/api/v1/sewer/scenarios", signal);
}

export function fetchSewerReadings(
  scenario: string,
  options: { limit?: number; offset?: number; resolution?: "step" | "report" } = {},
  signal?: AbortSignal,
): Promise<SewerReadingsResponse> {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 25),
    offset: String(options.offset ?? 0),
    resolution: options.resolution ?? "step",
  });
  return getJson<SewerReadingsResponse>(
    `/api/v1/sewer/readings/${encodeURIComponent(scenario)}?${params.toString()}`,
    signal,
  );
}

export function fetchSewerAnomalies(
  scenario: string,
  options: { asset_id?: string; severity?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<SewerAnomaliesResponse> {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 100),
  });
  if (options.asset_id) {
    params.set("asset_id", options.asset_id);
  }
  if (options.severity) {
    params.set("severity", options.severity);
  }
  return getJson<SewerAnomaliesResponse>(
    `/api/v1/sewer/anomalies/${encodeURIComponent(scenario)}?${params.toString()}`,
    signal,
  );
}

export function fetchSewerRisk(
  scenario: string,
  signal?: AbortSignal,
): Promise<SewerRiskResponse> {
  return getJson<SewerRiskResponse>(
    `/api/v1/sewer/risk/${encodeURIComponent(scenario)}`,
    signal,
  );
}

export function assessSpatialProximity(
  signal?: AbortSignal,
): Promise<SpatialProximityResponse> {
  return postJson<SpatialProximityResponse, Record<string, never>>(
    "/api/v1/sewer/spatial/proximity",
    {},
    signal,
  );
}

export function assessCrossContamination(
  payload: CrossContaminationRequest,
  signal?: AbortSignal,
): Promise<CrossContaminationResponse> {
  return postJson<CrossContaminationResponse, CrossContaminationRequest>(
    "/api/v1/sewer/cross-contamination/assess",
    payload,
    signal,
  );
}
