import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ReactElement } from "react";
import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Object3D,
} from "three";
import type { InstancedMesh } from "three";

import type { CityZoneDefinition } from "./cityLayoutConfig";

export interface DistrictLayout {
  center: [number, number, number];
  color: string;
  code: string;
  buildingKind: "residential" | "commercial" | "industrial" | "mixed";
}

export const DISTRICT_LAYOUTS: Record<string, DistrictLayout> = {
  residential: {
    center: [-50, 0, -42],
    color: "#91a78a",
    code: "RES",
    buildingKind: "residential",
  },
  commercial: {
    center: [50, 0, -42],
    color: "#91a78a",
    code: "COM",
    buildingKind: "commercial",
  },
  industrial: {
    center: [-50, 0, 42],
    color: "#91a78a",
    code: "IND",
    buildingKind: "industrial",
  },
  mixed_use: {
    center: [50, 0, 42],
    color: "#91a78a",
    code: "MIX",
    buildingKind: "mixed",
  },
};

export function districtLayout(zoneId: string): DistrictLayout {
  const layout = DISTRICT_LAYOUTS[zoneId];
  if (!layout) throw new Error(`Missing designed scene layout for zone '${zoneId}'.`);
  return layout;
}

interface CityEnvironmentProps {
  zones: CityZoneDefinition[];
  activeZoneId: string | null;
  networkView: boolean;
}

interface InstanceTransform {
  position: [number, number, number];
  scale: [number, number, number];
  rotation: number;
  color?: string;
}

type BuildingStyle =
  | "house"
  | "apartment"
  | "office"
  | "retail"
  | "factory"
  | "civic";

interface BuildingSpec {
  id: string;
  zoneId: string;
  style: BuildingStyle;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  floors: number;
  rotation: number;
  color: string;
  roofColor: string;
}

const BUILDING_PALETTES: Record<BuildingStyle, string[]> = {
  house: ["#cdb99e", "#d9cdb6", "#b99c82", "#c5c6b8"],
  apartment: ["#b9b7ac", "#c5c0b3", "#a9b5b4", "#c8b9a5"],
  office: ["#8ea5aa", "#a6b6b5", "#879aa0", "#b7b7aa"],
  retail: ["#c9bba4", "#b9b3a5", "#c7c7b9", "#b7b9ae"],
  factory: ["#aeb6b5", "#a2abad", "#b9b7aa", "#9eacaa"],
  civic: ["#d0c8b6", "#c7c5b8", "#c9c2b3", "#b9c3bc"],
};

const ROOF_PALETTES: Record<BuildingStyle, string> = {
  house: "#6c5548",
  apartment: "#707b79",
  office: "#687a7b",
  retail: "#827767",
  factory: "#657476",
  civic: "#77776a",
};

const LOTS: Array<[number, number]> = [
  [-25, -19], [-9, -19], [9, -19], [25, -19],
  [-25, 19], [-9, 19], [9, 19], [25, 19],
];

export function CityEnvironment({
  zones,
  activeZoneId,
  networkView,
}: CityEnvironmentProps) {
  const buildings = useMemo(() => createBuildingSpecs(zones), [zones]);
  const parkTrees = useMemo(() => createParkTrees(zones), [zones]);
  const streetlights = useMemo(() => createStreetlights(), []);
  const roadMarkings = useMemo(() => createRoadMarkings(), []);
  const vehicles = useMemo(() => createVehicles(), []);

  return (
    <group>
      <Terrain networkView={networkView} />
      <RoadNetwork
        networkView={networkView}
        streetlights={streetlights}
        roadMarkings={roadMarkings}
      />
      <DistrictLandscaping
        zones={zones}
        activeZoneId={activeZoneId}
        networkView={networkView}
        treePositions={parkTrees}
      />
      <BuildingBatches
        buildings={buildings}
        activeZoneId={activeZoneId}
        networkView={networkView}
      />
      {!networkView && vehicles.map((vehicle) => (
        <ParkedVehicle key={vehicle.id} {...vehicle} />
      ))}
    </group>
  );
}

