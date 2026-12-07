import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CityTwinScene } from "./CityTwinScene";
import type {
  WaterNetworkConfig,
  WaterSensorDefinition,
  WaterTwinDataset,
} from "../../types/waterTwin";
import { WaterDistributionSection } from "./WaterDistributionSection";

type CityTwinSceneProps = ComponentProps<typeof CityTwinScene>;

const mocks = vi.hoisted(() => {
  const network: WaterNetworkConfig = {
    network_id: "network-1",
    model_version: "v1",
    description: "Test-only configured topology",
    data_classification: "synthetic_example",
    reservoirs: [{ id: "R1", base_head_m: 50 }],
    tanks: [],
    junctions: [{ id: "J1", elevation_m: 10, base_demand_m3_s: 0.01 }],
    pipes: [{
      id: "P1",
      start_node_id: "R1",
      end_node_id: "J1",
      length_m: 100,
      diameter_m: 0.2,
      roughness: 100,
    }],
    pumps: [],
    valves: [],
  };
  const sensorDefinition: WaterSensorDefinition = {
    sensor_id: "S1",
    sensor_type: "pressure",
    asset_id: "J1",
    unit: "m",
    sampling_interval_seconds: 300,
    noise: { distribution: "normal", standard_deviation: 0.1 },
    drift: { rate_per_hour: 0 },
    failure: { mode: "none" },
    calibration: { status: "calibrated" },
  };
  const scenarioOptions = [
    { scenario_id: "baseline", label: "Baseline network" },
    { scenario_id: "leak", label: "Leak test", fault_type: "pipe_leak", target_asset_id: "P1" },
  ];
  return {
    network,
    sensorDefinition,
    fetchBackendTwinDataset: vi.fn(),
    getBundledScenarioOptions: vi.fn(() => scenarioOptions),
    getBundledTwinDataset: vi.fn(),
    getWaterNetworkConfig: vi.fn(() => network),
    getWaterSensorDefinitions: vi.fn(() => [sensorDefinition]),
  };
});

vi.mock("../../services/waterTwinData", () => ({
  getBundledScenarioOptions: mocks.getBundledScenarioOptions,
  getBundledTwinDataset: mocks.getBundledTwinDataset,
  getWaterNetworkConfig: mocks.getWaterNetworkConfig,
  getWaterSensorDefinitions: mocks.getWaterSensorDefinitions,
}));
vi.mock("../../services/waterTwinApi", () => ({
  fetchBackendTwinDataset: mocks.fetchBackendTwinDataset,
}));
vi.mock("./CityTwinScene", () => ({
  CityTwinScene: ({
    network,
    sensors,
    onSelectAsset,
    onSelectSensor,
  }: CityTwinSceneProps) => (
    <div aria-label="Test city scene">
      {network.junctions.map((junction) => (
        <button
          key={junction.id}
          type="button"
          onClick={() => onSelectAsset("junction", junction.id)}
        >
          Junction {junction.id}
        </button>
      ))}
      {sensors.map((sensor) => (
        <button
          key={sensor.sensor_id}
          type="button"
          aria-label={`Sensor ${sensor.sensor_id} on ${sensor.asset_id}`}
          onClick={() => onSelectSensor(sensor.sensor_id)}
        >
          {sensor.sensor_id}
        </button>
      ))}
    </div>
  ),
}));

const timestamp = "2025-01-01T00:00:00Z";
const nextTimestamp = "2025-01-01T00:05:00Z";

