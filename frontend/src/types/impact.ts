/** TypeScript types matching backend `/api/v1/assessments/impact*` schemas. */

export type ImpactSeverity = "low" | "medium" | "high" | "critical";

/** Matches `ImpactAssessRequest` in `backend/app/schemas/assessments.py`. */
export interface ImpactAssessRequest {
  impact_id: string;
  diagnosis_id: string;
  affected_components?: string[] | null;
  model_version?: string;
}

export interface ImpactScoreBreakdown {
  evidence_severity_pts?: number;
  corroboration_pts?: number;
  confidence_pts?: number;
}

export interface ImpactDetails {
  priority_score?: number;
  score_breakdown?: ImpactScoreBreakdown;
  population_impact_status?: string;
  estimated_affected_population?: number | null;
  requires_human_review?: boolean;
  investigation_steps?: string[];
  missing_inputs?: string[];
  [key: string]: unknown;
}

/** Matches `ImpactResponse` in `backend/app/schemas/assessments.py`. */
export interface ImpactResponse {
  id: number;
  impact_id: string;
  diagnosis_id: string;
  severity: ImpactSeverity;
  affected_components: string[];
  summary: string;
  model_version: string | null;
  details: ImpactDetails;
  created_at: string;
}

/** Matches `ImpactListResponse` in `backend/app/schemas/assessments.py`. */
export interface ImpactListResponse {
  total: number;
  limit: number;
  offset: number;
  items: ImpactResponse[];
}