function Terrain({ networkView }: { networkView: boolean }) {
  return (
    <group>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.26, 0]}
        receiveShadow
      >
        <planeGeometry args={[240, 210, 48, 42]} />
        <meshStandardMaterial
          color="#a6ad91"
          roughness={1}
          transparent={networkView}
          opacity={networkView ? 0.12 : 1}
          depthWrite={!networkView}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.24, 0]}>
        <planeGeometry args={[228, 198]} />
        <meshStandardMaterial
          color="#b4b49b"
          roughness={1}
          transparent
          opacity={networkView ? 0.08 : 0.22}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}

interface RoadNetworkProps {
  networkView: boolean;
  streetlights: InstanceTransform[];
  roadMarkings: InstanceTransform[];
}

function RoadNetwork({ networkView, streetlights, roadMarkings }: RoadNetworkProps) {
  const verticalRoads = [
    { x: -88, width: 4.5, tier: "local" },
    { x: -50, width: 6, tier: "collector" },
    { x: 0, width: 9, tier: "arterial" },
    { x: 50, width: 6, tier: "collector" },
    { x: 88, width: 4.5, tier: "local" },
  ] as const;
  const horizontalRoads = [
    { z: -78, width: 4.5, tier: "local" },
    { z: -42, width: 6, tier: "collector" },
    { z: 0, width: 9, tier: "arterial" },
    { z: 42, width: 6, tier: "collector" },
    { z: 78, width: 4.5, tier: "local" },
  ] as const;
  const roadOpacity = networkView ? 0.3 : 1;

  return (
    <group>
      {verticalRoads.map((road) => (
        <RoadSegment
          key={`v-${road.x}`}
          position={[road.x, 0, 0]}
          width={road.width}
          length={184}
          vertical
          tier={road.tier}
          opacity={roadOpacity}
        />
      ))}
      {horizontalRoads.map((road) => (
        <RoadSegment
          key={`h-${road.z}`}
          position={[0, 0, road.z]}
          width={road.width}
          length={218}
          vertical={false}
          tier={road.tier}
          opacity={roadOpacity}
        />
      ))}
      <InstanceBatch
        instances={roadMarkings}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#e9e2c9"
        roughness={0.9}
        transparent={networkView}
        opacity={networkView ? 0.34 : 0.86}
      />
      <InstanceBatch
        instances={streetlights.map((item) => ({
          ...item,
          color: "#53605e",
        }))}
        geometry={<cylinderGeometry args={[0.075, 0.11, 1, 8]} />}
        materialColor="#ffffff"
        roughness={0.7}
        transparent={networkView}
        opacity={networkView ? 0.25 : 1}
      />
      <StreetlightHeads
        positions={streetlights}
        networkView={networkView}
      />
      <IntersectionCrossings opacity={roadOpacity} />
    </group>
  );
}

