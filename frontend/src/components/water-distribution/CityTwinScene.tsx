import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import {
  ACESFilmicToneMapping,
  CanvasTexture,
  DoubleSide,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from "three";

import type {
  WaterAssetType,
  WaterComparisonRecord,
  WaterNetworkConfig,
  WaterRecord,
  WaterScenario,
  WaterSensorDefinition,
  WaterSensorObservation,
} from "../../types/waterTwin";
import { sensorHealth } from "./waterTwinFormat";
import type { CityZoneDefinition } from "./cityLayoutConfig";
import { cityZonesForNetwork } from "./cityLayoutConfig";
import {
  CityEnvironment,
  districtLayout,
} from "./ProceduralCity";

interface CityTwinSceneProps {
  network: WaterNetworkConfig;
  records: WaterRecord[];
  sensors: WaterSensorObservation[];
  sensorDefinitions: WaterSensorDefinition[];
  comparisons: WaterComparisonRecord[];
  scenario: WaterScenario;
  activeZoneId: string | null;
  selectedAssetId: string | null;
  selectedSensorId: string | null;
  onSelectZone: (zoneId: string | null) => void;
  onSelectAsset: (assetType: WaterAssetType, assetId: string) => void;
  onSelectSensor: (sensorId: string) => void;
}

const TRUNK_POSITIONS: Record<string, [number, number, number]> = {
  "J-H01": [-18, 0, -17],
  "J-H02": [18, 0, -17],
  "J-H03": [18, 0, 17],
  "J-H04": [-18, 0, 17],
  "J-P01": [-38, 0, -31],
  "J-P02": [-30, 0, -31],
  "R-SOURCE": [-54, 0, -55],
  "T-STORAGE": [31, 0, 21],
};

export function CityTwinScene(props: CityTwinSceneProps) {
  const [showSensors, setShowSensors] = useState(true);
  const [viewMode, setViewMode] = useState<"city" | "district" | "network">("city");
  const zones = useMemo(
    () => cityZonesForNetwork(props.network, props.sensorDefinitions),
    [props.network, props.sensorDefinitions],
  );
  const activeZone = zones.find((zone) => zone.id === props.activeZoneId) ?? null;

  function selectZone(zoneId: string | null) {
    props.onSelectZone(zoneId);
    if (zoneId === null) {
      setViewMode("city");
    } else if (viewMode !== "network") {
      setViewMode("district");
    }
  }

  function selectViewMode(nextMode: "city" | "district" | "network") {
    setViewMode(nextMode);
    if (nextMode === "city") {
      props.onSelectZone(null);
    } else if (nextMode === "district" && !activeZone && zones[0]) {
      props.onSelectZone(zones[0].id);
    }
  }

  return (
    <section className="twin-stage-map" aria-label="Illustrative municipal water digital twin">
      <div className="twin-stage-hud">
        <div className="twin-stage-hud__nav">
          <nav className="twin-breadcrumbs" aria-label="Digital twin view">
            <button
              type="button"
              className={`twin-breadcrumb ${viewMode === "city" ? "twin-breadcrumb--active" : ""}`}
              onClick={() => selectViewMode("city")}
            >
              City Overview
            </button>
            {activeZone && (
              <>
                <span className="twin-breadcrumb__sep">/</span>
                <span className="twin-breadcrumb twin-breadcrumb--active">
                  {activeZone.name}
                </span>
              </>
            )}
          </nav>
          <span className="twin-map__mode">ILLUSTRATIVE · NOT GIS</span>
        </div>
        <div className="twin-stage-hud__tools">
          <div className="twin-zone-chips" role="group" aria-label="Select water distribution district">
            {zones.map((zone) => (
              <button
                key={zone.id}
                type="button"
                className={`twin-zone-chip ${props.activeZoneId === zone.id ? "twin-zone-chip--active" : ""}`}
                aria-label={`Select ${zone.name}`}
                title={zone.name}
                onClick={() => selectZone(props.activeZoneId === zone.id ? null : zone.id)}
              >
                {zone.code}
              </button>
            ))}
          </div>
          <div className="twin-view-switch" role="group" aria-label="City, district, and underground views">
            <button
              type="button"
              className={`twin-layer-btn ${viewMode === "city" ? "twin-layer-btn--on" : ""}`}
              aria-pressed={viewMode === "city"}
              onClick={() => selectViewMode("city")}
            >
              City view
            </button>
            <button
              type="button"
              className={`twin-layer-btn ${viewMode === "district" ? "twin-layer-btn--on" : ""}`}
              aria-pressed={viewMode === "district"}
              onClick={() => selectViewMode("district")}
            >
              District
            </button>
            <button
              type="button"
              className={`twin-layer-btn ${viewMode === "network" ? "twin-layer-btn--on" : ""}`}
              aria-pressed={viewMode === "network"}
              onClick={() => selectViewMode("network")}
            >
              Underground
            </button>
          </div>
          <div className="twin-layer-toggles" role="group" aria-label="Digital twin layers">
            <button
              type="button"
              className={`twin-layer-btn ${showSensors ? "twin-layer-btn--on" : ""}`}
              aria-pressed={showSensors}
              onClick={() => setShowSensors((value) => !value)}
            >
              Sensors
            </button>
          </div>
        </div>
      </div>

      <div className="twin-map twin-map--city twin-map--3d">
        <div className="twin-map__controls" aria-label="City camera controls">
          <span className="twin-map__control-hint">
            {viewMode === "network"
              ? "Underground network · drag to orbit · scroll to zoom"
              : viewMode === "district"
                ? "District detail · drag to orbit · scroll to zoom"
                : "City overview · drag to orbit · scroll to zoom"}
          </span>
        </div>
        <Canvas
          shadows
          dpr={[1, 1.35]}
          gl={{
            antialias: true,
            powerPreference: "high-performance",
            toneMapping: ACESFilmicToneMapping,
          }}
          camera={{ position: [0, 132, 154], fov: 40, near: 0.1, far: 500 }}
        >
          <color attach="background" args={["#d7e0df"]} />
          <fog attach="fog" args={["#d7e0df", 190, 340]} />
          <hemisphereLight args={["#e8f0ed", "#747c67", 1.1]} />
          <ambientLight intensity={0.45} />
          <directionalLight
            castShadow
            position={[-72, 110, -48]}
            intensity={2.35}
            shadow-mapSize-width={2048}
            shadow-mapSize-height={2048}
            shadow-camera-left={-150}
            shadow-camera-right={150}
            shadow-camera-top={130}
            shadow-camera-bottom={-130}
            shadow-bias={-0.00015}
          />
          <Scene
            {...props}
            zones={zones}
            activeZone={activeZone}
            showSensors={showSensors}
            viewMode={viewMode}
            onSelectZone={selectZone}
          />
        </Canvas>
      </div>

      <div className="twin-map__legend" aria-label="Hydraulic scene legend">
        <span><i className="legend-dot legend-dot--reservoir" /> Supply reservoir</span>
        <span><i className="legend-dot legend-dot--tank" /> Storage tank</span>
        <span><i className="legend-dot legend-dot--junction" /> Junction</span>
        <span><i className="legend-line" /> Model pipe and signed flow</span>
        <span><i className="legend-dot legend-dot--pump" /> Pump</span>
        <span><i className="legend-diamond" /> Valve</span>
        <span><i className="legend-dot legend-dot--sensor" /> Virtual sensor</span>
        <span className="twin-map__legend-note">
          Buildings and streets are designed visualization context; hydraulic assets and displayed readings come from network{" "}
          {props.network.network_id}, model {props.network.model_version}. Layout is synthetic and not geographic.
        </span>
      </div>
    </section>
  );
}

interface SceneProps extends CityTwinSceneProps {
  zones: CityZoneDefinition[];
  activeZone: CityZoneDefinition | null;
  showSensors: boolean;
  viewMode: "city" | "district" | "network";
}

function Scene({
  network,
  records,
  sensors,
  comparisons,
  scenario,
  zones,
  activeZone,
  selectedAssetId,
  selectedSensorId,
  showSensors,
  viewMode,
  onSelectZone,
  onSelectAsset,
  onSelectSensor,
}: SceneProps) {
  const controls = useRef<OrbitControlsImpl>(null);
  const goalPosition = useRef(new Vector3(0, 132, 154));
  const goalTarget = useRef(new Vector3(0, 0, 0));
  const recordsByAsset = useMemo(
    () => new Map(records.map((record) => [record.asset_id, record])),
    [records],
  );
  const currentComparisons = useMemo(
    () => new Map(comparisons.filter((item) => item.affected).map((item) => [item.asset_id, item])),
    [comparisons],
  );
  const positions = useMemo(() => buildNetworkPositions(network), [network]);
  const assetPositions = useMemo(
    () => buildAssetPositions(network, positions),
    [network, positions],
  );
  const networkView = viewMode === "network";
  const pipes = useMemo(
    () => network.pipes.map((pipe) => ({
      id: pipe.id,
      from: pipe.start_node_id,
      to: pipe.end_node_id,
      diameter: pipe.diameter_m,
    })),
    [network],
  );

  useEffect(() => {
    const target = activeZone
      ? districtLayout(activeZone.id).center
      : ([0, 0, 0] as [number, number, number]);
    goalTarget.current.set(target[0], target[1], target[2]);
    const height = networkView ? (activeZone ? 45 : 76) : activeZone ? 61 : 132;
    const distance = networkView ? (activeZone ? 58 : 104) : activeZone ? 76 : 154;
    goalPosition.current.set(target[0], target[1] + height, target[2] + distance);
  }, [activeZone, networkView]);

  useFrame((_, delta) => {
    const orbit = controls.current;
    if (!orbit) return;
    const blend = 1 - Math.exp(-delta * 2.8);
    orbit.target.lerp(goalTarget.current, blend);
    orbit.object.position.lerp(goalPosition.current, blend);
    orbit.update();
  });

  const visibleAssetIds = useMemo(
    () => (activeZone ? new Set(activeZone.assetIds) : null),
    [activeZone],
  );
  return (
    <>
      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={38}
        maxDistance={245}
        maxPolarAngle={Math.PI * 0.48}
      />
      <CityEnvironment
        zones={zones}
        activeZoneId={activeZone?.id ?? null}
        networkView={networkView}
      />
      {zones.map((zone) => (
        <District
          key={zone.id}
          zone={zone}
          active={activeZone?.id === zone.id}
          dimmed={activeZone !== null && activeZone.id !== zone.id}
          networkView={networkView}
          onSelect={() => onSelectZone(zone.id)}
        />
      ))}
      {network.reservoirs.map((reservoir) => {
        const position = positions.get(reservoir.id);
        if (!position) return null;
        return (
          <SourceReservoir
            key={reservoir.id}
            id={reservoir.id}
            position={position}
            head={reservoir.base_head_m}
            selected={selectedAssetId === reservoir.id}
            networkView={networkView}
            onSelect={() => onSelectAsset("reservoir", reservoir.id)}
          />
        );
      })}
      {network.tanks.map((tank) => {
        const position = positions.get(tank.id);
        if (!position) return null;
        return (
          <TankAsset
            key={tank.id}
            tank={tank}
            position={position}
            level={numberValue(recordsByAsset.get(tank.id)?.metrics.water_level?.value)}
            selected={selectedAssetId === tank.id}
            onSelect={() => onSelectAsset("tank", tank.id)}
          />
        );
      })}
      {network.pumps.map((pump) => {
        const start = positions.get(pump.start_node_id);
        const end = positions.get(pump.end_node_id);
        if (!start || !end) return null;
        const comparison = currentComparisons.get(pump.id);
        return (
          <PumpAsset
            key={pump.id}
            pump={pump}
            start={start}
            end={end}
            record={recordsByAsset.get(pump.id)}
            selected={selectedAssetId === pump.id}
            faultTarget={scenario.target_asset_id === pump.id}
            affected={Boolean(comparison)}
            networkView={networkView}
            onSelect={() => onSelectAsset("pump", pump.id)}
          />
        );
      })}
      {network.valves.map((valve) => {
        const start = positions.get(valve.start_node_id);
        const end = positions.get(valve.end_node_id);
        if (!start || !end) return null;
        const comparison = currentComparisons.get(valve.id);
        return (
          <ValveAsset
            key={valve.id}
            valve={valve}
            start={start}
            end={end}
            record={recordsByAsset.get(valve.id)}
            selected={selectedAssetId === valve.id}
            faultTarget={scenario.target_asset_id === valve.id}
            affected={Boolean(comparison)}
            networkView={networkView}
            onSelect={() => onSelectAsset("valve", valve.id)}
          />
        );
      })}
      {networkView && pipes.map((pipe) => {
        const start = positions.get(pipe.from);
        const end = positions.get(pipe.to);
        if (!start || !end) return null;
        const record = recordsByAsset.get(pipe.id);
        const flow = numberValue(record?.metrics.flow_rate?.value);
        const velocity = numberValue(record?.metrics.velocity?.value);
        const comparison = currentComparisons.get(pipe.id);
        const selected = selectedAssetId === pipe.id;
        const faultTarget = scenario.target_asset_id === pipe.id;
        const affected = Boolean(comparison);
        const inZone = visibleAssetIds === null ||
          visibleAssetIds.has(pipe.id) ||
          Boolean(activeZone?.crossBoundaryLinks.includes(pipe.id));
        if (!inZone && !selected && !faultTarget && !affected) return null;
        return (
          <HydraulicPipe
            key={pipe.id}
            id={pipe.id}
            start={start}
            end={end}
            diameter={pipe.diameter}
            flow={flow}
            velocity={velocity}
            selected={selected}
            faultTarget={faultTarget}
            affected={affected}
            opacity={inZone ? 1 : 0.82}
            onSelect={() => onSelectAsset("pipe", pipe.id)}
          />
        );
      })}
      {network.junctions.map((junction) => {
        const position = positions.get(junction.id);
        if (!position) return null;
        const record = recordsByAsset.get(junction.id);
        const pressure = numberValue(record?.metrics.pressure?.value);
        const isDimmed = activeZone !== null && junction.zone_id !== activeZone.id &&
          !activeZone.assetIds.includes(junction.id);
        const comparison = currentComparisons.get(junction.id);
        return (
          <HydraulicNode
            key={junction.id}
            id={junction.id}
            position={position}
            pressure={pressure}
            selected={selectedAssetId === junction.id}
            affected={Boolean(comparison)}
            opacity={isDimmed ? 0.2 : 1}
            networkView={networkView}
            onSelect={() => onSelectAsset("junction", junction.id)}
          />
        );
      })}
      {showSensors && sensors.map((sensor) => {
        const position = assetPositions.get(sensor.asset_id);
        if (!position) return null;
        if (
          activeZone &&
          !activeZone.assetIds.includes(sensor.asset_id) &&
          !activeZone.crossBoundaryLinks.includes(sensor.asset_id)
        ) return null;
        const hostType = assetTypeFor(network, sensor.asset_id);
        return (
          <SensorMarker
            key={`${sensor.sensor_id}-${sensor.timestamp}`}
            sensor={sensor}
            position={position}
            selected={selectedSensorId === sensor.sensor_id}
            networkView={networkView}
            hostType={hostType}
            onSelect={() => onSelectSensor(sensor.sensor_id)}
          />
        );
      })}
    </>
  );
}

function District({
  zone,
  active,
  dimmed,
  networkView,
  onSelect,
}: {
  zone: CityZoneDefinition;
  active: boolean;
  dimmed: boolean;
  networkView: boolean;
  onSelect: () => void;
}) {
  const layout = districtLayout(zone.id);
  return (
    <group position={layout.center}>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.08, 0]}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
      >
        <planeGeometry args={[74, 62]} />
        <meshStandardMaterial
          color={active ? "#a5b18c" : "#93a184"}
          transparent
          opacity={networkView ? 0.08 : active ? 0.28 : 0.08}
          side={DoubleSide}
          depthWrite={!networkView}
        />
      </mesh>
      <mesh position={[0, 0.02, -30]}>
        <boxGeometry args={[72, 0.14, 0.24]} />
        <meshStandardMaterial
          color={active ? "#7e8d68" : "#89927e"}
          transparent={networkView}
          opacity={networkView ? 0.18 : dimmed ? 0.42 : 0.9}
          depthWrite={!networkView}
        />
      </mesh>
      <mesh position={[0, 0.02, 30]}>
        <boxGeometry args={[72, 0.14, 0.24]} />
        <meshStandardMaterial
          color={active ? "#7e8d68" : "#89927e"}
          transparent={networkView}
          opacity={networkView ? 0.18 : dimmed ? 0.42 : 0.9}
          depthWrite={!networkView}
        />
      </mesh>
      <mesh position={[-36, 0.02, 0]}>
        <boxGeometry args={[0.24, 0.14, 60]} />
        <meshStandardMaterial color={active ? "#7e8d68" : "#89927e"} transparent={networkView} opacity={networkView ? 0.18 : 0.9} depthWrite={!networkView} />
      </mesh>
      <mesh position={[36, 0.02, 0]}>
        <boxGeometry args={[0.24, 0.14, 60]} />
        <meshStandardMaterial color={active ? "#7e8d68" : "#89927e"} transparent={networkView} opacity={networkView ? 0.18 : 0.9} depthWrite={!networkView} />
      </mesh>
      {active && (
        <SceneLabel
          text={`${layout.code} · ${zone.name}`}
          position={[-27, 0.7, -27]}
          selected
        />
      )}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.01, 0]}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
      >
        <planeGeometry args={[74, 62]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} side={DoubleSide} />
      </mesh>
    </group>
  );
}

