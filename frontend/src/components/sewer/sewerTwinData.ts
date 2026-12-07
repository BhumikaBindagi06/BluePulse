export type SewerAssetState = "NORMAL" | "ELEVATED" | "REVIEW";

export interface SewerTwinNode {
  id: string;
  type: "Manhole" | "Lift station";
  district: "North Basin" | "Central Core" | "Industrial Spoke" | "Riverside";
  material: string;
  depthM: number;
  headM: number;
  flowMps: number;
  risk: number;
  state: SewerAssetState;
  position: [number, number, number];
  flowHistory24h: number[];
}

export interface SewerConduit {
  from: string;
  to: string;
}

export const SEWER_TWIN_NODES: SewerTwinNode[] = [
  {
    id: "MH-101",
    type: "Manhole",
    district: "North Basin",
    material: "Reinforced concrete",
    depthM: 4.2,
    headM: 2.1,
    flowMps: 0.82,
    risk: 0.08,
    state: "NORMAL",
    position: [-4.6, 0, -2.6],
    flowHistory24h: [0.74, 0.72, 0.7, 0.73, 0.78, 0.84, 0.86, 0.85, 0.82, 0.8, 0.81, 0.82],
  },
  {
    id: "MH-102",
    type: "Manhole",
    district: "North Basin",
    material: "Reinforced concrete",
    depthM: 4.5,
    headM: 2.31,
    flowMps: 0.84,
    risk: 0.1,
    state: "NORMAL",
    position: [-2.2, 0, -2.1],
    flowHistory24h: [0.76, 0.74, 0.75, 0.79, 0.82, 0.88, 0.89, 0.86, 0.84, 0.83, 0.85, 0.84],
  },
  {
    id: "MH-103",
    type: "Manhole",
    district: "Central Core",
    material: "Ductile iron",
    depthM: 4.8,
    headM: 2.92,
    flowMps: 1.06,
    risk: 0.21,
    state: "ELEVATED",
    position: [-1.4, 0, 0.1],
    flowHistory24h: [0.89, 0.86, 0.88, 0.94, 1.02, 1.1, 1.12, 1.09, 1.05, 1.04, 1.07, 1.06],
  },
  {
    id: "MH-104",
    type: "Manhole",
    district: "Central Core",
    material: "Ductile iron",
    depthM: 5.1,
    headM: 3.4,
    flowMps: 1.18,
    risk: 0.34,
    state: "REVIEW",
    position: [0.9, 0, 0.2],
    flowHistory24h: [0.94, 0.89, 0.91, 1.04, 1.16, 1.24, 1.22, 1.15, 1.19, 1.25, 1.21, 1.18],
  },
  {
    id: "LS-04",
    type: "Lift station",
    district: "Central Core",
    material: "Cast concrete",
    depthM: 6.4,
    headM: 4.05,
    flowMps: 1.42,
    risk: 0.12,
    state: "NORMAL",
    position: [3.8, 0, 1.8],
    flowHistory24h: [1.28, 1.25, 1.3, 1.35, 1.41, 1.48, 1.46, 1.4, 1.38, 1.43, 1.44, 1.42],
  },
  {
    id: "MH-105",
    type: "Manhole",
    district: "Industrial Spoke",
    material: "HDPE",
    depthM: 4.6,
    headM: 2.48,
    flowMps: 0.91,
    risk: 0.19,
    state: "ELEVATED",
    position: [-2.8, 0, 2.3],
    flowHistory24h: [0.8, 0.78, 0.81, 0.85, 0.92, 0.96, 0.95, 0.91, 0.89, 0.9, 0.92, 0.91],
  },
  {
    id: "MH-106",
    type: "Manhole",
    district: "Industrial Spoke",
    material: "HDPE",
    depthM: 4.1,
    headM: 1.96,
    flowMps: 0.74,
    risk: 0.06,
    state: "NORMAL",
    position: [-4.8, 0, 1.4],
    flowHistory24h: [0.68, 0.66, 0.67, 0.71, 0.74, 0.77, 0.76, 0.73, 0.72, 0.73, 0.75, 0.74],
  },
  {
    id: "MH-107",
    type: "Manhole",
    district: "Riverside",
    material: "Reinforced concrete",
    depthM: 4.4,
    headM: 2.2,
    flowMps: 0.88,
    risk: 0.09,
    state: "NORMAL",
    position: [2.6, 0, -2.1],
    flowHistory24h: [0.78, 0.76, 0.79, 0.84, 0.88, 0.91, 0.9, 0.87, 0.86, 0.87, 0.89, 0.88],
  },
  {
    id: "MH-108",
    type: "Manhole",
    district: "Riverside",
    material: "Vitrified clay",
    depthM: 4.9,
    headM: 2.64,
    flowMps: 0.97,
    risk: 0.29,
    state: "REVIEW",
    position: [0.4, 0, 2.7],
    flowHistory24h: [0.84, 0.82, 0.85, 0.92, 0.99, 1.03, 1.01, 0.96, 0.95, 0.98, 0.99, 0.97],
  },
];

export const SEWER_CONDUITS: SewerConduit[] = [
  { from: "MH-101", to: "MH-102" },
  { from: "MH-102", to: "MH-103" },
  { from: "MH-103", to: "MH-104" },
  { from: "MH-104", to: "LS-04" },
  { from: "MH-106", to: "MH-105" },
  { from: "MH-105", to: "MH-103" },
  { from: "MH-107", to: "MH-104" },
  { from: "MH-105", to: "MH-108" },
  { from: "MH-108", to: "LS-04" },
];

export const POTABLE_MAINS: [number, number, number][][] = [
  [
    [-5.2, 1.45, -2.2],
    [-1.8, 1.45, -1.6],
    [1.1, 1.45, -0.4],
    [4.2, 1.45, 0.4],
  ],
  [
    [-4.6, 1.45, 1.8],
    [-1.2, 1.45, 1.2],
    [1.5, 1.45, 2.1],
    [4.1, 1.45, 2.4],
  ],
  [
    [-1.8, 1.45, -1.6],
    [-1.2, 1.45, 1.2],
  ],
  [
    [1.1, 1.45, -0.4],
    [1.5, 1.45, 2.1],
  ],
];