function RoadSegment({
  position,
  width,
  length,
  vertical,
  tier,
  opacity,
}: {
  position: [number, number, number];
  width: number;
  length: number;
  vertical: boolean;
  tier: "local" | "collector" | "arterial";
  opacity: number;
}) {
  const sidewalkWidth = tier === "arterial" ? 1.7 : 1.25;
  const pavementColor = tier === "arterial" ? "#4c5352" : "#59605d";
  const roadSize: [number, number, number] = vertical
    ? [width, 0.18, length]
    : [length, 0.18, width];
  const sidewalkSize: [number, number, number] = vertical
    ? [sidewalkWidth, 0.22, length]
    : [length, 0.22, sidewalkWidth];
  const edgeSize: [number, number, number] = vertical
    ? [0.14, 0.035, length]
    : [length, 0.035, 0.14];

  return (
    <group position={position}>
      <mesh position={[0, -0.025, 0]} receiveShadow>
        <boxGeometry args={roadSize} />
        <meshStandardMaterial
          color={pavementColor}
          roughness={0.96}
          transparent={opacity < 1}
          opacity={opacity}
          depthWrite={opacity >= 1}
        />
      </mesh>
      {[-1, 1].map((side) => {
        const offset = side * (width / 2 + sidewalkWidth / 2);
        const curbOffset = side * (width / 2 + 0.09);
        return (
          <group key={side}>
            <mesh
              position={vertical ? [offset, 0.06, 0] : [0, 0.06, offset]}
              receiveShadow
            >
              <boxGeometry args={sidewalkSize} />
              <meshStandardMaterial
                color="#bbb9aa"
                roughness={0.92}
                transparent={opacity < 1}
                opacity={opacity}
                depthWrite={opacity >= 1}
              />
            </mesh>
            <mesh position={vertical ? [curbOffset, 0.075, 0] : [0, 0.075, curbOffset]}>
              <boxGeometry args={edgeSize} />
              <meshStandardMaterial
                color="#d2cfc0"
                roughness={0.88}
                transparent={opacity < 1}
                opacity={opacity}
                depthWrite={opacity >= 1}
              />
            </mesh>
          </group>
        );
      })}
      {tier !== "local" && (
        <mesh position={[0, 0.075, 0]}>
          <boxGeometry args={vertical ? [0.12, 0.025, length - 4] : [length - 4, 0.025, 0.12]} />
          <meshStandardMaterial
            color="#ded9c6"
            roughness={0.9}
            transparent={opacity < 1}
            opacity={opacity * 0.8}
            depthWrite={opacity >= 1}
          />
        </mesh>
      )}
    </group>
  );
}

function IntersectionCrossings({ opacity }: { opacity: number }) {
  const crossings = useMemo(() => {
    const instances: InstanceTransform[] = [];
    const roads = [-88, -50, 0, 50, 88];
    for (const x of roads) {
      for (const z of [-78, -42, 0, 42, 78]) {
        if (x !== 0 && z !== 0) continue;
        for (let index = 0; index < 8; index += 1) {
          const offset = (index - 3.5) * 0.68;
          instances.push({
            position: x === 0
              ? [x, 0.09, z + offset]
              : [x + offset, 0.09, z],
            scale: x === 0 ? [8.2, 0.025, 0.34] : [0.34, 0.025, 8.2],
            rotation: 0,
          });
        }
      }
    }
    return instances;
  }, []);

  return (
    <InstanceBatch
      instances={crossings}
      geometry={<boxGeometry args={[1, 1, 1]} />}
      materialColor="#e6e1d2"
      roughness={0.9}
      transparent={opacity < 1}
      opacity={opacity}
    />
  );
}

function StreetlightHeads({
  positions,
  networkView,
}: {
  positions: InstanceTransform[];
  networkView: boolean;
}) {
  const arms = positions.map((item) => ({
    position: [item.position[0] + 0.42, 6.25, item.position[2]],
    scale: [0.9, 0.1, 0.1],
    rotation: 0,
  } satisfies InstanceTransform));
  const fixtures = positions.map((item) => ({
    position: [item.position[0] + 0.84, 6.16, item.position[2]],
    scale: [0.38, 0.18, 0.26],
    rotation: 0,
  } satisfies InstanceTransform));
  return (
    <>
      <InstanceBatch
        instances={arms}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#53605e"
        roughness={0.7}
        transparent={networkView}
        opacity={networkView ? 0.25 : 1}
      />
      <InstanceBatch
        instances={fixtures}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#d8d0b8"
        roughness={0.55}
        transparent={networkView}
        opacity={networkView ? 0.25 : 1}
      />
    </>
  );
}