function SourceReservoir({
  id,
  position,
  head,
  selected,
  networkView,
  onSelect,
}: {
  id: string;
  position: Vector3;
  head: number;
  selected: boolean;
  networkView: boolean;
  onSelect: () => void;
}) {
  return (
    <group position={[position.x, 0, position.z]}>
      <mesh
        position={[0, 0.04, 0]}
        receiveShadow
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
      >
        <boxGeometry args={[11, 0.3, 9]} />
        <meshStandardMaterial color="#777e76" roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.34, 0]}>
        <boxGeometry args={[9.9, 0.16, 7.9]} />
        <meshStandardMaterial color="#a9b2a7" roughness={0.76} />
      </mesh>
      <mesh position={[0, 0.45, 0]}>
        <boxGeometry args={[8.6, 0.12, 6.6]} />
        <meshStandardMaterial
          color={selected ? "#c28d3b" : "#477d83"}
          roughness={0.28}
          metalness={0.12}
          transparent
          opacity={networkView ? 0.62 : 0.94}
        />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * 4.7, 0.58, 0]}>
          <boxGeometry args={[0.24, 0.62, 9]} />
          <meshStandardMaterial color="#b7b7aa" roughness={0.78} />
        </mesh>
      ))}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[0, 0.58, side * 3.8]}>
          <boxGeometry args={[9.5, 0.62, 0.24]} />
          <meshStandardMaterial color="#b7b7aa" roughness={0.78} />
        </mesh>
      ))}
      <mesh position={[0, 0.62, 0]}>
        <boxGeometry args={[8.1, 0.06, 0.06]} />
        <meshStandardMaterial color="#c6d9d4" roughness={0.42} />
      </mesh>
      {selected && (
        <SceneLabel text={`${id} · SOURCE RESERVOIR · ${head.toFixed(1)} m head`} position={[0, 2.2, 0]} selected />
      )}
    </group>
  );
}