function makeDataset(
  source: WaterTwinDataset["source"] = "bundled",
  scenarioId = "baseline",
  withUnmatchedReading = false,
): WaterTwinDataset {
  const isFault = scenarioId !== "baseline";
  return {
    simulation: {
      metadata: {
        simulation_id: `${scenarioId}-run`,
        network_id: "network-1",
        scenario_id: scenarioId,
        model_version: "v1",
        simulation_start: timestamp,
        simulation_end: nextTimestamp,
        duration_seconds: 300,
        time_resolution_seconds: { hydraulic: 300, reporting: 300 },
        input_model_provenance: { sha256: "test-model-hash" },
      },
      records: [
        {
          timestamp,
          elapsed_seconds: 0,
          asset_type: "junction",
          asset_id: "J1",
          metrics: {
            pressure: { value: isFault ? 25 : 30, unit: "m" },
            head: { value: 40, unit: "m" },
            demand: { value: 0.01, unit: "m3/s" },
          },
        },
        {
          timestamp,
          elapsed_seconds: 0,
          asset_type: "pipe",
          asset_id: "P1",
          metrics: { flow_rate: { value: isFault ? 0.05 : 0.1, unit: "m3/s" } },
        },
        {
          timestamp: nextTimestamp,
          elapsed_seconds: 300,
          asset_type: "junction",
          asset_id: "J1",
          metrics: {
            pressure: { value: isFault ? 22 : 28, unit: "m" },
            head: { value: 37, unit: "m" },
            demand: { value: 0.01, unit: "m3/s" },
          },
        },
        {
          timestamp: nextTimestamp,
          elapsed_seconds: 300,
          asset_type: "pipe",
          asset_id: "P1",
          metrics: { flow_rate: { value: isFault ? 0.04 : 0.09, unit: "m3/s" } },
        },
      ],
      warnings: null,
    },
    scenario: isFault
      ? {
          scenario_id: scenarioId,
          label: "Configured leakage test",
          fault_type: "pipe_leak",
          target_asset_id: "P1",
          description: "Synthetic fixture from actual test-only values.",
        }
      : { scenario_id: "baseline", label: "Baseline network" },
    sensors: [
      {
        timestamp,
        elapsed_seconds: 0,
        sensor_id: "S1",
        sensor_type: "pressure",
        asset_id: "J1",
        ground_truth_value: 30,
        observed_value: 29.5,
        measurement_unit: "m",
        noise_contribution: -0.5,
        drift_contribution: 0,
        sensor_status: "healthy",
        quality_status: "valid",
        scenario_id: scenarioId,
        model_version: "v1",
        random_seed: 10,
        sensor_seed: 10,
      },
      {
        timestamp: nextTimestamp,
        elapsed_seconds: 300,
        sensor_id: "S1",
        sensor_type: "pressure",
        asset_id: "J1",
        ground_truth_value: 28,
        observed_value: 27.5,
        measurement_unit: "m",
        noise_contribution: -0.5,
        drift_contribution: 0,
        sensor_status: "healthy",
        quality_status: "valid",
        scenario_id: scenarioId,
        model_version: "v1",
        random_seed: 10,
        sensor_seed: 10,
      },
    ],
    comparisons: isFault
      ? [
          {
            timestamp,
            elapsed_seconds: 0,
            asset_type: "pipe",
            asset_id: "P1",
            metric: "flow_rate",
            unit: "m3/s",
            baseline_unit: "m3/s",
            scenario_unit: "m3/s",
            baseline_value: withUnmatchedReading ? null : 0.1,
            scenario_value: 0.05,
            baseline_quality_status: withUnmatchedReading ? null : "valid",
            scenario_quality_status: "valid",
            delta: withUnmatchedReading ? null : -0.05,
            percentage_change: withUnmatchedReading ? null : -50,
            comparison_status: withUnmatchedReading ? "missing_baseline" : "comparable",
            status_changed: false,
            affected: true,
            change_type: withUnmatchedReading ? "added" : "changed",
          },
        ]
      : [],
    comparison_error: null,
    events: [],
    source,
  };
}

