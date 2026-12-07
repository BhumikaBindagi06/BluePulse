import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IngestedWaterReading } from "../types/ingestion";
import { getJson } from "./api";
import { fetchWaterScenarioReadings } from "./ingestionApi";

vi.mock("./api", () => ({ getJson: vi.fn() }));

const mockGetJson = vi.mocked(getJson);

function reading(id: number): IngestedWaterReading {
  return {
    id,
    domain: "water_distribution",
    asset_id: `J${id}`,
    asset_type: "junction",
    resolution: "simulation",
    recorded_at: "2025-01-01T00:00:00Z",
    source_module: "water_distribution_module",
    source_id: null,
    unit: "m",
    quality_status: "valid",
    model_version: "v1",
    metrics: { pressure: { value: 20, unit: "m" } },
  };
}

describe("fetchWaterScenarioReadings", () => {
  beforeEach(() => {
    mockGetJson.mockReset();
  });

  it("requests scenario pages with the water domain and optional time filters", async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => reading(index + 1));
    const finalReading = reading(501);
    mockGetJson
      .mockResolvedValueOnce({ total: 501, limit: 500, offset: 0, items: firstPage })
      .mockResolvedValueOnce({ total: 501, limit: 500, offset: 500, items: [finalReading] });

    const result = await fetchWaterScenarioReadings("net-1:leak", undefined, {
      start_time: "2025-01-01T00:00:00Z",
      end_time: "2025-01-02T00:00:00Z",
    });

    expect(result).toHaveLength(501);
    expect(mockGetJson).toHaveBeenCalledTimes(2);
    const firstUrl = new URLSearchParams(mockGetJson.mock.calls[0][0].split("?")[1]);
    const secondUrl = new URLSearchParams(mockGetJson.mock.calls[1][0].split("?")[1]);
    expect(Object.fromEntries(firstUrl)).toEqual({
      domain: "water_distribution",
      scenario_name: "net-1:leak",
      limit: "500",
      offset: "0",
      start_time: "2025-01-01T00:00:00Z",
      end_time: "2025-01-02T00:00:00Z",
    });
    expect(secondUrl.get("offset")).toBe("500");
    expect(secondUrl.get("scenario_name")).toBe("net-1:leak");
  });

  it("rejects malformed or incomplete page responses", async () => {
    mockGetJson.mockResolvedValueOnce({ total: Number.NaN, items: [] });
    await expect(fetchWaterScenarioReadings("net-1:leak")).rejects.toThrow(
      "Backend returned an invalid water-reading response.",
    );

    mockGetJson.mockReset();
    mockGetJson.mockResolvedValueOnce({ total: 2, items: [] });
    await expect(fetchWaterScenarioReadings("net-1:leak")).rejects.toThrow(
      "Backend water-reading pagination stopped before all records loaded.",
    );
  });

  it("propagates backend errors instead of returning partial or fabricated readings", async () => {
    const failure = new Error("API 503: unavailable");
    mockGetJson.mockRejectedValueOnce(failure);
    await expect(fetchWaterScenarioReadings("net-1:leak")).rejects.toBe(failure);
  });
});
