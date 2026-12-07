import { postJson } from "./api";
import { parseRuntimeTwinDataset } from "./waterTwinData";
import type { WaterTwinDataset } from "../types/waterTwin";

export async function fetchWaterSimulationDataset(
  scenarioId: string,
  signal?: AbortSignal,
): Promise<WaterTwinDataset> {
  const response = await postJson<unknown, { scenario_id: string }>(
    "/api/v1/water-distribution/simulations",
    { scenario_id: scenarioId },
    signal,
  );
  return parseRuntimeTwinDataset(response);
}
