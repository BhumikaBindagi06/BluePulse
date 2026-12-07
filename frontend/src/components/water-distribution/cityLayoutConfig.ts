import type { WaterNetworkConfig } from "../../types/waterTwin";
import type { WaterSensorDefinition } from "../../types/waterTwin";

export interface Point {
  x: number;
  y: number;
}

export interface CameraBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CityZoneDefinition {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  urbanContext: string;
  boundaryRoleNote: string;
  polygon: Point[];
  labelAnchor: Point;
  cameraBounds: CameraBox;
  tintColor: string;
  strokeColor: string;
  assetIds: string[];
  sensorIds: string[];
  crossBoundaryLinks: string[];
}

export interface CityBuildingBlock {
  id: string;
  zoneId: CityZoneDefinition["id"];
  x: number;
  y: number;
  width: number;
  height: number;
  elevationPx: number;
  kind: "industrial" | "civic" | "residential" | "utility" | "commercial";
}

export interface CityRoadSegment {
  id: string;
  tier: "arterial" | "local";
  points: Point[];
  name?: string;
}

export interface MapSceneGeometry {
  layoutKind: "illustrative_schematic_not_gis";
  isCityCartography: boolean;
  viewBox: CameraBox;
  zones: CityZoneDefinition[];
  buildings: CityBuildingBlock[];
  roads: CityRoadSegment[];
  contours: Array<{ id: string; d: string; label?: { text: string; x: number; y: number } }>;
  waterwayPath: string;
  nodePositions: Map<string, Point>;
  linkPaths: Map<string, Point[]>;
  sensorOffsets: Map<string, Point>;
}

export const CITY_VIEW_WIDTH = 1200;
export const CITY_VIEW_HEIGHT = 760;
export const CITY_CAMERA_HOME: CameraBox = {
  x: 0,
  y: 0,
  width: CITY_VIEW_WIDTH,
  height: CITY_VIEW_HEIGHT,
};
export const SYNTHETIC_CITY_NETWORK_ID = "bluepulse-synthetic-district-v1";

