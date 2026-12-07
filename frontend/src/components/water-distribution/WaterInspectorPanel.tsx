import type {
  WaterAssetType,
  WaterComparisonRecord,
  WaterNetworkConfig,
  WaterRecord,
  WaterSensorDefinition,
  WaterSensorObservation,
} from "../../types/waterTwin";
import type { CityZoneDefinition } from "./cityLayoutConfig";
import { findZoneForAsset, findZoneForSensor } from "./cityLayoutConfig";
import { formatTimestamp, formatValue, sensorHealth } from "./waterTwinFormat";

interface WaterInspectorPanelProps {
  asset: { type: WaterAssetType; id: string } | null;
  assetRecord: WaterRecord | undefined;
  network: WaterNetworkConfig;
  sensor: WaterSensorObservation | null;
  sensorId: string | null;
  sensorHistory: WaterSensorObservation[];
  sensorDefinitions: WaterSensorDefinition[];
  timestamp: string;
  activeZone?: CityZoneDefinition | null;
  zones?: CityZoneDefinition[];
  currentRecords?: WaterRecord[];
  currentSensors?: WaterSensorObservation[];
  currentComparisons?: WaterComparisonRecord[];
  currentElapsed?: number | null;
  faultWindow?: { start: number; end: number } | null;
  onSelectZone?: (zoneId: CityZoneDefinition["id"] | null) => void;
  onSelectAsset?: (type: WaterAssetType, id: string) => void;
  onSelectSensor?: (sensorId: string) => void;
  onClearSelection?: () => void;
}

export function WaterInspectorPanel({
  asset,
  assetRecord,
  network,
  sensor,
  sensorId,
  sensorHistory,
  sensorDefinitions,
  timestamp,
  activeZone = null,
  zones = [],
  currentRecords = [],
  currentSensors = [],
  currentComparisons = [],
  currentElapsed = null,
  faultWindow = null,
  onSelectZone,
  onSelectAsset,
  onSelectSensor,
  onClearSelection,
}: WaterInspectorPanelProps) {
  const definition = sensorDefinitions.find((item) => item.sensor_id === sensorId);
  return (
    <aside className="card twin-inspector" aria-label="Selected component details">
      {sensorId ? (
        <SensorDetails
          sensor={sensor}
          sensorId={sensorId}
          definition={definition}
          history={sensorHistory}
          timestamp={timestamp}
          currentElapsed={currentElapsed}
          faultWindow={faultWindow}
          zone={findZoneForSensor(zones, sensorId)}
          onSelectZone={onSelectZone}
          onClearSelection={onClearSelection}
        />
      ) : asset ? (
        <AssetDetails
          asset={asset}
          record={assetRecord}
          network={network}
          timestamp={timestamp}
          comparisons={currentComparisons.filter((item) => item.asset_id === asset.id)}
          attachedSensors={currentSensors.filter((item) => item.asset_id === asset.id)}
          zone={findZoneForAsset(zones, asset.id)}
          onSelectZone={onSelectZone}
          onSelectSensor={onSelectSensor}
          onClearSelection={onClearSelection}
        />
      ) : activeZone ? (
        <ZoneDetails
          zone={activeZone}
          network={network}
          records={currentRecords}
          sensors={currentSensors}
          comparisons={currentComparisons}
          timestamp={timestamp}
          onSelectZone={onSelectZone}
          onSelectAsset={onSelectAsset}
          onSelectSensor={onSelectSensor}
        />
      ) : (
        <div className="twin-inspector__empty">
          <div className="card__eyebrow">Digital twin inspector</div>
          <h2 className="card__title">Explore zones, assets &amp; sensors</h2>
          <p>
            Click any municipal distribution zone on the city canvas to zoom into its local
            hydraulics, or select a pipe, junction, reservoir, tank, pump, valve, or virtual
            sensor directly.
          </p>
          {zones.length > 0 && onSelectZone && (
            <div className="twin-inspector__zone-list">
              <div className="twin-inspector__section-title">Distribution zone groupings</div>
              {zones.map((zone) => (
                <button
                  key={zone.id}
                  type="button"
                  className="twin-zone-list-btn"
                  onClick={() => onSelectZone(zone.id)}
                >
                  <span className="twin-zone-list-btn__code">{zone.code}</span>
                  <span className="twin-zone-list-btn__name">{zone.name}</span>
                  <span className="twin-zone-list-btn__assets">{zone.assetIds.join(" · ")}</span>
                </button>
              ))}
            </div>
          )}
          <div className="twin-inspector__help">
            <span>Configured network assets</span>
            <strong>
              {network.reservoirs.length +
                network.tanks.length +
                network.junctions.length +
                network.pipes.length +
                network.pumps.length +
                network.valves.length}
            </strong>
          </div>
          <div className="twin-inspector__help">
            <span>Current frame</span>
            <strong>{formatTimestamp(timestamp)}</strong>
          </div>
        </div>
      )}
    </aside>
  );
}

