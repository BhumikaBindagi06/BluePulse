import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent, WheelEvent } from "react";

import type {
  WaterAssetType,
  WaterComparisonRecord,
  WaterNetworkConfig,
  WaterRecord,
  WaterScenario,
  WaterSensorObservation,
} from "../../types/waterTwin";
import { CityBackdropLayer } from "./CityBackdropLayer";
import type { CityZoneDefinition, Point } from "./cityLayoutConfig";
import {
  buildMapSceneGeometry,
  interpolatePolylinePoint,
} from "./cityLayoutConfig";
import { HydraulicNodesLayer } from "./HydraulicNodesLayer";
import type { NetworkLink } from "./HydraulicPipesLayer";
import { HydraulicPipesLayer } from "./HydraulicPipesLayer";
import { useTwinCamera } from "./useTwinCamera";
import { VirtualSensorsLayer } from "./VirtualSensorsLayer";
import type { ZoneHealthSummary } from "./ZoneBoundariesLayer";
import { ZoneBoundariesLayer } from "./ZoneBoundariesLayer";
import { sensorHealth } from "./waterTwinFormat";

interface CityDigitalTwinMapProps {
  network: WaterNetworkConfig;
  records: WaterRecord[];
  sensors: WaterSensorObservation[];
  comparisons: WaterComparisonRecord[];
  scenario: WaterScenario;
  activeZoneId: CityZoneDefinition["id"] | null;
  selectedAssetId: string | null;
  selectedSensorId: string | null;
  onSelectZone: (zoneId: CityZoneDefinition["id"] | null) => void;
  onSelectAsset: (assetType: WaterAssetType, assetId: string) => void;
  onSelectSensor: (sensorId: string) => void;
}

