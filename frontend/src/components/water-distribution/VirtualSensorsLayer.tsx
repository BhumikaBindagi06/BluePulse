import type { KeyboardEvent } from "react";

import type { WaterSensorObservation } from "../../types/waterTwin";
import type { CityZoneDefinition, Point } from "./cityLayoutConfig";
import { formatValue, sensorHealth } from "./waterTwinFormat";

interface VirtualSensorsLayerProps {
  sensors: WaterSensorObservation[];
  assetPositions: Map<string, Point>;
  sensorOffsets: Map<string, Point>;
  selectedSensorId: string | null;
  activeZone: CityZoneDefinition | null;
  zoomFactor: number;
  showSensors: boolean;
  onSelectSensor: (sensorId: string) => void;
}

export function VirtualSensorsLayer({
  sensors,
  assetPositions,
  sensorOffsets,
  selectedSensorId,
  activeZone,
  zoomFactor,
  showSensors,
  onSelectSensor,
}: VirtualSensorsLayerProps) {
  if (!showSensors) return null;

  const fallbackCounts = new Map<string, number>();

  return (
    <g className="twin-sensors-layer">
      {sensors.map((sensor) => {
        const hostPoint = assetPositions.get(sensor.asset_id);
        if (!hostPoint) return null;

        const configuredOffset = sensorOffsets.get(sensor.sensor_id);
        let x = hostPoint.x;
        let y = hostPoint.y;
        if (configuredOffset) {
          x += configuredOffset.x;
          y += configuredOffset.y;
        } else {
          const offset = fallbackCounts.get(sensor.asset_id) ?? 0;
          fallbackCounts.set(sensor.asset_id, offset + 1);
          const angle = offset * 1.6 - Math.PI / 3;
          x += Math.cos(angle) * 23;
          y += Math.sin(angle) * 23;
        }

        const health = sensorHealth(sensor);
        const selected = selectedSensorId === sensor.sensor_id;
        const inActiveZone =
          !activeZone ||
          activeZone.sensorIds.includes(sensor.sensor_id) ||
          activeZone.assetIds.includes(sensor.asset_id);

        const liveReadout =
          sensor.observed_value === null
            ? "Unavailable"
            : formatValue(sensor.observed_value, sensor.measurement_unit, 2);

        return (
          <g
            key={`${sensor.sensor_id}-${sensor.timestamp}`}
            opacity={inActiveZone ? 1 : 0.3}
            style={{ transition: "opacity 240ms ease" }}
          >
            <line
              x1={hostPoint.x}
              y1={hostPoint.y}
              x2={x}
              y2={y}
              stroke="#64748b"
              strokeWidth={1}
              strokeDasharray="2 2"
              aria-hidden="true"
            />
            <g
              className={`twin-map__sensor twin-map__sensor--${health} ${
                selected ? "twin-map__sensor--selected" : ""
              }`}
              data-selectable="true"
              role="button"
              tabIndex={0}
              aria-label={`${health} sensor ${sensor.sensor_id} on ${sensor.asset_id}`}
              transform={`translate(${x} ${y})`}
              onClick={(event) => {
                event.stopPropagation();
                onSelectSensor(sensor.sensor_id);
              }}
              onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectSensor(sensor.sensor_id);
                }
              }}
            >
              {health === "failed" && <circle className="twin-map__sensor-pulse" r={15} />}
              <circle
                className="twin-map__sensor-ring"
                r={selected ? 11.5 : 9.5}
                fill="#ffffff"
              />
              <circle className="twin-map__sensor-core" r={5.2} />
              {health === "missing" && (
                <line x1={-4} y1={4} x2={4} y2={-4} stroke="#ffffff" strokeWidth={1.6} />
              )}
              <text className="twin-map__sensor-label" x={12} y={3}>
                {sensor.sensor_id}
              </text>
              {zoomFactor >= 1.5 && (
                <g transform="translate(12 8)">
                  <rect
                    x={-2}
                    y={0}
                    width={Math.max(46, liveReadout.length * 6.2 + 8)}
                    height={14}
                    rx={2}
                    fill="rgba(15, 23, 42, 0.88)"
                  />
                  <text className="twin-map__sensor-pill-text" x={3} y={10.5}>
                    {liveReadout}
                  </text>
                </g>
              )}
            </g>
          </g>
        );
      })}
    </g>
  );
}