function DistrictLandscaping({
  zones,
  activeZoneId,
  networkView,
  treePositions,
}: {
  zones: CityZoneDefinition[];
  activeZoneId: string | null;
  networkView: boolean;
  treePositions: InstanceTransform[];
}) {
  const trunks = treePositions.map((tree) => ({
    position: [tree.position[0], 2.2, tree.position[2]],
    scale: [0.34, 4.4, 0.34],
    rotation: tree.rotation,
    color: "#685744",
  } satisfies InstanceTransform));
  const canopies = treePositions.map((tree) => ({
    position: [tree.position[0], 5.25, tree.position[2]],
    scale: [2.4, 3.0, 2.25],
    rotation: tree.rotation,
    color: tree.color,
  } satisfies InstanceTransform));

  return (
    <group>
      {zones.map((zone) => {
        const layout = districtLayout(zone.id);
        const active = activeZoneId === zone.id;
        return (
          <group key={zone.id} position={layout.center}>
            <mesh position={[0, -0.12, 0]} receiveShadow>
              <boxGeometry args={[72, 0.08, 60]} />
              <meshStandardMaterial
                color={active ? "#a3ad8b" : "#9ca68d"}
                roughness={1}
                transparent={networkView}
                opacity={networkView ? 0.1 : 0.58}
                depthWrite={!networkView}
              />
            </mesh>
            <mesh position={[0, 0.015, 0]}>
              <boxGeometry args={[72, 0.08, 0.28]} />
              <meshStandardMaterial
                color={active ? "#8f9b76" : "#858f7b"}
                transparent={networkView}
                opacity={networkView ? 0.25 : 0.85}
                depthWrite={!networkView}
              />
            </mesh>
            <mesh position={[0, 0.015, 0]}>
              <boxGeometry args={[0.28, 0.08, 60]} />
              <meshStandardMaterial
                color={active ? "#8f9b76" : "#858f7b"}
                transparent={networkView}
                opacity={networkView ? 0.25 : 0.85}
                depthWrite={!networkView}
              />
            </mesh>
            <ParkPlot
              position={[28, 0, 21]}
              opacity={networkView ? 0.2 : 1}
            />
          </group>
        );
      })}
      <InstanceBatch
        instances={trunks}
        geometry={<cylinderGeometry args={[0.45, 0.6, 1, 8]} />}
        materialColor="#ffffff"
        roughness={0.96}
        transparent={networkView}
        opacity={networkView ? 0.16 : 1}
      />
      <InstanceBatch
        instances={canopies}
        geometry={<icosahedronGeometry args={[1, 1]} />}
        materialColor="#ffffff"
        roughness={0.98}
        transparent={networkView}
        opacity={networkView ? 0.14 : 1}
      />
    </group>
  );
}

function ParkPlot({
  position,
  opacity,
}: {
  position: [number, number, number];
  opacity: number;
}) {
  return (
    <group position={position}>
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <boxGeometry args={[15, 0.14, 11]} />
        <meshStandardMaterial color="#728a69" roughness={1} transparent={opacity < 1} opacity={opacity} />
      </mesh>
      <mesh position={[0, 0.12, 0]}>
        <boxGeometry args={[10.5, 0.08, 1.1]} />
        <meshStandardMaterial color="#c0b89f" roughness={1} transparent={opacity < 1} opacity={opacity} />
      </mesh>
      <mesh position={[0, 0.13, 0]}>
        <boxGeometry args={[1, 0.08, 8]} />
        <meshStandardMaterial color="#c0b89f" roughness={1} transparent={opacity < 1} opacity={opacity} />
      </mesh>
    </group>
  );
}

