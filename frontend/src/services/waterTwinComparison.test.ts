import { describe, expect, it } from "vitest";

import type { IngestedWaterReading } from "../types/ingestion";
import type { WaterSimulation } from "../types/waterTwin";
import { buildBackendComparisons } from "./waterTwinComparison";

const start = "2025-01-01T00:00:00Z";
const second = "2025-01-01T00:05:00Z";
const third = "2025-01-01T00:10:00Z";

function simulation(
  scenarioId: string,
  overrides: Partial<WaterSimulation["metadata"]> = {},
): WaterSimulation {
  return {
    metadata: {
      simulation_id: `${scenarioId}-simulation`,
      network_id: "network-1",
      scenario_id: scenarioId,
      model_version: "v1",
      simulation_start: start,
      simulation_end: third,
      duration_seconds: 600,
      time_resolution_seconds: { hydraulic: 300, reporting: 300 },
      input_model_provenance: { sha256: "model-hash" },
      ...overrides,
    },
    records: [],
    warnings: null,
  };
}

function reading(
  currentSimulation: WaterSimulation,
  input: {
    assetId?: string;
    assetType?: string;
    metric?: string;
    value: number | string | null;
    unit?: string;
    timestamp?: string;
    quality?: string;
  },
): IngestedWaterReading {
  const metric = input.metric ?? "pressure";
  return {
    id: 1,
    domain: "water_distribution",
    asset_id: input.assetId ?? "J1",
    asset_type: input.assetType ?? "junction",
    resolution: "simulation",
    recorded_at: input.timestamp ?? start,
    source_module: "water_distribution_module",
    source_id: null,
    unit: input.unit ?? "m",
    quality_status: input.quality ?? "valid",
    model_version: currentSimulation.metadata.model_version,
    metrics: {
      [metric]: { value: input.value, unit: input.unit ?? "m" },
      simulation_provenance: {
        simulation_id: currentSimulation.metadata.simulation_id,
        scenario_id: currentSimulation.metadata.scenario_id,
        network_id: currentSimulation.metadata.network_id,
        model_version: currentSimulation.metadata.model_version,
        input_model_provenance: currentSimulation.metadata.input_model_provenance,
      },
    },
  };
}

function compare(
  baselineValues: Array<Parameters<typeof reading>[1]>,
  faultValues: Array<Parameters<typeof reading>[1]>,
  baselineOverrides: Partial<WaterSimulation["metadata"]> = {},
  faultOverrides: Partial<WaterSimulation["metadata"]> = {},
  faultWindow = {
    fault_type: "pipe_leak",
    start_time_seconds: 0,
    end_time_seconds: 600,
  },
) {
  const baseline = simulation("baseline", baselineOverrides);
  const fault = simulation("leak", faultOverrides);
  return buildBackendComparisons(
    baselineValues.map((value) => reading(baseline, value)),
    faultValues.map((value) => reading(fault, value)),
    baseline,
    fault,
    "leak",
    faultWindow,
  );
}

