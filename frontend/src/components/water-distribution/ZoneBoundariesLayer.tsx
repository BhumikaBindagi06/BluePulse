import type { KeyboardEvent } from "react";

import type { CityZoneDefinition } from "./cityLayoutConfig";
import { polylineToSvgPoints } from "./cityLayoutConfig";

export interface ZoneHealthSummary {
  affectedCount: number;
  hasFaultTarget: boolean;
  sensorAlertCount: number;
}

interface ZoneBoundariesLayerProps {
  zones: CityZoneDefinition[];
  activeZoneId: CityZoneDefinition["id"] | null;
  hoveredZoneId: CityZoneDefinition["id"] | null;
  zoneStatus: Map<CityZoneDefinition["id"], ZoneHealthSummary>;
  showZones: boolean;
  onHoverZone: (zoneId: CityZoneDefinition["id"] | null) => void;
  onSelectZone: (zoneId: CityZoneDefinition["id"]) => void;
}

export function ZoneBoundariesLayer({
  zones,
  activeZoneId,
  hoveredZoneId,
  zoneStatus,
  showZones,
  onHoverZone,
  onSelectZone,
}: ZoneBoundariesLayerProps) {
  if (!showZones || zones.length === 0) return null;

  return (
    <g className="twin-zones-layer">
      {zones.map((zone) => {
        const isActive = activeZoneId === zone.id;
        const isHovered = hoveredZoneId === zone.id;
        const isDimmed = activeZoneId !== null && !isActive;
        const status = zoneStatus.get(zone.id) ?? {
          affectedCount: 0,
          hasFaultTarget: false,
          sensorAlertCount: 0,
        };
        const hasCritical = status.hasFaultTarget;
        const hasWarning = !hasCritical && (status.affectedCount > 0 || status.sensorAlertCount > 0);
        const strokeColor = hasCritical
          ? "#dc2626"
          : hasWarning
            ? "#d97706"
            : zone.strokeColor;
        const fill = hasCritical
          ? "rgba(220, 38, 38, 0.07)"
          : hasWarning
            ? "rgba(217, 119, 6, 0.06)"
            : isActive || isHovered
              ? "rgba(2, 132, 199, 0.1)"
              : zone.tintColor;

        return (
          <g
            key={zone.id}
            className={`twin-zone ${isActive ? "twin-zone--active" : ""} ${isDimmed ? "twin-zone--dimmed" : ""}`}
            data-selectable="true"
            role="button"
            tabIndex={0}
            aria-label={`${zone.code}: ${zone.name}. Click to zoom into district hydraulics.`}
            aria-pressed={isActive}
            onMouseEnter={() => onHoverZone(zone.id)}
            onMouseLeave={() => onHoverZone(null)}
            onClick={(event) => {
              event.stopPropagation();
              onSelectZone(zone.id);
            }}
            onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                event.stopPropagation();
                onSelectZone(zone.id);
              }
            }}
          >
            <polygon
              points={polylineToSvgPoints(zone.polygon)}
              fill={fill}
              stroke={strokeColor}
              strokeWidth={isActive ? 2.4 : isHovered ? 2 : 1.4}
              strokeDasharray={isActive ? "none" : "8 5"}
              opacity={isDimmed ? 0.35 : 1}
              rx={4}
            />
            <g
              className="twin-zone__badge"
              transform={`translate(${zone.labelAnchor.x} ${zone.labelAnchor.y})`}
              opacity={isDimmed ? 0.42 : 1}
            >
              <rect
                x={-6}
                y={-15}
                width={216}
                height={24}
                rx={3}
                fill="rgba(255, 255, 255, 0.92)"
                stroke={isActive ? strokeColor : "#cbd5e1"}
                strokeWidth={1}
              />
              <circle
                cx={5}
                cy={-3}
                r={3.5}
                fill={hasCritical ? "#dc2626" : hasWarning ? "#d97706" : "#0d9488"}
              />
              <text className="twin-zone__code" x={14} y={0}>
                {zone.code}
              </text>
              <text className="twin-zone__name" x={66} y={0}>
                {zone.name}
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}
