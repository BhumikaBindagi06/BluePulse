import type { DomainType } from "./evidence";

export type EventStatusType = "open" | "acknowledged" | "resolved";

/** Matches `EventResponse` in `backend/app/schemas/ingestion.py`. */
export interface EventResponse {
  id: number;
  idempotency_key: string;
  scenario_id: number | null;
  domain: string;
  event_type: string;
  asset_id: string;
  severity: string;
  status: string;
  metric_name: string | null;
  observed_value: number | null;
  baseline_value: number | null;
  threshold: number | null;
  summary: string;
  disclaimer: string | null;
  detected_at: string;
  source_module: string;
  source_id: string | null;
  model_version: string | null;
  details: Record<string, unknown>;
  reading_ids: number[];
  evidence_ids: string[];
  created_at: string;
}

/** Matches `EventListResponse` in `backend/app/schemas/ingestion.py`. */
export interface EventListResponse {
  total: number;
  limit: number;
  offset: number;
  items: EventResponse[];
}

/** Minimal `ReadingListResponse` summary shape from `GET /api/v1/ingestion/readings`. */
export interface ReadingListSummaryResponse {
  total: number;
  limit: number;
  offset: number;
  items: Array<Record<string, unknown>>;
}

/** Matches `ReadingResponse` while retaining the flexible metrics JSON payload. */
export interface IngestedWaterReading {
  id: number;
  domain: string;
  asset_id: string;
  asset_type: string | null;
  resolution: string;
  recorded_at: string;
  source_module: string;
  source_id: string | null;
  unit: string | null;
  quality_status: string;
  model_version: string | null;
  metrics: Record<string, unknown>;
}

export interface EventQueryOptions {
  domain?: "" | DomainType;
  scenario_name?: string;
  asset_id?: string;
  event_type?: string;
  severity?: string;
  status?: "" | EventStatusType;
  limit?: number;
  offset?: number;
}
