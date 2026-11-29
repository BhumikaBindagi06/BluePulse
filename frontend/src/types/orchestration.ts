import type { DomainType } from "./evidence";

/** Matches `WorkflowRunRequest` in `backend/app/schemas/orchestration.py` (extra=forbid). */
export interface WorkflowRunRequest {
  domain?: DomainType | null;
  scenario_name?: string | null;
  scenario_domain?: DomainType | null;
  asset_id?: string | null;
  event_ids?: number[] | null;
  reading_ids?: number[] | null;
  limit?: number;
  model_version?: string;
}

/** Matches `WorkflowReviewRequest` in `backend/app/schemas/orchestration.py`. */
export interface WorkflowReviewRequest {
  decision: "approved" | "rejected";
  reviewed_by: string;
  reviewer_notes?: string;
}

export interface RecommendedAction {
  step?: string;
  action_type?: string;
  requires_human_review?: boolean;
  approved?: boolean;
  rejected?: boolean;
  [key: string]: unknown;
}

/** Matches `WorkflowStateResponse` in `backend/app/schemas/orchestration.py`. */
export interface WorkflowStateResponse {
  workflow_id: string;
  run_id: string | null;
  status: string;
  review_status: string;
  next_nodes: string[];

  evidence_count: number;
  collected_evidence_ids: string[];

  diagnosis_id: string | null;
  diagnosis_status: string | null;
  confidence: number | null;
  uncertainty_level: string | null;
  available_domains: string[];
  missing_inputs: string[];
  potential_cross_contamination_risk: boolean;
  affected_assets: string[];
  disclaimer: string;

  impact_id: string | null;
  priority_score: number | null;
  severity: string | null;
  population_impact_status: string | null;
  estimated_affected_population: number | null;
  investigation_steps: string[];
  requires_human_review: boolean;

  recommended_actions: RecommendedAction[];
  reviewed_by: string | null;
  reviewer_notes: string | null;
  reviewed_at: string | null;
}
