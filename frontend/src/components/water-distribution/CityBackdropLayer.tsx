import type {
  CityBuildingBlock,
  CityRoadSegment,
  CityZoneDefinition,
} from "./cityLayoutConfig";
import { polylineToSvgPoints } from "./cityLayoutConfig";

interface CityBackdropLayerProps {
  width: number;
  height: number;
  waterwayPath: string;
  contours: Array<{ id: string; d: string; label?: { text: string; x: number; y: number } }>;
  roads: CityRoadSegment[];
  buildings: CityBuildingBlock[];
  activeZoneId: CityZoneDefinition["id"] | null;
  xrayMode: boolean;
}

export function CityBackdropLayer({
  width,
  height,
  waterwayPath,
  contours,
  roads,
  buildings,
  activeZoneId,
  xrayMode,
}: CityBackdropLayerProps) {
  return (
    <g className="twin-city-backdrop" aria-hidden="true">
      {/* Neutral municipal terrain base */}
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        fill="#eef2f5"
        data-pan-background="true"
      />
      <rect
        x={0}
        y={0}
        width={width}
        height={height}
        fill="url(#twin-city-grid)"
        data-pan-background="true"
      />

      {/* Natural intake canal / waterway on west basin */}
      {waterwayPath && (
        <g className="twin-city-waterway">
          <path d={waterwayPath} fill="#cde7f3" stroke="#9acae0" strokeWidth={2} />
          <path
            d="M 88 32 C 102 160, 78 270, 104 388 C 126 492, 92 612, 112 732"
            fill="none"
            stroke="#e8f5fb"
            strokeWidth={2}
            strokeDasharray="10 14"
            opacity={0.75}
          />
          <text className="twin-city-waterway__label" x={66} y={76}>
            INTAKE BASIN
          </text>
        </g>
      )}

      {/* Topographic elevation contours */}
      <g className="twin-city-contours">
        {contours.map((contour) => (
          <g key={contour.id}>
            <path d={contour.d} fill="none" stroke="#d5dee7" strokeWidth={1.3} strokeDasharray="6 4" />
            {contour.label && (
              <text className="twin-city-contour__label" x={contour.label.x} y={contour.label.y}>
                {contour.label.text}
              </text>
            )}
          </g>
        ))}
      </g>

      {/* Road network: outer casing then inner pavement */}
      <g className="twin-city-roads">
        {roads.map((road) => (
          <polyline
            key={`${road.id}-casing`}
            points={polylineToSvgPoints(road.points)}
            fill="none"
            stroke="#d4dde6"
            strokeWidth={road.tier === "arterial" ? 18 : 11}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {roads.map((road) => (
          <polyline
            key={`${road.id}-surface`}
            points={polylineToSvgPoints(road.points)}
            fill="none"
            stroke={road.tier === "arterial" ? "#ffffff" : "#f8fafc"}
            strokeWidth={road.tier === "arterial" ? 14 : 8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
        {roads
          .filter((road) => road.tier === "arterial")
          .map((road) => (
            <polyline
              key={`${road.id}-center`}
              points={polylineToSvgPoints(road.points)}
              fill="none"
              stroke="#e2e8f0"
              strokeWidth={1}
              strokeDasharray="6 8"
            />
          ))}
      </g>

      {/* 2.5D extruded city blocks */}
      <g
        className={`twin-city-buildings ${xrayMode ? "twin-city-buildings--xray" : ""}`}
      >
        {buildings.map((block) => {
          const dimmed = activeZoneId !== null && block.zoneId !== activeZoneId;
          const roofFill =
            block.kind === "industrial"
              ? "#dce3ea"
              : block.kind === "civic"
                ? "#d5e0ea"
                : block.kind === "utility"
                  ? "#d2dfe6"
                  : "#e1e7ee";
          const sideFill =
            block.kind === "industrial"
              ? "#bac6d4"
              : block.kind === "civic"
                ? "#b2c2d3"
                : "#c2cedb";
          const e = block.elevationPx;
          return (
            <g
              key={block.id}
              opacity={xrayMode ? 0.16 : dimmed ? 0.35 : 0.92}
              style={{ transition: "opacity 240ms ease" }}
            >
              {/* 2.5D extruded south/east wall shadow */}
              <polygon
                points={`${block.x},${block.y + block.height} ${block.x + block.width},${block.y + block.height} ${block.x + block.width + e * 0.65},${block.y + block.height + e} ${block.x + e * 0.65},${block.y + block.height + e}`}
                fill={sideFill}
              />
              <polygon
                points={`${block.x + block.width},${block.y} ${block.x + block.width + e * 0.65},${block.y + e} ${block.x + block.width + e * 0.65},${block.y + block.height + e} ${block.x + block.width},${block.y + block.height}`}
                fill={sideFill}
                opacity={0.85}
              />
              {/* Building roof footprint */}
              <rect
                x={block.x}
                y={block.y}
                width={block.width}
                height={block.height}
                rx={2}
                fill={roofFill}
                stroke="#c3cfdc"
                strokeWidth={1}
              />
              {block.kind === "civic" && (
                <rect
                  x={block.x + 8}
                  y={block.y + 8}
                  width={Math.max(10, block.width - 16)}
                  height={Math.max(8, block.height - 16)}
                  rx={1}
                  fill="none"
                  stroke="#b8c7d8"
                  strokeWidth={1}
                />
              )}
            </g>
          );
        })}
      </g>
    </g>
  );
}