function TankAsset({
  tank,
  position,
  level,
  selected,
  onSelect,
}: {
  tank: WaterNetworkConfig["tanks"][number];
  position: Vector3;
  level: number | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const radius = Math.max(3, tank.diameter_m * 0.36);
  const shellHeight = Math.max(4, (tank.maximum_level_m - tank.minimum_level_m) * 0.82);
  const supportHeight = 10.5;
  const tankY = supportHeight + shellHeight / 2;
  const fillRatio = level === null
    ? 0
    : Math.max(0, Math.min(1, (level - tank.minimum_level_m) /
      (tank.maximum_level_m - tank.minimum_level_m)));
  const fillHeight = Math.max(0.06, fillRatio * (shellHeight - 0.35));
  const legs = [-1, 1].flatMap((x) => [-1, 1].map((z) => [x * radius * 0.62, z * radius * 0.62] as const));

  return (
    <group position={[position.x, 0, position.z]}>
      <mesh position={[0, 0.1, 0]} receiveShadow>
        <cylinderGeometry args={[radius + 1.1, radius + 1.35, 0.2, 32]} />
        <meshStandardMaterial color="#8f958b" roughness={0.9} />
      </mesh>
      {legs.map(([x, z], index) => (
        <group key={index}>
          <mesh position={[x, supportHeight / 2, z]} castShadow>
            <cylinderGeometry args={[0.24, 0.32, supportHeight, 10]} />
            <meshStandardMaterial color="#66716f" metalness={0.68} roughness={0.42} />
          </mesh>
          <mesh position={[x * 0.76, supportHeight * 0.55, z * 0.76]} rotation={[0, 0, Math.PI / 5]} castShadow>
            <boxGeometry args={[0.16, supportHeight * 0.58, 0.16]} />
            <meshStandardMaterial color="#747f7c" metalness={0.58} roughness={0.48} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, tankY, 0]} castShadow onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }} onPointerOver={(event) => {
        event.stopPropagation();
        document.body.style.cursor = "pointer";
      }} onPointerOut={() => {
        document.body.style.cursor = "";
      }}>
        <cylinderGeometry args={[radius, radius * 1.03, shellHeight, 32, 1, false]} />
        <meshStandardMaterial
          color={selected ? "#bc8c44" : "#809394"}
          metalness={0.52}
          roughness={0.42}
        />
      </mesh>
      <mesh position={[0, supportHeight + fillHeight / 2, 0]}>
        <cylinderGeometry args={[radius * 0.91, radius * 0.91, fillHeight, 28]} />
        <meshStandardMaterial color="#4d8e9a" roughness={0.24} metalness={0.12} transparent opacity={0.78} />
      </mesh>
      <mesh position={[0, supportHeight + shellHeight + 0.12, 0]} castShadow>
        <cylinderGeometry args={[radius * 1.04, radius * 1.04, 0.24, 32]} />
        <meshStandardMaterial color="#687779" metalness={0.56} roughness={0.42} />
      </mesh>
      <mesh position={[0, supportHeight + shellHeight + 0.34, 0]}>
        <cylinderGeometry args={[0.45, 0.45, 0.24, 12]} />
        <meshStandardMaterial color="#536362" metalness={0.62} roughness={0.38} />
      </mesh>
      <mesh position={[radius * 0.82, tankY, 0]}>
        <boxGeometry args={[0.22, shellHeight + 0.7, 0.22]} />
        <meshStandardMaterial color="#606c6a" metalness={0.56} roughness={0.48} />
      </mesh>
      {selected && (
        <SceneLabel
          text={`${tank.id} · ${level === null ? "LEVEL UNAVAILABLE" : `${level.toFixed(2)} m LEVEL`}`}
          position={[0, supportHeight + shellHeight + 2.3, 0]}
          selected
        />
      )}
    </group>
  );
}

