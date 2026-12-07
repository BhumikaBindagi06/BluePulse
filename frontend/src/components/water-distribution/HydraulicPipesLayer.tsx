import type { KeyboardEvent } from "react";

import type {
  WaterAssetType,
  WaterComparisonRecord,
  WaterRecord,
  WaterScenario,
} from "../../types/waterTwin";
import type { CityZoneDefinition, Point } from "./cityLayoutConfig";
import { interpolatePolylinePoint, polylineToPathD } from "./cityLayoutConfig";

export interface NetworkLink {
  id: string;
  type: "pipe" | "pump" | "valve";
  from: string;
  to: string;
}

interface HydraulicPipesLayerProps {
  links: NetworkLink[];
  linkPaths: Map<string, Point[]>;
  recordByAsset: Map<string, WaterRecord>;
  comparisons: WaterComparisonRecord[];
  scenario: WaterScenario;
  maxFlow: number;
  selectedAssetId: string | null;
  selectedSensorId: string | null;
  activeZone: CityZoneDefinition | null;
  zoomFactor: number;
  showFaultOverlay: boolean;
  onSelectAsset: (assetType: WaterAssetType, assetId: string) => void;
}

export function HydraulicPipesLayer({
  links,
  linkPaths,
  recordByAsset,
  comparisons,
  scenario,
  maxFlow,
  selectedAssetId,
  selectedSensorId,
  activeZone,
  zoomFactor,
  showFaultOverlay,
  onSelectAsset,
}: HydraulicPipesLayerProps) {
  const affectedMap = new Map<string, WaterComparisonRecord>();
  comparisons.forEach((item) => {
    if (item.affected && !affectedMap.has(item.asset_id)) {
      affectedMap.set(item.asset_id, item);
    }
  });

  // Detect WNTR split leak junction emitted by pipe_leak / pipe_burst runs
  const leakNodeRecord = [...recordByAsset.values()].find(
    (rec) => rec.asset_type === "junction" && rec.asset_id.startsWith("LEAKNODE-"),
  );
  const leakTargetPath = scenario.target_asset_id
    ? linkPaths.get(scenario.target_asset_id)
    : undefined;
  const leakPose =
    leakNodeRecord && leakTargetPath
      ? interpolatePolylinePoint(leakTargetPath, 0.5)
      : null;
  const leakDemand = numericValue(leakNodeRecord?.metrics.demand?.value);
  const leakActive = leakDemand !== null && leakDemand > 1e-7;

  return (
    <g className="twin-pipes-layer">
      {links.map((link) => {
        const pathPoints = linkPaths.get(link.id);
        if (!pathPoints || pathPoints.length < 2) return null;
        const pathD = polylineToPathD(pathPoints);
        const record = recordByAsset.get(link.id);
        const flow = numericValue(record?.metrics.flow_rate?.value);
        const velocity = numericValue(record?.metrics.velocity?.value);
        const isReverse = flow !== null && flow < -1e-7;
        const hasFlow = flow !== null && Math.abs(flow) > 1e-7;

        const isSelected = selectedAssetId === link.id && selectedSensorId === null;
        const isFaultTarget = scenario.target_asset_id === link.id;
        const isAffected = showFaultOverlay && affectedMap.has(link.id);

        const inActiveZone =
          !activeZone ||
          activeZone.assetIds.includes(link.id) ||
          activeZone.crossBoundaryLinks.includes(link.id);

        const color =
          link.type === "pipe"
            ? isFaultTarget
              ? "#dc2626"
              : isAffected
                ? "#d97706"
                : flow === null
                  ? "#94a3b8"
                  : "#0284c7"
            : "#475569";

        const casingWidth =
          link.type === "pipe" && flow !== null && maxFlow > 0
            ? 4.5 + (Math.abs(flow) / maxFlow) * 5.5
            : link.type === "pipe"
              ? 4.8
              : 3.2;

        const coreWidth = Math.max(2, casingWidth - 2.2);

        // Inverse speed scaling: higher velocity/flow = faster tracer cycle (clamped 1.1s..5.2s)
        const speedBasis =
          velocity !== null && velocity > 0
            ? Math.min(1, velocity / 1.5)
            : flow !== null && maxFlow > 0
              ? Math.abs(flow) / maxFlow
              : 0.3;
        const flowDurationSec = (5.2 - speedBasis * 4.0).toFixed(2);

        const arrowPose = interpolatePolylinePoint(
          pathPoints,
          link.type === "pipe" ? (isReverse ? 0.36 : 0.64) : 0.25,
        );
        const labelPose = interpolatePolylinePoint(pathPoints, 0.5);

        return (
          <g
            key={link.id}
            opacity={inActiveZone ? 1 : 0.24}
            style={{ transition: "opacity 240ms ease" }}
          >
            {/* Outer pipe casing */}
            <path
              d={pathD}
              fill="none"
              stroke={isSelected ? "#f59e0b" : "#cbd5e1"}
              strokeWidth={casingWidth + (isSelected ? 3 : 2)}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            />
            {/* Hydraulic pipe body */}
            <path
              className={`twin-map__link twin-map__link--${link.type} ${
                isSelected ? "twin-map__link--selected" : ""
              } ${isFaultTarget ? "twin-map__link--fault" : ""} ${
                isAffected ? "twin-map__link--affected" : ""
              }`}
              d={pathD}
              fill="none"
              stroke={color}
              strokeWidth={coreWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            />

            {/* Physics-driven directional water flow dashes */}
            {hasFlow && (
              <path
                className={`twin-map__flow-tracer ${
                  isReverse ? "twin-map__flow-tracer--reverse" : "twin-map__flow-tracer--forward"
                }`}
                d={pathD}
                fill="none"
                stroke="#e0f2fe"
                strokeWidth={Math.max(1.5, coreWidth * 0.52)}
                strokeLinecap="round"
                style={{ animationDuration: `${flowDurationSec}s` }}
                aria-hidden="true"
              />
            )}

            {/* Directional flow chevron */}
            {hasFlow && arrowPose && (
              <path
                className="twin-map__flow-arrow"
                d="M-6 -4.5 6 0 -6 4.5Z"
                transform={`translate(${arrowPose.point.x} ${arrowPose.point.y}) rotate(${
                  isReverse ? arrowPose.angleDeg + 180 : arrowPose.angleDeg
                })`}
                fill={isFaultTarget ? "#dc2626" : "#0369a1"}
                aria-hidden="true"
              />
            )}

            {link.type === "pipe" ? (
              <g
                className="twin-map__selectable"
                data-selectable="true"
                role="button"
                tabIndex={0}
                aria-label={`Pipe ${link.id}${isFaultTarget ? ", fault target" : ""}${
                  isAffected ? ", affected at this timestamp" : ""
                }`}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectAsset("pipe", link.id);
                }}
                onKeyDown={(event) => selectOnKeyboard(event, () => onSelectAsset("pipe", link.id))}
              >
                <path d={pathD} fill="none" stroke="transparent" strokeWidth={18} />
                {labelPose && (
                  <g transform={`translate(${labelPose.point.x} ${labelPose.point.y - 12})`}>
                    <text className="twin-map__pipe-label" textAnchor="middle">
                      {link.id}
                      {zoomFactor >= 1.6 && flow !== null
                        ? ` · ${(Math.abs(flow) * 1000).toFixed(1)} L/s`
                        : ""}
                    </text>
                  </g>
                )}
              </g>
            ) : (
              <DeviceGlyph
                link={link}
                record={record}
                pose={labelPose}
                selected={isSelected}
                faultTarget={isFaultTarget}
                affected={isAffected}
                onSelect={() => onSelectAsset(link.type, link.id)}
              />
            )}
          </g>
        );
      })}

      {/* Dynamic WNTR split leak / burst node along target pipe */}
      {leakNodeRecord && leakPose && (
        <g
          className={`twin-map__leak-marker ${
            leakActive ? "twin-map__leak-marker--active" : ""
          } ${selectedAssetId === leakNodeRecord.asset_id ? "twin-map__leak-marker--selected" : ""}`}
          data-selectable="true"
          role="button"
          tabIndex={0}
          aria-label={`Junction ${leakNodeRecord.asset_id}, fault leak point`}
          transform={`translate(${leakPose.point.x} ${leakPose.point.y})`}
          onClick={(event) => {
            event.stopPropagation();
            onSelectAsset("junction", leakNodeRecord.asset_id);
          }}
          onKeyDown={(event) =>
            selectOnKeyboard(event, () => onSelectAsset("junction", leakNodeRecord.asset_id))
          }
        >
          {leakActive && (
            <>
              <circle className="twin-map__leak-pulse" r={18} />
              <circle className="twin-map__leak-halo" r={11} />
            </>
          )}
          <circle className="twin-map__leak-core" r={5.5} />
          <text className="twin-map__leak-label" y={-15} textAnchor="middle">
            {leakActive ? "LEAK ACTIVE" : "SPLIT NODE"}
          </text>
        </g>
      )}
    </g>
  );
}

