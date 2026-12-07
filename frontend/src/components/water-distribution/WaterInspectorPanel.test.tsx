import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { WaterNetworkConfig, WaterRecord } from "../../types/waterTwin";
import { WaterInspectorPanel } from "./WaterInspectorPanel";

const network: WaterNetworkConfig = {
  network_id: "network-1",
  model_version: "v1",
  description: "Test network",
  data_classification: "synthetic_example",
  reservoirs: [],
  tanks: [],
  junctions: [],
  pipes: [],
  pumps: [{ id: "P1", start_node_id: "R1", end_node_id: "J1", curve_id: "C1", speed: 1 }],
  valves: [],
};

function renderPump(status: "OPEN" | "CLOSED", headloss: number) {
  const record: WaterRecord = {
    timestamp: "2025-01-01T00:00:00Z",
    elapsed_seconds: 0,
    asset_type: "pump",
    asset_id: "P1",
    metrics: {
      flow_rate: { value: status === "OPEN" ? 0.02 : 0, unit: "m^3/s" },
      headloss: { value: headloss, unit: "m" },
      status: { value: status, unit: "state" },
    },
  };
  return render(
    <WaterInspectorPanel
      asset={{ type: "pump", id: "P1" }}
      assetRecord={record}
      network={network}
      sensor={null}
      sensorId={null}
      sensorHistory={[]}
      sensorDefinitions={[]}
      timestamp={record.timestamp}
    />,
  );
}

describe("WaterInspectorPanel pump head display", () => {
  it("labels the negated EPANET headloss as pump head gain while open", () => {
    renderPump("OPEN", -5);

    expect(screen.getByText("Head gain")).toBeInTheDocument();
    expect(screen.getByText("5 m")).toBeInTheDocument();
  });

  it("does not describe a closed pump's link head difference as pump gain", () => {
    renderPump("CLOSED", -3.895);

    expect(screen.getByText("End-to-end head difference (pump closed)")).toBeInTheDocument();
    expect(screen.getByText("3.895 m")).toBeInTheDocument();
  });
});