function HydraulicPipe({
  id,
  start,
  end,
  diameter,
  flow,
  velocity,
  selected,
  faultTarget,
  affected,
  opacity,
  onSelect,
}: {
  id: string;
  start: Vector3;
  end: Vector3;
  diameter: number;
  flow: number | null;
  velocity: number | null;
  selected: boolean;
  faultTarget: boolean;
  affected: boolean;
  opacity: number;
  onSelect: () => void;
}) {
  const pipeStart = useMemo(() => new Vector3(start.x, -2.65, start.z), [start]);
  const pipeEnd = useMemo(() => new Vector3(end.x, -2.65, end.z), [end]);
  const direction = useMemo(
    () => new Vector3().subVectors(pipeEnd, pipeStart),
    [pipeEnd, pipeStart],
  );
  const midpoint = useMemo(
    () => new Vector3().addVectors(pipeStart, pipeEnd).multiplyScalar(0.5),
    [pipeEnd, pipeStart],
  );
  const orientation = useMemo(
    () => new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.clone().normalize()),
    [direction],
  );
  const radius = Math.max(0.18, Math.min(0.38, diameter * 1.1));
  const color = selected ? "#f59e0b" : faultTarget ? "#dc2626" : affected ? "#d97706" :
    flow === null ? "#46585a" : "#40575d";
  const duration = Math.max(1.0, 5.2 - Math.min(1, Math.abs(velocity ?? 0) / 1.5) * 4.0);

  return (
    <group>
      {(selected || faultTarget || affected) && (
        <mesh position={midpoint} quaternion={orientation} renderOrder={10}>
          <cylinderGeometry args={[radius * 1.85, radius * 1.85, direction.length(), 12]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={faultTarget ? 0.52 : 0.26}
            depthTest={false}
            depthWrite={false}
          />
        </mesh>
      )}
      <mesh
        position={midpoint}
        quaternion={orientation}
        renderOrder={10}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
      >
        <cylinderGeometry args={[radius * 1.3, radius * 1.3, direction.length(), 16]} />
        <meshStandardMaterial
          color={color}
          metalness={0.32}
          roughness={0.58}
          transparent
          opacity={opacity}
          depthTest={false}
          depthWrite={opacity > 0.5}
        />
      </mesh>
      <mesh position={midpoint} quaternion={orientation} renderOrder={10}>
        <cylinderGeometry args={[radius * 0.7, radius * 0.7, direction.length() - 0.3, 12]} />
        <meshStandardMaterial color="#4b9296" metalness={0.12} roughness={0.32} depthTest={false} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          position={new Vector3().lerpVectors(pipeStart, pipeEnd, side < 0 ? 0.08 : 0.92)}
          quaternion={orientation}
          renderOrder={10}
          onClick={(event) => {
            event.stopPropagation();
            onSelect();
          }}
        >
          <cylinderGeometry args={[radius * 1.52, radius * 1.52, 0.5, 16]} />
          <meshStandardMaterial color="#737d77" metalness={0.42} roughness={0.45} depthTest={false} />
        </mesh>
      ))}
      {flow !== null && Math.abs(flow) > 1e-8 && (
        <FlowParticle
          start={pipeStart}
          end={pipeEnd}
          reverse={flow < 0}
          duration={duration}
          opacity={opacity}
        />
      )}
      {selected && (
        <SceneLabel
          text={`${id} · ${diameter.toFixed(2)} m · ${flow === null ? "FLOW UNAVAILABLE" : `${(Math.abs(flow) * 1000).toFixed(1)} L/s`}`}
          position={[midpoint.x, -1.35, midpoint.z]}
          selected
        />
      )}
    </group>
  );
}