export const CITY_ZONES: CityZoneDefinition[] = [
  {
    id: "Z1",
    code: "ZONE 01",
    name: "Headworks & River Intake",
    subtitle: "West Basin Intake Precinct",
    urbanContext: "Raw-water intake channel, clarification basin, and primary pumping yard (illustrative).",
    boundaryRoleNote: "Hydraulically simulated at R-SOURCE and P-01; no junction pressure metric exists in this zone.",
    polygon: [
      { x: 36, y: 110 },
      { x: 274, y: 110 },
      { x: 274, y: 650 },
      { x: 36, y: 650 },
    ],
    labelAnchor: { x: 54, y: 138 },
    cameraBounds: { x: 10, y: 80, width: 410, height: 600 },
    tintColor: "rgba(14, 116, 144, 0.065)",
    strokeColor: "#0e7490",
    assetIds: ["R-SOURCE", "P-01"],
    sensorIds: ["PM-P01"],
    crossBoundaryLinks: ["P-01"],
  },
  {
    id: "Z2",
    code: "ZONE 02",
    name: "Reservoir Heights & Entry Hub",
    subtitle: "North-West Elevated Ridge",
    urbanContext: "Elevated storage tank compound, hillside parkway, and primary distribution entry (illustrative).",
    boundaryRoleNote: "Hydraulically simulated at T-STORAGE, PI-01, and J-01; serves as the loop supply/storage nexus.",
    polygon: [
      { x: 282, y: 52 },
      { x: 536, y: 52 },
      { x: 536, y: 392 },
      { x: 282, y: 392 },
    ],
    labelAnchor: { x: 298, y: 78 },
    cameraBounds: { x: 235, y: 20, width: 380, height: 415 },
    tintColor: "rgba(2, 132, 199, 0.06)",
    strokeColor: "#0284c7",
    assetIds: ["T-STORAGE", "PI-01", "J-01"],
    sensorIds: ["LS-TSTORAGE", "PS-J01"],
    crossBoundaryLinks: ["P-01", "PI-02", "PI-05"],
  },
  {
    id: "Z3",
    code: "ZONE 03",
    name: "Central Civic & Commercial Core",
    subtitle: "Central-North Urban Grid",
    urbanContext: "Mid-rise civic blocks, central avenue, and north-south valve transfer chamber (illustrative).",
    boundaryRoleNote: "Hydraulically simulated at J-02, PI-02, and V-01; PI-02 and V-01 cross zone borders.",
    polygon: [
      { x: 544, y: 52 },
      { x: 854, y: 52 },
      { x: 854, y: 418 },
      { x: 544, y: 418 },
    ],
    labelAnchor: { x: 560, y: 78 },
    cameraBounds: { x: 500, y: 20, width: 415, height: 445 },
    tintColor: "rgba(13, 148, 136, 0.055)",
    strokeColor: "#0d9488",
    assetIds: ["J-02", "PI-02", "V-01"],
    sensorIds: ["FS-PI02", "VM-V01"],
    crossBoundaryLinks: ["PI-02", "PI-03", "V-01"],
  },
  {
    id: "Z4",
    code: "ZONE 04",
    name: "East High-Elevation Ward",
    subtitle: "East Ridge Residential District",
    urbanContext: "Stepped residential blocks along the 90 m contour ridge (illustrative).",
    boundaryRoleNote: "Hydraulically simulated at J-03 and PI-03; J-03 is the highest elevation junction (90 m).",
    polygon: [
      { x: 862, y: 110 },
      { x: 1164, y: 110 },
      { x: 1164, y: 575 },
      { x: 862, y: 575 },
    ],
    labelAnchor: { x: 878, y: 138 },
    cameraBounds: { x: 805, y: 80, width: 385, height: 520 },
    tintColor: "rgba(14, 116, 144, 0.065)",
    strokeColor: "#0e7490",
    assetIds: ["J-03", "PI-03"],
    sensorIds: ["PS-J03"],
    crossBoundaryLinks: ["PI-03", "PI-04"],
  },
  {
    id: "Z5",
    code: "ZONE 05",
    name: "South Industrial & Return Loop",
    subtitle: "South-East Logistics Corridor",
    urbanContext: "Warehouse parcels, utility boulevard, and southern loop return corridor (illustrative).",
    boundaryRoleNote: "Hydraulically simulated at J-04, PI-04, and PI-05; J-04 carries the highest base demand.",
    polygon: [
      { x: 282, y: 400 },
      { x: 536, y: 400 },
      { x: 536, y: 426 },
      { x: 854, y: 426 },
      { x: 854, y: 583 },
      { x: 1030, y: 583 },
      { x: 1030, y: 708 },
      { x: 282, y: 708 },
    ],
    labelAnchor: { x: 298, y: 688 },
    cameraBounds: { x: 255, y: 365, width: 795, height: 375 },
    tintColor: "rgba(51, 65, 85, 0.055)",
    strokeColor: "#475569",
    assetIds: ["J-04", "PI-04", "PI-05"],
    sensorIds: ["FS-PI04"],
    crossBoundaryLinks: ["PI-04", "PI-05", "V-01"],
  },
];

const DISTRICT_LAYOUT: Record<
  string,
  Pick<
    CityZoneDefinition,
    | "code"
    | "subtitle"
    | "urbanContext"
    | "boundaryRoleNote"
    | "polygon"
    | "labelAnchor"
    | "cameraBounds"
    | "tintColor"
    | "strokeColor"
  >
