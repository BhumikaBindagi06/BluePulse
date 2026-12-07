import type {
  AssetRiskSummary,
  CrossContaminationResponse,
  SpatialProximityResponse,
} from "../../types/sewer";

interface SewerIntegrationCardsProps {
  spatial: SpatialProximityResponse | null;
  spatialLoading: boolean;
  spatialError: string | null;
  crossContam: CrossContaminationResponse | null;
  crossContamLoading: boolean;
  crossContamError: string | null;
  assets: AssetRiskSummary[];
  selectedAssetId: string;
  onSelectAssetId: (assetId: string) => void;
}

export function SewerIntegrationCards({
  spatial,
  spatialLoading,
  spatialError,
  crossContam,
  crossContamLoading,
  crossContamError,
  assets,
  selectedAssetId,
  onSelectAssetId,
}: SewerIntegrationCardsProps) {
  return (
    <div className="card-grid card-grid--2">
      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">Spatial Proximity Status</h2>
            <p className="card__subtitle">
              <code>POST /api/v1/sewer/spatial/proximity</code>
            </p>
          </div>
          <span className="pill pill--warning">
            {spatial?.status ?? "Checking"}
          </span>
        </div>

        {spatialLoading ? (
          <div className="state-box">Checking spatial proximity status…</div>
        ) : spatialError ? (
          <div className="state-box state-box--error">{spatialError}</div>
        ) : !spatial ? (
          <div className="state-box">Spatial proximity status unavailable.</div>
        ) : (
          <div className="detail-list">
            <div className="notice-banner" role="note">
              {spatial.message}
            </div>
            {spatial.sewer_inp_coordinate_metadata && (
              <>
                <p className="card__meta">
                  <strong>Sewer Map Units:</strong>{" "}
                  <code>{spatial.sewer_inp_coordinate_metadata.map_units}</code>{" "}
                  (Schematic unprojected:{" "}
                  {String(
                    spatial.sewer_inp_coordinate_metadata.is_schematic_unprojected,
                  )}
                  )
                </p>
                <p className="card__meta">
                  <strong>Sewer Nodes:</strong>{" "}
                  {spatial.sewer_inp_coordinate_metadata.nodes_found.join(", ")}
                </p>
                <p className="card__meta">
                  {spatial.sewer_inp_coordinate_metadata.note}
                </p>
              </>
            )}
            {spatial.required_member1_schema && (
              <p className="card__meta">
                <strong>Required Member 1 Input:</strong>{" "}
                {spatial.required_member1_schema.format} (
                {spatial.required_member1_schema.geometry_types.join(", ")}) with{" "}
                {spatial.required_member1_schema.crs}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">Potential Cross-Contamination Risk</h2>
            <p className="card__subtitle">
              <code>POST /api/v1/sewer/cross-contamination/assess</code>
            </p>
          </div>
          {assets.length > 0 && (
            <label className="toolbar-item">
              <span>Asset</span>
              <select
                className="select-input select-input--sm"
                value={selectedAssetId}
                onChange={(e) => onSelectAssetId(e.target.value)}
              >
                {assets.map((asset) => (
                  <option key={asset.asset_id} value={asset.asset_id}>
                    {asset.asset_id} ({asset.highest_hydraulic_state})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {crossContamLoading ? (
          <div className="state-box">Running cross-contamination assessment…</div>
        ) : crossContamError ? (
          <div className="state-box state-box--error">{crossContamError}</div>
        ) : !crossContam ? (
          <div className="state-box">
            Awaiting valid sewer risk summary inputs for this scenario before assessing
            potential cross-contamination risk.
          </div>
        ) : (
          <div className="detail-list">
            <div className="inline-badges">
              <span className="pill pill--warning">{crossContam.status_label}</span>
              <span className="pill pill--info">
                Uncertainty: {crossContam.uncertainty_level}
              </span>
              <span className="pill pill--info">
                Completeness: {crossContam.input_completeness_pct.toFixed(0)}%
              </span>
            </div>

            <div className="card__metric">
              Potential Risk Score: {crossContam.potential_risk_score.toFixed(2)} / 100
            </div>

            <p className="card__meta">
              <strong>Investigation Priority:</strong>{" "}
              {crossContam.investigation_priority}
            </p>
            <p className="card__meta">
              <strong>Available Inputs:</strong>{" "}
              {crossContam.available_inputs.join(", ")}
            </p>
            <p className="card__meta">
              <strong>Missing Upstream Inputs:</strong>{" "}
              {crossContam.missing_inputs.join(" · ")}
            </p>
            <div className="notice-banner" role="note">
              {crossContam.disclaimer}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