function ZoneDetails({
  zone,
  network,
  records,
  sensors,
  comparisons,
  timestamp,
  onSelectZone,
  onSelectAsset,
  onSelectSensor,
}: {
  zone: CityZoneDefinition;
  network: WaterNetworkConfig;
  records: WaterRecord[];
  sensors: WaterSensorObservation[];
  comparisons: WaterComparisonRecord[];
  timestamp: string;
  onSelectZone?: (zoneId: CityZoneDefinition["id"] | null) => void;
  onSelectAsset?: (type: WaterAssetType, id: string) => void;
  onSelectSensor?: (sensorId: string) => void;
}) {
  const zoneRecords = zone.assetIds
    .map((id) => records.find((record) => record.asset_id === id))
    .filter((record): record is WaterRecord => Boolean(record));
  const zoneSensors = sensors.filter((sensor) => zone.sensorIds.includes(sensor.sensor_id));
  const junctionRecords = zoneRecords.filter((record) => record.asset_type === "junction");
  const pressures = junctionRecords
    .map((record) => record.metrics.pressure?.value)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const zoneDemand = junctionRecords.reduce((total, record) => {
    const demand = record.metrics.demand?.value;
    return total + (typeof demand === "number" && Number.isFinite(demand) ? demand : 0);
  }, 0);
  const minimumPressure = pressures.length ? Math.min(...pressures) : null;
  const meanPressure = pressures.length
    ? pressures.reduce((total, value) => total + value, 0) / pressures.length
    : null;
  const affectedCount = comparisons.filter(
    (item) => item.affected && zone.assetIds.includes(item.asset_id),
  ).length;

  return (
    <>
      <div className="twin-inspector__topbar">
        <div className="card__eyebrow">{zone.code} · District Focus</div>
        {onSelectZone && (
          <button
            type="button"
            className="twin-inspector__back-btn"
            onClick={() => onSelectZone(null)}
          >
            All zones
          </button>
        )}
      </div>
      <div className="twin-inspector__heading">
        <h2 className="card__title">{zone.name}</h2>
        <span className={`pill ${affectedCount > 0 ? "pill--warning" : "pill--info"}`}>
          {affectedCount > 0 ? `${affectedCount} affected` : "Nominal"}
        </span>
      </div>
      <p className="twin-inspector__timestamp">{formatTimestamp(timestamp)}</p>
      <p className="twin-inspector__note">{zone.urbanContext}</p>
      <div className="twin-zone-truth-box">
        <strong>Schematic zone grouping (not official DMA)</strong>
        <p>{zone.boundaryRoleNote}</p>
      </div>

      <h3 className="twin-inspector__section-title">Zone hydraulic summary</h3>
      <dl className="twin-detail-list">
        <Detail
          name="Minimum junction pressure"
          value={formatValue(minimumPressure, "m", 2)}
        />
        <Detail
          name="Mean junction pressure"
          value={formatValue(meanPressure, "m", 2)}
        />
        <Detail name="Current modeled demand" value={formatValue(zoneDemand, "m^3/s", 5)} />
        <Detail name="Affected zone assets" value={String(affectedCount)} />
      </dl>

      <h3 className="twin-inspector__section-title">Mapped hydraulic assets</h3>
      <div className="twin-inspector__asset-list">
        {zoneRecords.map((record) => {
          const primaryMetric = primaryAssetMetric(record);
          return (
            <button
              key={record.asset_id}
              type="button"
              className="twin-asset-row-btn"
              onClick={() => onSelectAsset?.(record.asset_type, record.asset_id)}
            >
              <div>
                <strong>{record.asset_id}</strong>
                <span>{record.asset_type}</span>
              </div>
              <span className="twin-asset-row-btn__val">{primaryMetric}</span>
            </button>
          );
        })}
        {zoneRecords.length === 0 && (
          <p className="twin-inspector__unavailable">
            No simulation records mapped to this zone at the selected timestamp (network{" "}
            {network.network_id}).
          </p>
        )}
      </div>

      <h3 className="twin-inspector__section-title">Virtual sensors in zone</h3>
      <div className="twin-inspector__asset-list">
        {zoneSensors.map((sensor) => {
          const health = sensorHealth(sensor);
          return (
            <button
              key={sensor.sensor_id}
              type="button"
              className="twin-asset-row-btn"
              onClick={() => onSelectSensor?.(sensor.sensor_id)}
            >
              <div>
                <strong>{sensor.sensor_id}</strong>
                <span>
                  {sensor.asset_id} · {health}
                </span>
              </div>
              <span className="twin-asset-row-btn__val">
                {formatValue(sensor.observed_value, sensor.measurement_unit)}
              </span>
            </button>
          );
        })}
        {zoneSensors.length === 0 && (
          <p className="twin-inspector__unavailable">
            No virtual sensor observations at or before this timestamp.
          </p>
        )}
      </div>
      {zone.crossBoundaryLinks.length > 0 && (
        <p className="twin-inspector__unavailable">
          Shared trunk and inter-zone links in this district view:{" "}
          <strong>{zone.crossBoundaryLinks.join(", ")}</strong>.
        </p>
      )}
    </>
  );
}