> = {
  residential: {
    code: "RESIDENTIAL",
    subtitle: "Homes and neighborhood services",
    urbanContext: "Residential blocks, apartment buildings, parks, and neighborhood streets.",
    boundaryRoleNote: "Hydraulic membership is defined by the versioned WNTR zone mapping.",
    polygon: [{ x: 25, y: 30 }, { x: 575, y: 30 }, { x: 575, y: 350 }, { x: 25, y: 350 }],
    labelAnchor: { x: 45, y: 58 },
    cameraBounds: { x: 0, y: 0, width: 600, height: 380 },
    tintColor: "rgba(14, 116, 144, 0.065)",
    strokeColor: "#0e7490",
  },
  commercial: {
    code: "COMMERCIAL",
    subtitle: "Offices and civic core",
    urbanContext: "Commercial offices, civic buildings, and a dense arterial street grid.",
    boundaryRoleNote: "Hydraulic membership is defined by the versioned WNTR zone mapping.",
    polygon: [{ x: 625, y: 30 }, { x: 1175, y: 30 }, { x: 1175, y: 350 }, { x: 625, y: 350 }],
    labelAnchor: { x: 645, y: 58 },
    cameraBounds: { x: 600, y: 0, width: 600, height: 380 },
    tintColor: "rgba(2, 132, 199, 0.06)",
    strokeColor: "#0284c7",
  },
  industrial: {
    code: "INDUSTRIAL",
    subtitle: "Manufacturing and logistics",
    urbanContext: "Industrial facilities, warehouses, utility yards, and freight corridors.",
    boundaryRoleNote: "Hydraulic membership is defined by the versioned WNTR zone mapping.",
    polygon: [{ x: 25, y: 410 }, { x: 575, y: 410 }, { x: 575, y: 730 }, { x: 25, y: 730 }],
    labelAnchor: { x: 45, y: 438 },
    cameraBounds: { x: 0, y: 380, width: 600, height: 380 },
    tintColor: "rgba(51, 65, 85, 0.055)",
    strokeColor: "#475569",
  },
  mixed_use: {
    code: "MIXED USE",
    subtitle: "Neighborhood shops and apartments",
    urbanContext: "Mixed residential, retail, and civic parcels connected by local streets.",
    boundaryRoleNote: "Hydraulic membership is defined by the versioned WNTR zone mapping.",
    polygon: [{ x: 625, y: 410 }, { x: 1175, y: 410 }, { x: 1175, y: 730 }, { x: 625, y: 730 }],
    labelAnchor: { x: 645, y: 438 },
    cameraBounds: { x: 600, y: 380, width: 600, height: 380 },
    tintColor: "rgba(13, 148, 136, 0.055)",
    strokeColor: "#0d9488",
  },
};

export function cityZonesForNetwork(
  network: WaterNetworkConfig,
  sensors: WaterSensorDefinition[],
): CityZoneDefinition[] {
  return (network.zones ?? []).map((zone) => {
    const layout = DISTRICT_LAYOUT[zone.id];
    if (!layout) throw new Error(`No illustrative city layout exists for zone '${zone.id}'.`);
    const assetIds = [...zone.junction_ids, ...zone.link_ids];
    return {
      ...layout,
      id: zone.id,
      name: zone.name,
      assetIds,
      sensorIds: sensors
        .filter((sensor) => assetIds.includes(sensor.asset_id))
        .map((sensor) => sensor.sensor_id),
      crossBoundaryLinks: zone.shared_link_ids,
    };
  });
}

const CITY_NODE_POSITIONS: Record<string, Point> = {
  "R-SOURCE": { x: 136, y: 390 },
  "T-STORAGE": { x: 344, y: 146 },
  "J-01": { x: 416, y: 300 },
  "J-02": { x: 700, y: 246 },
  "J-03": { x: 976, y: 372 },
  "J-04": { x: 670, y: 556 },
};

const CITY_LINK_PATHS: Record<string, Point[]> = {
  "P-01": [
    { x: 136, y: 390 },
    { x: 266, y: 390 },
    { x: 266, y: 300 },
    { x: 416, y: 300 },
  ],
  "PI-01": [
    { x: 344, y: 146 },
    { x: 344, y: 240 },
    { x: 416, y: 240 },
    { x: 416, y: 300 },
  ],
  "PI-02": [
    { x: 416, y: 300 },
    { x: 544, y: 300 },
    { x: 544, y: 246 },
    { x: 700, y: 246 },
  ],
  "PI-03": [
    { x: 700, y: 246 },
    { x: 856, y: 246 },
    { x: 976, y: 246 },
    { x: 976, y: 372 },
  ],
  "PI-04": [
    { x: 976, y: 372 },
    { x: 976, y: 556 },
    { x: 670, y: 556 },
  ],
  "PI-05": [
    { x: 670, y: 556 },
    { x: 416, y: 556 },
    { x: 416, y: 300 },
  ],
  "V-01": [
    { x: 700, y: 246 },
    { x: 700, y: 412 },
    { x: 670, y: 412 },
    { x: 670, y: 556 },
  ],
};

// Explicit map-space positions for the 7 configured sensors relative to their host assets
const CITY_SENSOR_OFFSETS: Record<string, Point> = {
  "PS-J01": { x: 28, y: -24 },
  "PS-J03": { x: 30, y: -24 },
  "LS-TSTORAGE": { x: 34, y: -14 },
  "FS-PI02": { x: -42, y: -22 },
  "FS-PI04": { x: 0, y: -24 },
  "PM-P01": { x: 0, y: 28 },
  "VM-V01": { x: 28, y: 22 },
};

