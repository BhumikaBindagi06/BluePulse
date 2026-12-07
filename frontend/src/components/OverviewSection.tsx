import { ArrowRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { API_BASE_URL, apiRequest } from "../services/api";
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
import { SewerNetwork3D } from "./sewer/SewerNetwork3D";
import { SEWER_TWIN_NODES } from "./sewer/sewerTwinData";

interface OverviewSectionProps {
  health: BackendHealthStatus;
  onSelectSection: (section: DashboardSectionId) => void;
}

interface QualityHealthResponse {
  module: string;
  status: string;
  wntr_version: string;
  network_id: string;
  configured_scenarios: string[];
}

interface OverviewSnapshot {
  sewerHealth: SewerHealthResponse | null;
  sewerError: string | null;
  qualityHealth: QualityHealthResponse | null;
  qualityError: string | null;
  readingsTotal: number | null;
  eventsTotal: number | null;
  latestEvents: EventResponse[];
  impactsTotal: number | null;
  topImpact: ImpactResponse | null;
}

export function OverviewSection({
  health,
  onSelectSection,
}: OverviewSectionProps) {
  const [selectedPreviewNode, setSelectedPreviewNode] = useState("MH-104");
  const [snapshot, setSnapshot] = useState<OverviewSnapshot>({
    sewerHealth: null,
    sewerError: null,
    qualityHealth: null,
    qualityError: null,
    readingsTotal: null,
    eventsTotal: null,
    latestEvents: [],
    impactsTotal: null,
    topImpact: null,
  });
  const [isLoading, setIsLoading] = useState(false);

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    const [sewerRes, qualityRes, readingsRes, eventsRes, impactsRes] =
      await Promise.allSettled([
        fetchSewerHealth(signal),
        apiRequest<QualityHealthResponse>("/api/v1/quality/health", { signal }),
        fetchIngestedReadingsSummary(1, signal),
        fetchIngestedEvents({ limit: 5, offset: 0 }, signal),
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
      qualityHealth: qualityRes.status === "fulfilled" ? qualityRes.value : null,
      qualityError:
        qualityRes.status === "rejected"
          ? qualityRes.reason instanceof Error
            ? qualityRes.reason.message
            : "Unavailable"
          : null,
      readingsTotal:
        readingsRes.status === "fulfilled" ? readingsRes.value.total : null,
      eventsTotal: eventsRes.status === "fulfilled" ? eventsRes.value.total : null,
      latestEvents:
        eventsRes.status === "fulfilled" ? eventsRes.value.items : [],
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

  const isOnline = health.state === "connected";
  const readyCount = snapshot.sewerHealth?.simulated_scenarios_ready.length ?? null;
  const configuredCount =
    snapshot.sewerHealth?.configured_scenarios.length ?? null;

  return (
    <div className="section-stack">
      {/* 1. Editorial Hero + Synthetic 3D Preview */}
      <section className="ov-hero">
        <div className="ov-hero__left">
          <div className="hero-eyebrow">MUNICIPAL WATER DIGITAL TWIN</div>
          <h1 className="hero-title">
            System connectivity &amp;
            <br />
            domain readiness.
          </h1>
          <p className="hero-subtitle">
            Live backend health, Member 1 WNTR water-distribution digital twin,
            Member 2 WNTR water-quality, and Member 3 SWMM sewer simulation
            status with human-in-the-loop assessment governance.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => onSelectSection("sewer")}
            >
              Open Sewer Network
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
              onClick={() => void loadOverview()}
              disabled={isLoading}
            >
              {isLoading ? "Refreshing…" : "Refresh Counts"}
            </button>
          </div>
        </div>

        <div className="ov-hero__right">
          <div className="notice-banner" role="note">
            <strong>Synthetic 3D Demonstration Preview:</strong> Static topology
            preview (`MH-101`–`MH-108`, `LS-04`) for visual inspection only — not
            live physical sensors or Member 3&apos;s SWMM `J1`–`J3`/`O1` model.
          </div>
          <SewerNetwork3D
            nodes={SEWER_TWIN_NODES}
            selectedId={selectedPreviewNode}
            onSelectNode={setSelectedPreviewNode}
          />
        </div>
      </section>

      {/* 2. 3-Column System Status Grid */}
      <section className="panel" style={{ padding: 0, overflow: "hidden" }}>
        <div className="status-grid-3">
          <div className="status-cell">
            <div className="card__header">
              <span className="card__eyebrow">BACKEND API &amp; DATABASE</span>
              <span
                className={`badge-chip ${
                  isOnline ? "badge-chip--success" : "badge-chip--muted"
                }`}
              >
                <span className="badge-chip__dot" />
                {isOnline ? "ONLINE" : health.state.toUpperCase()}
              </span>
            </div>
            <div className="card__metric">
              {health.data ? health.data.status.toUpperCase() : "NO RESPONSE"}
            </div>
            <div>
              <code>{API_BASE_URL}/api/v1/health</code>
            </div>
            <p className="card__meta">
              {health.data
                ? `Database: ${health.data.database} · Environment: ${health.data.environment}`
                : "Database: Unavailable"}
            </p>
          </div>

          <div className="status-cell">
            <div className="card__header">
              <span className="card__eyebrow">MEMBER 3 · SEWER MODULE</span>
              <span
                className={`badge-chip ${
                  snapshot.sewerHealth?.status === "healthy"
                    ? "badge-chip--success"
                    : "badge-chip--muted"
                }`}
              >
                {snapshot.sewerHealth ? snapshot.sewerHealth.status.toUpperCase() : "UNAVAILABLE"}
              </span>
            </div>
            <div className="card__metric">
              {readyCount !== null && configuredCount !== null
                ? `${readyCount} / ${configuredCount} Scenarios`
                : "Unavailable"}
            </div>
            <p className="card__meta">
              {snapshot.sewerHealth
                ? `Simulated SWMM scenarios ready: ${snapshot.sewerHealth.simulated_scenarios_ready.join(", ")}`
                : snapshot.sewerError ?? "Polling /api/v1/sewer/health…"}
            </p>
          </div>

          <div className="status-cell status-cell--dark">
            <div className="card__header">
              <span className="card__eyebrow">HUMAN-IN-THE-LOOP GATE</span>
              <span
                className="badge-chip"
                style={{
                  background: "rgba(255,255,255,0.08)",
                  borderColor: "rgba(255,255,255,0.18)",
                  color: "#ffffff",
                }}
              >
                ENFORCED
              </span>
            </div>
            <div className="card__metric">Review required</div>
            <p className="card__meta">
              Cross-contamination indicators show potential risk only. No
              automated water-network control actions are executed.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Genuine Summary Counts (Never Faked When Zero) */}
      <section className="section-stack" style={{ gap: "0.75rem" }}>
        <div className="ov-section-head">
          <h2 className="ov-section-title">Live backend summary counts</h2>
          <span className="ov-section-note">
            Values come directly from existing GET list endpoints. Evidence,
            Diagnosis, and Workflows do not expose global count endpoints.
          </span>
        </div>

        <div className="status-grid-3">
          <div className="status-cell">
            <div className="card__header">
              <span className="card__eyebrow">MONITORING READINGS</span>
              <span className="wf-card__id">
                {snapshot.readingsTotal !== null ? "[LIVE]" : "[OFFLINE]"}
              </span>
            </div>
            <div className="count-val">
              {snapshot.readingsTotal !== null ? snapshot.readingsTotal : "—"}
            </div>
            <p className="card__meta">Persisted database readings</p>
            <div>
              <code>GET /api/v1/ingestion/readings</code>
            </div>
          </div>

          <div className="status-cell">
            <div className="card__header">
              <span className="card__eyebrow">DETECTED EVENTS</span>
              <span className="wf-card__id">
                {snapshot.eventsTotal !== null ? "[LIVE]" : "[OFFLINE]"}
              </span>
            </div>
            <div className="count-val">
              {snapshot.eventsTotal !== null ? snapshot.eventsTotal : "—"}
            </div>
            <p className="card__meta">Persisted detected events</p>
            <div>
              <code>GET /api/v1/ingestion/events</code>
            </div>
          </div>

          <div className="status-cell">
            <div className="card__header">
              <span className="card__eyebrow">IMPACT ASSESSMENTS</span>
              <span className="wf-card__id">
                {snapshot.impactsTotal !== null ? "[LIVE]" : "[OFFLINE]"}
              </span>
            </div>
            <div className="count-val">
              {snapshot.impactsTotal !== null ? snapshot.impactsTotal : "—"}
            </div>
            <p className="card__meta">
              {snapshot.topImpact
                ? `Top priority: ${snapshot.topImpact.impact_id} (${snapshot.topImpact.severity}, score ${snapshot.topImpact.details.priority_score ?? "—"})`
                : "No persisted impact assessments."}
            </p>
            <div>
              <code>GET /api/v1/assessments/impacts</code>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Domain Integration Readiness + Latest Events Sidebar */}
      <div className="ov-bottom-grid">
        <div className="ov-left-stack">
          <section className="panel">
            <div className="panel__header">
              <div>
                <h2 className="panel__title">Domain Integration Readiness</h2>
                <p className="panel__subtitle">
                  Real-time telemetry panels are enabled only as upstream domain
                  modules deliver verified data. No fabricated sensor readings are
                  displayed.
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
                  <code>/api/v1/sewer/*</code> endpoints and simulated SWMM
                  scenario outputs are live in Sewer Network and Alerts.
                </p>
              </div>

              <div className="domain-card domain-card--ready">
                <div className="domain-card__top">
                  <h3>Water Distribution (Member 1)</h3>
                  <span className="pill pill--ready">Digital Twin Live</span>
                </div>
                <p>
                  WNTR/EPANET hydraulic simulation, 5 fault scenarios, and 7
                  virtual sensors are live in the Municipal Water Twin view.
                  Authoritative GIS coordinates remain unavailable.
                </p>
              </div>

              <div
                className={`domain-card ${
                  snapshot.qualityHealth?.status === "ready"
                    ? "domain-card--ready"
                    : "domain-card--awaiting"
                }`}
              >
                <div className="domain-card__top">
                  <h3>Water Quality (Member 2)</h3>
                  {snapshot.qualityHealth?.status === "ready" ? (
                    <span className="pill pill--ready">Ready</span>
                  ) : isLoading && !snapshot.qualityError ? (
                    <span className="pill pill--warning">Checking...</span>
                  ) : (
                    <span className="pill pill--warning">Unavailable</span>
                  )}
                </div>
                <p>
                  <code>/api/v1/quality/*</code> endpoints and WNTR/EPANET
                  chlorine, water-age, and virtual-sensor outputs are integrated
                  {snapshot.qualityHealth
                    ? ` (${snapshot.qualityHealth.configured_scenarios.length} configured scenarios).`
                    : "."}
                </p>
              </div>
            </div>

            <div className="form-actions" style={{ marginTop: "1rem" }}>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("water-distribution")}
              >
                Water Distribution
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("sewer")}
              >
                Sewer Network
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("evidence")}
              >
                Evidence
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("diagnosis")}
              >
                Diagnosis
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("impact")}
              >
                Impact Assessment
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("human-review")}
              >
                Human Review
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => onSelectSection("alerts")}
              >
                Alerts
              </button>
            </div>
          </section>
        </div>

        <aside className="advisory-panel" aria-label="Latest detected events">
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "1rem",
              }}
            >
              <div className="advisory-panel__eyebrow" style={{ marginBottom: 0 }}>
                LATEST DETECTED EVENTS
              </div>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "0.72rem",
                  color: "#94a3b8",
                }}
              >
                {snapshot.eventsTotal !== null
                  ? `${snapshot.eventsTotal} total`
                  : "Offline"}
              </span>
            </div>

            {snapshot.latestEvents.length === 0 ? (
              <div className="advisory-item">
                <div className="advisory-item__title">
                  No persisted detected events in the database.
                </div>
                <div
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: "0.68rem",
                    color: "#94a3b8",
                    marginTop: "0.35rem",
                  }}
                >
                  Source: GET /api/v1/ingestion/events
                </div>
              </div>
            ) : (
              snapshot.latestEvents.map((evt) => (
                <div key={evt.id} className="advisory-item">
                  <div className="advisory-item__meta">
                    <span>
                      #{evt.id} · {evt.asset_id}
                    </span>
                    <span>{evt.detected_at}</span>
                  </div>
                  <div className="advisory-item__title">{evt.summary}</div>
                  <div
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "0.64rem",
                      letterSpacing: "0.1em",
                      color: "#94a3b8",
                      marginTop: "0.35rem",
                    }}
                  >
                    {evt.severity} · {evt.domain}
                  </div>
                </div>
              ))
            )}
          </div>

          <button
            type="button"
            className="advisory-cta"
            onClick={() => onSelectSection("alerts")}
          >
            <span>Open Alerts</span>
            <ArrowRight className="icon-xs" />
          </button>
        </aside>
      </div>
    </div>
  );
}