function BuildingBatches({
  buildings,
  activeZoneId,
  networkView,
}: {
  buildings: BuildingSpec[];
  activeZoneId: string | null;
  networkView: boolean;
}) {
  const masses = buildings.map((building) => ({
    position: [building.x, building.height / 2, building.z],
    scale: [building.width, building.height, building.depth],
    rotation: building.rotation,
    color: fadedColor(
      building.color,
      networkView ? 0.72 : activeZoneId && building.zoneId !== activeZoneId ? 0.56 : 1,
    ),
  } satisfies InstanceTransform));
  const flatRoofs = buildings
    .filter((building) => building.style !== "house")
    .map((building) => ({
      position: [building.x, building.height + 0.08, building.z],
      scale: [building.width + 0.24, 0.16, building.depth + 0.24],
      rotation: building.rotation,
      color: fadedColor(
        building.roofColor,
        networkView ? 0.72 : activeZoneId && building.zoneId !== activeZoneId ? 0.56 : 1,
      ),
    } satisfies InstanceTransform));
  const gableRoofs = buildings
    .filter((building) => building.style === "house")
    .map((building) => ({
      position: [building.x, building.height, building.z],
      scale: [building.width * 1.04, 2.2, building.depth * 1.04],
      rotation: building.rotation,
      color: building.roofColor,
    } satisfies InstanceTransform));
  const windows = createWindowInstances(buildings);
  const glass = windows.map((window) => ({
    ...window,
    color: fadedColor(
      window.color ?? "#89aeb2",
      networkView ? 0.65 : activeZoneId && window.zoneId !== activeZoneId ? 0.6 : 1,
    ),
  }));
  const doors = createDoorInstances(buildings);
  const balconyDecks = createBalconyInstances(buildings, false);
  const balconyRails = createBalconyInstances(buildings, true);
  const rooftopEquipment = createRooftopEquipment(buildings);

  return (
    <group>
      <InstanceBatch
        instances={masses}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#ffffff"
        roughness={0.83}
        transparent={networkView}
        opacity={networkView ? 0.19 : 1}
        depthWrite={!networkView}
      />
      <InstanceBatch
        instances={flatRoofs}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#ffffff"
        roughness={0.78}
        transparent={networkView}
        opacity={networkView ? 0.19 : 1}
        depthWrite={!networkView}
      />
      <GableRoofBatch instances={gableRoofs} networkView={networkView} />
      <InstanceBatch
        instances={glass}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#ffffff"
        metalness={0.16}
        roughness={0.29}
        transparent
        opacity={networkView ? 0.2 : 0.96}
        depthWrite={!networkView}
      />
      <InstanceBatch
        instances={doors}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#725d4b"
        roughness={0.9}
        transparent={networkView}
        opacity={networkView ? 0.18 : 1}
      />
      <InstanceBatch
        instances={balconyDecks}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#777c78"
        roughness={0.75}
        transparent={networkView}
        opacity={networkView ? 0.18 : 1}
      />
      <InstanceBatch
        instances={balconyRails}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#687370"
        metalness={0.42}
        roughness={0.42}
        transparent={networkView}
        opacity={networkView ? 0.18 : 1}
      />
      <InstanceBatch
        instances={rooftopEquipment}
        geometry={<boxGeometry args={[1, 1, 1]} />}
        materialColor="#727c78"
        roughness={0.72}
        transparent={networkView}
        opacity={networkView ? 0.18 : 1}
      />
    </group>
  );
}

function GableRoofBatch({
  instances,
  networkView,
}: {
  instances: InstanceTransform[];
  networkView: boolean;
}) {
  const geometry = useMemo(() => createGableRoofGeometry(), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <InstanceBatch
      instances={instances}
      geometry={<primitive object={geometry} attach="geometry" />}
      materialColor="#ffffff"
      roughness={0.86}
      transparent={networkView}
      opacity={networkView ? 0.18 : 1}
      depthWrite={!networkView}
    />
  );
}

function InstanceBatch({
  instances,
  geometry,
  materialColor,
  roughness,
  metalness = 0,
  transparent = false,
  opacity = 1,
  depthWrite = !transparent,
}: {
  instances: InstanceTransform[];
  geometry: ReactElement;
  materialColor: string;
  roughness: number;
  metalness?: number;
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
}) {
  const mesh = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    if (!mesh.current) return;
    const object = new Object3D();
    const color = new Color();
    mesh.current.count = instances.length;
    instances.forEach((instance, index) => {
      object.position.set(...instance.position);
      object.scale.set(...instance.scale);
      object.rotation.set(0, instance.rotation, 0);
      object.updateMatrix();
      mesh.current?.setMatrixAt(index, object.matrix);
      if (instance.color) {
        color.set(instance.color);
        mesh.current?.setColorAt(index, color);
      }
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [instances]);

  if (instances.length === 0) return null;
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, instances.length]}
      castShadow
      receiveShadow
    >
      {geometry}
      <meshStandardMaterial
        color={materialColor}
        roughness={roughness}
        metalness={metalness}
        transparent={transparent}
        opacity={opacity}
        depthWrite={depthWrite}
      />
    </instancedMesh>
  );
}