const CITY_ROADS: CityRoadSegment[] = [
  {
    id: "rd-intake-ave",
    tier: "arterial",
    name: "Intake Causeway",
    points: [
      { x: 266, y: 48 },
      { x: 266, y: 716 },
    ],
  },
  {
    id: "rd-ridge-blvd",
    tier: "arterial",
    name: "Reservoir Parkway",
    points: [
      { x: 266, y: 246 },
      { x: 1090, y: 246 },
    ],
  },
  {
    id: "rd-central-corridor",
    tier: "arterial",
    name: "Central Civic Ave",
    points: [
      { x: 416, y: 52 },
      { x: 416, y: 716 },
    ],
  },
  {
    id: "rd-midtown-st",
    tier: "arterial",
    name: "Midtown Crossway",
    points: [
      { x: 266, y: 300 },
      { x: 544, y: 300 },
      { x: 544, y: 412 },
      { x: 856, y: 412 },
    ],
  },
  {
    id: "rd-east-ave",
    tier: "arterial",
    name: "East Ridge Rd",
    points: [
      { x: 976, y: 110 },
      { x: 976, y: 640 },
    ],
  },
  {
    id: "rd-south-loop",
    tier: "arterial",
    name: "Industrial Return Pkwy",
    points: [
      { x: 266, y: 556 },
      { x: 1050, y: 556 },
    ],
  },
  {
    id: "rd-valve-lane",
    tier: "local",
    points: [
      { x: 700, y: 52 },
      { x: 700, y: 412 },
      { x: 670, y: 412 },
      { x: 670, y: 708 },
    ],
  },
  {
    id: "rd-nw-1",
    tier: "local",
    points: [
      { x: 282, y: 146 },
      { x: 536, y: 146 },
    ],
  },
  {
    id: "rd-civic-1",
    tier: "local",
    points: [
      { x: 544, y: 146 },
      { x: 854, y: 146 },
    ],
  },
  {
    id: "rd-civic-2",
    tier: "local",
    points: [
      { x: 544, y: 332 },
      { x: 854, y: 332 },
    ],
  },
  {
    id: "rd-east-1",
    tier: "local",
    points: [
      { x: 862, y: 372 },
      { x: 1152, y: 372 },
    ],
  },
  {
    id: "rd-east-2",
    tier: "local",
    points: [
      { x: 862, y: 468 },
      { x: 1152, y: 468 },
    ],
  },
  {
    id: "rd-south-1",
    tier: "local",
    points: [
      { x: 282, y: 636 },
      { x: 976, y: 636 },
    ],
  },
];

