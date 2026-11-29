import type {
  EvidenceCollectRequest,
  EvidenceCollectResponse,
} from "../types/evidence";
import { postJson } from "./api";

/**
 * Trigger database-backed evidence collection (`POST /api/v1/assessments/evidence/collect`).
 *
 * Note: The backend does not currently expose a standalone GET endpoint to list
 * previously stored EvidenceRecord rows without running a collection request.
 */
export function collectEvidence(
  payload: EvidenceCollectRequest,
  signal?: AbortSignal,
): Promise<EvidenceCollectResponse> {
  return postJson<EvidenceCollectResponse, EvidenceCollectRequest>(
    "/api/v1/assessments/evidence/collect",
    payload,
    signal,
  );
}
