import { describe, expect, it } from "vitest";

import networkJson from "../../../../water_distribution_module/config/default_network.json";
import sensorJson from "../../../../water_distribution_module/config/default_sensors.json";
import type { WaterNetworkConfig, WaterSensorDefinition } from "../../types/waterTwin";
import {
  buildMapSceneGeometry,
  cityZonesForNetwork,
  interpolatePolylinePoint,
  SYNTHETIC_CITY_NETWORK_ID,
} from "./cityLayoutConfig";

const defaultNetwork = networkJson as WaterNetworkConfig;
const sensorDefinitions = sensorJson.sensors as WaterSensorDefinition[];

describe("cityLayoutConfig", () => {
  it("maps every hydraulic asset and virtual sensor to the four configured districts", () => {
    const zones = cityZonesForNetwork(defaultNetwork, sensorDefinitions);
    const mappedAssetIds = zones.flatMap((zone) => zone.assetIds).sort();
    expect(zones).toHaveLength(4);
    expect(mappedAssetIds).toEqual(
      defaultNetwork.zones
        ?.flatMap((zone) => [...zone.junction_ids, ...zone.link_ids])
        .sort(),
    );
    expect(zones.flatMap((zone) => zone.crossBoundaryLinks).sort()).toEqual(
      defaultNetwork.zones?.flatMap((zone) => zone.shared_link_ids).sort(),
    );

    const mappedAssetIdSet = new Set(mappedAssetIds);
    const expectedSensorIds = sensorDefinitions
      .filter((sensor) => mappedAssetIdSet.has(sensor.asset_id))
      .map((sensor) => sensor.sensor_id)
      .sort();
    const mappedSensorIds = zones.flatMap((zone) => zone.sensorIds).sort();
    expect(mappedSensorIds).toEqual(expectedSensorIds);
  });

  it("produces city cartography for the synthetic district and fallback layout for other networks", () => {
    const city = buildMapSceneGeometry(defaultNetwork);
    expect(city.layoutKind).toBe("illustrative_schematic_not_gis");
    expect(city.isCityCartography).toBe(true);
    expect(city.zones.length).toBeGreaterThan(0);
    expect(city.nodePositions.has("R-SOURCE")).toBe(true);
    expect(city.linkPaths.has("PI-02")).toBe(true);

    const custom: WaterNetworkConfig = {
      ...defaultNetwork,
      network_id: "custom-test-net",
      network_id_unused: undefined,
    } as WaterNetworkConfig;
    expect(custom.network_id).not.toBe(SYNTHETIC_CITY_NETWORK_ID);
    const fallback = buildMapSceneGeometry(custom);
    expect(fallback.isCityCartography).toBe(false);
    expect(fallback.zones).toHaveLength(0);
    expect(fallback.nodePositions.has("J-01")).toBe(true);
  });

  it("interpolates exact points along multi-segment polylines", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(interpolatePolylinePoint(pts, 0)?.point).toEqual({ x: 0, y: 0 });
    expect(interpolatePolylinePoint(pts, 0.5)?.point).toEqual({ x: 100, y: 0 });
    expect(interpolatePolylinePoint(pts, 1)?.point).toEqual({ x: 100, y: 100 });
  });
});
