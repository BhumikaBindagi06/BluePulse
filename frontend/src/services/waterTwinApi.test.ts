import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IngestedWaterReading } from "../types/ingestion";
import type { WaterScenario } from "../types/waterTwin";
import { fetchBackendTwinDataset } from "./waterTwinApi";

const mocks = vi.hoisted(() => ({
  fetchIngestedEvents: vi.fn(),
  fetchWaterScenarioReadings: vi.fn(),
  getBackendScenarioName: vi.fn(),
  getBundledScenarioOptions: vi.fn(),
}));

vi.mock("./ingestionApi", () => ({
  fetchIngestedEvents: mocks.fetchIngestedEvents,
  fetchWaterScenarioReadings: mocks.fetchWaterScenarioReadings,
}));
vi.mock("./waterTwinData", () => ({
  getBackendScenarioName: mocks.getBackendScenarioName,
  getBundledScenarioOptions: mocks.getBundledScenarioOptions,
}));

const scenarios: WaterScenario[] = [
  { scenario_id: "baseline", label: "Baseline network" },
  {
    scenario_id: "leak",
    label: "Leak test",
    fault_type: "pipe_leak",
    target_asset_id: "P1",
    start_time_seconds: 0,
    end_time_seconds: 300,
  },
];

function reading(
  scenarioId: string,
  value: number,
  hash = "model-hash",
): IngestedWaterReading {
  const isBaseline = scenarioId === "baseline";
  return {
    id: isBaseline ? 1 : 2,
    domain: "water_distribution",
    asset_id: "J1",
    asset_type: "junction",
    resolution: "simulation",
    recorded_at: "2025-01-01T00:00:00Z",
    source_module: "water_distribution_module",
    source_id: null,
    unit: "m",
    quality_status: "valid",
    model_version: "v1",
    metrics: {
      pressure: { value, unit: "m" },
      simulation_provenance: {
        simulation_id: `${scenarioId}-simulation`,
        network_id: "network-1",
        scenario_id: scenarioId,
        model_version: "v1",
        simulation_start: "2025-01-01T00:00:00Z",
        simulation_end: "2025-01-01T00:05:00Z",
        duration_seconds: 300,
        time_resolution_seconds: { hydraulic: 300, reporting: 300 },
        input_model_provenance: { sha256: hash },
      },
    },
  };
}

function configureReadings(
  baseline = [reading("baseline", 20)],
  fault = [reading("leak", 15)],
) {
  mocks.fetchWaterScenarioReadings.mockImplementation((name: string) =>
    Promise.resolve(name === "name:baseline" ? baseline : fault),
  );
}

describe("fetchBackendTwinDataset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBundledScenarioOptions.mockReturnValue(scenarios);
    mocks.getBackendScenarioName.mockImplementation((scenarioId: string) =>
      Promise.resolve(`name:${scenarioId}`),
    );
    mocks.fetchIngestedEvents.mockResolvedValue({
      total: 0,
      limit: 500,
      offset: 0,
      items: [],
    });
    configureReadings();
  });

  it("requests the fault and baseline readings and builds an actual comparison", async () => {
    const dataset = await fetchBackendTwinDataset("leak");

    expect(mocks.fetchWaterScenarioReadings).toHaveBeenCalledWith("name:leak", undefined);
    expect(mocks.fetchWaterScenarioReadings).toHaveBeenCalledWith("name:baseline", undefined);
    expect(mocks.fetchIngestedEvents).toHaveBeenCalledWith(
      { domain: "water_distribution", scenario_name: "name:leak", limit: 500 },
      undefined,
    );
    expect(dataset.source).toBe("backend");
    expect(dataset.comparisons).toHaveLength(1);
    expect(dataset.comparisons[0]).toMatchObject({
      asset_id: "J1",
      baseline_value: 20,
      scenario_value: 15,
      delta: -5,
      percentage_change: -25,
    });
  });

  it("reports incompatible model hashes and does not calculate comparison values", async () => {
    configureReadings([reading("baseline", 20)], [reading("leak", 15, "other-hash")]);

    const dataset = await fetchBackendTwinDataset("leak");

    expect(dataset.comparisons).toEqual([]);
    expect(dataset.comparison_error).toMatch(/source model hash/);
    expect(dataset.simulation.records).toHaveLength(1);
  });

  it("keeps the backend dataset but visibly reports a failed baseline request", async () => {
    mocks.fetchWaterScenarioReadings.mockImplementation((name: string) =>
      name === "name:baseline"
        ? Promise.reject(new Error("baseline endpoint unavailable"))
        : Promise.resolve([reading("leak", 15)]),
    );

    const dataset = await fetchBackendTwinDataset("leak");

    expect(dataset.comparisons).toEqual([]);
    expect(dataset.comparison_error).toBe("baseline endpoint unavailable");
  });

  it("propagates selected-scenario API failures and missing provenance", async () => {
    mocks.fetchWaterScenarioReadings.mockRejectedValueOnce(new Error("API 503"));
    await expect(fetchBackendTwinDataset("leak")).rejects.toThrow("API 503");

    configureReadings([
      { ...reading("baseline", 20), metrics: { pressure: { value: 20, unit: "m" } } },
    ]);
    const dataset = await fetchBackendTwinDataset("leak");
    expect(dataset.comparisons).toEqual([]);
    expect(dataset.comparison_error).toMatch(/no simulation provenance/);
  });
});