const CITY_BUILDINGS: CityBuildingBlock[] = [
  // Z1: Utility & treatment plant buildings
  { id: "b-z1-1", zoneId: "Z1", x: 178, y: 205, width: 62, height: 42, elevationPx: 6, kind: "utility" },
  { id: "b-z1-2", zoneId: "Z1", x: 178, y: 262, width: 62, height: 34, elevationPx: 5, kind: "utility" },
  { id: "b-z1-3", zoneId: "Z1", x: 186, y: 432, width: 52, height: 48, elevationPx: 7, kind: "utility" },
  { id: "b-z1-4", zoneId: "Z1", x: 172, y: 500, width: 68, height: 36, elevationPx: 5, kind: "utility" },
  // Z2: Storage ridge & primary hub blocks
  { id: "b-z2-1", zoneId: "Z2", x: 436, y: 88, width: 68, height: 42, elevationPx: 7, kind: "residential" },
  { id: "b-z2-2", zoneId: "Z2", x: 436, y: 168, width: 74, height: 54, elevationPx: 8, kind: "civic" },
  { id: "b-z2-3", zoneId: "Z2", x: 294, y: 266, width: 54, height: 44, elevationPx: 6, kind: "utility" },
  { id: "b-z2-4", zoneId: "Z2", x: 294, y: 326, width: 92, height: 46, elevationPx: 6, kind: "residential" },
  { id: "b-z2-5", zoneId: "Z2", x: 442, y: 324, width: 74, height: 50, elevationPx: 8, kind: "commercial" },
  // Z3: Central Civic & Commercial Core
  { id: "b-z3-1", zoneId: "Z3", x: 564, y: 92, width: 56, height: 38, elevationPx: 9, kind: "civic" },
  { id: "b-z3-2", zoneId: "Z3", x: 632, y: 90, width: 48, height: 42, elevationPx: 11, kind: "commercial" },
  { id: "b-z3-3", zoneId: "Z3", x: 726, y: 86, width: 102, height: 44, elevationPx: 10, kind: "civic" },
  { id: "b-z3-4", zoneId: "Z3", x: 564, y: 164, width: 108, height: 58, elevationPx: 12, kind: "commercial" },
  { id: "b-z3-5", zoneId: "Z3", x: 730, y: 164, width: 98, height: 56, elevationPx: 11, kind: "commercial" },
  { id: "b-z3-6", zoneId: "Z3", x: 568, y: 268, width: 96, height: 46, elevationPx: 10, kind: "civic" },
  { id: "b-z3-7", zoneId: "Z3", x: 732, y: 268, width: 96, height: 48, elevationPx: 9, kind: "commercial" },
  { id: "b-z3-8", zoneId: "Z3", x: 568, y: 348, width: 96, height: 46, elevationPx: 8, kind: "commercial" },
  { id: "b-z3-9", zoneId: "Z3", x: 732, y: 348, width: 98, height: 46, elevationPx: 8, kind: "civic" },
  // Z4: East High-Elevation Ward
  { id: "b-z4-1", zoneId: "Z4", x: 880, y: 160, width: 70, height: 56, elevationPx: 6, kind: "residential" },
  { id: "b-z4-2", zoneId: "Z4", x: 1004, y: 156, width: 62, height: 60, elevationPx: 7, kind: "residential" },
  { id: "b-z4-3", zoneId: "Z4", x: 1082, y: 162, width: 58, height: 54, elevationPx: 6, kind: "residential" },
  { id: "b-z4-4", zoneId: "Z4", x: 882, y: 274, width: 68, height: 68, elevationPx: 7, kind: "civic" },
  { id: "b-z4-5", zoneId: "Z4", x: 1012, y: 274, width: 122, height: 70, elevationPx: 6, kind: "residential" },
  { id: "b-z4-6", zoneId: "Z4", x: 882, y: 400, width: 68, height: 52, elevationPx: 6, kind: "residential" },
  { id: "b-z4-7", zoneId: "Z4", x: 1010, y: 400, width: 60, height: 52, elevationPx: 6, kind: "residential" },
  { id: "b-z4-8", zoneId: "Z4", x: 1084, y: 400, width: 58, height: 52, elevationPx: 5, kind: "residential" },
  { id: "b-z4-9", zoneId: "Z4", x: 882, y: 486, width: 72, height: 50, elevationPx: 5, kind: "residential" },
  { id: "b-z4-10", zoneId: "Z4", x: 1008, y: 486, width: 130, height: 50, elevationPx: 5, kind: "residential" },
  // Z5: South Industrial & Return Loop
  { id: "b-z5-1", zoneId: "Z5", x: 296, y: 432, width: 96, height: 92, elevationPx: 7, kind: "industrial" },
  { id: "b-z5-2", zoneId: "Z5", x: 444, y: 442, width: 188, height: 86, elevationPx: 8, kind: "industrial" },
  { id: "b-z5-3", zoneId: "Z5", x: 706, y: 452, width: 124, height: 76, elevationPx: 7, kind: "industrial" },
  { id: "b-z5-4", zoneId: "Z5", x: 298, y: 576, width: 94, height: 46, elevationPx: 6, kind: "industrial" },
  { id: "b-z5-5", zoneId: "Z5", x: 444, y: 576, width: 188, height: 46, elevationPx: 7, kind: "industrial" },
  { id: "b-z5-6", zoneId: "Z5", x: 706, y: 576, width: 136, height: 46, elevationPx: 7, kind: "industrial" },
  { id: "b-z5-7", zoneId: "Z5", x: 874, y: 594, width: 128, height: 86, elevationPx: 7, kind: "industrial" },
];

const CITY_CONTOURS = [
  {
    id: "contour-97",
    d: "M 262 110 C 310 68, 430 68, 480 142 C 512 190, 446 238, 344 232 C 288 228, 250 184, 262 110 Z",
    label: { text: "97m Ridge", x: 445, y: 104 },
  },
  {
    id: "contour-90",
    d: "M 890 250 C 950 205, 1110 218, 1138 340 C 1158 430, 1086 520, 965 508 C 892 500, 845 340, 890 250 Z",
    label: { text: "90m Elev", x: 1098, y: 266 },
  },
  {
    id: "contour-85",
    d: "M 365 256 C 460 236, 560 280, 566 362 C 570 426, 466 446, 382 406 C 324 378, 326 266, 365 256 Z",
  },
];

