import type {
  ImpactAssessRequest,
  ImpactListResponse,
  ImpactResponse,
  ImpactSeverity,
} from "../types/impact";
import { getJson, postJson } from "./api";

/**
 * Compute and persist an impact assessment (`POST /api/v1/assessments/impact`).
 */
export function runImpactAssessment(
  payload: ImpactAssessRequest,
  signal?: AbortSignal,
): Promise<ImpactResponse> {
  return postJson<ImpactResponse, ImpactAssessRequest>(
    "/api/v1/assessments/impact",
    payload,
    signal,
  );
}

/**
 * List persisted impact assessments ordered by priority_score DESC
 * (`GET /api/v1/assessments/impacts`).
 */
export function fetchImpacts(
  options: {
    severity?: "" | ImpactSeverity;
    limit?: number;
    offset?: number;
  } = {},
  signal?: AbortSignal,
): Promise<ImpactListResponse> {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 10),
    offset: String(options.offset ?? 0),
  });
  if (options.severity) {
    params.set("severity", options.severity);
  }
  return getJson<ImpactListResponse>(
    `/api/v1/assessments/impacts?${params.toString()}`,
    signal,
  );
}
