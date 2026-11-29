/** TypeScript types matching backend `/api/v1/assessments/evidence/collect` schemas. */

export type DomainType =
  | "sewer"
  | "water_distribution"
  | "water_quality"
  | "integrated";

export interface EvidenceCollectRequest {
  domain?: DomainType | null;
  scenario_name?: string | null;
  asset_id?: string | null;
  event_ids?: number[] | null;
  reading_ids?: number[] | null;
  limit?: number;
}

export interface EvidenceRecordResponse {
  id: number;
  external_id: string;
  scenario_id: number | null;
  domain: string;
  source: string;
  summary: string;
  observed_at: string | null;
  source_module: string;
  source_id: string | null;
  quality_status: string;
  model_version: string | null;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

export interface EvidenceCollectResponse {
  count: number;
  items: EvidenceRecordResponse[];
}