function AssetDetails({
  asset,
  record,
  network,
  timestamp,
  comparisons,
  attachedSensors,
  zone,
  onSelectZone,
  onSelectSensor,
  onClearSelection,
}: {
  asset: { type: WaterAssetType; id: string };
  record: WaterRecord | undefined;
  network: WaterNetworkConfig;
  timestamp: string;
  comparisons: WaterComparisonRecord[];
  attachedSensors: WaterSensorObservation[];
  zone: CityZoneDefinition | null;
  onSelectZone?: (zoneId: CityZoneDefinition["id"] | null) => void;
  onSelectSensor?: (sensorId: string) => void;
  onClearSelection?: () => void;
}) {
  const config = assetProperties(asset.type, asset.id, network);
  const metrics = record ? Object.entries(record.metrics) : [];
  const affectedComparisons = comparisons.filter((row) => row.affected);

  return (
    <>
      <div className="twin-inspector__topbar">
        <div className="card__eyebrow">Component inspector</div>
        {onClearSelection && (
          <button
            type="button"
            className="twin-inspector__back-btn"
            onClick={onClearSelection}
          >
            Back
          </button>
        )}
      </div>
      <div className="twin-inspector__heading">
        <h2 className="card__title">{asset.id}</h2>
        <span className="pill pill--info">{asset.type}</span>
      </div>
      <p className="twin-inspector__timestamp">
        {formatTimestamp(timestamp)}
        {zone && onSelectZone && (
          <>
            {" · "}
            <button
              type="button"
              className="twin-inline-link"
              onClick={() => onSelectZone(zone.id)}
            >
              {zone.code}
            </button>
          </>
        )}
      </p>
      {config.length > 0 && (
        <>
          <h3 className="twin-inspector__section-title">Configured properties</h3>
          <dl className="twin-detail-list">
            {config.map(([name, value]) => (
              <Detail key={name} name={name} value={value} />
            ))}
            {asset.type === "pipe" && (
              <Detail name="Material" value="Unavailable (not configured)" />
            )}
          </dl>
        </>
      )}
      <h3 className="twin-inspector__section-title">Hydraulic results</h3>
      {metrics.length ? (
        <dl className="twin-detail-list">
          {metrics.map(([name, metric]) => (
            <Detail
              key={name}
              name={metricLabel(name, asset.type, record)}
              value={formatAssetMetric(name, metric.value, metric.unit, asset.type)}
            />
          ))}
        </dl>
      ) : (
        <p className="twin-inspector__unavailable">
          No hydraulic result is present for this asset at the selected timestamp.
        </p>
      )}
      {affectedComparisons.length > 0 && (
        <>
          <h3 className="twin-inspector__section-title">Fault delta vs. baseline</h3>
          <dl className="twin-detail-list">
            {affectedComparisons.map((row) => (
              <Detail
                key={`${row.metric}-${row.timestamp}`}
                name={row.metric}
                value={
                  row.delta !== null
                    ? `${row.delta > 0 ? "+" : ""}${formatValue(row.delta, row.unit, 4)}`
                    : row.comparison_status?.replace(/_/g, " ") ?? row.change_type
                }
              />
            ))}
          </dl>
        </>
      )}
      {attachedSensors.length > 0 && onSelectSensor && (
        <>
          <h3 className="twin-inspector__section-title">Mounted virtual sensors</h3>
          <div className="twin-inspector__asset-list">
            {attachedSensors.map((sensor) => (
              <button
                key={sensor.sensor_id}
                type="button"
                className="twin-asset-row-btn"
                onClick={() => onSelectSensor(sensor.sensor_id)}
              >
                <div>
                  <strong>{sensor.sensor_id}</strong>
                  <span>{sensorHealth(sensor)}</span>
                </div>
                <span className="twin-asset-row-btn__val">
                  {formatValue(sensor.observed_value, sensor.measurement_unit)}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {asset.type === "pipe" && (
        <p className="twin-inspector__unavailable">
          Pressure zones and DMA membership are unavailable; no junction pressure is assigned to
          this pipe.
        </p>
      )}
    </>
  );
}

function SensorDetails({
  sensor,
  sensorId,
  definition,
  history,
  timestamp,
  currentElapsed,
  faultWindow,
  zone,
  onSelectZone,
  onClearSelection,
}: {
  sensor: WaterSensorObservation | null;
  sensorId: string;
  definition: WaterSensorDefinition | undefined;
  history: WaterSensorObservation[];
  timestamp: string;
  currentElapsed: number | null;
  faultWindow: { start: number; end: number } | null;
  zone: CityZoneDefinition | null;
  onSelectZone?: (zoneId: CityZoneDefinition["id"] | null) => void;
  onClearSelection?: () => void;
}) {
  const health = sensor ? sensorHealth(sensor) : null;
  const validObservations = history.filter(
    (observation) => observation.quality_status === "valid",
  ).length;
  const reliability =
    history.length > 0
      ? `${validObservations} / ${history.length} valid (${Math.round(
          (validObservations / history.length) * 100,
        )}%)`
      : "Unavailable";
  return (
    <>
      <div className="twin-inspector__topbar">
        <div className="card__eyebrow">Virtual sensor</div>
        {onClearSelection && (
          <button
            type="button"
            className="twin-inspector__back-btn"
            onClick={onClearSelection}
          >
            Back
          </button>
        )}
      </div>
      <div className="twin-inspector__heading">
        <h2 className="card__title">{sensorId}</h2>
        {health && <span className={`sensor-state sensor-state--${health}`}>{health}</span>}
      </div>
      {sensor ? (
        <>
          <p className="twin-inspector__timestamp">
            {sensor.sensor_type} · asset {sensor.asset_id} · {formatTimestamp(timestamp)}
            {zone && onSelectZone && (
              <>
                {" · "}
                <button
                  type="button"
                  className="twin-inline-link"
                  onClick={() => onSelectZone(zone.id)}
                >
                  {zone.code}
                </button>
              </>
            )}
          </p>
          <div className="twin-sensor-values">
            <div>
              <span>Observed value</span>
              <strong>{formatValue(sensor.observed_value, sensor.measurement_unit)}</strong>
            </div>
            <div>
              <span>Ground truth</span>
              <strong>{formatValue(sensor.ground_truth_value, sensor.measurement_unit)}</strong>
            </div>
          </div>
          <dl className="twin-detail-list">
            <Detail
              name="Noise contribution"
              value={formatValue(sensor.noise_contribution, sensor.measurement_unit)}
            />
            <Detail
              name="Drift contribution"
              value={formatValue(sensor.drift_contribution, sensor.measurement_unit)}
            />
            <Detail name="Sensor state" value={sensor.sensor_status} />
            <Detail name="Quality" value={sensor.quality_status} />
            <Detail name="Historical valid-reading ratio" value={reliability} />
            <Detail name="Scenario" value={sensor.scenario_id} />
            <Detail name="Model version" value={sensor.model_version} />
            <Detail name="Random seed" value={String(sensor.random_seed)} />
          </dl>
        </>
      ) : (
        <p className="twin-inspector__unavailable">
          This sensor has no observation at or before the selected timestamp.
        </p>
      )}
      {!sensor && (
        <dl className="twin-detail-list">
          <Detail name="Historical valid-reading ratio" value={reliability} />
        </dl>
      )}
      {definition && (
        <>
          <h3 className="twin-inspector__section-title">Sensor configuration</h3>
          <dl className="twin-detail-list">
            <Detail name="Sampling interval" value={`${definition.sampling_interval_seconds} s`} />
            <Detail
              name="Noise model"
              value={`${definition.noise.distribution}, sigma ${definition.noise.standard_deviation} ${definition.unit}`}
            />
            <Detail
              name="Drift rate"
              value={`${definition.drift.rate_per_hour} ${definition.unit}/hour`}
            />
            <Detail name="Failure mode" value={definition.failure.mode} />
            <Detail name="Calibration" value={definition.calibration.status} />
          </dl>
        </>
      )}
      <SensorHistoryChart
        history={history}
        unit={sensor?.measurement_unit ?? definition?.unit ?? ""}
        currentElapsed={currentElapsed}
        faultWindow={faultWindow}
      />
    </>
  );
}

function SensorHistoryChart({
  history,
  unit,
  currentElapsed,
  faultWindow,
}: {
  history: WaterSensorObservation[];
  unit: string;
  currentElapsed: number | null;
  faultWindow: { start: number; end: number } | null;
}) {
  const numeric = history
    .map((item) => ({
      elapsed: item.elapsed_seconds,
      observed:
        typeof item.observed_value === "number" && Number.isFinite(item.observed_value)
          ? item.observed_value
          : null,
      groundTruth:
        typeof item.ground_truth_value === "number" &&
        Number.isFinite(item.ground_truth_value)
          ? item.ground_truth_value
          : null,
    }))
    .sort((left, right) => left.elapsed - right.elapsed);
  const values = numeric.flatMap((item) =>
    [item.observed, item.groundTruth].filter((value): value is number => value !== null),
  );
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const range = max === min ? 1 : max - min;
  const firstTime = numeric[0]?.elapsed ?? 0;
  const lastTime = numeric[numeric.length - 1]?.elapsed ?? 1;
  const timeRange = lastTime === firstTime ? 1 : lastTime - firstTime;
  const xForTime = (elapsed: number) => 34 + ((elapsed - firstTime) / timeRange) * 292;
  const plot = (value: number, elapsed: number) => ({
    x: xForTime(elapsed),
    y: 112 - ((value - min) / range) * 90,
  });
  const groundPath = contiguousPath(numeric, "groundTruth", plot);
  const observedPath = contiguousPath(numeric, "observed", plot);

  const cursorX =
    currentElapsed !== null && currentElapsed >= firstTime && currentElapsed <= lastTime
      ? xForTime(currentElapsed)
      : null;

  const faultStartX =
    faultWindow && faultWindow.end > firstTime && faultWindow.start < lastTime
      ? Math.max(34, xForTime(faultWindow.start))
      : null;
  const faultEndX =
    faultWindow && faultWindow.end > firstTime && faultWindow.start < lastTime
      ? Math.min(326, xForTime(faultWindow.end))
      : null;

  return (
    <div className="twin-history">
      <div className="twin-history__header">
        <h3 className="twin-inspector__section-title">Observed sensor history</h3>
        <span>{unit || "unit unavailable"}</span>
      </div>
      {values.length > 0 ? (
        <>
          <svg
            className="twin-history__chart"
            viewBox="0 0 350 145"
            role="img"
            aria-label={`Historical observed and ground-truth sensor values in ${
              unit || "unknown units"
            }`}
          >
            {faultStartX !== null && faultEndX !== null && faultEndX > faultStartX && (
              <rect
                x={faultStartX}
                y={14}
                width={faultEndX - faultStartX}
                height={98}
                fill="rgba(220, 38, 38, 0.08)"
              />
            )}
            <path className="twin-history__axis" d="M34 14V112H330" />
            <path className="twin-history__grid" d="M34 67H330M34 22H330" />
            <path className="twin-history__ground" d={groundPath} />
            <path className="twin-history__observed" d={observedPath} />
            {cursorX !== null && (
              <line
                className="twin-history__cursor"
                x1={cursorX}
                y1={14}
                x2={cursorX}
                y2={112}
              />
            )}
            <text x="34" y="132">{formatElapsed(firstTime)}</text>
            <text x="330" y="132" textAnchor="end">{formatElapsed(lastTime)}</text>
            <text x="8" y="21">{formatValue(max, "", 3)}</text>
            <text x="8" y="112">{formatValue(min, "", 3)}</text>
          </svg>
          <div className="twin-history__legend">
            <span><i className="twin-history__key twin-history__key--observed" /> Observed</span>
            <span><i className="twin-history__key twin-history__key--ground" /> Ground truth</span>
            {faultStartX !== null && (
              <span><i className="twin-history__key twin-history__key--fault" /> Fault window</span>
            )}
          </div>
        </>
      ) : (
        <p className="twin-inspector__unavailable">
          Numeric history is unavailable for this status sensor or missing values.
        </p>
      )}
    </div>
  );
}

function primaryAssetMetric(record: WaterRecord): string {
  if (record.asset_type === "junction" && record.metrics.pressure) {
    return formatValue(record.metrics.pressure.value, record.metrics.pressure.unit, 2);
  }
  if (record.asset_type === "tank" && record.metrics.water_level) {
    return formatValue(record.metrics.water_level.value, record.metrics.water_level.unit, 2);
  }
  if (record.asset_type === "reservoir" && record.metrics.hydraulic_head) {
    return formatValue(record.metrics.hydraulic_head.value, record.metrics.hydraulic_head.unit, 2);
  }
  if (record.metrics.status) {
    return String(record.metrics.status.value);
  }
  if (record.metrics.flow_rate) {
    return formatValue(record.metrics.flow_rate.value, record.metrics.flow_rate.unit, 4);
  }
  return "—";
}

function contiguousPath(
  values: Array<{ elapsed: number; observed: number | null; groundTruth: number | null }>,
  key: "observed" | "groundTruth",
  project: (value: number, elapsed: number) => { x: number; y: number },
): string {
  let path = "";
  let active = false;
  for (const item of values) {
    const value = item[key];
    if (value === null) {
      active = false;
      continue;
    }
    const point = project(value, item.elapsed);
    path += `${active ? "L" : "M"}${point.x},${point.y}`;
    active = true;
  }
  return path;
}

function assetProperties(
  type: WaterAssetType,
  id: string,
  network: WaterNetworkConfig,
): Array<[string, string]> {
  if (type === "junction") {
    const item = network.junctions.find((entry) => entry.id === id);
    return item
      ? [
          ["Elevation", formatValue(item.elevation_m, "m")],
          ["Base demand", formatValue(item.base_demand_m3_s, "m^3/s")],
        ]
      : [];
  }
  if (type === "pipe") {
    const item = network.pipes.find((entry) => entry.id === id);
    return item
      ? [
          ["Start node", item.start_node_id],
          ["End node", item.end_node_id],
          ["Length", formatValue(item.length_m, "m")],
          ["Diameter", formatValue(item.diameter_m, "m")],
          ["Roughness", String(item.roughness)],
        ]
      : [];
  }
  if (type === "tank") {
    const item = network.tanks.find((entry) => entry.id === id);
    return item
      ? [
          ["Elevation", formatValue(item.elevation_m, "m")],
          ["Minimum level", formatValue(item.minimum_level_m, "m")],
          ["Maximum level", formatValue(item.maximum_level_m, "m")],
          ["Diameter", formatValue(item.diameter_m, "m")],
        ]
      : [];
  }
  if (type === "reservoir") {
    const item = network.reservoirs.find((entry) => entry.id === id);
    return item ? [["Base head", formatValue(item.base_head_m, "m")]] : [];
  }
  if (type === "pump") {
    const item = network.pumps.find((entry) => entry.id === id);
    return item
      ? [
          ["Start node", item.start_node_id],
          ["End node", item.end_node_id],
          ["Pump curve", item.curve_id],
          ["Speed", String(item.speed)],
        ]
      : [];
  }
  const item = network.valves.find((entry) => entry.id === id);
  return item
    ? [
        ["Start node", item.start_node_id],
        ["End node", item.end_node_id],
        ["Valve type", item.valve_type],
        ["Diameter", formatValue(item.diameter_m, "m")],
        ["Initial setting", String(item.initial_setting)],
      ]
    : [];
}

function Detail({ name, value }: { name: string; value: string }) {
  return (
    <div className="twin-detail">
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function metricLabel(
  metric: string,
  assetType: WaterAssetType,
  record: WaterRecord | undefined,
): string {
  if (assetType === "pump" && metric === "headloss") {
    const status = record?.metrics.status?.value;
    return status === "OPEN"
      ? "Head gain"
      : status === "CLOSED"
        ? "End-to-end head difference (pump closed)"
        : "End-to-end head difference";
  }
  return metric.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatAssetMetric(
  name: string,
  value: number | string,
  unit: string,
  assetType: WaterAssetType,
): string {
  const displayedValue =
    assetType === "pump" && name === "headloss" && typeof value === "number"
      ? -value
      : value;
  return formatValue(displayedValue, unit);
}

function formatElapsed(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}:${String(minutes).padStart(2, "0")}`;
}
