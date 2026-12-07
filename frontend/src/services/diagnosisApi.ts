import type { DiagnoseRequest, DiagnosisResponse } from "../types/diagnosis";
import { getJson, postJson } from "./api";

/**
 * Run integrated diagnosis over persisted evidence (`POST /api/v1/assessments/diagnose`).
 */
export function runDiagnosis(
  payload: DiagnoseRequest,
  signal?: AbortSignal,
): Promise<DiagnosisResponse> {
  return postJson<DiagnosisResponse, DiagnoseRequest>(
    "/api/v1/assessments/diagnose",
    payload,
    signal,
  );
}

/**
 * Retrieve a persisted diagnosis by external `diagnosis_id`
 * (`GET /api/v1/assessments/diagnoses/{diagnosis_id}`).
 *
 * Note: The backend does not expose a `GET /api/v1/assessments/diagnoses` list endpoint.
 */
export function fetchDiagnosisById(
  diagnosisId: string,
  signal?: AbortSignal,
): Promise<DiagnosisResponse> {
  return getJson<DiagnosisResponse>(
    `/api/v1/assessments/diagnoses/${encodeURIComponent(diagnosisId)}`,
    signal,
  );
}
