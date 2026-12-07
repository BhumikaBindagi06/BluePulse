import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import networkJson from "../../../../water_distribution_module/config/default_network.json";
import type {
  WaterComparisonRecord,
  WaterNetworkConfig,
  WaterRecord,
  WaterScenario,
  WaterSensorObservation,
} from "../../types/waterTwin";
import { CityDigitalTwinMap } from "./CityDigitalTwinMap";

const defaultNetwork = networkJson as WaterNetworkConfig;
const ts = "2025-01-01T06:00:00Z";

function makeRecords(withLeakNode = false, zeroFlowPipeId?: string): WaterRecord[] {
  const base: WaterRecord[] = [
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "reservoir",
      asset_id: "R-SOURCE",
      metrics: { hydraulic_head: { value: 96, unit: "m" } },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "tank",
      asset_id: "T-STORAGE",
      metrics: { water_level: { value: 3.8, unit: "m" } },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "junction",
      asset_id: "J-01",
      metrics: { pressure: { value: 15.8, unit: "m" } },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "junction",
      asset_id: "J-02",
      metrics: { pressure: { value: 12.1, unit: "m" } },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "junction",
      asset_id: "J-03",
      metrics: { pressure: { value: 10.5, unit: "m" } },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "junction",
      asset_id: "J-04",
      metrics: { pressure: { value: 11.4, unit: "m" } },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "pipe",
      asset_id: "PI-01",
      metrics: {
        flow_rate: { value: zeroFlowPipeId === "PI-01" ? 0 : 0.002, unit: "m^3/s" },
        velocity: { value: zeroFlowPipeId === "PI-01" ? 0 : 0.05, unit: "m/s" },
      },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "pipe",
      asset_id: "PI-02",
      metrics: {
        flow_rate: { value: 0.008, unit: "m^3/s" },
        velocity: { value: 0.16, unit: "m/s" },
      },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "pipe",
      asset_id: "PI-04",
      metrics: {
        flow_rate: { value: -0.003, unit: "m^3/s" },
        velocity: { value: 0.08, unit: "m/s" },
      },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "pump",
      asset_id: "P-01",
      metrics: {
        flow_rate: { value: 0.018, unit: "m^3/s" },
        status: { value: "OPEN", unit: "state" },
      },
    },
    {
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "valve",
      asset_id: "V-01",
      metrics: {
        flow_rate: { value: 0.001, unit: "m^3/s" },
        status: { value: "ACTIVE", unit: "state" },
      },
    },
  ];
  if (withLeakNode) {
    base.push({
      timestamp: ts,
      elapsed_seconds: 21600,
      asset_type: "junction",
      asset_id: "LEAKNODE-6F7D094A9F",
      metrics: {
        pressure: { value: 13.5, unit: "m" },
        demand: { value: 0.012, unit: "m^3/s" },
      },
    });
  }
  return base;
}

const sensors: WaterSensorObservation[] = [
  {
    timestamp: ts,
    elapsed_seconds: 21600,
    sensor_id: "PS-J03",
    sensor_type: "pressure",
    asset_id: "J-03",
    ground_truth_value: 10.5,
    observed_value: null,
    measurement_unit: "m",
    noise_contribution: null,
    drift_contribution: null,
    sensor_status: "missing",
    quality_status: "missing",
    scenario_id: "baseline",
    model_version: "0.2.0",
    random_seed: 74001,
    sensor_seed: "1",
  },
];

describe("CityDigitalTwinMap", () => {
  it("renders 5 zones, allows zone zoom/reset, and toggles map layers", () => {
    const onSelectZone = vi.fn();
    const { rerender } = render(
      <CityDigitalTwinMap
        network={defaultNetwork}
        records={makeRecords()}
        sensors={sensors}
        comparisons={[]}
        scenario={{ scenario_id: "baseline", label: "Baseline network" }}
        activeZoneId={null}
        selectedAssetId={null}
        selectedSensorId={null}
        onSelectZone={onSelectZone}
        onSelectAsset={vi.fn()}
        onSelectSensor={vi.fn()}
      />,
    );

    const z3Btn = screen.getByRole("button", {
      name: /ZONE 03: Central Civic & Commercial Core/i,
    });
    fireEvent.click(z3Btn);
    expect(onSelectZone).toHaveBeenCalledWith("Z3");

    rerender(
      <CityDigitalTwinMap
        network={defaultNetwork}
        records={makeRecords()}
        sensors={sensors}
        comparisons={[]}
        scenario={{ scenario_id: "baseline", label: "Baseline network" }}
        activeZoneId="Z3"
        selectedAssetId={null}
        selectedSensorId={null}
        onSelectZone={onSelectZone}
        onSelectAsset={vi.fn()}
        onSelectSensor={vi.fn()}
      />,
    );

    expect(screen.getByText("Zone Focus · ZONE 03")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "City Overview" }));
    expect(onSelectZone).toHaveBeenCalledWith(null);

    const xrayBtn = screen.getByRole("button", { name: "Hydraulic X-Ray" });
    expect(xrayBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(xrayBtn);
    expect(xrayBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("renders directional flow tracers and dynamic leak-split nodes during pipe leaks", () => {
    const onSelectAsset = vi.fn();
    const leakScenario: WaterScenario = {
      scenario_id: "synthetic-pipe-leak-01",
      label: "Synthetic pipe leakage",
      fault_type: "pipe_leak",
      target_asset_id: "PI-02",
    };
    const comparisons: WaterComparisonRecord[] = [
      {
        timestamp: ts,
        elapsed_seconds: 21600,
        asset_type: "junction",
        asset_id: "J-02",
        metric: "pressure",
        unit: "m",
        baseline_value: 12.9,
        scenario_value: 12.1,
        delta: -0.8,
        status_changed: true,
        affected: true,
        change_type: "changed",
      },
    ];

    const { container } = render(
      <CityDigitalTwinMap
        network={defaultNetwork}
        records={makeRecords(true, "PI-01")}
        sensors={sensors}
        comparisons={comparisons}
        scenario={leakScenario}
        activeZoneId={null}
        selectedAssetId={null}
        selectedSensorId={null}
        onSelectZone={vi.fn()}
        onSelectAsset={onSelectAsset}
        onSelectSensor={vi.fn()}
      />,
    );

    expect(container.querySelectorAll(".twin-map__flow-tracer--forward").length).toBeGreaterThan(0);
    expect(container.querySelectorAll(".twin-map__flow-tracer--reverse").length).toBeGreaterThan(0);
    const leakBtn = screen.getByRole("button", {
      name: /LEAKNODE-6F7D094A9F, fault leak point/,
    });
    expect(leakBtn).toBeInTheDocument();
    fireEvent.click(leakBtn);
    expect(onSelectAsset).toHaveBeenCalledWith("junction", "LEAKNODE-6F7D094A9F");
  });
});