function PumpAsset({
  pump,
  start,
  end,
  record,
  selected,
  faultTarget,
  affected,
  networkView,
  onSelect,
}: {
  pump: WaterNetworkConfig["pumps"][number];
  start: Vector3;
  end: Vector3;
  record: WaterRecord | undefined;
  selected: boolean;
  faultTarget: boolean;
  affected: boolean;
  networkView: boolean;
  onSelect: () => void;
}) {
  const midpoint = new Vector3().addVectors(start, end).multiplyScalar(0.5);
  const direction = new Vector3().subVectors(end, start);
  const angle = Math.atan2(direction.x, direction.z);
  const status = typeof record?.metrics.status?.value === "string"
    ? record.metrics.status.value
    : "UNKNOWN";
  const equipmentColor = status === "CLOSED" ? "#777c77" : "#527f83";
  const alertColor = faultTarget || affected ? "#b9684b" : "#74827e";

  return (
    <group position={[midpoint.x, 0, midpoint.z]} rotation={[0, angle, 0]}>
      <mesh position={[0, 0.12, 0]} receiveShadow>
        <boxGeometry args={[6.8, 0.28, 4.2]} />
        <meshStandardMaterial color="#8f9388" roughness={0.88} />
      </mesh>
      <mesh position={[-0.95, 1.22, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.66, 0.66, 2.3, 20]} />
        <meshStandardMaterial color={equipmentColor} metalness={0.64} roughness={0.4} />
      </mesh>
      {[-1.85, -1.45, -1.05, -0.65, -0.25].map((x) => (
        <mesh key={x} position={[x, 1.22, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.73, 0.73, 0.1, 16]} />
          <meshStandardMaterial color="#687775" metalness={0.72} roughness={0.38} />
        </mesh>
      ))}
      <mesh position={[0.82, 1.15, 0]} castShadow>
        <sphereGeometry args={[0.88, 18, 14]} />
        <meshStandardMaterial color={faultTarget ? "#a7624e" : "#718a89"} metalness={0.56} roughness={0.35} />
      </mesh>
      <mesh position={[1.28, 1.1, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.3, 0.42, 0.78, 16]} />
        <meshStandardMaterial color="#667572" metalness={0.58} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0.43, 0]} castShadow>
        <boxGeometry args={[3.9, 0.38, 2.2]} />
        <meshStandardMaterial color="#5e6967" metalness={0.56} roughness={0.5} />
      </mesh>
      <mesh position={[0, 1.15, 0]} onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }} onPointerOver={(event) => {
        event.stopPropagation();
        document.body.style.cursor = "pointer";
      }} onPointerOut={() => {
        document.body.style.cursor = "";
      }}>
        <boxGeometry args={[5.2, 2.8, 3.5]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {(faultTarget || affected || selected) && (
        <mesh position={[0, 0.28, 0]}>
          <torusGeometry args={[2.8, 0.1, 8, 36]} />
          <meshStandardMaterial color={selected ? "#c18a3d" : alertColor} metalness={0.4} />
        </mesh>
      )}
      {selected && (
        <SceneLabel
          text={`${pump.id} · ${status}${networkView ? " · PUMP STATION" : ""}`}
          position={[0, 3.2, 0]}
          selected
        />
      )}
    </group>
  );
}

