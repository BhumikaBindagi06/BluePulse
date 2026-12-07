import type { DomainType } from "./evidence";

/** Matches `DiagnoseRequest` in `backend/app/schemas/assessments.py`. */
export interface DiagnoseRequest {
  diagnosis_id: string;
  evidence_ids: string[];
  scenario_name?: string | null;
  scenario_domain?: DomainType | null;
  model_version?: string;
}

export interface DiagnosisDetails {
  available_domains?: string[];
  missing_inputs?: string[];
  uncertainty_level?: string;
  potential_cross_contamination_risk?: boolean;
  affected_assets?: string[];
  requires_human_review?: boolean;
  disclaimer?: string;
  [key: string]: unknown;
}

/** Matches `DiagnosisResponse` in `backend/app/schemas/assessments.py`. */
export interface DiagnosisResponse {
  id: number;
  diagnosis_id: string;
  scenario_id: number | null;
  summary: string;
  confidence: number;
  status: string;
  model_version: string | null;
  evidence_ids: string[];
  details: DiagnosisDetails;
  created_at: string;
}