export function CityDigitalTwinMap({
  network,
  records,
  sensors,
  comparisons,
  scenario,
  activeZoneId,
  selectedAssetId,
  selectedSensorId,
  onSelectZone,
  onSelectAsset,
  onSelectSensor,
}: CityDigitalTwinMapProps) {
  const geometry = useMemo(() => buildMapSceneGeometry(network), [network]);
  const { camera, zoomFactor, zoomBy, panBy, focusBox, resetToHome } = useTwinCamera(
    geometry.viewBox,
  );

  const [hoveredZoneId, setHoveredZoneId] = useState<CityZoneDefinition["id"] | null>(null);
  const [showZones, setShowZones] = useState(true);
  const [showSensors, setShowSensors] = useState(true);
  const [showFaultOverlay, setShowFaultOverlay] = useState(true);
  const [xrayMode, setXrayMode] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const dragPoint = useRef<Point | null>(null);

  const activeZone = useMemo(
    () => geometry.zones.find((zone) => zone.id === activeZoneId) ?? null,
    [geometry.zones, activeZoneId],
  );

  // Sync camera whenever activeZoneId changes externally (breadcrumb, zone click, reset)
  useEffect(() => {
    if (activeZone) {
      focusBox(activeZone.cameraBounds);
    } else {
      resetToHome();
    }
  }, [activeZone, focusBox, resetToHome]);

  // Allow Esc key to step out of Zone Focus back to City Overview
  useEffect(() => {
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && activeZoneId !== null) {
        onSelectZone(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeZoneId, onSelectZone]);

  const recordByAsset = useMemo(
    () => new Map(records.map((record) => [record.asset_id, record])),
    [records],
  );

  const maxFlow = useMemo(
    () =>
      Math.max(
        0,
        ...records
          .filter((record) => record.asset_type === "pipe")
          .map((record) => numericValue(record.metrics.flow_rate?.value))
          .filter((value): value is number => value !== null)
          .map(Math.abs),
      ),
    [records],
  );

  const pressures = useMemo(
    () =>
      records
        .filter((record) => record.asset_type === "junction")
        .map((record) => numericValue(record.metrics.pressure?.value))
        .filter((value): value is number => value !== null),
    [records],
  );
  const pressureMin = pressures.length ? Math.min(...pressures) : null;
  const pressureMax = pressures.length ? Math.max(...pressures) : null;

  const links: NetworkLink[] = useMemo(
    () => [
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
    ],
    [network],
  );

  const assetPositions = useMemo(() => {
    const map = new Map(geometry.nodePositions);
    links.forEach((link) => {
      const path = geometry.linkPaths.get(link.id);
      if (!path) return;
      const mid = interpolatePolylinePoint(path, 0.5);
      if (mid) map.set(link.id, mid.point);
    });
    return map;
  }, [geometry.linkPaths, geometry.nodePositions, links]);

  const zoneStatus = useMemo(() => {
    const affectedSet = new Set(
      comparisons.filter((item) => item.affected).map((item) => item.asset_id),
    );
    const alertSensorIds = new Set(
      sensors
        .filter((sensor) => sensorHealth(sensor) !== "healthy")
        .map((sensor) => sensor.sensor_id),
    );
    const map = new Map<CityZoneDefinition["id"], ZoneHealthSummary>();
    geometry.zones.forEach((zone) => {
      map.set(zone.id, {
        affectedCount: zone.assetIds.filter((id) => affectedSet.has(id)).length,
        hasFaultTarget: Boolean(
          scenario.target_asset_id && zone.assetIds.includes(scenario.target_asset_id),
        ),
        sensorAlertCount: zone.sensorIds.filter((id) => alertSensorIds.has(id)).length,
      });
    });
    return map;
  }, [comparisons, geometry.zones, scenario.target_asset_id, sensors]);

  const hoveredZone = geometry.zones.find((zone) => zone.id === hoveredZoneId) ?? null;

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
    if (rect.width === 0 || rect.height === 0) return;
    const scaleX = camera.width / rect.width;
    const scaleY = camera.height / rect.height;
    panBy(
      (event.clientX - dragPoint.current.x) * scaleX,
      (event.clientY - dragPoint.current.y) * scaleY,
    );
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
    if (!svgRef.current) {
      zoomBy(event.deltaY < 0 ? 1.12 : 0.89);
      return;
    }
    const rect = svgRef.current.getBoundingClientRect();
    const focalSvg = {
      x: camera.x + ((event.clientX - rect.left) / Math.max(1, rect.width)) * camera.width,
      y: camera.y + ((event.clientY - rect.top) / Math.max(1, rect.height)) * camera.height,
    };
    zoomBy(event.deltaY < 0 ? 1.14 : 0.88, focalSvg);
  }

  const lodLabel =
    activeZone !== null
      ? `Zone Focus · ${activeZone.code}`
      : zoomFactor >= 1.55
        ? "Hydraulic Detail View"
        : "City Overview";

  return (
    <section className="twin-stage-map" aria-label="Municipal digital twin canvas">
      {/* Top Map HUD Bar: Breadcrumbs, Zone quick-select, and Layer Toggles */}
      <div className="twin-stage-hud">
        <div className="twin-stage-hud__nav">
          <nav className="twin-breadcrumbs" aria-label="Digital twin zoom depth">
            <button
              type="button"
              className={`twin-breadcrumb ${activeZoneId === null ? "twin-breadcrumb--active" : ""}`}
              onClick={() => {
                onSelectZone(null);
                resetToHome();
              }}
            >
              City Overview
            </button>
            {activeZone && (
              <>
                <span className="twin-breadcrumb__sep">/</span>
                <span className="twin-breadcrumb twin-breadcrumb--active">
                  {activeZone.code}: {activeZone.name}
                </span>
              </>
            )}
          </nav>
          <span className="twin-lod-chip">{lodLabel}</span>
          <span className="twin-map__mode">SCHEMATIC · NOT GIS</span>
        </div>

        <div className="twin-stage-hud__tools">
          {geometry.isCityCartography && (
            <div className="twin-zone-chips" role="group" aria-label="Jump to distribution zone">
              {geometry.zones.map((zone) => (
                <button
                  key={zone.id}
                  type="button"
                  className={`twin-zone-chip ${
                    activeZoneId === zone.id ? "twin-zone-chip--active" : ""
                  }`}
                  onClick={() => onSelectZone(activeZoneId === zone.id ? null : zone.id)}
                >
                  {zone.id}
                </button>
              ))}
            </div>
          )}
          <div className="twin-layer-toggles" role="group" aria-label="Map layers">
            {geometry.isCityCartography && (
              <>
                <button
                  type="button"
                  className={`twin-layer-btn ${showZones ? "twin-layer-btn--on" : ""}`}
                  aria-pressed={showZones}
                  onClick={() => setShowZones((value) => !value)}
                >
                  Zones
                </button>
                <button
                  type="button"
                  className={`twin-layer-btn ${xrayMode ? "twin-layer-btn--on" : ""}`}
                  aria-pressed={xrayMode}
                  onClick={() => setXrayMode((value) => !value)}
                  title="Dim buildings to highlight underground pipes and valves"
                >
                  Hydraulic X-Ray
                </button>
              </>
            )}
            <button
              type="button"
              className={`twin-layer-btn ${showSensors ? "twin-layer-btn--on" : ""}`}
              aria-pressed={showSensors}
              onClick={() => setShowSensors((value) => !value)}
            >
              Sensors
            </button>
            <button
              type="button"
              className={`twin-layer-btn ${showFaultOverlay ? "twin-layer-btn--on" : ""}`}
              aria-pressed={showFaultOverlay}
              onClick={() => setShowFaultOverlay((value) => !value)}
            >
              Fault Impact
            </button>
          </div>
        </div>
      </div>

      {/* Main SVG Digital Twin Canvas */}
      <div className="twin-map twin-map--city">
        <div className="twin-map__controls" aria-label="Map controls">
          <button
            type="button"
            className="twin-map__control"
            onClick={() => zoomBy(1.22)}
            aria-label="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            className="twin-map__control"
            onClick={() => zoomBy(0.82)}
            aria-label="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            className="twin-map__control twin-map__control--fit"
            onClick={() => {
              onSelectZone(null);
              resetToHome();
            }}
            aria-label="Reset map view"
          >
            Fit
          </button>
        </div>

        {hoveredZone && activeZoneId === null && (
          <div className="twin-hover-card" aria-hidden="true">
            <div className="twin-hover-card__title">
              {hoveredZone.code} · {hoveredZone.name}
            </div>
            <div className="twin-hover-card__meta">
              Assets: {hoveredZone.assetIds.join(", ")} · Sensors:{" "}
              {hoveredZone.sensorIds.join(", ")}
            </div>
            <div className="twin-hover-card__hint">Click zone to zoom into local hydraulics</div>
          </div>
        )}

        <svg
          ref={svgRef}
          className="twin-map__svg twin-map__svg--city"
          viewBox={`${camera.x} ${camera.y} ${camera.width} ${camera.height}`}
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
            <pattern id="twin-city-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.9" fill="#d3dde6" />
            </pattern>
          </defs>

          {geometry.isCityCartography ? (
            <CityBackdropLayer
              width={geometry.viewBox.width}
              height={geometry.viewBox.height}
              waterwayPath={geometry.waterwayPath}
              contours={geometry.contours}
              roads={geometry.roads}
              buildings={geometry.buildings}
              activeZoneId={activeZoneId}
              xrayMode={xrayMode}
            />
          ) : (
            <rect
              className="twin-map__background"
              width={geometry.viewBox.width}
              height={geometry.viewBox.height}
              fill="url(#twin-city-grid)"
              data-pan-background="true"
            />
          )}

          <ZoneBoundariesLayer
            zones={geometry.zones}
            activeZoneId={activeZoneId}
            hoveredZoneId={hoveredZoneId}
            zoneStatus={zoneStatus}
            showZones={showZones}
            onHoverZone={setHoveredZoneId}
            onSelectZone={(zoneId) => onSelectZone(activeZoneId === zoneId ? null : zoneId)}
          />

          <HydraulicPipesLayer
            links={links}
            linkPaths={geometry.linkPaths}
            recordByAsset={recordByAsset}
            comparisons={comparisons}
            scenario={scenario}
            maxFlow={maxFlow}
            selectedAssetId={selectedAssetId}
            selectedSensorId={selectedSensorId}
            activeZone={activeZone}
            zoomFactor={zoomFactor}
            showFaultOverlay={showFaultOverlay}
            onSelectAsset={onSelectAsset}
          />

          <HydraulicNodesLayer
            network={network}
            nodePositions={geometry.nodePositions}
            recordByAsset={recordByAsset}
            comparisons={comparisons}
            scenario={scenario}
            selectedAssetId={selectedAssetId}
            selectedSensorId={selectedSensorId}
            activeZone={activeZone}
            pressureMin={pressureMin}
            pressureMax={pressureMax}
            zoomFactor={zoomFactor}
            showFaultOverlay={showFaultOverlay}
            onSelectAsset={onSelectAsset}
          />

          <VirtualSensorsLayer
            sensors={sensors}
            assetPositions={assetPositions}
            sensorOffsets={geometry.sensorOffsets}
            selectedSensorId={selectedSensorId}
            activeZone={activeZone}
            zoomFactor={zoomFactor}
            showSensors={showSensors}
            onSelectSensor={onSelectSensor}
          />
        </svg>
      </div>

      {/* Compact Engineering Legend */}
      <div className="twin-map__legend" aria-label="Network map legend">
        <span><i className="legend-dot legend-dot--reservoir" /> Reservoir</span>
        <span><i className="legend-dot legend-dot--tank" /> Tank (level)</span>
        <span><i className="legend-dot legend-dot--junction" /> Junction</span>
        <span><i className="legend-line" /> Animated flow pipe</span>
        <span><i className="legend-dot legend-dot--pump" /> Pump</span>
        <span><i className="legend-diamond" /> Valve</span>
        <span><i className="legend-dot legend-dot--sensor" /> Virtual sensor</span>
        <span><i className="legend-line legend-line--target" /> Fault target</span>
        <span><i className="legend-line legend-line--affected" /> Affected asset</span>
        <span className="twin-map__pressure-key">
          <i className="twin-map__pressure-gradient" />
          Junction pressure:{" "}
          {pressureMin === null || pressureMax === null
            ? "unavailable"
            : `${formatPressure(pressureMin)} to ${formatPressure(pressureMax)}`}
        </span>
        <span className="twin-map__legend-note">
          Schematic zone groupings and street grid are illustrative (not GIS or official DMA boundaries). Pipe flow direction, velocity speed, and pressure colors reflect current-frame WNTR data.
        </span>
      </div>
    </section>
  );
}

function numericValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatPressure(value: number): string {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)} m`;
}