function createBuildingSpecs(zones: CityZoneDefinition[]): BuildingSpec[] {
  const specs: BuildingSpec[] = [];
  zones.forEach((zone, zoneIndex) => {
    const layout = districtLayout(zone.id);
    const styles = stylesForDistrict(layout.buildingKind);
    LOTS.slice(0, 7).forEach(([localX, localZ], index) => {
      const style = styles[index % styles.length];
      const seed = zoneIndex * 29 + index * 13 + 7;
      const jitterX = seeded(seed) * 1.3 - 0.65;
      const jitterZ = seeded(seed + 3) * 1.1 - 0.55;
      const size = buildingDimensions(style, seed);
      specs.push({
        id: `${zone.id}-block-${index + 1}`,
        zoneId: zone.id,
        style,
        x: layout.center[0] + localX + jitterX,
        z: layout.center[2] + localZ + jitterZ,
        width: size.width,
        depth: size.depth,
        height: size.height,
        floors: size.floors,
        rotation: (index % 2) * Math.PI / 2,
        color: BUILDING_PALETTES[style][Math.floor(seeded(seed + 9) * BUILDING_PALETTES[style].length)],
        roofColor: ROOF_PALETTES[style],
      });
    });
  });
  return specs;
}

function stylesForDistrict(kind: DistrictLayout["buildingKind"]): BuildingStyle[] {
  if (kind === "residential") return ["house", "house", "apartment", "house"];
  if (kind === "commercial") return ["office", "office", "retail", "office"];
  if (kind === "industrial") return ["factory", "factory", "factory", "retail"];
  return ["apartment", "retail", "civic", "apartment", "house", "retail", "civic"];
}

function buildingDimensions(
  style: BuildingStyle,
  seed: number,
): { width: number; depth: number; height: number; floors: number } {
  const variation = seeded(seed + 1);
  if (style === "house") {
    const floors = variation > 0.66 ? 3 : 2;
    return { width: 5.5 + variation * 1.2, depth: 5.5 + seeded(seed + 2), height: floors * 2.35, floors };
  }
  if (style === "apartment") {
    const floors = 4 + Math.floor(variation * 3);
    return { width: 8.4 + variation * 1.3, depth: 8 + seeded(seed + 2) * 1.5, height: floors * 2.55, floors };
  }
  if (style === "office") {
    const floors = 7 + Math.floor(variation * 6);
    return { width: 9.5 + variation * 2.5, depth: 8.5 + seeded(seed + 2) * 2.5, height: floors * 2.7, floors };
  }
  if (style === "factory") {
    return { width: 12.5 + variation * 2, depth: 9.5 + seeded(seed + 2) * 2.5, height: 6.2 + variation * 1.5, floors: 1 };
  }
  if (style === "civic") {
    const floors = 2 + Math.floor(variation * 2);
    return { width: 12 + variation * 2, depth: 9.5 + seeded(seed + 2) * 2.5, height: floors * 3.1, floors };
  }
  const floors = 2 + Math.floor(variation * 2);
  return { width: 7.5 + variation * 2, depth: 7 + seeded(seed + 2) * 1.8, height: floors * 2.6, floors };
}

function createWindowInstances(buildings: BuildingSpec[]): Array<InstanceTransform & { zoneId: string }> {
  const result: Array<InstanceTransform & { zoneId: string }> = [];
  buildings.forEach((building) => {
    const columns = Math.max(2, Math.floor(building.width / (building.style === "house" ? 2.6 : 2.4)));
    const rows = building.style === "factory" ? 2 : Math.max(1, Math.min(7, building.floors));
    const frontDepth = building.depth / 2 + 0.08;
    const sideX = building.width / 2 + 0.08;
    for (let row = 0; row < rows; row += 1) {
      const y = Math.min(building.height - 1, 1.25 + row * 2.35);
      for (let column = 0; column < columns; column += 1) {
        const x = -building.width / 2 + ((column + 1) * building.width) / (columns + 1);
        const width = building.style === "house" ? 0.86 : 1.05;
        const height = building.style === "office" ? 1.42 : 1.08;
        const color = building.style === "office" ? "#8eafb4" : "#a6b8b2";
        result.push(windowTransform(building, x, y, frontDepth, width, height, 0.12, 0, color));
        result.push(windowTransform(building, x, y, -frontDepth, width, height, 0.12, 0, color));
      }
      if (building.style !== "house") {
        for (const side of [-1, 1]) {
          result.push(windowTransform(
            building,
            side * sideX,
            y,
            -building.depth * 0.19,
            0.9,
            1.08,
            0.12,
            Math.PI / 2,
            "#95afb0",
          ));
          result.push(windowTransform(
            building,
            side * sideX,
            y,
            building.depth * 0.19,
            0.9,
            1.08,
            0.12,
            Math.PI / 2,
            "#95afb0",
          ));
        }
      }
    }
  });
  return result;
}