describe("buildBackendComparisons", () => {
  it("matches by timestamp, asset, and metric and computes signed changes", () => {
    const rows = compare(
      [
        { value: 10 },
        { assetId: "J2", value: 10 },
        { metric: "head", value: 20, unit: "m" },
        { assetId: "P1", assetType: "pipe", metric: "flow_rate", value: 5, unit: "m3/s" },
      ],
      [
        { value: 12 },
        { assetId: "J2", value: 8 },
        { metric: "head", value: 24, unit: "m" },
        { assetId: "P1", assetType: "pipe", metric: "flow_rate", value: 4, unit: "m3/s" },
      ],
    );

    expect(rows).toHaveLength(4);
    expect(rows.find((row) => row.asset_id === "J1")).toMatchObject({
      delta: 2,
      percentage_change: 20,
      comparison_status: "comparable",
    });
    expect(rows.find((row) => row.asset_id === "J2")).toMatchObject({
      delta: -2,
      percentage_change: -20,
    });
    expect(rows.find((row) => row.metric === "head")).toMatchObject({
      delta: 4,
      percentage_change: 20,
    });
    expect(rows.find((row) => row.asset_id === "P1")).toMatchObject({
      delta: -1,
      percentage_change: -20,
      unit: "m3/s",
    });
  });

  it("does not compare different timestamps, assets, metrics, or units", () => {
    const rows = compare(
      [
        { value: 10 },
        { assetId: "J2", value: 7 },
        { metric: "head", value: 20 },
        { assetId: "J3", value: 30, timestamp: second },
      ],
      [
        { value: 12, unit: "bar" },
        { assetId: "J3", value: 31, timestamp: second },
        { assetId: "J2", value: 8, metric: "demand" },
      ],
    );
    expect(rows.find((row) => row.asset_id === "J1")).toMatchObject({
      comparison_status: "unit_mismatch",
      delta: null,
    });
    expect(rows.some((row) => row.asset_id === "J3" && row.timestamp === second)).toBe(true);
    expect(rows).toContainEqual(
      expect.objectContaining({ asset_id: "J2", metric: "pressure", comparison_status: "missing_scenario" }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ asset_id: "J2", metric: "demand", comparison_status: "missing_baseline" }),
    );
    expect(rows.find((row) => row.metric === "head")).toMatchObject({
      comparison_status: "missing_scenario",
    });
  });

  it.each(["suspect", "missing", "invalid"])(
    "preserves %s quality without calculating a delta",
    (quality) => {
      const rows = compare(
        [{ value: 10, quality }],
        [{ value: 12 }],
      );
      expect(rows[0]).toMatchObject({
        comparison_status: "quality_not_valid",
        baseline_quality_status: quality,
        delta: null,
        percentage_change: null,
      });
    },
  );

  it("keeps null, non-numeric, and non-finite readings invalid instead of coercing them", () => {
    const rows = compare(
      [
        { metric: "nullable", value: null },
        { metric: "textual", value: "not-a-number" },
        { metric: "nonfinite", value: Number.NaN },
      ],
      [
        { metric: "nullable", value: 1 },
        { metric: "textual", value: "also-not-a-number" },
        { metric: "nonfinite", value: 2 },
      ],
    );
    expect(rows.find((row) => row.metric === "nullable")).toMatchObject({
      baseline_value: null,
      comparison_status: "invalid_value",
      delta: null,
    });
    expect(rows.find((row) => row.metric === "textual")).toMatchObject({
      comparison_status: "invalid_value",
      delta: null,
    });
    expect(rows.find((row) => row.metric === "nonfinite")).toMatchObject({
      comparison_status: "invalid_value",
      delta: null,
    });
  });

  it("leaves percentage change undefined for zero baselines", () => {
    const [row] = compare([{ value: 0 }], [{ value: 2 }]);
    expect(row).toMatchObject({
      delta: 2,
      percentage_change: null,
      comparison_status: "comparable",
    });
  });

  it("gates pre-fault and synthetic topology changes while preserving numeric tolerance and recovery deltas", () => {
    const rows = compare(
      [
        { assetId: "J1", value: 10, timestamp: start },
        { assetId: "J2", value: 10, timestamp: second },
        { assetId: "J3", value: 10, timestamp: second },
        { assetId: "J1", value: 10, timestamp: third },
        { assetId: "P1", assetType: "pipe", metric: "flow_rate", value: 0.0000001, unit: "m^3/s", timestamp: second },
        { assetId: "P2", assetType: "pipe", metric: "flow_rate", value: 0.001, unit: "m^3/s", timestamp: second },
      ],
      [
        { assetId: "J1", value: 10.00001, timestamp: start },
        { assetId: "J2", value: 10.005, timestamp: second },
        { assetId: "J3", value: 10.02, timestamp: second },
        { assetId: "J1", value: 10.02, timestamp: third },
        { assetId: "P1", assetType: "pipe", metric: "flow_rate", value: 0.00000015, unit: "m^3/s", timestamp: second },
        { assetId: "P2", assetType: "pipe", metric: "flow_rate", value: 0.001002, unit: "m^3/s", timestamp: second },
        { assetId: "LEAKNODE-1", value: 1, timestamp: start },
        { assetId: "LEAKNODE-1", value: 1, timestamp: second },
        { assetId: "LEAKNODE-1", value: 1, timestamp: third },
      ],
      {},
      {},
      {
        fault_type: "pipe_burst",
        start_time_seconds: 300,
        end_time_seconds: 600,
      },
    );

    expect(rows.find((row) => row.asset_id === "J1" && row.timestamp === start)).toMatchObject({
      delta: expect.closeTo(0.00001),
      affected: false,
      change_type: "unchanged",
    });
    expect(rows.find((row) => row.asset_id === "J2")).toMatchObject({
      delta: expect.closeTo(0.005),
      affected: false,
    });
    expect(rows.find((row) => row.asset_id === "J3")).toMatchObject({
      affected: true,
    });
    expect(rows.find((row) => row.asset_id === "P1")).toMatchObject({
      affected: false,
      delta: expect.closeTo(0.00000005),
    });
    expect(rows.find((row) => row.asset_id === "P2")).toMatchObject({
      affected: true,
    });
    expect(rows.find((row) => row.asset_id === "J1" && row.timestamp === third)).toMatchObject({
      affected: true,
      delta: expect.closeTo(0.02),
    });
    expect(rows.find((row) => row.asset_id === "LEAKNODE-1" && row.timestamp === start)).toMatchObject({
      affected: false,
    });
    expect(rows.find((row) => row.asset_id === "LEAKNODE-1" && row.timestamp === second)).toMatchObject({
      affected: true,
    });
    expect(rows.find((row) => row.asset_id === "LEAKNODE-1" && row.timestamp === third)).toMatchObject({
      affected: false,
    });
  });

  it("validates network, model, source hash, and scenario provenance", () => {
    expect(() =>
      compare([{ value: 1 }], [{ value: 2 }], {}, { network_id: "network-2" }),
    ).toThrow(/different networks/);
    expect(() =>
      compare([{ value: 1 }], [{ value: 2 }], {}, { model_version: "v2" }),
    ).toThrow(/different model versions/);
    expect(() =>
      compare([{ value: 1 }], [{ value: 2 }], {}, {
        input_model_provenance: { sha256: "other-hash" },
      }),
    ).toThrow(/source model hash/);
    expect(() =>
      compare([{ value: 1 }], [{ value: 2 }], {}, { scenario_id: "burst" }),
    ).toThrow(/requested scenario provenance/);
  });
});
