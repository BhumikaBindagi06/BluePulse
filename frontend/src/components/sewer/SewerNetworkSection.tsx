import { useCallback, useEffect, useMemo, useState } from "react";

import {
  assessCrossContamination,
  assessSpatialProximity,
  fetchSewerAnomalies,
  fetchSewerHealth,
  fetchSewerReadings,
  fetchSewerRisk,
  fetchSewerScenarios,
} from "../../services/sewerApi";
import type {
  CrossContaminationResponse,
  ScenarioInfo,
  SewerAnomaliesResponse,
  SewerHealthResponse,
  SewerReadingsResponse,
  SewerRiskResponse,
  SpatialProximityResponse,
} from "../../types/sewer";
import { SewerAnomaliesPanel } from "./SewerAnomaliesPanel";
import { SewerIntegrationCards } from "./SewerIntegrationCards";
import { SewerNetwork3D } from "./SewerNetwork3D";
import { SewerReadingsTable } from "./SewerReadingsTable";
import { SewerRiskPanel } from "./SewerRiskPanel";
import { SewerScenarioBar } from "./SewerScenarioBar";
import { SEWER_TWIN_NODES } from "./sewerTwinData";

export function SewerNetworkSection() {
  const [selectedPreviewNodeId, setSelectedPreviewNodeId] = useState("MH-104");
  const [show3DPreview, setShow3DPreview] = useState(true);

  const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
  const [sewerHealth, setSewerHealth] = useState<SewerHealthResponse | null>(null);
  const [selectedScenario, setSelectedScenario] = useState<string>("");
  const [initLoading, setInitLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [resolution, setResolution] = useState<"step" | "report">("step");
  const [limit, setLimit] = useState(25);
  const [offset, setOffset] = useState(0);
  const [severityFilter, setSeverityFilter] = useState("");
  const [assetFilter, setAssetFilter] = useState("");

  const [readings, setReadings] = useState<SewerReadingsResponse | null>(null);
  const [readingsLoading, setReadingsLoading] = useState(false);
  const [readingsError, setReadingsError] = useState<string | null>(null);

  const [anomalies, setAnomalies] = useState<SewerAnomaliesResponse | null>(null);
  const [anomaliesLoading, setAnomaliesLoading] = useState(false);
  const [anomaliesError, setAnomaliesError] = useState<string | null>(null);

  const [risk, setRisk] = useState<SewerRiskResponse | null>(null);
  const [riskLoading, setRiskLoading] = useState(false);
  const [riskError, setRiskError] = useState<string | null>(null);

  const [spatial, setSpatial] = useState<SpatialProximityResponse | null>(null);
  const [spatialLoading, setSpatialLoading] = useState(false);
  const [spatialError, setSpatialError] = useState<string | null>(null);

  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [crossContam, setCrossContam] = useState<CrossContaminationResponse | null>(
    null,
  );
  const [crossContamLoading, setCrossContamLoading] = useState(false);
  const [crossContamError, setCrossContamError] = useState<string | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);

  const loadMetadata = useCallback(async (signal?: AbortSignal) => {
    setInitLoading(true);
    setInitError(null);
    try {
      const [scenarioList, healthData] = await Promise.all([
        fetchSewerScenarios(signal),
        fetchSewerHealth(signal),
      ]);
      setScenarios(scenarioList);
      setSewerHealth(healthData);
      setSelectedScenario((prev) => {
        if (prev && scenarioList.some((s) => s.name === prev)) return prev;
        return (
          healthData.simulated_scenarios_ready[0] ??
          scenarioList[0]?.name ??
          ""
        );
      });
    } catch (err) {
      if (signal?.aborted) return;
      setInitError(
        err instanceof Error ? err.message : "Failed to load sewer scenarios.",
      );
    } finally {
      if (!signal?.aborted) setInitLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadMetadata(controller.signal);

    setSpatialLoading(true);
    setSpatialError(null);
    assessSpatialProximity(controller.signal)
      .then((res) => setSpatial(res))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setSpatialError(
            err instanceof Error
              ? err.message
              : "Failed to check spatial proximity status.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSpatialLoading(false);
      });

    return () => controller.abort();
  }, [loadMetadata]);

  useEffect(() => {
    if (!selectedScenario) return;
    const controller = new AbortController();

    setReadingsLoading(true);
    setReadingsError(null);
    fetchSewerReadings(selectedScenario, { limit, offset, resolution }, controller.signal)
      .then((res) => setReadings(res))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setReadings(null);
          setReadingsError(
            err instanceof Error ? err.message : "Failed to fetch sewer readings.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReadingsLoading(false);
      });

    return () => controller.abort();
  }, [selectedScenario, limit, offset, resolution, refreshTick]);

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
            err instanceof Error ? err.message : "Failed to fetch anomaly alerts.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setAnomaliesLoading(false);
      });

    return () => controller.abort();
  }, [selectedScenario, severityFilter, assetFilter, refreshTick]);

  useEffect(() => {
    if (!selectedScenario) return;
    const controller = new AbortController();

    setRiskLoading(true);
    setRiskError(null);
    fetchSewerRisk(selectedScenario, controller.signal)
      .then((res) => setRisk(res))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setRisk(null);
          setRiskError(
            err instanceof Error ? err.message : "Failed to fetch overflow risk.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRiskLoading(false);
      });

    return () => controller.abort();
  }, [selectedScenario, refreshTick]);

  const assetSummaries = useMemo(() => risk?.asset_summaries ?? [], [risk]);

  useEffect(() => {
    if (assetSummaries.length === 0) {
      setSelectedAssetId("");
      setCrossContam(null);
      return;
    }
    setSelectedAssetId((prev) => {
      if (prev && assetSummaries.some((a) => a.asset_id === prev)) return prev;
      const highest = [...assetSummaries].sort(
        (a, b) => b.max_risk_score - a.max_risk_score,
      )[0];
      return highest.asset_id;
    });
  }, [assetSummaries]);

  useEffect(() => {
    const asset = assetSummaries.find((a) => a.asset_id === selectedAssetId);
    const sampleTimestamp =
      readings?.records[0]?.timestamp ?? anomalies?.alerts[0]?.timestamp;

    if (!asset || !sampleTimestamp) {
      setCrossContam(null);
      return;
    }

    const controller = new AbortController();
    setCrossContamLoading(true);
    setCrossContamError(null);

    assessCrossContamination(
      {
        sewer_asset_id: asset.asset_id,
        timestamp: sampleTimestamp,
        sewer_hydraulic_state: asset.highest_hydraulic_state,
        sewer_risk_score: asset.max_risk_score,
      },
      controller.signal,
    )
      .then((res) => setCrossContam(res))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setCrossContam(null);
          setCrossContamError(
            err instanceof Error
              ? err.message
              : "Failed to assess cross-contamination risk.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCrossContamLoading(false);
      });

    return () => controller.abort();
  }, [assetSummaries, selectedAssetId, readings, anomalies]);

  const handleSelectScenario = (name: string) => {
    setSelectedScenario(name);
    setOffset(0);
  };

  return (
    <div className="section-stack">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">MEMBER 3 · SEWER MODULE</div>
          <h1 className="hero-title">
            Sewer network
            <br />
            simulation &amp; risk.
          </h1>
          <p className="hero-subtitle">
            Live Member 3 SWMM scenario outputs (`J1`–`J3`, `O1`, `C1`–`C3`)
            from the FastAPI backend, plus a clearly labeled synthetic 3D
            demonstration preview.
          </p>
        </div>

        <div className="endpoint-badge">GET /api/v1/sewer/*</div>
      </header>

      <section className="panel">
        <div className="panel__header">
          <div>
            <h2 className="panel__title">
              Synthetic 3D Demonstration Preview (Static Topology)
            </h2>
            <p className="panel__subtitle">
              Visual schematic (`MH-101`–`MH-108`, `LS-04`) using static synthetic
              data — not Member 3&apos;s SWMM outputs or physical sensors.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => setShow3DPreview((v) => !v)}
          >
            {show3DPreview ? "Hide 3D Preview" : "Show 3D Preview"}
          </button>
        </div>

        {show3DPreview && (
          <SewerNetwork3D
            nodes={SEWER_TWIN_NODES}
            selectedId={selectedPreviewNodeId}
            onSelectNode={setSelectedPreviewNodeId}
          />
        )}
      </section>

      {initLoading ? (
        <section className="card">
          <div className="state-box">Loading Member 3 sewer scenarios…</div>
        </section>
      ) : initError ? (
        <section className="card">
          <div className="state-box state-box--error">
            <p>{initError}</p>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadMetadata()}
            >
              Retry
            </button>
          </div>
        </section>
      ) : scenarios.length === 0 ? (
        <section className="card">
          <div className="state-box">No sewer scenarios configured in backend.</div>
        </section>
      ) : (
        <>
          <SewerScenarioBar
            scenarios={scenarios}
            readyScenarios={sewerHealth?.simulated_scenarios_ready ?? []}
            selectedScenario={selectedScenario}
            onSelectScenario={handleSelectScenario}
            onRefresh={() => setRefreshTick((t) => t + 1)}
            isLoading={readingsLoading || anomaliesLoading || riskLoading}
          />

          <SewerRiskPanel risk={risk} isLoading={riskLoading} error={riskError} />

          <SewerIntegrationCards
            spatial={spatial}
            spatialLoading={spatialLoading}
            spatialError={spatialError}
            crossContam={crossContam}
            crossContamLoading={crossContamLoading}
            crossContamError={crossContamError}
            assets={assetSummaries}
            selectedAssetId={selectedAssetId}
            onSelectAssetId={setSelectedAssetId}
          />

          <SewerAnomaliesPanel
            anomalies={anomalies}
            severityFilter={severityFilter}
            assetFilter={assetFilter}
            isLoading={anomaliesLoading}
            error={anomaliesError}
            onChangeSeverity={setSeverityFilter}
            onChangeAsset={setAssetFilter}
          />

          <SewerReadingsTable
            readings={readings}
            resolution={resolution}
            limit={limit}
            offset={offset}
            isLoading={readingsLoading}
            error={readingsError}
            onChangeResolution={(res) => {
              setResolution(res);
              setOffset(0);
            }}
            onChangeLimit={(newLimit) => {
              setLimit(newLimit);
              setOffset(0);
            }}
            onChangeOffset={setOffset}
          />
        </>
      )}
    </div>
  );
}
