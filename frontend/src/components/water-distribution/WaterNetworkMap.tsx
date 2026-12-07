import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, WheelEvent } from "react";

import type {
  WaterAssetType,
  WaterNetworkConfig,
  WaterRecord,
  WaterScenario,
  WaterSensorObservation,
  WaterComparisonRecord,
} from "../../types/waterTwin";
import { sensorHealth } from "./waterTwinFormat";

interface WaterNetworkMapProps {
  network: WaterNetworkConfig;
  records: WaterRecord[];
  sensors: WaterSensorObservation[];
  comparisons: WaterComparisonRecord[];
  scenario: WaterScenario;
  selectedAssetId: string | null;
  selectedSensorId: string | null;
  onSelectAsset: (assetType: WaterAssetType, assetId: string) => void;
  onSelectSensor: (sensorId: string) => void;
}

interface Point {
  x: number;
  y: number;
}

interface NetworkLink {
  id: string;
  type: "pipe" | "pump" | "valve";
  from: string;
  to: string;
}

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 600;

export function WaterNetworkMap({
  network,
  records,
  sensors,
  comparisons,
  scenario,
  selectedAssetId,
  selectedSensorId,
  onSelectAsset,
  onSelectSensor,
}: WaterNetworkMapProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const dragPoint = useRef<Point | null>(null);

  const positions = useMemo(() => makeSchematicLayout(network), [network]);
  const recordByAsset = useMemo(
    () => new Map(records.map((record) => [record.asset_id, record])),
    [records],
  );
  const maxFlow = Math.max(
    0,
    ...records
      .filter((record) => record.asset_type === "pipe")
      .map((record) => numericValue(record.metrics.flow_rate?.value))
      .filter((value): value is number => value !== null)
      .map(Math.abs),
  );
  const pressures = records
    .filter((record) => record.asset_type === "junction")
    .map((record) => numericValue(record.metrics.pressure?.value))
    .filter((value): value is number => value !== null);
  const pressureMin = pressures.length ? Math.min(...pressures) : null;
  const pressureMax = pressures.length ? Math.max(...pressures) : null;
  const currentAffected = new Set(
    comparisons.filter((item) => item.affected).map((item) => item.asset_id),
  );
  const links: NetworkLink[] = [
    ...network.pipes.map((pipe) => ({
      id: pipe.id,
      type: "pipe" as const,
      from: pipe.start_node_id,
      to: pipe.end_node_id,
    })),
    ...network.pumps.map((pump) => ({
      id: pump.id,
      type: "pump" as const,
      from: pump.start_node_id,
      to: pump.end_node_id,
    })),
    ...network.valves.map((valve) => ({
      id: valve.id,
      type: "valve" as const,
      from: valve.start_node_id,
      to: valve.end_node_id,
    })),
  ];
  const linkPositions = new Map(
    links.map((link) => {
      const start = positions.get(link.from);
      const end = positions.get(link.to);
      return [
        link.id,
        start && end
          ? { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
          : null,
      ] as const;
    }),
  );
  const assetPositions = new Map(positions);
  linkPositions.forEach((point, id) => {
    if (point) assetPositions.set(id, point);
  });
  const sensorCounts = new Map<string, number>();

  function handlePointerDown(event: PointerEvent<SVGSVGElement>) {
    const target = event.target;
    if (target instanceof Element && target.closest("[data-selectable='true']")) {
      return;
    }
    dragPoint.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    if (!dragPoint.current || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const previous = dragPoint.current;
    const scaleX = VIEW_WIDTH / rect.width;
    const scaleY = VIEW_HEIGHT / rect.height;
    setPan((current) => ({
      x: current.x + (event.clientX - previous.x) * scaleX,
      y: current.y + (event.clientY - previous.y) * scaleY,
    }));
    dragPoint.current = { x: event.clientX, y: event.clientY };
  }

  function handlePointerUp(event: PointerEvent<SVGSVGElement>) {
    dragPoint.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function handleWheel(event: WheelEvent<SVGSVGElement>) {
    event.preventDefault();
    setZoom((current) =>
      Math.max(0.65, Math.min(2.4, current * (event.deltaY < 0 ? 1.1 : 0.9))),
    );
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  return (
    <section className="card twin-map-card">
      <div className="card__header twin-map-card__header">
        <div>
          <div className="card__eyebrow">Municipal distribution network</div>
          <h2 className="card__title">Hydraulic twin</h2>
          <p className="card__subtitle">
            Schematic layout from configured connectivity; not GIS coordinates.
          </p>
        </div>
        <span className="twin-map__mode">SCHEMATIC · NOT GIS</span>
      </div>

      <div className="twin-map">
        <div className="twin-map__controls" aria-label="Map controls">
          <button
            type="button"
            className="twin-map__control"
            onClick={() => setZoom((value) => Math.min(2.4, value * 1.15))}
            aria-label="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            className="twin-map__control"
            onClick={() => setZoom((value) => Math.max(0.65, value / 1.15))}
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            className="twin-map__control twin-map__control--fit"
            onClick={resetView}
            aria-label="Reset map view"
          >
            Fit
          </button>
        </div>
        <svg
          ref={svgRef}
          className="twin-map__svg"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          role="group"
          aria-label="Interactive schematic water distribution network with simulation-driven flow, pressure, and sensors"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          style={{ touchAction: "none" }}
        >
          <defs>
            <pattern id="twin-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="#dbe7f0" />
            </pattern>
          </defs>
          <rect
            className="twin-map__background"
            width={VIEW_WIDTH}
            height={VIEW_HEIGHT}
            fill="url(#twin-grid)"
            data-pan-background="true"
          />
          <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
            {links.map((link) => {
              const start = positions.get(link.from);
              const end = positions.get(link.to);
              if (!start || !end) return null;
              const record = recordByAsset.get(link.id);
              const flow = numericValue(record?.metrics.flow_rate?.value);
              const direction =
                flow !== null && flow < 0
                  ? { from: end, to: start }
                  : { from: start, to: end };
              const color =
                link.type === "pipe"
                  ? currentAffected.has(link.id) || scenario.target_asset_id === link.id
                    ? "#dc5b51"
                    : flow === null
                      ? "#9aaebe"
                      : "#198c9a"
                  : "#71859a";
              const strokeWidth =
                link.type === "pipe" && flow !== null && maxFlow > 0
                  ? 2.2 + (Math.abs(flow) / maxFlow) * 4.2
                  : link.type === "pipe"
                    ? 2.4
                    : 1.6;
              const isSelected =
                selectedAssetId === link.id && selectedSensorId === null;
              const isFaultTarget = scenario.target_asset_id === link.id;
              const isAffected = currentAffected.has(link.id);
              return (
                <g key={link.id}>
                  <line
                    className={`twin-map__link twin-map__link--${link.type} ${
                      isSelected ? "twin-map__link--selected" : ""
                    } ${isFaultTarget ? "twin-map__link--fault" : ""} ${
                      isAffected ? "twin-map__link--affected" : ""
                    }`}
                    x1={start.x}
                    y1={start.y}
                    x2={end.x}
                    y2={end.y}
                    stroke={color}
                    strokeWidth={strokeWidth}
                    aria-hidden="true"
                  />
                  {flow !== null && Math.abs(flow) > 0 && (
                    <FlowArrow
                      from={direction.from}
                      to={direction.to}
                      color={color}
                      position={link.type === "pipe" ? 0.64 : 0.22}
                    />
                  )}
                  {link.type === "pipe" ? (
                    <g
                      className="twin-map__selectable"
                      data-selectable="true"
                      role="button"
                      tabIndex={0}
                      aria-label={`Pipe ${link.id}${isFaultTarget ? ", fault target" : ""}${isAffected ? ", affected at this timestamp" : ""}`}
                      onClick={() => onSelectAsset("pipe", link.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelectAsset("pipe", link.id);
                        }
                      }}
                    >
                      <line
                        x1={start.x}
                        y1={start.y}
                        x2={end.x}
                        y2={end.y}
                        stroke="transparent"
                        strokeWidth={16}
                      />
                      <text
                        className="twin-map__pipe-label"
                        x={(start.x + end.x) / 2}
                        y={(start.y + end.y) / 2 - 8}
                        textAnchor="middle"
                      >
                        {link.id}
                      </text>
                    </g>
                  ) : (
                    <DeviceGlyph
                      link={link}
                      record={record}
                      start={start}
                      end={end}
                      selected={isSelected}
                      faultTarget={isFaultTarget}
                      onSelect={() => onSelectAsset(link.type, link.id)}
                    />
                  )}
                </g>
              );
            })}

            {network.reservoirs.map((reservoir) => (
              <NodeGlyph
                key={reservoir.id}
                id={reservoir.id}
                type="reservoir"
                point={positions.get(reservoir.id)}
                record={recordByAsset.get(reservoir.id)}
                selected={selectedAssetId === reservoir.id}
                pressureColor="#177b9a"
                network={network}
                faultTarget={scenario.target_asset_id === reservoir.id}
                affected={currentAffected.has(reservoir.id)}
                onSelect={() => onSelectAsset("reservoir", reservoir.id)}
              />
            ))}
            {network.tanks.map((tank) => (
              <NodeGlyph
                key={tank.id}
                id={tank.id}
                type="tank"
                point={positions.get(tank.id)}
                record={recordByAsset.get(tank.id)}
                selected={selectedAssetId === tank.id}
                pressureColor="#177b9a"
                network={network}
                faultTarget={scenario.target_asset_id === tank.id}
                affected={currentAffected.has(tank.id)}
                onSelect={() => onSelectAsset("tank", tank.id)}
              />
            ))}
            {network.junctions.map((junction) => {
              const record = recordByAsset.get(junction.id);
              const pressure = numericValue(record?.metrics.pressure?.value);
              return (
                <NodeGlyph
                  key={junction.id}
                  id={junction.id}
                  type="junction"
                  point={positions.get(junction.id)}
                  record={record}
                  selected={selectedAssetId === junction.id}
                  pressureColor={pressureColor(
                    pressure,
                    pressureMin,
                    pressureMax,
                  )}
                  network={network}
                  faultTarget={scenario.target_asset_id === junction.id}
                  affected={currentAffected.has(junction.id)}
                  onSelect={() => onSelectAsset("junction", junction.id)}
                />
              );
            })}

            {sensors.map((sensor) => {
              const point = assetPositions.get(sensor.asset_id);
              if (!point) return null;
              const offset = sensorCounts.get(sensor.asset_id) ?? 0;
              sensorCounts.set(sensor.asset_id, offset + 1);
              const angle = offset * 1.6 - Math.PI / 3;
              const x = point.x + Math.cos(angle) * 23;
              const y = point.y + Math.sin(angle) * 23;
              const health = sensorHealth(sensor);
              const selected = selectedSensorId === sensor.sensor_id;
              return (
                <g
                  key={`${sensor.sensor_id}-${sensor.timestamp}`}
                  className={`twin-map__sensor twin-map__sensor--${health}`}
                  data-selectable="true"
                  role="button"
                  tabIndex={0}
                  aria-label={`${health} sensor ${sensor.sensor_id} on ${sensor.asset_id}`}
                  onClick={() => onSelectSensor(sensor.sensor_id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectSensor(sensor.sensor_id);
                    }
                  }}
                  transform={`translate(${x} ${y})`}
                >
                  <circle
                    className="twin-map__sensor-ring"
                    r={selected ? 12 : 10}
                    fill="#ffffff"
                  />
                  <circle className="twin-map__sensor-core" r="5.5" />
                  <text className="twin-map__sensor-label" x="12" y="3">
                    {sensor.sensor_id}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      <div className="twin-map__legend" aria-label="Network map legend">
        <span><i className="legend-dot legend-dot--reservoir" /> Reservoir</span>
        <span><i className="legend-dot legend-dot--tank" /> Tank</span>
        <span><i className="legend-dot legend-dot--junction" /> Junction</span>
        <span><i className="legend-line" /> Pipe / flow</span>
        <span><i className="legend-dot legend-dot--pump" /> Pump</span>
        <span><i className="legend-diamond" /> Valve</span>
        <span><i className="legend-dot legend-dot--sensor" /> Sensor</span>
        <span><i className="legend-line legend-line--target" /> Fault target</span>
        <span><i className="legend-line legend-line--affected" /> Affected at this timestamp</span>
        <span className="twin-map__pressure-key">
          <i className="twin-map__pressure-gradient" />
          Junction pressure: {pressureMin === null || pressureMax === null
            ? "unavailable"
            : `${formatPressure(pressureMin)} to ${formatPressure(pressureMax)} (low to high)`}
        </span>
        <span className="twin-map__legend-note">
          Arrows show actual flow direction; pipe width tracks |flow| at this timestamp. Pressure colors are relative to the current frame.
        </span>
      </div>
    </section>
  );
}

function DeviceGlyph({
  link,
  record,
  start,
  end,
  selected,
  faultTarget,
  onSelect,
}: {
  link: NetworkLink;
  record: WaterRecord | undefined;
  start: Point;
  end: Point;
  selected: boolean;
  faultTarget: boolean;
  onSelect: () => void;
}) {
  const x = (start.x + end.x) / 2;
  const y = (start.y + end.y) / 2;
  const status = stringValue(record?.metrics.status?.value);
  const stateClass =
    status === "OPEN" || status === "ACTIVE"
      ? "twin-map__device--open"
      : status === "CLOSED"
        ? "twin-map__device--closed"
        : "twin-map__device--unknown";
  return (
    <g
      className={`twin-map__device ${stateClass} ${
        selected ? "twin-map__device--selected" : ""
      } ${faultTarget ? "twin-map__device--fault-target" : ""}`}
      data-selectable="true"
      role="button"
      tabIndex={0}
      aria-label={`${link.type} ${link.id}${status ? `, ${status}` : ""}${faultTarget ? ", fault target" : ""}`}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      transform={`translate(${x} ${y})`}
    >
      {faultTarget && <circle className="twin-map__fault-ring" r="17" />}
      {link.type === "pump" ? (
        <circle className="twin-map__pump-symbol" r="12" />
      ) : (
        <path className="twin-map__valve-symbol" d="M0 -12 12 0 0 12 -12 0Z" />
      )}
      <text className="twin-map__device-label" x="15" y="-10">
        {link.id}
      </text>
    </g>
  );
}

function NodeGlyph({
  id,
  type,
  point,
  record,
  selected,
  pressureColor,
  network,
  faultTarget,
  affected,
  onSelect,
}: {
  id: string;
  type: "reservoir" | "tank" | "junction";
  point: Point | undefined;
  record: WaterRecord | undefined;
  selected: boolean;
  pressureColor: string;
  network: WaterNetworkConfig;
  faultTarget: boolean;
  affected: boolean;
  onSelect: () => void;
}) {
  if (!point) return null;
  if (type === "tank") {
    const tank = network.tanks.find((item) => item.id === id);
    const level = numericValue(record?.metrics.water_level?.value);
    const range = tank ? tank.maximum_level_m - tank.minimum_level_m : 0;
    const ratio =
      tank && level !== null && range > 0
        ? Math.max(0, Math.min(1, (level - tank.minimum_level_m) / range))
        : 0;
    return (
      <g
        className={`twin-map__node twin-map__node--tank ${
          selected ? "twin-map__node--selected" : ""
        } ${faultTarget ? "twin-map__node--fault-target" : ""} ${
          affected ? "twin-map__node--affected" : ""
        }`}
        data-selectable="true"
        role="button"
        tabIndex={0}
        aria-label={`Tank ${id}${faultTarget ? ", fault target" : ""}${affected ? ", affected at this timestamp" : ""}`}
        onClick={onSelect}
        onKeyDown={(event) => selectOnKeyboard(event, onSelect)}
        transform={`translate(${point.x} ${point.y})`}
      >
        <rect className="twin-map__tank-body" x="-14" y="-20" width="28" height="40" rx="4" />
        {level !== null && (
          <rect
            className="twin-map__tank-water"
            x="-11"
            y={17 - ratio * 34}
            width="22"
            height={ratio * 34}
            rx="2"
          />
        )}
        <text className="twin-map__node-label" y="34" textAnchor="middle">{id}</text>
      </g>
    );
  }
  if (type === "reservoir") {
    return (
      <g
        className={`twin-map__node twin-map__node--reservoir ${
          selected ? "twin-map__node--selected" : ""
        } ${faultTarget ? "twin-map__node--fault-target" : ""} ${
          affected ? "twin-map__node--affected" : ""
        }`}
        data-selectable="true"
        role="button"
        tabIndex={0}
        aria-label={`Reservoir ${id}${faultTarget ? ", fault target" : ""}${affected ? ", affected at this timestamp" : ""}`}
        onClick={onSelect}
        onKeyDown={(event) => selectOnKeyboard(event, onSelect)}
        transform={`translate(${point.x} ${point.y})`}
      >
        <path className="twin-map__reservoir-symbol" d="M-16 -10h32v21h-32zM-20 11h40" />
        <text className="twin-map__node-label" y="30" textAnchor="middle">{id}</text>
      </g>
    );
  }
  return (
    <g
      className={`twin-map__node twin-map__node--junction ${
        selected ? "twin-map__node--selected" : ""
      } ${faultTarget ? "twin-map__node--fault-target" : ""} ${
        affected ? "twin-map__node--affected" : ""
      }`}
      data-selectable="true"
      role="button"
      tabIndex={0}
      aria-label={`Junction ${id}${faultTarget ? ", fault target" : ""}${affected ? ", affected at this timestamp" : ""}`}
      onClick={onSelect}
      onKeyDown={(event) => selectOnKeyboard(event, onSelect)}
      transform={`translate(${point.x} ${point.y})`}
    >
      <circle className="twin-map__junction-halo" r="15" fill={pressureColor} />
      <circle className="twin-map__junction-core" r="7" />
      <text className="twin-map__node-label" y="27" textAnchor="middle">{id}</text>
    </g>
  );
}

function FlowArrow({
  from,
  to,
  color,
  position,
}: {
  from: Point;
  to: Point;
  color: string;
  position: number;
}) {
  const x = from.x + (to.x - from.x) * position;
  const y = from.y + (to.y - from.y) * position;
  const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  return (
    <path
      className="twin-map__flow-arrow"
      d="M-7 -5 7 0 -7 5Z"
      transform={`translate(${x} ${y}) rotate(${angle})`}
      fill={color}
      aria-hidden="true"
    />
  );
}

function makeSchematicLayout(network: WaterNetworkConfig): Map<string, Point> {
  const points = new Map<string, Point>();
  const junctionCount = network.junctions.length;
  network.junctions.forEach((junction, index) => {
    const angle = -Math.PI * 0.75 + (2 * Math.PI * index) / Math.max(1, junctionCount);
    points.set(junction.id, {
      x: 480 + Math.cos(angle) * 225,
      y: 300 + Math.sin(angle) * 155,
    });
  });
  network.reservoirs.forEach((reservoir, index) => {
    points.set(reservoir.id, { x: 105, y: 135 + index * 75 });
  });
  network.tanks.forEach((tank, index) => {
    points.set(tank.id, { x: 105, y: 450 + index * 70 });
  });
  return points;
}

function pressureColor(
  value: number | null,
  minimum: number | null,
  maximum: number | null,
): string {
  if (value === null || minimum === null || maximum === null) return "#cbd5e1";
  if (value < 0) return "#dc5b51";
  const ratio = maximum === minimum ? 0.5 : (value - minimum) / (maximum - minimum);
  const red = Math.round(34 + ratio * 11);
  const green = Math.round(142 - ratio * 48);
  const blue = Math.round(164 - ratio * 80);
  return `rgb(${red}, ${green}, ${blue})`;
}

function numericValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatPressure(value: number): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)} m`;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function selectOnKeyboard(
  event: KeyboardEvent<SVGGElement>,
  onSelect: () => void,
): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onSelect();
  }
}
