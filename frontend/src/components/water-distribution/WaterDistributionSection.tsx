import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";

const CityTwinScene = lazy(() =>
  import("./CityTwinScene").then((module) => ({ default: module.CityTwinScene })),
);
import type { CityZoneDefinition } from "./cityLayoutConfig";
import { cityZonesForNetwork } from "./cityLayoutConfig";
import { WaterInspectorPanel } from "./WaterInspectorPanel";
import { WaterPlaybackControls } from "./WaterPlaybackControls";
import {
  getBundledScenarioOptions,
  getBundledTwinDataset,
  getWaterNetworkConfig,
  getWaterSensorDefinitions,
} from "../../services/waterTwinData";
import { fetchBackendTwinDataset } from "../../services/waterTwinApi";
import { fetchWaterSimulationDataset } from "../../services/waterTwinSimulationApi";
import type {
  WaterAssetType,
  WaterRecord,
  WaterScenario,
  WaterTwinDataset,
} from "../../types/waterTwin";
import { formatTimestamp, formatValue, metricValue, sensorHealth } from "./waterTwinFormat";

type DataSource = "bundled" | "backend" | "simulation";
type LoadStatus =
  | "loading"
  | "refreshing"
  | "success"
  | "refresh-failed"
  | "refresh-disconnected"
  | "error"
  | "no-data"
  | "disconnected";

interface DatasetSnapshot {
  dataset: WaterTwinDataset;
  updatedAt: string;
}

interface DatasetLoadState {
  key: string;
  status: LoadStatus;
  snapshot: DatasetSnapshot | null;
  error: string | null;
}

const network = getWaterNetworkConfig();
const sensorDefinitions = getWaterSensorDefinitions();
const scenarioOptions = getBundledScenarioOptions();