function windowTransform(
  building: BuildingSpec,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  faceRotation: number,
  color: string,
): InstanceTransform & { zoneId: string } {
  const [worldX, worldZ] = rotatePoint(x, z, building.rotation, building.x, building.z);
  return {
    position: [worldX, y, worldZ],
    scale: [width, height, depth],
    rotation: building.rotation + faceRotation,
    color,
    zoneId: building.zoneId,
  };
}

function createDoorInstances(buildings: BuildingSpec[]): InstanceTransform[] {
  return buildings
    .filter((building) => building.style !== "office" && building.style !== "factory")
    .map((building) => {
      const [x, z] = rotatePoint(0, building.depth / 2 + 0.09, building.rotation, building.x, building.z);
      return {
        position: [x, 1.1, z],
        scale: [0.92, 2.1, 0.14],
        rotation: building.rotation,
        color: building.style === "house" ? "#705a48" : "#726d5e",
      };
    });
}

function createBalconyInstances(buildings: BuildingSpec[], rail: boolean): InstanceTransform[] {
  const result: InstanceTransform[] = [];
  buildings
    .filter((building) => building.style === "apartment")
    .forEach((building) => {
      const columns = Math.max(2, Math.floor(building.width / 3.1));
      for (let floor = 1; floor < building.floors; floor += 2) {
        for (let column = 0; column < columns; column += 1) {
          const x = -building.width / 2 + ((column + 1) * building.width) / (columns + 1);
          const [worldX, worldZ] = rotatePoint(
            x,
            building.depth / 2 + (rail ? 0.52 : 0.32),
            building.rotation,
            building.x,
            building.z,
          );
          result.push({
            position: [worldX, floor * 2.55 + (rail ? 1.02 : 0), worldZ],
            scale: [1.7, rail ? 0.12 : 0.16, rail ? 0.12 : 0.9],
            rotation: building.rotation,
            color: "#697673",
          });
        }
      }
    });
  return result;
}

function createRooftopEquipment(buildings: BuildingSpec[]): InstanceTransform[] {
  return buildings
    .filter((building) => building.style === "office" || building.style === "factory")
    .map((building, index) => {
      const [x, z] = rotatePoint(
        index % 2 === 0 ? -building.width * 0.2 : building.width * 0.2,
        0,
        building.rotation,
        building.x,
        building.z,
      );
      return {
        position: [x, building.height + 0.22, z],
        scale: [1.6, 0.42, 1.25],
        rotation: building.rotation,
        color: "#727e7c",
      };
    });
}

function createGableRoofGeometry() {
  const roof = new BufferGeometry();
  roof.setAttribute(
    "position",
    new Float32BufferAttribute([
      -0.5, 0, -0.5, 0.5, 0, -0.5, -0.5, 1, 0,
      0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 1, 0,
      0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 1, 0,
      -0.5, 0, 0.5, -0.5, 0, -0.5, -0.5, 1, 0,
      -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5,
      -0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5,
    ], 3),
  );
  roof.computeVertexNormals();
  return roof;
}

function createParkTrees(zones: CityZoneDefinition[]): Array<InstanceTransform & { color: string }> {
  const trees: Array<InstanceTransform & { color: string }> = [];
  zones.forEach((zone, zoneIndex) => {
    const layout = districtLayout(zone.id);
    const positions = [[-4, -2], [3, -2], [-3, 3], [4, 3]];
    positions.forEach(([x, z], index) => {
      trees.push({
        position: [layout.center[0] + 28 + x, 0, layout.center[2] + 21 + z],
        scale: [1, 1, 1],
        rotation: seeded(zoneIndex * 17 + index) * Math.PI * 2,
        color: ["#536f50", "#5d7954", "#627d55", "#4d6c4a"][index],
      });
    });
  });
  return trees;
}

