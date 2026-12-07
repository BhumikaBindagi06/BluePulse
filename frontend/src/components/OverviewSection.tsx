import { useCallback, useEffect, useState } from "react";

import { API_BASE_URL } from "../services/api";
import { fetchImpacts } from "../services/impactApi";
import {
  fetchIngestedEvents,
  fetchIngestedReadingsSummary,
} from "../services/ingestionApi";
import { fetchSewerHealth } from "../services/sewerApi";
import type { BackendHealthStatus, DashboardSectionId } from "../types/api";
import type { ImpactResponse } from "../types/impact";
import type { EventResponse } from "../types/ingestion";
import type { SewerHealthResponse } from "../types/sewer";

interface OverviewSectionProps {
  health: BackendHealthStatus;
  onSelectSection: (section: DashboardSectionId) => void;
}

interface OverviewSnapshot {
  sewerHealth: SewerHealthResponse | null;
  sewerError: string | null;
  readingsTotal: number | null;
  eventsTotal: number | null;
  latestEvent: EventResponse | null;
  impactsTotal: number | null;
  topImpact: ImpactResponse | null;
}

export function OverviewSection({
  health,
  onSelectSection,
}: OverviewSectionProps) {
  const [snapshot, setSnapshot] = useState<OverviewSnapshot>({
    sewerHealth: null,
    sewerError: null,
    readingsTotal: null,
    eventsTotal: null,
    latestEvent: null,
    impactsTotal: null,
    topImpact: null,
  });
  const [isLoading, setIsLoading] = useState(false);

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    const [sewerRes, readingsRes, eventsRes, impactsRes] = await Promise.allSettled([
      fetchSewerHealth(signal),
      fetchIngestedReadingsSummary(1, signal),
      fetchIngestedEvents({ limit: 1, offset: 0 }, signal),
      fetchImpacts({ limit: 1, offset: 0 }, signal),
    ]);

    if (signal?.aborted) return;

    setSnapshot({
      sewerHealth: sewerRes.status === "fulfilled" ? sewerRes.value : null,
      sewerError:
        sewerRes.status === "rejected"
          ? sewerRes.reason instanceof Error
            ? sewerRes.reason.message
            : "Unavailable"
          : null,
      readingsTotal:
        readingsRes.status === "fulfilled" ? readingsRes.value.total : null,
      eventsTotal: eventsRes.status === "fulfilled" ? eventsRes.value.total : null,
      latestEvent:
        eventsRes.status === "fulfilled"
          ? (eventsRes.value.items[0] ?? null)
          : null,
      impactsTotal: impactsRes.status === "fulfilled" ? impactsRes.value.total : null,
      topImpact:
        impactsRes.status === "fulfilled"
          ? (impactsRes.value.items[0] ?? null)
          : null,
    });
    setIsLoading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadOverview(controller.signal);
    return () => controller.abort();
  }, [loadOverview]);

  const readyCount = snapshot.sewerHealth?.simulated_scenarios_ready.length ?? null;
  const configuredCount =
    snapshot.sewerHealth?.configured_scenarios.length ?? null;

  return (
    <div className="section-stack">
      <section className="card-grid card-grid--3">
        <article className="card">
          <div className="card__header">
            <span className="card__eyebrow">Backend API &amp; Database</span>
            <span
              className={`pill ${
                health.state === "connected"
                  ? "pill--success"
                  : health.state === "degraded"
                    ? "pill--warning"
                    : "pill--danger"
              }`}
            >
              {health.state === "checking"
                ? "Checking"
                : health.state === "connected"
                  ? "Online"
                  : health.state === "degraded"
                    ? "Degraded"
                    : "Offline"}
            </span>
          </div>
          <div className="card__metric">
            {health.data ? health.data.status.toUpperCase() : "NO RESPONSE"}
          </div>
          <p className="card__meta">
            Endpoint: <code>{API_BASE_URL}/api/v1/health</code>
          </p>
          <p className="card__meta">
            Database:{" "}
            <strong>{health.data ? health.data.database : "Unavailable"}</strong> ·
            Environment:{" "}
            <strong>{health.data ? health.data.environment : "Unknown"}</strong>
          </p>
        </article>

        <article className="card">
          <div className="card__header">
            <span className="card__eyebrow">Member 3 · Sewer Module</span>
            <span
              className={`pill ${
                snapshot.sewerHealth?.status === "healthy"
                  ? "pill--ready"
                  : "pill--danger"
              }`}
            >
              {snapshot.sewerHealth
                ? snapshot.sewerHealth.status
                : snapshot.sewerError
                  ? "Unavailable"
                  : "Checking"}
            </span>
          </div>
          <div className="card__metric">
            {readyCount !== null && configuredCount !== null
              ? `${readyCount} / ${configuredCount} Scenarios`
              : "—"}
          </div>
          <p className="card__meta">
            {snapshot.sewerHealth
              ? `Simulated SWMM scenarios ready: ${snapshot.sewerHealth.simulated_scenarios_ready.join(", ")}`
              : snapshot.sewerError ?? "Polling /api/v1/sewer/health…"}
          </p>
        </article>

        <article className="card">
          <div className="card__header">
            <span className="card__eyebrow">Human-in-the-Loop Gate</span>
            <span className="pill pill--info">Enforced</span>
          </div>
          <div className="card__metric">Review Required</div>
          <p className="card__meta">
            Cross-contamination indicators represent potential risk only. No
            automated water-network control actions are executed.
          </p>
        </article>
      </section>

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">Live Backend Summary Counts</h2>
            <p className="card__subtitle">
              Counts reported directly from existing <code>GET</code> list endpoints.
              Evidence, Diagnosis, and Workflows do not expose global count endpoints.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => void loadOverview()}
            disabled={isLoading}
          >
            {isLoading ? "Refreshing…" : "Refresh Overview"}
          </button>
        </div>

        <div className="card-grid card-grid--3">
          <div className="subcard">
            <div className="card__eyebrow">Monitoring Readings</div>
            <div className="card__metric">
              {snapshot.readingsTotal !== null ? snapshot.readingsTotal : "—"}
            </div>
            <p className="card__meta">
              Source: <code>GET /api/v1/ingestion/readings</code>
            </p>
          </div>

          <div className="subcard">
            <div className="card__eyebrow">Detected Events</div>
            <div className="card__metric">
              {snapshot.eventsTotal !== null ? snapshot.eventsTotal : "—"}
            </div>
            <p className="card__meta">
              {snapshot.latestEvent
                ? `Latest: ${snapshot.latestEvent.domain} · ${snapshot.latestEvent.asset_id} (${snapshot.latestEvent.severity})`
                : "No persisted detected events in database."}
            </p>
          </div>

          <div className="subcard">
            <div className="card__eyebrow">Impact Assessments</div>
            <div className="card__metric">
              {snapshot.impactsTotal !== null ? snapshot.impactsTotal : "—"}
            </div>
            <p className="card__meta">
              {snapshot.topImpact
                ? `Top priority: ${snapshot.topImpact.impact_id} (${snapshot.topImpact.severity}, score ${snapshot.topImpact.details.priority_score ?? "—"})`
                : "No persisted impact assessments in database."}
            </p>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">Domain Integration Readiness</h2>
            <p className="card__subtitle">
              Real-time telemetry panels are enabled only as upstream domain modules
              deliver verified data. No fabricated sensor readings are displayed.
            </p>
          </div>
        </div>

        <div className="domain-grid">
          <div className="domain-card domain-card--ready">
            <div className="domain-card__top">
              <h3>Sewer Network (Member 3)</h3>
              <span className="pill pill--ready">
                {snapshot.sewerHealth?.status === "healthy"
                  ? "Healthy"
                  : "Backend Ready"}
              </span>
            </div>
            <p>
              <code>/api/v1/sewer/*</code> endpoints and simulated SWMM scenario
              outputs are live in the Sewer Network and Alerts views.
            </p>
          </div>

          <div className="domain-card domain-card--ready">
            <div className="domain-card__top">
              <h3>Water Distribution (Member 1)</h3>
              <span className="pill pill--ready">Digital Twin Live</span>
            </div>
            <p>
              WNTR/EPANET hydraulic simulation, 5 fault scenarios, and 7 virtual sensors
              are live in the Municipal Water Twin view. Authoritative GIS coordinates remain unavailable.
            </p>
          </div>

          <div className="domain-card domain-card--awaiting">
            <div className="domain-card__top">
              <h3>Water Quality (Member 2)</h3>
              <span className="pill pill--warning">Awaiting Member 2 Integration</span>
            </div>
            <p>
              Chlorine residual (<code>chlorine_residual_mg_l</code>), turbidity (
              <code>turbidity_ntu</code>), and water-quality threshold alerts are not
              yet integrated.
            </p>
          </div>
        </div>

        <div className="form-actions" style={{ marginTop: "1rem" }}>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onSelectSection("sewer")}
          >
            Open Sewer Network
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onSelectSection("evidence")}
          >
            Open Evidence
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onSelectSection("diagnosis")}
          >
            Open Diagnosis
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onSelectSection("impact")}
          >
            Open Impact Assessment
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onSelectSection("human-review")}
          >
            Open Human Review
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onSelectSection("alerts")}
          >
            Open Alerts
          </button>
        </div>
      </section>
    </div>
  );
}
