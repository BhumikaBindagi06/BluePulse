import type { KeyboardEvent } from "react";

import type {
  WaterAssetType,
  WaterComparisonRecord,
  WaterNetworkConfig,
  WaterRecord,
  WaterScenario,
} from "../../types/waterTwin";
import type { CityZoneDefinition, Point } from "./cityLayoutConfig";

interface HydraulicNodesLayerProps {
  network: WaterNetworkConfig;
  nodePositions: Map<string, Point>;
  recordByAsset: Map<string, WaterRecord>;
  comparisons: WaterComparisonRecord[];
  scenario: WaterScenario;
  selectedAssetId: string | null;
  selectedSensorId: string | null;
  activeZone: CityZoneDefinition | null;
  pressureMin: number | null;
  pressureMax: number | null;
  zoomFactor: number;
  showFaultOverlay: boolean;
  onSelectAsset: (assetType: WaterAssetType, assetId: string) => void;
}

export function HydraulicNodesLayer({
  network,
  nodePositions,
  recordByAsset,
  comparisons,
  scenario,
  selectedAssetId,
  selectedSensorId,
  activeZone,
  pressureMin,
  pressureMax,
  zoomFactor,
  showFaultOverlay,
  onSelectAsset,
}: HydraulicNodesLayerProps) {
  const affectedPressureDelta = new Map<string, number | null>();
  comparisons.forEach((item) => {
    if (item.affected && (item.metric === "pressure" || item.metric === "water_level")) {
      affectedPressureDelta.set(item.asset_id, item.delta);
    }
  });
  const affectedAssets = new Set(
    comparisons.filter((item) => item.affected).map((item) => item.asset_id),
  );

  const isVisibleInZone = (assetId: string) =>
    !activeZone || activeZone.assetIds.includes(assetId);

  return (
    <g className="twin-nodes-layer">
      {network.reservoirs.map((reservoir) => {
        const point = nodePositions.get(reservoir.id);
        if (!point) return null;
        const record = recordByAsset.get(reservoir.id);
        const head = numericValue(record?.metrics.hydraulic_head?.value);
        const isSelected = selectedAssetId === reservoir.id && selectedSensorId === null;
        const faultTarget = scenario.target_asset_id === reservoir.id;
        const affected = showFaultOverlay && affectedAssets.has(reservoir.id);
        return (
          <g
            key={reservoir.id}
            className={`twin-map__node twin-map__node--reservoir ${
              isSelected ? "twin-map__node--selected" : ""
            } ${faultTarget ? "twin-map__node--fault-target" : ""} ${
              affected ? "twin-map__node--affected" : ""
            }`}
            data-selectable="true"
            role="button"
            tabIndex={0}
            aria-label={`Reservoir ${reservoir.id}${faultTarget ? ", fault target" : ""}${
              affected ? ", affected at this timestamp" : ""
            }`}
            opacity={isVisibleInZone(reservoir.id) ? 1 : 0.35}
            transform={`translate(${point.x} ${point.y})`}
            onClick={(event) => {
              event.stopPropagation();
              onSelectAsset("reservoir", reservoir.id);
            }}
            onKeyDown={(event) =>
              selectOnKeyboard(event, () => onSelectAsset("reservoir", reservoir.id))
            }
          >
            <rect className="twin-map__reservoir-symbol" x={-22} y={-14} width={44} height={28} rx={3} />
            <path d="M-16 -2q8-4 16 0t16 0" fill="none" stroke="#0284c7" strokeWidth={2} />
            <path d="M-16 6q8-4 16 0t16 0" fill="none" stroke="#38bdf8" strokeWidth={1.6} />
            <text className="twin-map__node-label" y={29} textAnchor="middle">
              {reservoir.id}
            </text>
            {zoomFactor >= 1.5 && head !== null && (
              <text className="twin-map__node-sub" y={42} textAnchor="middle">
                {head.toFixed(1)} m head
              </text>
            )}
          </g>
        );
      })}

      {network.tanks.map((tank) => {
        const point = nodePositions.get(tank.id);
        if (!point) return null;
        const record = recordByAsset.get(tank.id);
        const level = numericValue(record?.metrics.water_level?.value);
        const range = tank.maximum_level_m - tank.minimum_level_m;
        const ratio =
          level !== null && range > 0
            ? Math.max(0, Math.min(1, (level - tank.minimum_level_m) / range))
            : 0;
        const outOfBounds =
          level !== null &&
          (level < tank.minimum_level_m || level > tank.maximum_level_m);
        const isSelected = selectedAssetId === tank.id && selectedSensorId === null;
        const faultTarget = scenario.target_asset_id === tank.id;
        const affected = showFaultOverlay && affectedAssets.has(tank.id);
        return (
          <g
            key={tank.id}
            className={`twin-map__node twin-map__node--tank ${
              isSelected ? "twin-map__node--selected" : ""
            } ${faultTarget ? "twin-map__node--fault-target" : ""} ${
              affected ? "twin-map__node--affected" : ""
            }`}
            data-selectable="true"
            role="button"
            tabIndex={0}
            aria-label={`Tank ${tank.id}${faultTarget ? ", fault target" : ""}${
              affected ? ", affected at this timestamp" : ""
            }`}
            opacity={isVisibleInZone(tank.id) ? 1 : 0.35}
            transform={`translate(${point.x} ${point.y})`}
            onClick={(event) => {
              event.stopPropagation();
              onSelectAsset("tank", tank.id);
            }}
            onKeyDown={(event) => selectOnKeyboard(event, () => onSelectAsset("tank", tank.id))}
          >
            <rect className="twin-map__tank-body" x={-17} y={-24} width={34} height={46} rx={4} />
            {level !== null && (
              <rect
                className={`twin-map__tank-water ${
                  outOfBounds ? "twin-map__tank-water--alert" : ""
                }`}
                x={-13}
                y={18 - ratio * 38}
                width={26}
                height={Math.max(2, ratio * 38)}
                rx={2}
              />
            )}
            {/* Min / Max threshold ticks */}
            <line x1={-17} y1={-18} x2={-11} y2={-18} stroke="#64748b" strokeWidth={1.2} />
            <line x1={-17} y1={18} x2={-11} y2={18} stroke="#dc2626" strokeWidth={1.2} />
            <text className="twin-map__node-label" y={36} textAnchor="middle">
              {tank.id}
            </text>
            {level !== null && (
              <text className="twin-map__node-sub" y={49} textAnchor="middle">
                {level.toFixed(2)} m{outOfBounds ? " (!)" : ""}
              </text>
            )}
          </g>
        );
      })}

      {network.junctions.map((junction) => {
        const point = nodePositions.get(junction.id);
        if (!point) return null;
        const record = recordByAsset.get(junction.id);
        const pressure = numericValue(record?.metrics.pressure?.value);
        const isSelected = selectedAssetId === junction.id && selectedSensorId === null;
        const faultTarget = scenario.target_asset_id === junction.id;
        const affected = showFaultOverlay && affectedAssets.has(junction.id);
        const delta = affectedPressureDelta.get(junction.id) ?? null;

        const fill =
          faultTarget
            ? "#dc2626"
            : affected && delta !== null && delta < -0.5
              ? "#d97706"
              : pressureColor(pressure, pressureMin, pressureMax);

        return (
          <g
            key={junction.id}
            className={`twin-map__node twin-map__node--junction ${
              isSelected ? "twin-map__node--selected" : ""
            } ${faultTarget ? "twin-map__node--fault-target" : ""} ${
              affected ? "twin-map__node--affected" : ""
            }`}
            data-selectable="true"
            role="button"
            tabIndex={0}
            aria-label={`Junction ${junction.id}${faultTarget ? ", fault target" : ""}${
              affected ? ", affected at this timestamp" : ""
            }`}
            opacity={isVisibleInZone(junction.id) ? 1 : 0.35}
            transform={`translate(${point.x} ${point.y})`}
            onClick={(event) => {
              event.stopPropagation();
              onSelectAsset("junction", junction.id);
            }}
            onKeyDown={(event) =>
              selectOnKeyboard(event, () => onSelectAsset("junction", junction.id))
            }
          >
            {(faultTarget || (affected && delta !== null && Math.abs(delta) > 0.5)) && (
              <circle
                className="twin-map__fault-ring"
                r={21}
                stroke={faultTarget ? "#dc2626" : "#d97706"}
              />
            )}
            <circle className="twin-map__junction-halo" r={15} fill={fill} />
            <circle className="twin-map__junction-core" r={7} />
            <text className="twin-map__node-label" y={28} textAnchor="middle">
              {junction.id}
            </text>
            {zoomFactor >= 1.45 && pressure !== null && (
              <text className="twin-map__node-sub" y={40} textAnchor="middle">
                {pressure.toFixed(1)} m
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
}

function pressureColor(
  value: number | null,
  minimum: number | null,
  maximum: number | null,
): string {
  if (value === null || minimum === null || maximum === null) return "#94a3b8";
  if (value < 0) return "#dc2626";
  const ratio = maximum === minimum ? 0.5 : (value - minimum) / (maximum - minimum);
  const red = Math.round(14 + ratio * 4);
  const green = Math.round(165 - ratio * 55);
  const blue = Math.round(212 - ratio * 52);
  return `rgb(${red}, ${green}, ${blue})`;
}

function numericValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function selectOnKeyboard(event: KeyboardEvent<SVGGElement>, onSelect: () => void): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.stopPropagation();
    onSelect();
  }
}