function createStreetlights(): InstanceTransform[] {
  const positions: InstanceTransform[] = [];
  for (const x of [-88, -50, 0, 50, 88]) {
    for (const z of [-72, -28, 28, 72]) {
      positions.push({
        position: [x + (x < 0 ? 1.4 : -1.4), 3.5, z],
        scale: [1, 7, 1],
        rotation: 0,
      });
    }
  }
  return positions;
}

function createRoadMarkings(): InstanceTransform[] {
  const markings: InstanceTransform[] = [];
  for (const x of [-88, -50, 0, 50, 88]) {
    for (let z = -82; z <= 82; z += 8) {
      if (Math.abs(z) === 42 || z === 0 || Math.abs(z) === 78) continue;
      markings.push({
        position: [x, 0.075, z],
        scale: [0.12, 0.025, 2.6],
        rotation: 0,
      });
    }
  }
  for (const z of [-78, -42, 0, 42, 78]) {
    for (let x = -104; x <= 104; x += 8) {
      if (Math.abs(x) === 50 || x === 0 || Math.abs(x) === 88) continue;
      markings.push({
        position: [x, 0.075, z],
        scale: [2.6, 0.025, 0.12],
        rotation: 0,
      });
    }
  }
  return markings;
}

function createVehicles() {
  return [
    { id: "car-1", position: [-46, 0.38, -66] as [number, number, number], rotation: Math.PI / 2, color: "#75817e" },
    { id: "car-2", position: [54, 0.38, -66] as [number, number, number], rotation: Math.PI / 2, color: "#9b8e79" },
    { id: "car-3", position: [-46, 0.38, 65] as [number, number, number], rotation: Math.PI / 2, color: "#687a82" },
    { id: "car-4", position: [55, 0.38, 65] as [number, number, number], rotation: Math.PI / 2, color: "#9e9c8d" },
    { id: "van-1", position: [73, 0.38, -31] as [number, number, number], rotation: 0, color: "#d0c6ae" },
  ];
}

function ParkedVehicle({
  position,
  rotation,
  color,
}: {
  id: string;
  position: [number, number, number];
  rotation: number;
  color: string;
}) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh castShadow rotation={[Math.PI / 2, 0, 0]}>
        <capsuleGeometry args={[0.68, 1.75, 4, 8]} />
        <meshStandardMaterial color={color} metalness={0.24} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0.6, 0]} castShadow>
        <boxGeometry args={[1.15, 0.65, 1.65]} />
        <meshStandardMaterial color="#56696d" metalness={0.2} roughness={0.28} />
      </mesh>
      {[-1, 1].map((side) =>
        [-1, 1].map((end) => (
          <mesh
            key={`${side}-${end}`}
            position={[side * 0.69, -0.34, end * 0.83]}
            rotation={[0, 0, Math.PI / 2]}
          >
            <cylinderGeometry args={[0.29, 0.29, 0.18, 10]} />
            <meshStandardMaterial color="#303635" roughness={0.8} />
          </mesh>
        )),
      )}
      <mesh position={[0, 0.1, 1.18]}>
        <boxGeometry args={[0.46, 0.14, 0.04]} />
        <meshStandardMaterial color="#d8d0b7" roughness={0.7} />
      </mesh>
    </group>
  );
}

function rotatePoint(
  x: number,
  z: number,
  rotation: number,
  originX: number,
  originZ: number,
): [number, number] {
  return [
    originX + x * Math.cos(rotation) + z * Math.sin(rotation),
    originZ - x * Math.sin(rotation) + z * Math.cos(rotation),
  ];
}

function seeded(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function fadedColor(value: string, factor: number): string {
  const color = new Color(value).multiplyScalar(factor);
  return `#${color.getHexString()}`;
}
