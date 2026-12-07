import type {
  EventListResponse,
  EventQueryOptions,
  IngestedWaterReading,
  ReadingListSummaryResponse,
} from "../types/ingestion";
import { getJson } from "./api";

export interface WaterReadingTimeFilters {
  start_time?: string;
  end_time?: string;
}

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

/**
 * Retrieve every stored reading for a selected water-distribution scenario.
 * The API caps each page at 500, so larger simulation runs are paginated.
 */
export async function fetchWaterScenarioReadings(
  scenarioName: string,
  signal?: AbortSignal,
  timeFilters: WaterReadingTimeFilters = {},
): Promise<IngestedWaterReading[]> {
  const pageSize = 500;
  const items: IngestedWaterReading[] = [];
  let total = Number.POSITIVE_INFINITY;
  while (items.length < total) {
    const params = new URLSearchParams({
      domain: "water_distribution",
      scenario_name: scenarioName,
      limit: String(pageSize),
      offset: String(items.length),
    });
    if (timeFilters.start_time) params.set("start_time", timeFilters.start_time);
    if (timeFilters.end_time) params.set("end_time", timeFilters.end_time);
    const page = await getJson<{
      total: number;
      limit: number;
      offset: number;
      items: IngestedWaterReading[];
    }>(`/api/v1/ingestion/readings?${params.toString()}`, signal);
    if (!Number.isInteger(page.total) || !Array.isArray(page.items)) {
      throw new Error("Backend returned an invalid water-reading response.");
    }
    total = page.total;
    if (page.items.length === 0 && items.length < total) {
      throw new Error("Backend water-reading pagination stopped before all records loaded.");
    }
    items.push(...page.items);
    if (items.length >= total || page.items.length < pageSize) break;
  }
  return items;
}
