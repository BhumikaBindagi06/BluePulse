import type { SewerRiskResponse } from "../../types/sewer";

interface SewerRiskPanelProps {
  risk: SewerRiskResponse | null;
  isLoading: boolean;
  error: string | null;
}

function getHydraulicStatusPillClass(status: string | undefined): string {
  const normalized = (status ?? "").toUpperCase();
  if (normalized.includes("FLOOD")) return "pill--danger";
  if (normalized.includes("SURCHARGE") || normalized.includes("ANOMALY")) return "pill--warning";
  if (normalized === "NORMAL") return "pill--success";
  return "pill--info";
}

export function SewerRiskPanel({ risk, isLoading, error }: SewerRiskPanelProps) {
  const summaries = risk?.asset_summaries ?? [];
  const maxScore = risk?.network_max_risk_score ?? risk?.max_risk_score;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Overflow &amp; Flooding Risk Summary</h2>
          <p className="card__subtitle">
            Simulated manhole surcharge, flooding duration, and asset risk classification.
          </p>
        </div>
        <div className="inline-badges">
          {risk?.network_highest_status && (
            <span className={`pill ${getHydraulicStatusPillClass(risk.network_highest_status)}`}>
              {risk.network_highest_status}
            </span>
          )}
          {typeof maxScore === "number" && (
            <span className="pill pill--info">
              Max Risk Score: {maxScore.toFixed(2)} / 100
            </span>
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="state-box">Loading overflow risk summary…</div>
      ) : error ? (
        <div className="state-box state-box--error">{error}</div>
      ) : summaries.length === 0 ? (
        <div className="state-box">
          No per-asset risk summary records available for this scenario.
        </div>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Conduit</th>
                <th>Hydraulic State</th>
                <th className="num">Max Risk</th>
                <th className="num">Mean Risk</th>
                <th className="num">Max Depth (m)</th>
                <th className="num">Rim Fill (%)</th>
                <th className="num">Surcharged (min)</th>
                <th className="num">Flooded (min)</th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((asset) => (
                <tr key={asset.asset_id}>
                  <td>
                    <strong>{asset.asset_id}</strong>
                  </td>
                  <td>{asset.connected_downstream_conduit}</td>
                  <td>
                    <span
                      className={`pill ${getHydraulicStatusPillClass(
                        asset.highest_hydraulic_state,
                      )}`}
                    >
                      {asset.highest_hydraulic_state}
                    </span>
                  </td>
                  <td className="num">{asset.max_risk_score.toFixed(2)}</td>
                  <td className="num">{asset.mean_risk_score.toFixed(2)}</td>
                  <td className="num">
                    {asset.max_depth_m_observed.toFixed(4)} /{" "}
                    {asset.manhole_rim_depth_m.toFixed(1)}
                  </td>
                  <td className="num">{asset.max_depth_fill_pct.toFixed(2)}%</td>
                  <td className="num">{asset.surcharged_minutes.toFixed(1)}</td>
                  <td className="num">{asset.flooded_minutes.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