function DeviceGlyph({
  link,
  record,
  pose,
  selected,
  faultTarget,
  affected,
  onSelect,
}: {
  link: NetworkLink;
  record: WaterRecord | undefined;
  pose: { point: Point; angleDeg: number } | null;
  selected: boolean;
  faultTarget: boolean;
  affected: boolean;
  onSelect: () => void;
}) {
  if (!pose) return null;
  const status = typeof record?.metrics.status?.value === "string" ? record.metrics.status.value : "";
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
      } ${faultTarget ? "twin-map__device--fault-target" : ""} ${
        affected ? "twin-map__device--affected" : ""
      }`}
      data-selectable="true"
      role="button"
      tabIndex={0}
      aria-label={`${link.type} ${link.id}${status ? `, ${status}` : ""}${
        faultTarget ? ", fault target" : ""
      }`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      onKeyDown={(event) => selectOnKeyboard(event, onSelect)}
      transform={`translate(${pose.point.x} ${pose.point.y})`}
    >
      {faultTarget && <circle className="twin-map__fault-ring" r={18} />}
      {link.type === "pump" ? (
        <g>
          <circle className="twin-map__pump-symbol" r={13} />
          <path d="M-4 -5 6 0 -4 5Z" fill={status === "CLOSED" ? "#dc2626" : "#0284c7"} />
        </g>
      ) : (
        <g>
          <path className="twin-map__valve-symbol" d="M0 -13 13 0 0 13 -13 0Z" />
          <circle r={3} fill={status === "CLOSED" ? "#dc2626" : "#0d9488"} />
        </g>
      )}
      <text className="twin-map__device-label" x={16} y={-11}>
        {link.id}
        {status ? ` (${status})` : ""}
      </text>
    </g>
  );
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
