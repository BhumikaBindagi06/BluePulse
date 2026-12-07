import type { SewerAnomaliesResponse } from "../../types/sewer";

interface SewerAnomaliesPanelProps {
  anomalies: SewerAnomaliesResponse | null;
  severityFilter: string;
  assetFilter: string;
  isLoading: boolean;
  error: string | null;
  onChangeSeverity: (severity: string) => void;
  onChangeAsset: (assetId: string) => void;
}

function getSeverityPillClass(severity: string): string {
  const upper = severity.toUpperCase();
  if (upper === "CRITICAL" || upper === "HIGH") return "pill--danger";
  if (upper === "MEDIUM") return "pill--warning";
  return "pill--info";
}

export function SewerAnomaliesPanel({
  anomalies,
  severityFilter,
  assetFilter,
  isLoading,
  error,
  onChangeSeverity,
  onChangeAsset,
}: SewerAnomaliesPanelProps) {
  const alerts = anomalies?.alerts ?? [];
  const total = anomalies?.total_matching_alerts ?? 0;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Interpretable Anomaly Alerts</h2>
          <p className="card__subtitle">
            Simulated threshold and z-score detections ({total} matching alerts).
          </p>
        </div>

        <div className="table-toolbar">
          <label className="toolbar-item">
            <span>Severity</span>
            <select
              className="select-input select-input--sm"
              value={severityFilter}
              onChange={(e) => onChangeSeverity(e.target.value)}
            >
              <option value="">All</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
          </label>

          <label className="toolbar-item">
            <span>Asset</span>
            <select
              className="select-input select-input--sm"
              value={assetFilter}
              onChange={(e) => onChangeAsset(e.target.value)}
            >
              <option value="">All</option>
              <option value="J1">J1</option>
              <option value="J2">J2</option>
              <option value="J3">J3</option>
              <option value="O1">O1</option>
              <option value="C1">C1</option>
              <option value="C2">C2</option>
              <option value="C3">C3</option>
            </select>
          </label>
        </div>
      </div>

      {isLoading ? (
        <div className="state-box">Loading anomaly alerts…</div>
      ) : error ? (
        <div className="state-box state-box--error">{error}</div>
      ) : alerts.length === 0 ? (
        <div className="state-box">
          No anomaly alerts matched the current scenario and filters.
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Timestamp (Sim)</th>
                  <th>Asset</th>
                  <th>Severity</th>
                  <th>Metric</th>
                  <th className="num">Observed</th>
                  <th className="num">Baseline</th>
                  <th className="num">Threshold</th>
                  <th className="num">Z-Score</th>
                  <th>Suspected Condition</th>
                </tr>
              </thead>
              <tbody>
                {alerts.slice(0, 25).map((alert, idx) => (
                  <tr key={`${alert.timestamp}-${alert.asset_id}-${alert.metric}-${idx}`}>
                    <td>
                      <code>{alert.timestamp}</code>
                    </td>
                    <td>
                      <strong>{alert.asset_id}</strong> ({alert.asset_type})
                    </td>
                    <td>
                      <span className={`pill ${getSeverityPillClass(alert.severity)}`}>
                        {alert.severity}
                      </span>
                    </td>
                    <td>
                      <code>{alert.metric}</code>
                    </td>
                    <td className="num">{alert.observed_value.toFixed(4)}</td>
                    <td className="num">{alert.baseline_value.toFixed(4)}</td>
                    <td className="num">{alert.threshold.toFixed(4)}</td>
                    <td className="num">{alert.z_score.toFixed(2)}</td>
                    <td>{alert.suspected_condition}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {alerts.length > 25 && (
            <p className="card__meta">
              Showing first 25 of {alerts.length} returned alerts ({total} total
              matching).
            </p>
          )}
          {alerts[0]?.disclaimer && (
            <p className="card__meta">
              <strong>Disclaimer:</strong> {alerts[0].disclaimer}
            </p>
          )}
        </>
      )}
    </section>
  );
}