function ValveAsset({
  valve,
  start,
  end,
  record,
  selected,
  faultTarget,
  affected,
  networkView,
  onSelect,
}: {
  valve: WaterNetworkConfig["valves"][number];
  start: Vector3;
  end: Vector3;
  record: WaterRecord | undefined;
  selected: boolean;
  faultTarget: boolean;
  affected: boolean;
  networkView: boolean;
  onSelect: () => void;
}) {
  const midpoint = new Vector3().addVectors(start, end).multiplyScalar(0.5);
  const direction = new Vector3().subVectors(end, start);
  const angle = Math.atan2(direction.x, direction.z);
  const status = typeof record?.metrics.status?.value === "string"
    ? record.metrics.status.value
    : "UNKNOWN";
  const color = faultTarget ? "#b9684b" : selected ? "#be8b42" : "#667370";

  return (
    <group position={[midpoint.x, 0, midpoint.z]} rotation={[0, angle, 0]}>
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <boxGeometry args={[3.4, 0.2, 2.8]} />
        <meshStandardMaterial color="#898d82" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[1.1, 1.1, 0.18, 24]} />
        <meshStandardMaterial color={selected ? "#be8b42" : "#626e6b"} metalness={0.52} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.3, 0]}>
        <cylinderGeometry args={[0.8, 0.8, 0.05, 24]} />
        <meshStandardMaterial color="#92968b" metalness={0.38} roughness={0.54} />
      </mesh>
      {networkView && (
        <>
          <mesh position={[0, -0.95, 0]}>
            <boxGeometry args={[2.5, 1.85, 2.15]} />
            <meshStandardMaterial color="#555e59" roughness={0.92} />
          </mesh>
          <mesh position={[0, -1.85, 0]}>
            <cylinderGeometry args={[0.38, 0.55, 1.2, 16]} />
            <meshStandardMaterial color={status === "CLOSED" ? "#766b61" : "#78908c"} metalness={0.6} roughness={0.42} />
          </mesh>
          <mesh position={[0, -1.05, 0]}>
            <cylinderGeometry args={[0.19, 0.19, 1.4, 12]} />
            <meshStandardMaterial color="#737d78" metalness={0.7} roughness={0.42} />
          </mesh>
          <mesh position={[0, -0.32, 0]}>
            <torusGeometry args={[0.52, 0.08, 6, 20]} />
            <meshStandardMaterial color="#858f8b" metalness={0.68} roughness={0.38} />
          </mesh>
        </>
      )}
      {(faultTarget || affected) && (
        <mesh position={[0, 0.34, 0]}>
          <torusGeometry args={[1.35, 0.1, 8, 32]} />
          <meshStandardMaterial color={color} />
        </mesh>
      )}
      <mesh position={[0, 0.45, 0]} onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }} onPointerOver={(event) => {
        event.stopPropagation();
        document.body.style.cursor = "pointer";
      }} onPointerOut={() => {
        document.body.style.cursor = "";
      }}>
        <cylinderGeometry args={[1.35, 1.35, 0.9, 20]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {selected && (
        <SceneLabel
          text={`${valve.id} · ${valve.valve_type} · ${status}`}
          position={[0, networkView ? 1.3 : 1.55, 0]}
          selected
        />
      )}
    </group>
  );
}