export function WaterDistributionSection() {
  const [scenarioId, setScenarioId] = useState("baseline");
  const [source, setSource] = useState<DataSource>("bundled");
  const [retryCount, setRetryCount] = useState(0);
  const [loadState, setLoadState] = useState<DatasetLoadState>({
    key: "bundled:baseline",
    status: "loading",
    snapshot: null,
    error: null,
  });
  const datasetCache = useRef(new Map<string, DatasetSnapshot>());
  const [frameIndex, setFrameIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [activeZoneId, setActiveZoneId] = useState<CityZoneDefinition["id"] | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<{
    type: WaterAssetType;
    id: string;
  } | null>(null);
  const [selectedSensorId, setSelectedSensorId] = useState<string | null>(null);
  const requestKey = `${source}:${scenarioId}`;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const cached = datasetCache.current.get(requestKey) ?? null;
    setLoadState({
      key: requestKey,
      status: cached ? "refreshing" : "loading",
      snapshot: cached,
      error: null,
    });
    setFrameIndex(0);
    setIsPlaying(false);
    setSelectedAsset(null);
    setSelectedSensorId(null);

    const loadDataset =
      source === "bundled"
        ? Promise.resolve().then(() => getBundledTwinDataset(scenarioId))
        : source === "simulation"
          ? fetchWaterSimulationDataset(scenarioId, controller.signal)
          : fetchBackendTwinDataset(scenarioId, controller.signal);

    loadDataset
      .then((result) => {
        if (!active) return;
        if (
          result.source !== (source === "simulation" ? "simulation" : source) ||
          result.scenario.scenario_id !== scenarioId ||
          result.simulation.metadata.scenario_id !== scenarioId
        ) {
          throw new Error("Loaded simulation data does not match the selected source and scenario.");
        }
        if (result.simulation.records.length === 0) {
          throw new Error("No simulation readings are available for this selection.");
        }
        const snapshot = { dataset: result, updatedAt: new Date().toISOString() };
        datasetCache.current.set(requestKey, snapshot);
        setLoadState({
          key: requestKey,
          status: "success",
          snapshot,
          error: null,
        });
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        const message = errorMessage(cause);
        setLoadState({
          key: requestKey,
          status: cached
            ? source === "backend" && isDisconnectedError(cause)
              ? "refresh-disconnected"
              : "refresh-failed"
            : isNoDataError(message)
              ? "no-data"
              : source === "backend" && isDisconnectedError(cause)
                ? "disconnected"
                : "error",
          snapshot: cached,
          error: message,
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [requestKey, retryCount, scenarioId, source]);

  const currentLoadState: DatasetLoadState =
    loadState.key === requestKey
      ? loadState
      : {
          key: requestKey,
          status: datasetCache.current.has(requestKey) ? "refreshing" : "loading",
          snapshot: datasetCache.current.get(requestKey) ?? null,
          error: null,
        };
  const dataset = currentLoadState.snapshot?.dataset ?? null;
  const loading =
    currentLoadState.status === "loading" ||
    currentLoadState.status === "refreshing";
  const stale =
    currentLoadState.status === "refreshing" ||
    currentLoadState.status === "refresh-failed" ||
    currentLoadState.status === "refresh-disconnected";
  const error = currentLoadState.error;

  const frames = useMemo(() => {
    if (!dataset) return [];
    return Array.from(
      new Set(dataset.simulation.records.map((record) => record.timestamp)),
    ).sort((left, right) => Date.parse(left) - Date.parse(right));
  }, [dataset]);
  const currentTimestamp = frames[frameIndex];
  const currentElapsed = currentTimestamp
    ? (dataset?.simulation.records.find(
        (record) => record.timestamp === currentTimestamp,
      )?.elapsed_seconds ?? null)
    : null;
  const currentRecords = useMemo(
    () =>
      dataset && currentTimestamp
        ? dataset.simulation.records.filter(
            (record) => record.timestamp === currentTimestamp,
          )
        : [],
    [dataset, currentTimestamp],
  );
  const currentSensors = useMemo(
    () =>
      dataset && currentElapsed !== null
        ? getLatestSensorObservations(dataset, currentElapsed)
        : [],
    [dataset, currentElapsed],
  );
  const currentComparisons = useMemo(
    () =>
      dataset && currentElapsed !== null
        ? dataset.comparisons.filter(
            (comparison) => comparison.elapsed_seconds === currentElapsed,
          )
        : [],
    [dataset, currentElapsed],
  );
  const selectedSensor =
    currentSensors.find((sensor) => sensor.sensor_id === selectedSensorId) ?? null;
  const selectedSensorHistory =
    dataset?.sensors.filter((sensor) => sensor.sensor_id === selectedSensorId) ?? [];
  const selectedAssetRecord = selectedAsset
    ? currentRecords.find((record) => record.asset_id === selectedAsset.id)
    : undefined;
  const networkMatches =
    dataset?.simulation.metadata.network_id === network.network_id &&
    dataset.simulation.metadata.model_version === network.model_version;
  const availableZones = useMemo(
    () => cityZonesForNetwork(network, sensorDefinitions),
    [],
  );
  const activeZone = useMemo(
    () => availableZones.find((zone) => zone.id === activeZoneId) ?? null,
    [availableZones, activeZoneId],
  );

  const faultWindow = useMemo(() => {
    const start = dataset?.scenario.start_time_seconds;
    const end = dataset?.scenario.end_time_seconds;
    if (typeof start === "number" && typeof end === "number" && end > start) {
      return { start, end };
    }
    return null;
  }, [dataset?.scenario.end_time_seconds, dataset?.scenario.start_time_seconds]);

  const faultStartFrameIndex = useMemo(() => {
    if (!dataset || !faultWindow) return null;
    const matchIndex = frames.findIndex((ts) => {
      const rec = dataset.simulation.records.find((row) => row.timestamp === ts);
      return rec !== undefined && rec.elapsed_seconds >= faultWindow.start;
    });
    return matchIndex >= 0 ? matchIndex : null;
  }, [dataset, faultWindow, frames]);

  const faultWindowLabel = useMemo(() => {
    if (!faultWindow || currentElapsed === null) return null;
    const isActive = currentElapsed >= faultWindow.start && currentElapsed < faultWindow.end;
    const startHr = Math.floor(faultWindow.start / 3600);
    const endHr = Math.floor(faultWindow.end / 3600);
    return isActive
      ? `Fault active (${startHr}:00–${endHr}:00)`
      : `Fault window ${startHr}:00–${endHr}:00`;
  }, [currentElapsed, faultWindow]);

  useEffect(() => {
    if (!isPlaying || frames.length < 2) return undefined;
    const timer = window.setTimeout(() => {
      if (frameIndex >= frames.length - 1) {
        setIsPlaying(false);
        return;
      }
      setFrameIndex(frameIndex + 1);
    }, 1000 / speed);
    return () => window.clearTimeout(timer);
  }, [isPlaying, frameIndex, frames.length, speed]);

  function selectZone(zoneId: CityZoneDefinition["id"] | null) {
    setActiveZoneId(zoneId);
    setSelectedAsset(null);
    setSelectedSensorId(null);
  }

  function selectAsset(type: WaterAssetType, id: string) {
    setSelectedSensorId(null);
    setSelectedAsset({ type, id });
  }

  function selectSensor(sensorId: string) {
    setSelectedAsset(null);
    setSelectedSensorId(sensorId);
  }

  function changeScenario(scenario: string) {
    setIsPlaying(false);
    setFrameIndex(0);
    setActiveZoneId(null);
    setSelectedAsset(null);
    setSelectedSensorId(null);
    setScenarioId(scenario);
  }

  function changeSource(nextSource: DataSource) {
    setIsPlaying(false);
    setFrameIndex(0);
    setActiveZoneId(null);
    setSelectedAsset(null);
    setSelectedSensorId(null);
    setSource(nextSource);
  }

  function retryLoad() {
    setRetryCount((count) => count + 1);
  }

  function resetPlayback() {
    setIsPlaying(false);
    setFrameIndex(0);
  }

  return (
    <div className="water-twin">
      <div className="water-twin__heading">
        <div>
          <div className="card__eyebrow">Member 1 · Municipal water digital twin</div>
          <h1 className="water-twin__title">City distribution digital twin</h1>
          <p className="water-twin__description">
            Explore districts, hydraulic mains, virtual sensors, and timestamped WNTR/EPANET fault simulations.
          </p>
        </div>
        <div className="water-twin__selection">
          <label className="water-twin__field">
            <span>Simulation data</span>
            <select
              aria-label="Simulation data source"
              value={source}
              onChange={(event) => changeSource(event.currentTarget.value as DataSource)}
            >
              <option value="bundled">Bundled simulation outputs</option>
              <option value="simulation">Run WNTR simulation</option>
              <option value="backend">Ingested backend records</option>
            </select>
          </label>
          <label className="water-twin__field">
            <span>Scenario</span>
            <select
              aria-label="Hydraulic scenario"
              value={scenarioId}
              onChange={(event) => changeScenario(event.currentTarget.value)}
            >
              {scenarioOptions.map((scenario) => (
                <option key={scenario.scenario_id} value={scenario.scenario_id}>
                  {scenario.label}
                </option>
              ))}
            </select>
          </label>
          <button
            className="water-twin__action water-twin__refresh"
            type="button"
            onClick={retryLoad}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh data"}
          </button>
        </div>
      </div>

      <div className="water-twin__status-row">
        <span className={`pill ${source === "backend" ? backendStatusClass(currentLoadState.status) : "pill--info"}`}>
          {source === "backend"
            ? backendStatusLabel(currentLoadState.status)
            : source === "simulation"
              ? currentLoadState.status === "success"
                ? "WNTR simulation complete"
                : currentLoadState.status === "error"
                  ? "WNTR simulation unavailable"
                  : "WNTR simulation service"
              : "Backend status not checked"}
        </span>
        <span className={`pill ${source === "bundled" ? "pill--info" : "pill--success"}`}>
          {source === "bundled"
            ? "Bundled WNTR results"
            : source === "simulation"
              ? "Live WNTR simulation"
              : "Backend ingestion"}
        </span>
        <span className="water-twin__status-text">
          Data source: {source === "bundled"
            ? "bundled simulation outputs"
            : source === "simulation"
              ? "WNTR/EPANET runtime"
              : "persisted backend readings"}
        </span>
        {dataset && (
          <>
            <span className={`pill ${dataset.scenario.scenario_id === "baseline" ? "pill--success" : "pill--warning"}`}>
              Scenario: {dataset.scenario.label}
              {dataset.scenario.fault_type ? ` · ${dataset.scenario.fault_type}` : ""}
            </span>
            <span className="water-twin__status-text">
                {dataset.simulation.metadata.network_id} · model {dataset.simulation.metadata.model_version}
            </span>
            <span className="water-twin__status-text">
              {dataset.simulation.metadata.time_resolution_seconds.reporting}s reporting interval
            </span>
            <span className="water-twin__status-text">
              Last successful update:{" "}
              <time dateTime={currentLoadState.snapshot?.updatedAt}>
                {formatUpdatedAt(currentLoadState.snapshot?.updatedAt)}
              </time>
            </span>
            {dataset.source === "bundled" && (
              <span className="pill pill--warning">
                {network.data_classification === "synthetic_example"
                  ? "Synthetic example data"
                  : "Field-calibrated data"}
              </span>
            )}
          </>
        )}
      </div>

      {network.data_classification === "synthetic_example" && (
        <div className="notice-banner water-twin__notice">
          Synthetic hydraulic simulation data—not live municipal telemetry or calibrated field data.
          The city districts and network view are schematic (not GIS) and do not represent real-world coordinates or official DMA boundaries.
        </div>
      )}
      {dataset && dataset.simulation.metadata.network_id !== network.network_id && (
        <div className="notice-banner water-twin__notice">
          Selected readings belong to network {dataset.simulation.metadata.network_id}, but the
          available topology is {network.network_id}. The map is withheld to avoid mismatching
          simulation assets with network components.
        </div>
      )}
      {error && (
        <div className="notice-banner water-twin__error" role="alert">
          <strong>
            {dataset
              ? currentLoadState.status === "refresh-disconnected"
                ? "Backend disconnected; showing stale data."
                : "Refresh failed; showing stale data."
              : currentLoadState.status === "disconnected"
                ? "Backend disconnected."
                : currentLoadState.status === "no-data"
                  ? "No simulation data available."
                  : "Simulation data unavailable."}
          </strong>{" "}
          {error}
          {dataset && currentLoadState.snapshot && (
            <span>
              {" "}These readings may not reflect the latest{" "}
              {dataset.source === "backend" ? "backend" : "bundled"} data. Last successful update:{" "}
              {formatUpdatedAt(currentLoadState.snapshot.updatedAt)}.
            </span>
          )}
          {source === "backend" && (
            <span>
              {" "}This source reads persisted ingestion records; choose Run WNTR simulation for
              runtime solver output.
            </span>
          )}
          <button
            className="water-twin__action water-twin__retry"
            type="button"
            onClick={retryLoad}
            disabled={loading}
          >
            Retry loading simulation data
          </button>
        </div>
      )}
      {currentLoadState.status === "refreshing" && (
        <div className="placeholder-box water-twin__refreshing" role="status">
          Refreshing selected data. Showing the last successful snapshot for this same scenario
          while the request completes.
        </div>
      )}
      {currentLoadState.status === "loading" && (
        <div className="placeholder-box" role="status">
          {source === "backend" && scenarioId !== "baseline"
            ? "Loading selected backend readings and baseline comparison..."
            : "Loading selected simulation data..."}
        </div>
      )}
      {stale && dataset && (
        <div className="water-twin__stale" role="status">
          <strong>Stale {dataset.source} data</strong>
          {" "}for {dataset.scenario.label}; this is the last successful snapshot, not a current
          reading.
        </div>
      )}

      {dataset && (
        <>
          <HydraulicSummary records={currentRecords} sensors={currentSensors} />

          {networkMatches && currentTimestamp ? (
            <div className="water-twin__workspace water-twin__workspace--stage">
              <Suspense
                fallback={
                  <div className="twin-map twin-map--3d twin-map--3d-loading" role="status">
                    Loading 3D city...
                  </div>
                }
              >
                <CityTwinScene
                  network={network}
                  records={currentRecords}
                  sensors={currentSensors}
                  sensorDefinitions={sensorDefinitions}
                  comparisons={currentComparisons}
                  scenario={dataset.scenario}
                  activeZoneId={activeZoneId}
                  selectedAssetId={selectedAsset?.id ?? null}
                  selectedSensorId={selectedSensorId}
                  onSelectZone={selectZone}
                  onSelectAsset={selectAsset}
                  onSelectSensor={selectSensor}
                />
              </Suspense>
              <WaterInspectorPanel
                asset={selectedAsset}
                assetRecord={selectedAssetRecord}
                network={network}
                sensor={selectedSensor}
                sensorId={selectedSensorId}
                sensorHistory={selectedSensorHistory}
                sensorDefinitions={sensorDefinitions}
                timestamp={currentTimestamp}
                activeZone={activeZone}
                zones={availableZones}
                currentRecords={currentRecords}
                currentSensors={currentSensors}
                currentComparisons={currentComparisons}
                currentElapsed={currentElapsed}
                faultWindow={faultWindow}
                onSelectZone={selectZone}
                onSelectAsset={selectAsset}
                onSelectSensor={selectSensor}
                onClearSelection={() => {
                  setSelectedAsset(null);
                  setSelectedSensorId(null);
                }}
              />
            </div>
          ) : !networkMatches ? (
            <div className="placeholder-box">
              <p className="placeholder-box__lead">
                No compatible topology is available for this simulation, so the hydraulic map and
                asset inspector are unavailable.
              </p>
            </div>
          ) : null}

          <WaterPlaybackControls
            timestamps={frames}
            frameIndex={frameIndex}
            isPlaying={isPlaying}
            speed={speed}
            faultStartFrameIndex={faultStartFrameIndex}
            faultWindowLabel={faultWindowLabel}
            onFrameChange={(index) => {
              setIsPlaying(false);
              setFrameIndex(index);
            }}
            onPlay={() => {
              setFrameIndex(0);
              setIsPlaying(frames.length > 1);
            }}
            onPause={() => setIsPlaying(false)}
            onResume={() => setIsPlaying(true)}
            onReset={resetPlayback}
            onSpeedChange={setSpeed}
          />

          <div className="water-twin__lower-grid">
            <ScenarioImpactPanel
              scenario={dataset.scenario}
              comparisons={dataset.comparisons}
              comparisonError={dataset.comparison_error}
              events={dataset.events}
              source={dataset.source}
              timestamp={currentTimestamp}
            />
            <SensorMonitoringPanel
              sensors={currentSensors}
              selectedSensorId={selectedSensorId}
              onSelectSensor={selectSensor}
            />
          </div>
          {dataset.simulation.warnings && dataset.simulation.warnings.length > 0 && (
            <section className="card twin-warning-panel">
              <div className="card__eyebrow">Simulation warnings from WNTR results</div>
              <ul>
                {dataset.simulation.warnings.map((warning, index) => (
                  <li key={`${warning.code}-${warning.asset_id}-${index}`}>
                    <strong>{warning.code}</strong> · {warning.message}
                    {warning.asset_id ? ` (${warning.asset_id})` : ""}
                    {warning.scope === "run"
                      ? " · run-level; occurrence time unavailable"
                      : warning.timestamp
                        ? ` · ${formatTimestamp(warning.timestamp)}`
                        : ""}
                    {warning.occurrences > 1 ? ` · ${warning.occurrences} occurrences` : ""}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="water-twin__provenance">
            Simulation {dataset.simulation.metadata.simulation_id} ·{" "}
            {formatTimestamp(dataset.simulation.metadata.simulation_start)} to{" "}
            {formatTimestamp(dataset.simulation.metadata.simulation_end)} · reporting step{" "}
            {dataset.simulation.metadata.time_resolution_seconds.reporting} seconds
            {dataset.source === "backend" ? " · loaded from persisted water-distribution readings" : ""}
          </p>
        </>
      )}
    </div>
  );
}

function HydraulicSummary({
  records,
  sensors,
}: {
  records: WaterRecord[];
  sensors: WaterTwinDataset["sensors"];
}) {
  const junctions = records.filter((record) => record.asset_type === "junction");
  const pressures = junctions
    .map((record) => numberValue(metricValue(record.metrics, "pressure")))
    .filter((value): value is number => value !== null);
  const flows = records
    .filter((record) => record.asset_type === "pipe")
    .map((record) => numberValue(metricValue(record.metrics, "flow_rate")))
    .filter((value): value is number => value !== null);
  const peakPipeFlow = flows.length ? Math.max(...flows.map(Math.abs)) : null;
  const demands = junctions
    .map((record) => numberValue(metricValue(record.metrics, "demand")))
    .filter((value): value is number => value !== null);
  const tank = records.find((record) => record.asset_type === "tank");
  const tankLevel = tank ? metricValue(tank.metrics, "water_level") : null;
  const unhealthySensors = sensors.filter((sensor) => sensorHealth(sensor) !== "healthy").length;
  return (
    <div className="twin-telemetry-strip" aria-label="Hydraulic frame telemetry summary">
      <MetricCell
        label="Junction pressure range"
        value={
          pressures.length
            ? `${formatValue(Math.min(...pressures), "m")} - ${formatValue(Math.max(...pressures), "m")}`
            : "Unavailable"
        }
        detail={`${pressures.length} junction values in current frame`}
      />
      <MetricCell
        label="Peak pipe flow"
        value={formatValue(peakPipeFlow, "m^3/s")}
        detail={`Highest |flow| among ${flows.length} pipes at selected timestamp`}
      />
      <MetricCell
        label="Junction demand total"
        value={
          demands.length
            ? formatValue(demands.reduce((total, demand) => total + demand, 0), "m^3/s")
            : "Unavailable"
        }
        detail={`${demands.length} available junction demand values`}
      />
      <MetricCell
        label="Tank water level"
        value={formatValue(tankLevel, tank?.metrics.water_level?.unit)}
        detail={tank?.asset_id ?? "No tank result at current timestamp"}
      />
      <MetricCell
        label="Sensors needing attention"
        value={`${unhealthySensors} / ${sensors.length}`}
        detail="Current sensor observations"
        tone={unhealthySensors ? "warning" : "normal"}
      />
    </div>
  );
}

function MetricCell({
  label,
  value,
  detail,
  tone = "normal",
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "normal" | "warning";
}) {
  return (
    <article className={`twin-telemetry-cell twin-telemetry-cell--${tone}`}>
      <div className="twin-metric-card__label">{label}</div>
      <div className="twin-metric-card__value">{value}</div>
      <div className="twin-metric-card__detail">{detail}</div>
    </article>
  );
}

function ScenarioImpactPanel({
  scenario,
  comparisons,
  comparisonError,
  events,
  source,
  timestamp,
}: {
  scenario: WaterScenario;
  comparisons: WaterTwinDataset["comparisons"];
  comparisonError: string | null;
  events: WaterTwinDataset["events"];
  source: DataSource;
  timestamp: string | undefined;
}) {
  const elapsedAtFrame = comparisons.find((row) => row.timestamp === timestamp)?.elapsed_seconds;
  const frameComparisons =
    elapsedAtFrame === undefined
      ? []
      : comparisons.filter((row) => row.elapsed_seconds === elapsedAtFrame);
  const affected = frameComparisons
    .filter((row) => row.affected)
    .sort((left, right) => {
      const leftMagnitude = left.delta === null ? Number.NEGATIVE_INFINITY : Math.abs(left.delta);
      const rightMagnitude = right.delta === null ? Number.NEGATIVE_INFINITY : Math.abs(right.delta);
      return rightMagnitude - leftMagnitude || left.asset_id.localeCompare(right.asset_id);
    });
  const changed = [
    ...affected.filter((row) => row.delta !== null).slice(0, 6),
    ...affected.filter((row) => row.delta === null),
  ];
  const scenarioEventList = events.filter(
    (event) => event.asset_id === scenario.target_asset_id || !scenario.target_asset_id,
  );
  return (
    <section className="card twin-scenario-panel">
      <div className="card__header">
        <div>
          <div className="card__eyebrow">Fault scenario</div>
          <h2 className="card__title">{scenario.label}</h2>
        </div>
        {scenario.fault_type && <span className="pill pill--warning">{scenario.fault_type}</span>}
      </div>
      <p className="card__meta">
        {scenario.description || "No scenario description supplied."}
      </p>
      {scenario.target_asset_id && (
        <div className="twin-scenario-panel__target">
          Target asset <strong>{scenario.target_asset_id}</strong>
        </div>
      )}
      {scenario.scenario_id !== "baseline" ? (
        comparisonError ? (
          <div className="notice-banner water-twin__error" role="alert">
            <strong>Backend comparison unavailable.</strong> {comparisonError}
          </div>
        ) : changed.length > 0 ? (
          <div className="twin-table-wrap">
            <table className="twin-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Metric</th>
                  <th>Baseline</th>
                  <th>Fault</th>
                  <th>Absolute change</th>
                  <th>% change</th>
                  <th>Comparison status</th>
                </tr>
              </thead>
              <tbody>
                {changed.map((row) => (
                  <tr key={`${row.timestamp}-${row.asset_type}-${row.asset_id}-${row.metric}`}>
                    <td>{row.asset_id}</td>
                    <td>{row.metric}</td>
                    <td>{formatComparisonValue(row.baseline_value, row.baseline_unit ?? row.unit)}</td>
                    <td>{formatComparisonValue(row.scenario_value, row.scenario_unit ?? row.unit)}</td>
                    <td className={row.delta !== null && row.delta < 0 ? "twin-delta--negative" : ""}>
                      {row.delta === null ? "—" : formatValue(row.delta, row.unit, 9)}
                    </td>
                    <td>
                      {comparisonPercentage(row) !== null
                        ? formatValue(comparisonPercentage(row), "%", 3)
                        : row.delta !== null && numberValue(row.baseline_value) === 0
                          ? "Undefined (zero baseline)"
                          : "—"}
                    </td>
                    <td>{comparisonStatusLabel(row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="twin-panel__note">
              {source === "simulation"
                ? "Calculated by WNTR from the selected hydraulic scenario."
                : source === "backend"
                ? "Persisted baseline and fault readings from the ingestion API."
                : "Bundled WNTR baseline and fault simulation outputs."}{" "}
              Showing the six largest numeric changes and all unmatched or non-numeric changed readings.
              Absolute change = fault − baseline; percentage = change ÷ baseline × 100 and is undefined for a zero baseline.
            </p>
          </div>
        ) : (
          <div className="twin-empty">
            {source === "simulation"
              ? "No affected comparison rows for this WNTR simulation timestamp."
              : source === "backend"
              ? "No changed or unmatched backend readings for this timestamp."
              : "No affected bundled comparison rows for this timestamp."}
          </div>
        )
      ) : scenario.scenario_id === "baseline" ? (
        <div className="twin-empty">Select a fault scenario to view its baseline comparison.</div>
      ) : null}
      {source === "backend" && scenario.scenario_id !== "baseline" && !comparisonError && (
        <div className="card__meta">Comparison source: persisted backend hydraulic readings.</div>
      )}
      {scenarioEventList.length > 0 && (
        <div className="twin-scenario-panel__events">
          <strong>Ingested related events</strong>
          {scenarioEventList.slice(0, 3).map((event, index) => (
            <div key={`${event.event_type}-${event.asset_id}-${index}`}>
              {event.event_type} · {event.asset_id} · {event.severity}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function formatComparisonValue(value: number | string | null, unit: string | null): string {
  return formatValue(value, unit || undefined, 6);
}

function comparisonPercentage(
  row: WaterTwinDataset["comparisons"][number],
): number | null {
  if (row.percentage_change !== undefined) return row.percentage_change;
  const baseline = numberValue(row.baseline_value);
  if (baseline === null || baseline === 0 || row.delta === null) return null;
  return (row.delta / baseline) * 100;
}

function comparisonStatusLabel(
  row: WaterTwinDataset["comparisons"][number],
): string {
  if (
    row.comparison_status === "quality_not_valid" &&
    (row.baseline_quality_status || row.scenario_quality_status)
  ) {
    return `quality not valid (${row.baseline_quality_status ?? "unknown"} / ${row.scenario_quality_status ?? "unknown"})`;
  }
  if (row.comparison_status) {
    return row.comparison_status.replace(/_/g, " ");
  }
  if (row.delta !== null) return "comparable";
  if (row.status_changed) return "categorical change";
  return row.change_type;
}

function SensorMonitoringPanel({
  sensors,
  selectedSensorId,
  onSelectSensor,
}: {
  sensors: WaterTwinDataset["sensors"];
  selectedSensorId: string | null;
  onSelectSensor: (sensorId: string) => void;
}) {
  const counts = sensors.reduce<Record<string, number>>((result, sensor) => {
    const health = sensorHealth(sensor);
    result[health] = (result[health] ?? 0) + 1;
    return result;
  }, {});
  return (
    <section className="card twin-sensor-panel">
      <div className="card__header">
        <div>
          <div className="card__eyebrow">Virtual sensors</div>
          <h2 className="card__title">Sensor health at current frame</h2>
        </div>
        <span className="pill pill--info">{sensors.length} sensors</span>
      </div>
      {sensors.length === 0 ? (
        <div className="twin-empty">No sensor observations at this simulation timestamp.</div>
      ) : (
        <>
          <div className="twin-sensor-panel__counts">
            {(["healthy", "noisy", "drifting", "missing", "failed"] as const).map((health) => (
              <span key={health} className={`sensor-state sensor-state--${health}`}>
                {health} {counts[health] ?? 0}
              </span>
            ))}
          </div>
          <div className="twin-sensor-panel__list">
            {sensors.map((sensor) => (
              <button
                type="button"
                className={`twin-sensor-row twin-sensor-row--interactive ${
                  selectedSensorId === sensor.sensor_id ? "twin-sensor-row--selected" : ""
                }`}
                key={sensor.sensor_id}
                onClick={() => onSelectSensor(sensor.sensor_id)}
              >
                <span className={`sensor-health-dot sensor-health-dot--${sensorHealth(sensor)}`} />
                <strong>{sensor.sensor_id}</strong>
                <span>{sensor.asset_id}</span>
                <span className={`sensor-state sensor-state--${sensorHealth(sensor)}`}>
                  {sensorHealth(sensor)}
                </span>
                <span>{formatValue(sensor.observed_value, sensor.measurement_unit)}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function getLatestSensorObservations(
  dataset: WaterTwinDataset,
  elapsedSeconds: number,
): WaterTwinDataset["sensors"] {
  const latest = new Map<string, WaterTwinDataset["sensors"][number]>();
  for (const observation of dataset.sensors) {
    if (observation.elapsed_seconds > elapsedSeconds) continue;
    const previous = latest.get(observation.sensor_id);
    if (!previous || observation.elapsed_seconds > previous.elapsed_seconds) {
      latest.set(observation.sensor_id, observation);
    }
  }
  return [...latest.values()].sort((left, right) =>
    left.sensor_id.localeCompare(right.sensor_id),
  );
}

function numberValue(value: number | string | null): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : "Could not load simulation data.";
}

function isNoDataError(message: string): boolean {
  return /no (?:ingested |persisted )?(?:water-distribution )?(?:hydraulic )?(?:simulation )?(?:readings|data)|no persisted baseline readings/i.test(
    message,
  );
}

function isDisconnectedError(cause: unknown): boolean {
  return (
    cause instanceof TypeError ||
    (cause instanceof Error &&
      /failed to fetch|fetch failed|networkerror|load failed|connection refused|backend unavailable/i.test(
        cause.message,
      ))
  );
}

function backendStatusLabel(status: LoadStatus): string {
  switch (status) {
    case "loading":
      return "Connecting to backend";
    case "refreshing":
      return "Refreshing backend";
    case "success":
      return "Backend connected";
    case "refresh-disconnected":
    case "disconnected":
      return "Backend disconnected";
    case "refresh-failed":
      return "Backend status uncertain";
    case "no-data":
      return "Backend connected · no data";
    case "error":
      return "Backend status uncertain";
  }
}

function backendStatusClass(status: LoadStatus): string {
  if (status === "success" || status === "no-data") return "pill--success";
  if (status === "disconnected" || status === "refresh-disconnected") {
    return "pill--warning";
  }
  return "pill--info";
}

function formatUpdatedAt(value: string | undefined): string {
  if (!value) return "Unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unavailable" : date.toLocaleString();
}
