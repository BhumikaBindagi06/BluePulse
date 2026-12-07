import { useEffect, useState } from "react";

import {
  fetchSewerAnomalies,
  fetchSewerHealth,
  fetchSewerScenarios,
} from "../../services/sewerApi";
import type { ScenarioInfo, SewerAnomaliesResponse } from "../../types/sewer";
import { SewerAnomaliesPanel } from "../sewer/SewerAnomaliesPanel";
import { DetectedEventsPanel } from "./DetectedEventsPanel";

export function AlertsSection() {
  const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
  const [selectedScenario, setSelectedScenario] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [assetFilter, setAssetFilter] = useState("");

  const [anomalies, setAnomalies] = useState<SewerAnomaliesResponse | null>(null);
  const [anomaliesLoading, setAnomaliesLoading] = useState(false);
  const [anomaliesError, setAnomaliesError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetchSewerScenarios(controller.signal),
      fetchSewerHealth(controller.signal),
    ])
      .then(([scenarioList, health]) => {
        setScenarios(scenarioList);
        setSelectedScenario(
          health.simulated_scenarios_ready[0] ?? scenarioList[0]?.name ?? "",
        );
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAnomaliesError(
            err instanceof Error ? err.message : "Failed to load sewer scenarios.",
          );
        }
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedScenario) return;
    const controller = new AbortController();
    setAnomaliesLoading(true);
    setAnomaliesError(null);

    fetchSewerAnomalies(
      selectedScenario,
      {
        severity: severityFilter || undefined,
        asset_id: assetFilter || undefined,
        limit: 200,
      },
      controller.signal,
    )
      .then((res) => setAnomalies(res))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAnomalies(null);
          setAnomaliesError(
            err instanceof Error ? err.message : "Failed to fetch sewer alerts.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAnomaliesLoading(false);
        }
      });

    return () => controller.abort();
  }, [selectedScenario, severityFilter, assetFilter]);

  return (
    <div className="section-stack">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">ALERTS &amp; EVENTS</div>
          <h1 className="hero-title">
            Persisted events &amp;
            <br />
            simulated sewer alerts.
          </h1>
          <p className="hero-subtitle">
            Database-persisted detected events separated from Member 3&apos;s
            precomputed SWMM anomaly alerts. Potential risks never confirm
            contamination.
          </p>
        </div>

        <div className="endpoint-badge">GET /api/v1/ingestion/events</div>
      </header>

      <div className="notice-banner" role="note">
        <strong>Alerts Data Scope:</strong> The backend does not expose a single
        unified alerts endpoint. This view displays two real sources separately:{" "}
        <strong>(1) Persisted Detected Events</strong> from{" "}
        <code>GET /api/v1/ingestion/events</code>, and{" "}
        <strong>(2) Simulated Sewer Anomaly Alerts</strong> from Member 3&apos;s{" "}
        <code>GET /api/v1/sewer/anomalies/&#123;scenario&#125;</code> (precomputed SWMM
        model outputs, not live physical sensors). Potential risk alerts never confirm
        actual contamination.
      </div>

      <DetectedEventsPanel />

      <section className="card">
        <div className="simulation-banner" role="note">
          <span className="pill pill--info">Simulated SWMM Model Alerts</span>
          <span>
            Member 3 sewer anomaly alerts below are generated from hydraulic
            simulations, not live physical sewer sensors.
          </span>
        </div>

        <div className="scenario-controls">
          <div className="scenario-controls__field">
            <label htmlFor="alerts-sewer-scenario" className="field-label">
              Sewer Simulation Scenario
            </label>
            <select
              id="alerts-sewer-scenario"
              className="select-input"
              value={selectedScenario}
              onChange={(e) => setSelectedScenario(e.target.value)}
              disabled={scenarios.length === 0}
            >
              {scenarios.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.title} ({s.name})
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <SewerAnomaliesPanel
        anomalies={anomalies}
        severityFilter={severityFilter}
        assetFilter={assetFilter}
        isLoading={anomaliesLoading}
        error={anomaliesError}
        onChangeSeverity={setSeverityFilter}
        onChangeAsset={setAssetFilter}
      />
    </div>
  );
}
