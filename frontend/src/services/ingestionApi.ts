import type {
  EventListResponse,
  EventQueryOptions,
  ReadingListSummaryResponse,
} from "../types/ingestion";
import { getJson } from "./api";

/**
 * Retrieve persisted detected events (`GET /api/v1/ingestion/events`).
 */
export function fetchIngestedEvents(
  options: EventQueryOptions = {},
  signal?: AbortSignal,
): Promise<EventListResponse> {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 10),
    offset: String(options.offset ?? 0),
  });
  if (options.domain) params.set("domain", options.domain);
  if (options.scenario_name) params.set("scenario_name", options.scenario_name);
  if (options.asset_id) params.set("asset_id", options.asset_id);
  if (options.event_type) params.set("event_type", options.event_type);
  if (options.severity) params.set("severity", options.severity);
  if (options.status) params.set("status", options.status);

  return getJson<EventListResponse>(
    `/api/v1/ingestion/events?${params.toString()}`,
    signal,
  );
}

/**
 * Retrieve persisted monitoring readings (`GET /api/v1/ingestion/readings`).
 */
export function fetchIngestedReadingsSummary(
  limit = 1,
  signal?: AbortSignal,
): Promise<ReadingListSummaryResponse> {
  return getJson<ReadingListSummaryResponse>(
    `/api/v1/ingestion/readings?limit=${limit}&offset=0`,
    signal,
  );
}