describe("WaterDistributionSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBundledTwinDataset.mockImplementation((scenarioId: string) =>
      Promise.resolve(makeDataset("bundled", scenarioId)),
    );
    mocks.fetchBackendTwinDataset.mockResolvedValue(makeDataset("backend", "leak"));
  });

  it("renders a bundled scenario comparison and identifies its source", async () => {
    render(<WaterDistributionSection />);
    expect(await screen.findByText("Bundled WNTR results")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Hydraulic scenario"), {
      target: { value: "leak" },
    });

    expect(await screen.findByText("Configured leakage test")).toBeInTheDocument();
    expect(screen.getByText(/Bundled WNTR baseline and fault simulation outputs/)).toBeInTheDocument();
    expect(screen.getByText("-0.05 m3/s")).toBeInTheDocument();
    expect(screen.getByText("-50 %")).toBeInTheDocument();
    expect(mocks.getBundledTwinDataset).toHaveBeenLastCalledWith("leak");
  });

  it("switches to backend readings and labels backend comparison data", async () => {
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Hydraulic scenario"), {
      target: { value: "leak" },
    });
    await screen.findByText("Configured leakage test");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });

    expect(await screen.findByText("Backend ingestion")).toBeInTheDocument();
    expect(screen.getByText(/Persisted baseline and fault readings from the ingestion API/)).toBeInTheDocument();
    expect(mocks.fetchBackendTwinDataset).toHaveBeenCalledWith("leak", expect.any(AbortSignal));
  });

  it("keeps unavailable unmatched values distinct from numeric zero", async () => {
    mocks.getBundledTwinDataset.mockImplementation((scenarioId: string) =>
      Promise.resolve(makeDataset("bundled", scenarioId, true)),
    );
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Hydraulic scenario"), {
      target: { value: "leak" },
    });

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Unavailable")).toBeInTheDocument();
    expect(within(table).queryByText("0", { exact: true })).not.toBeInTheDocument();
    expect(within(table).getByText("missing baseline")).toBeInTheDocument();
  });

  it("shows loading and API error states instead of a success-shaped fallback", async () => {
    let rejectLoad: (reason: Error) => void = () => undefined;
    mocks.fetchBackendTwinDataset.mockImplementation(
      () => new Promise<WaterTwinDataset>((_resolve, reject) => {
        rejectLoad = reject;
      }),
    );
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Loading selected simulation data...",
    );
    rejectLoad(new Error("Backend unavailable"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend unavailable");
    expect(screen.getByText("Backend disconnected")).toBeInTheDocument();
    expect(mocks.getBundledTwinDataset).toHaveBeenLastCalledWith("baseline");
  });

  it("keeps the last successful backend snapshot marked stale after a failed refresh", async () => {
    mocks.fetchBackendTwinDataset.mockResolvedValue(makeDataset("backend", "baseline"));
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });
    expect(await screen.findByText("Backend ingestion")).toBeInTheDocument();
    mocks.fetchBackendTwinDataset.mockRejectedValueOnce(
      new TypeError("Failed to fetch"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));

    expect(await screen.findByText("Stale backend data")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Backend disconnected; showing stale data.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Last successful update:");
    expect(screen.getByText("Backend disconnected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Junction J1" }));
    expect(
      within(screen.getByLabelText("Selected component details")).getByText("30 m"),
    ).toBeInTheDocument();
  });

  it("retries a failed refresh and clears stale status after success", async () => {
    mocks.fetchBackendTwinDataset.mockResolvedValue(makeDataset("backend", "baseline"));
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });
    await screen.findByText("Backend ingestion");
    mocks.fetchBackendTwinDataset
      .mockRejectedValueOnce(new Error("Backend request failed"))
      .mockResolvedValueOnce(makeDataset("backend", "baseline"));

    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    expect(await screen.findByText("Stale backend data")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry loading simulation data" }));

    await screen.findByText("Backend connected");
    expect(screen.queryByText("Stale backend data")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows backend disconnection without substituting bundled data", async () => {
    mocks.fetchBackendTwinDataset.mockResolvedValue(makeDataset("backend", "baseline"));
    mocks.fetchBackendTwinDataset.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });

    expect(await screen.findByText("Backend disconnected")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Backend disconnected.");
    expect(screen.queryByText("Stale bundled data")).not.toBeInTheDocument();
    expect(mocks.getBundledTwinDataset).toHaveBeenLastCalledWith("baseline");
  });

  it("distinguishes an empty backend scenario from a connection failure", async () => {
    mocks.fetchBackendTwinDataset.mockRejectedValueOnce(
      new Error("No ingested water-distribution readings exist for 'network-1:baseline'."),
    );
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No simulation data available.",
    );
    expect(screen.getByText("Backend connected · no data")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry loading simulation data" })).toBeEnabled();
  });

  it("aborts an old scenario request and ignores its late response", async () => {
    let resolveBaseline: (dataset: WaterTwinDataset) => void = () => undefined;
    let resolveLeak: (dataset: WaterTwinDataset) => void = () => undefined;
    mocks.fetchBackendTwinDataset.mockImplementation(
      (scenarioId: string, signal: AbortSignal) =>
        new Promise<WaterTwinDataset>((resolve) => {
          if (scenarioId === "baseline") resolveBaseline = resolve;
          if (scenarioId === "leak") resolveLeak = resolve;
          void signal;
        }),
    );
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");
    fireEvent.change(screen.getByLabelText("Simulation data source"), {
      target: { value: "backend" },
    });
    await screen.findByRole("status");
    const firstSignal = mocks.fetchBackendTwinDataset.mock.calls[0][1] as AbortSignal;
    fireEvent.change(screen.getByLabelText("Hydraulic scenario"), {
      target: { value: "leak" },
    });
    expect(firstSignal.aborted).toBe(true);

    resolveBaseline(makeDataset("backend", "baseline"));
    resolveLeak(makeDataset("backend", "leak"));

    expect(await screen.findByText("Backend ingestion")).toBeInTheDocument();
    expect(screen.getByText("Configured leakage test")).toBeInTheDocument();
    expect(screen.getByLabelText("Hydraulic scenario")).toHaveValue("leak");
  });

  it("keeps missing sensor values unavailable and shows their quality state", async () => {
    const dataset = makeDataset("bundled", "baseline");
    dataset.sensors[0] = {
      ...dataset.sensors[0],
      observed_value: null,
      quality_status: "missing",
      sensor_status: "missing",
    };
    mocks.getBundledTwinDataset.mockResolvedValue(dataset);
    render(<WaterDistributionSection />);

    expect(await screen.findByText("Bundled WNTR results")).toBeInTheDocument();
    expect(screen.getByText("missing 1")).toBeInTheDocument();
    const sensorPanel = screen
      .getByRole("heading", { name: "Sensor health at current frame" })
      .closest("section");
    if (!sensorPanel) throw new Error("Sensor monitoring panel was not rendered.");
    expect(within(sensorPanel).getByText("Unavailable")).toBeInTheDocument();
  });

  it("updates playback frames, controls, speed, and component/sensor inspection", async () => {
    render(<WaterDistributionSection />);
    await screen.findByText("Bundled WNTR results");

    fireEvent.change(screen.getByLabelText("Simulation timeline"), {
      target: { value: "1" },
    });
    const inspector = screen.getByLabelText("Selected component details");
    fireEvent.click(screen.getByRole("button", { name: "Junction J1" }));
    expect(within(inspector).getByText("28 m")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Playback speed"), {
      target: { value: "2" },
    });
    expect(screen.getByLabelText("Playback speed")).toHaveValue("2");

    fireEvent.click(screen.getByLabelText("Play simulation from start"));
    expect(screen.getByLabelText("Pause simulation")).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Pause simulation"));
    expect(screen.getByLabelText("Resume simulation from selected timestamp")).toBeEnabled();
    fireEvent.click(screen.getByLabelText("Resume simulation from selected timestamp"));
    fireEvent.click(screen.getByLabelText("Reset simulation to first timestamp"));
    expect(screen.getByLabelText("Simulation timeline")).toHaveValue("0");

    fireEvent.click(screen.getByRole("button", { name: /Sensor S1 on J1/ }));
    expect(within(inspector).getByText("S1")).toBeInTheDocument();
    expect(within(inspector).getByText("29.5 m")).toBeInTheDocument();
    expect(within(inspector).getByText("30 m")).toBeInTheDocument();
  });
});
