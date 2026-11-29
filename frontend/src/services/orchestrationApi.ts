import type {
  WorkflowReviewRequest,
  WorkflowRunRequest,
  WorkflowStateResponse,
} from "../types/orchestration";
import { getJson, postJson } from "./api";

/**
 * Start a LangGraph assessment workflow (`POST /api/v1/orchestration/workflows/run`).
 */
export function startWorkflow(
  payload: WorkflowRunRequest,
  signal?: AbortSignal,
): Promise<WorkflowStateResponse> {
  return postJson<WorkflowStateResponse, WorkflowRunRequest>(
    "/api/v1/orchestration/workflows/run",
    payload,
    signal,
  );
}

/**
 * Retrieve checkpointed workflow state (`GET /api/v1/orchestration/workflows/{workflow_id}`).
 *
 * Note: The backend does not expose a list endpoint for all workflows.
 */
export function fetchWorkflow(
  workflowId: string,
  signal?: AbortSignal,
): Promise<WorkflowStateResponse> {
  return getJson<WorkflowStateResponse>(
    `/api/v1/orchestration/workflows/${encodeURIComponent(workflowId)}`,
    signal,
  );
}

/**
 * Submit an operator approval or rejection decision
 * (`POST /api/v1/orchestration/workflows/{workflow_id}/review`).
 */
export function submitWorkflowReview(
  workflowId: string,
  payload: WorkflowReviewRequest,
  signal?: AbortSignal,
): Promise<WorkflowStateResponse> {
  return postJson<WorkflowStateResponse, WorkflowReviewRequest>(
    `/api/v1/orchestration/workflows/${encodeURIComponent(workflowId)}/review`,
    payload,
    signal,
  );
}
