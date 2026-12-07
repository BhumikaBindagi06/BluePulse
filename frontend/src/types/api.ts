/** Shared TypeScript types for the BluePulse dashboard and FastAPI responses. */

export type DashboardSectionId =
  | "overview"
  | "sewer"
  | "water-distribution"
  | "evidence"
  | "diagnosis"
  | "impact"
  | "human-review"
  | "alerts";

/** Matches `HealthResponse` from `GET /api/v1/health`. */
export interface HealthResponse {
  status: "ok" | "degraded";
  environment: string;
  database: "ok" | "error";
}

export type ConnectionState = "checking" | "connected" | "degraded" | "offline";

export interface BackendHealthStatus {
  state: ConnectionState;
  data: HealthResponse | null;
  error: string | null;
  lastCheckedAt: string | null;
}

export interface NavigationItem {
  id: DashboardSectionId;
  label: string;
  subtitle: string;
  stageLabel: string;
}