function FlowParticle({
  start,
  end,
  reverse,
  duration,
  opacity,
}: {
  start: Vector3;
  end: Vector3;
  reverse: boolean;
  duration: number;
  opacity: number;
}) {
  const particle = useRef<import("three").Mesh>(null);
  const from = reverse ? end : start;
  const to = reverse ? start : end;
  const direction = useMemo(() => new Vector3().subVectors(to, from).normalize(), [from, to]);
  const rotation = useMemo(
    () => new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction),
    [direction],
  );

  useFrame(({ clock }) => {
    if (!particle.current) return;
    const t = (clock.elapsedTime / duration) % 1;
    particle.current.position.lerpVectors(from, to, t);
    particle.current.quaternion.copy(rotation);
  });

  return (
    <mesh ref={particle} position={from} scale={0.72} renderOrder={11}>
      <coneGeometry args={[0.26, 0.9, 8]} />
      <meshStandardMaterial
        color="#b4d7d1"
        metalness={0.1}
        roughness={0.32}
        transparent
        opacity={opacity}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  );
}

function HydraulicNode({
  id,
  position,
  pressure,
  selected,
  affected,
  opacity,
  networkView,
  onSelect,
}: {
  id: string;
  position: Vector3;
  pressure: number | null;
  selected: boolean;
  affected: boolean;
  opacity: number;
  networkView: boolean;
  onSelect: () => void;
}) {
  const fittingColor = pressure === null ? "#697674" :
    pressure < 10 ? "#aa6251" : pressure < 20 ? "#ad8a53" : "#5c8380";
  const opacityMaterial = (color: string) => (
    <meshStandardMaterial
      color={color}
      roughness={0.76}
      transparent={opacity < 1 || networkView}
      opacity={opacity * (networkView ? 0.9 : 1)}
    />
  );
  return (
    <group
      position={[position.x, 0, position.z]}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      onPointerOver={(event) => {
        event.stopPropagation();
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        document.body.style.cursor = "";
      }}
    >
      <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.15, 1.27, 0.12, 24]} />
        {opacityMaterial(selected ? "#aa874c" : "#818880")}
      </mesh>
      <mesh position={[0, 0.1, 0]}>
        <cylinderGeometry args={[0.85, 0.85, 0.08, 24]} />
        {opacityMaterial(selected ? "#c1a06b" : "#5a625f")}
      </mesh>
      {[-0.36, 0, 0.36].map((offset) => (
        <mesh key={offset} position={[offset, 0.16, 0]}>
          <boxGeometry args={[0.04, 0.03, 1.1]} />
          {opacityMaterial("#a6aaa0")}
        </mesh>
      ))}
      {networkView && (
        <>
          <mesh position={[0, -1.32, 0]}>
            <cylinderGeometry args={[0.58, 0.7, 2.7, 16, 1, true]} />
            {opacityMaterial("#505b58")}
          </mesh>
          <mesh position={[0, -2.65, 0]}>
            <sphereGeometry args={[0.76, 16, 12]} />
            {opacityMaterial(fittingColor)}
          </mesh>
          <mesh position={[0, -0.02, 0]}>
            <torusGeometry args={[0.72, 0.12, 8, 24]} />
            {opacityMaterial(affected ? "#c7774d" : "#727d79")}
          </mesh>
        </>
      )}
      {(selected || affected) && (
        <mesh position={[0, networkView ? -0.12 : 0.2, 0]}>
          <torusGeometry args={[1.4, 0.08, 8, 32]} />
          <meshStandardMaterial color={selected ? "#bb8b45" : "#b9694e"} transparent opacity={0.8} />
        </mesh>
      )}
      {selected && (
        <SceneLabel
          text={`${id} · ${pressure === null ? "PRESSURE UNAVAILABLE" : `${pressure.toFixed(1)} m`}`}
          position={[0, networkView ? 1.3 : 1.1, 0]}
          selected
        />
      )}
    </group>
  );
}