const CITY_WATERWAY_PATH =
  "M 56 28 C 72 160, 46 270, 74 388 C 98 492, 62 612, 82 736 L 146 736 C 126 608, 162 492, 138 388 C 112 272, 138 158, 122 28 Z";

export function buildMapSceneGeometry(network: WaterNetworkConfig): MapSceneGeometry {
  if (network.network_id === SYNTHETIC_CITY_NETWORK_ID) {
    const nodePositions = new Map<string, Point>();
    Object.entries(CITY_NODE_POSITIONS).forEach(([id, pt]) => {
      nodePositions.set(id, pt);
    });
    const linkPaths = new Map<string, Point[]>();
    Object.entries(CITY_LINK_PATHS).forEach(([id, pts]) => {
      linkPaths.set(id, pts);
    });
    const sensorOffsets = new Map<string, Point>();
    Object.entries(CITY_SENSOR_OFFSETS).forEach(([id, pt]) => {
      sensorOffsets.set(id, pt);
    });
    return {
      layoutKind: "illustrative_schematic_not_gis",
      isCityCartography: true,
      viewBox: CITY_CAMERA_HOME,
      zones: CITY_ZONES,
      buildings: CITY_BUILDINGS,
      roads: CITY_ROADS,
      contours: CITY_CONTOURS,
      waterwayPath: CITY_WATERWAY_PATH,
      nodePositions,
      linkPaths,
      sensorOffsets,
    };
  }

  // Fallback schematic geometry for custom or unit-test networks
  const nodePositions = makeFallbackSchematicLayout(network);
  const linkPaths = new Map<string, Point[]>();
  const allLinks = [...network.pipes, ...network.pumps, ...network.valves];
  allLinks.forEach((link) => {
    const start = nodePositions.get(link.start_node_id);
    const end = nodePositions.get(link.end_node_id);
    if (start && end) {
      linkPaths.set(link.id, [start, end]);
    }
  });
  return {
    layoutKind: "illustrative_schematic_not_gis",
    isCityCartography: false,
    viewBox: { x: 0, y: 0, width: 960, height: 600 },
    zones: [],
    buildings: [],
    roads: [],
    contours: [],
    waterwayPath: "",
    nodePositions,
    linkPaths,
    sensorOffsets: new Map(),
  };
}

function makeFallbackSchematicLayout(network: WaterNetworkConfig): Map<string, Point> {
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

export function polylineToSvgPoints(points: Point[]): string {
  return points.map((pt) => `${pt.x},${pt.y}`).join(" ");
}

export function polylineToPathD(points: Point[]): string {
  if (points.length === 0) return "";
  return points
    .map((pt, index) => `${index === 0 ? "M" : "L"}${pt.x} ${pt.y}`)
    .join(" ");
}

/** Interpolate a point and tangent angle (degrees) along a polyline at fraction [0..1]. */
export function interpolatePolylinePoint(
  points: Point[],
  fraction: number,
): { point: Point; angleDeg: number } | null {
  if (points.length < 2) return null;
  const clamped = Math.max(0, Math.min(1, fraction));
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const len = Math.hypot(dx, dy);
    lengths.push(len);
    total += len;
  }
  if (total === 0) return { point: points[0], angleDeg: 0 };

  const targetDist = clamped * total;
  let accumulated = 0;
  for (let i = 0; i < lengths.length; i += 1) {
    const segLen = lengths[i];
    if (accumulated + segLen >= targetDist || i === lengths.length - 1) {
      const localFraction = segLen > 0 ? (targetDist - accumulated) / segLen : 0;
      const a = points[i];
      const b = points[i + 1];
      return {
        point: {
          x: a.x + (b.x - a.x) * localFraction,
          y: a.y + (b.y - a.y) * localFraction,
        },
        angleDeg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
      };
    }
    accumulated += segLen;
  }
  return null;
}

export function findZoneForAsset(
  zones: CityZoneDefinition[],
  assetId: string,
): CityZoneDefinition | null {
  return zones.find((zone) => zone.assetIds.includes(assetId)) ?? null;
}

export function findZoneForSensor(
  zones: CityZoneDefinition[],
  sensorId: string,
): CityZoneDefinition | null {
  return zones.find((zone) => zone.sensorIds.includes(sensorId)) ?? null;
}