function SensorMarker({
  sensor,
  position,
  selected,
  networkView,
  hostType,
  onSelect,
}: {
  sensor: WaterSensorObservation;
  position: Vector3;
  selected: boolean;
  networkView: boolean;
  hostType: "pipe" | "pump" | "valve" | "tank" | "reservoir" | "junction";
  onSelect: () => void;
}) {
  const health = sensorHealth(sensor);
  const ring = useRef<import("three").Mesh>(null);
  const ringMaterial = useRef<import("three").MeshStandardMaterial>(null);
  const color = health === "healthy" ? "#4c8f89" :
    health === "noisy" || health === "drifting" ? "#b0874b" : "#a95245";
  const mountHeight = hostType === "tank"
    ? 13.8
    : hostType === "pump"
      ? 2.8
      : hostType === "pipe"
        ? networkView ? -2.15 : 0.72
        : hostType === "valve" || hostType === "junction"
          ? 0.6
          : 0.8;

  useFrame(({ clock }) => {
    if (!ring.current || !ringMaterial.current) return;
    const pulse = health === "healthy" ? 0.035 : 0.1;
    const phase = (Math.sin(clock.elapsedTime * (health === "healthy" ? 1.1 : 2.2)) + 1) / 2;
    ring.current.scale.setScalar(1 + phase * pulse);
    ringMaterial.current.opacity = health === "healthy" ? 0.45 : 0.32 + phase * 0.28;
  });

  return (
    <group position={[position.x, mountHeight, position.z]}>
      <mesh position={[0, -0.24, 0]} castShadow>
        <boxGeometry args={[0.92, 0.42, 0.72]} />
        <meshStandardMaterial color="#5f6c68" metalness={0.42} roughness={0.52} />
      </mesh>
      <mesh
        position={[0, 0.12, 0]}
        onClick={(event) => {
          event.stopPropagation();
          onSelect();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          document.body.style.cursor = "pointer";
        }}
        onPointerOut={() => {
          document.body.style.cursor = "";
        }}
      >
        <boxGeometry args={[0.62, 0.55, 0.54]} />
        <meshStandardMaterial color={selected ? "#b48a4b" : "#82918d"} metalness={0.55} roughness={0.36} />
      </mesh>
      <mesh position={[0, 0.48, 0.1]}>
        <boxGeometry args={[0.45, 0.08, 0.34]} />
        <meshStandardMaterial color="#52615e" metalness={0.64} roughness={0.34} />
      </mesh>
      <mesh ref={ring} position={[0, 0.16, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.64, 0.055, 8, 32]} />
        <meshStandardMaterial
          ref={ringMaterial}
          color={color}
          transparent
          opacity={health === "healthy" ? 0.45 : 0.55}
          roughness={0.44}
        />
      </mesh>
      <mesh position={[0, -0.05, 0.35]}>
        <cylinderGeometry args={[0.07, 0.07, 0.34, 8]} />
        <meshStandardMaterial color="#76837e" metalness={0.56} roughness={0.46} />
      </mesh>
      {selected && (
        <SceneLabel text={`${sensor.sensor_id} · ${sensor.quality_status}`} position={[0, 1.2, 0]} selected />
      )}
    </group>
  );
}

function SceneLabel({
  text,
  position,
  selected = false,
  onSelect,
}: {
  text: string;
  position: [number, number, number];
  selected?: boolean;
  onSelect?: () => void;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Unable to create a canvas texture for a city label.");
    context.fillStyle = selected ? "rgba(255,255,255,0.96)" : "rgba(255,255,255,0.86)";
    context.fillRect(4, 4, canvas.width - 8, canvas.height - 8);
    context.strokeStyle = selected ? "#0284c7" : "#64748b";
    context.lineWidth = 5;
    context.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    context.font = selected ? "bold 34px Arial" : "bold 30px Arial";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#0f172a";
    context.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 24);
    const labelTexture = new CanvasTexture(canvas);
    labelTexture.colorSpace = SRGBColorSpace;
    return labelTexture;
  }, [selected, text]);

  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <mesh
      position={position}
      onClick={onSelect ? (event) => {
        event.stopPropagation();
        onSelect();
      } : undefined}
    >
      <planeGeometry args={[Math.max(9, Math.min(20, text.length * 0.42)), 2.25]} />
      <meshBasicMaterial
        map={texture}
        transparent
        side={DoubleSide}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  );
}

function buildNetworkPositions(network: WaterNetworkConfig): Map<string, Vector3> {
  const positions = new Map<string, Vector3>();
  Object.entries(TRUNK_POSITIONS).forEach(([id, position]) => {
    positions.set(id, new Vector3(...position));
  });
  const loopPositions: Array<[number, number]> = [
    [-14, -10],
    [0, -10],
    [14, -10],
    [14, 10],
    [-14, 10],
  ];
  for (const zone of network.zones ?? []) {
    const layout = districtLayout(zone.id);
    const [centerX, , centerZ] = layout.center;
    zone.junction_ids.forEach((id, index) => {
      if (index === 0) {
        positions.set(id, new Vector3(centerX - 30, 0, centerZ));
        return;
      }
      const [offsetX, offsetZ] = loopPositions[(index - 1) % loopPositions.length];
      positions.set(
        id,
        new Vector3(centerX + offsetX, 0, centerZ + offsetZ),
      );
    });
  }
  return positions;
}

function buildAssetPositions(
  network: WaterNetworkConfig,
  nodePositions: Map<string, Vector3>,
): Map<string, Vector3> {
  const positions = new Map<string, Vector3>();
  nodePositions.forEach((position, id) => positions.set(id, position));
  for (const link of [
    ...network.pipes,
    ...network.pumps,
    ...network.valves,
  ]) {
    const start = nodePositions.get(link.start_node_id);
    const end = nodePositions.get(link.end_node_id);
    if (start && end) positions.set(
      link.id,
      new Vector3().addVectors(start, end).multiplyScalar(0.5),
    );
  }
  return positions;
}

function assetTypeFor(
  network: WaterNetworkConfig,
  assetId: string,
): "pipe" | "pump" | "valve" | "tank" | "reservoir" | "junction" {
  if (network.pipes.some((item) => item.id === assetId)) return "pipe";
  if (network.pumps.some((item) => item.id === assetId)) return "pump";
  if (network.valves.some((item) => item.id === assetId)) return "valve";
  if (network.tanks.some((item) => item.id === assetId)) return "tank";
  if (network.reservoirs.some((item) => item.id === assetId)) return "reservoir";
  if (network.junctions.some((item) => item.id === assetId)) return "junction";
  throw new Error(`Sensor references an unmapped hydraulic asset '${assetId}'.`);
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
