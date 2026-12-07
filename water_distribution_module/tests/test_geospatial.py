import csv
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from pydantic import ValidationError
from pyproj import Transformer
from shapely.geometry import shape

from water_distribution_module.geospatial import (
    GeospatialConfig,
    export_geospatial_data,
    load_geospatial_config,
    validate_geospatial_config,
)
from water_distribution_module.network import build_network, write_inp
from water_distribution_module.simulation import (
    HydraulicMetric,
    SimulationConfig,
    run_hydraulic_simulation,
)

_NETWORK_ID = "bluepulse-synthetic-district-v1"
_MODEL_VERSION = "0.2.0"
_MEMBER3_PIPE_PROPERTIES = {
    "pipe_id",
    "diameter_m",
    "material",
    "pressure_zone",
}


class GeospatialNetworkTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory(
            prefix="bluepulse-geospatial-tests-"
        )
        self.addCleanup(self.temp_directory.cleanup)
        self.root = Path(self.temp_directory.name)
        self.network = build_network()
        self.network.options.time.duration = 7200
        self.network.options.time.hydraulic_timestep = 3600
        self.network.options.time.report_timestep = 3600
        self.inp_path = write_inp(self.network, self.root / "network.inp")
        self.simulation = run_hydraulic_simulation(
            self.inp_path,
            SimulationConfig(
                network_id=_NETWORK_ID,
                model_version=_MODEL_VERSION,
                scenario_id="geospatial-test",
                start_time=datetime(2026, 12, 5, 6, 30, tzinfo=timezone.utc),
                duration_seconds=7200,
                hydraulic_timestep_seconds=3600,
                reporting_timestep_seconds=3600,
            ),
        )

    def _complete_config(self, **overrides) -> GeospatialConfig:
        node_coordinates = {
            asset_id: (10.0 + index * 0.001, 45.0 + index * 0.001)
            for index, asset_id in enumerate(self.network.node_name_list)
        }
        pipe_geometries = {}
        for index, pipe_id in enumerate(self.network.pipe_name_list):
            pipe = self.network.get_link(pipe_id)
            start = node_coordinates[pipe.start_node_name]
            end = node_coordinates[pipe.end_node_name]
            middle = ((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
            if index == 0:
                geometry = {
                    "type": "MultiLineString",
                    "coordinates": [[start, middle], [middle, end]],
                }
            else:
                geometry = {
                    "type": "LineString",
                    "coordinates": [start, middle, end],
                }
            pipe_geometries[pipe_id] = geometry

        def midpoint(link_id: str) -> tuple[float, float]:
            link = self.network.get_link(link_id)
            start = node_coordinates[link.start_node_name]
            end = node_coordinates[link.end_node_name]
            return ((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)

        properties = {
            pipe_id: {
                "material": "TEST-FIXTURE-MATERIAL",
                "pressure_zone": "TEST-FIXTURE-ZONE",
            }
            for pipe_id in self.network.pipe_name_list
        }
        payload = {
            "network_id": _NETWORK_ID,
            "model_version": _MODEL_VERSION,
            "coordinate_source": {
                "kind": "synthetic_test_fixture",
                "description": "Synthetic coordinates used only in unit tests.",
            },
            "source_crs": "EPSG:4326",
            "target_metric_crs": "EPSG:3857",
            "node_coordinates": node_coordinates,
            "pipe_geometries": pipe_geometries,
            "pump_coordinates": {
                pump_id: midpoint(pump_id)
                for pump_id in self.network.pump_name_list
            },
            "valve_coordinates": {
                valve_id: midpoint(valve_id)
                for valve_id in self.network.valve_name_list
            },
            "pipe_properties": properties,
            "junction_pressure_zones": {"J-01": "TEST-JUNCTION-ZONE"},
        }
        payload.update(overrides)
        return GeospatialConfig.model_validate(payload)

    def test_default_missing_coordinates_do_not_create_geometry(self) -> None:
        config = load_geospatial_config()
        validation = validate_geospatial_config(self.network, config)
        self.assertEqual(validation["status"], "unavailable")
        self.assertFalse(validation["geometry_export_available"])
        self.assertFalse(validation["member3_pipe_contract_ready"])

        exported = export_geospatial_data(
            self.network,
            self.simulation,
            config,
            self.root / "unavailable",
        )
        self.assertEqual(len(exported.outputs), 6)
        for layer in ("water_network", "junctions", "network_assets"):
            collection = json.loads(
                exported.outputs[layer].read_text(encoding="utf-8")
            )
            self.assertEqual(collection["type"], "FeatureCollection")
            self.assertEqual(collection["features"], [])
            self.assertNotIn("crs", collection)

        with exported.outputs["hydraulic_pressure"].open(
            encoding="utf-8",
            newline="",
        ) as stream:
            rows = list(csv.DictReader(stream))
        self.assertEqual(len(rows), len(self.network.junction_name_list) * 3)
        self.assertTrue(all(row["coordinate_status"] == "unavailable" for row in rows))
        self.assertTrue(all(row["x"] == "" and row["y"] == "" for row in rows))
        self.assertTrue(all(row["pressure_bar"] != "" for row in rows))
        metadata = json.loads(
            exported.outputs["metadata"].read_text(encoding="utf-8")
        )
        self.assertIsNone(metadata["source_crs"])
        self.assertEqual(metadata["coordinate_source"]["kind"], "unavailable")

    def test_crs_transform_geojson_types_and_member3_pipe_contract(self) -> None:
        config = self._complete_config()
        validation = validate_geospatial_config(self.network, config)
        self.assertEqual(validation["status"], "available")
        self.assertTrue(validation["member3_pipe_contract_ready"])

        exported = export_geospatial_data(
            self.network,
            self.simulation,
            config,
            self.root / "transformed",
        )
        water = json.loads(
            exported.outputs["water_network"].read_text(encoding="utf-8")
        )
        junctions = json.loads(
            exported.outputs["junctions"].read_text(encoding="utf-8")
        )
        assets = json.loads(
            exported.outputs["network_assets"].read_text(encoding="utf-8")
        )
        self.assertEqual(
            water["crs"]["properties"]["name"],
            "EPSG:3857",
        )
        self.assertEqual(len(water["features"]), len(self.network.pipe_name_list))
        self.assertEqual(len(junctions["features"]), len(self.network.junction_name_list))
        self.assertEqual(
            len(assets["features"]),
            len(self.network.node_name_list) + len(self.network.link_name_list),
        )
        for feature in water["features"]:
            self.assertTrue(_MEMBER3_PIPE_PROPERTIES.issubset(feature["properties"]))
            self.assertIsNotNone(feature["properties"]["material"])
            self.assertIsNotNone(feature["properties"]["pressure_zone"])
            geometry = shape(feature["geometry"])
            self.assertIn(geometry.geom_type, {"LineString", "MultiLineString"})
            self.assertTrue(geometry.is_valid)
        for feature in junctions["features"]:
            self.assertEqual(shape(feature["geometry"]).geom_type, "Point")

        first_pipe = self.network.get_link(self.network.pipe_name_list[0])
        first_feature = next(
            feature
            for feature in water["features"]
            if feature["properties"]["pipe_id"] == first_pipe.name
        )
        expected_x, expected_y = Transformer.from_crs(
            "EPSG:4326",
            "EPSG:3857",
            always_xy=True,
        ).transform(*config.node_coordinates[first_pipe.start_node_name])
        first_coordinates = first_feature["geometry"]["coordinates"]
        first_position = (
            first_coordinates[0][0]
            if first_feature["geometry"]["type"] == "MultiLineString"
            else first_coordinates[0]
        )
        self.assertAlmostEqual(first_position[0], expected_x, places=6)
        self.assertAlmostEqual(first_position[1], expected_y, places=6)

        with exported.outputs["hydraulic_pressure"].open(
            encoding="utf-8",
            newline="",
        ) as stream:
            rows = list(csv.DictReader(stream))
        junction_row = next(
            row for row in rows if row["junction_id"] == "J-01" and row["elapsed_seconds"] == "0"
        )
        source_record = next(
            record
            for record in self.simulation.records
            if record.asset_type == "junction"
            and record.asset_id == "J-01"
            and record.elapsed_seconds == 0
        )
        pressure_head = source_record.metrics["pressure"].value
        self.assertEqual(float(junction_row["pressure_head_m"]), pressure_head)
        self.assertAlmostEqual(
            float(junction_row["pressure_bar"]),
            pressure_head * 0.0980665,
            places=12,
        )
        self.assertEqual(junction_row["pressure_zone"], "TEST-JUNCTION-ZONE")
        self.assertEqual(junction_row["timestamp"], source_record.timestamp.isoformat())
        self.assertEqual(
            water["features"][0]["properties"]["pressure_zone"],
            "TEST-FIXTURE-ZONE",
        )

    def test_missing_pressure_is_preserved_as_null(self) -> None:
        missing_record_key = (3600, "junction", "J-02")
        modified_records = []
        for record in self.simulation.records:
            if (record.elapsed_seconds, record.asset_type, record.asset_id) == missing_record_key:
                continue
            if (
                record.elapsed_seconds == 0
                and record.asset_type == "junction"
                and record.asset_id == "J-01"
            ):
                metrics = dict(record.metrics)
                metrics["pressure"] = HydraulicMetric(None, "m")
                record = replace(record, metrics=metrics)
            modified_records.append(record)
        simulation_with_missing_pressure = replace(
            self.simulation,
            records=modified_records,
        )
        exported = export_geospatial_data(
            self.network,
            simulation_with_missing_pressure,
            load_geospatial_config(),
            self.root / "missing-pressure",
        )
        with exported.outputs["hydraulic_pressure"].open(
            encoding="utf-8",
            newline="",
        ) as stream:
            rows = list(csv.DictReader(stream))
        missing_metric = next(
            row
            for row in rows
            if row["junction_id"] == "J-01" and row["elapsed_seconds"] == "0"
        )
        missing_record = next(
            row
            for row in rows
            if row["junction_id"] == "J-02" and row["elapsed_seconds"] == "3600"
        )
        self.assertEqual(missing_metric["pressure_status"], "missing_value")
        self.assertEqual(missing_metric["pressure_head_m"], "")
        self.assertEqual(missing_metric["pressure_bar"], "")
        self.assertEqual(missing_record["pressure_status"], "missing_record")
        self.assertEqual(missing_record["pressure_bar"], "")

    def test_crs_and_coordinate_validation_reject_invalid_inputs(self) -> None:
        with self.assertRaises(ValidationError):
            self._complete_config(target_metric_crs="EPSG:4326")
        with self.assertRaises(ValidationError):
            self._complete_config(source_crs="NOT-A-CRS")
        with self.assertRaises(ValidationError):
            self._complete_config(
                node_coordinates={
                    **self._complete_config().node_coordinates,
                    "J-01": (181.0, 45.0),
                }
            )
        with self.assertRaises(ValidationError):
            self._complete_config(
                coordinate_source={
                    "kind": "schematic_epanet",
                    "description": "Schematic coordinates are not GIS coordinates.",
                },
                source_crs=None,
                target_metric_crs=None,
            )

    def test_missing_pipe_properties_are_null_and_not_contract_ready(self) -> None:
        complete = self._complete_config()
        properties = {
            pipe_id: value.model_dump()
            for pipe_id, value in complete.pipe_properties.items()
        }
        properties["PI-02"]["material"] = None
        config = GeospatialConfig.model_validate(
            {
                **complete.model_dump(),
                "pipe_properties": properties,
            }
        )
        exported = export_geospatial_data(
            self.network,
            self.simulation,
            config,
            self.root / "missing-pipe-properties",
        )
        self.assertFalse(exported.validation["member3_pipe_contract_ready"])
        missing = exported.validation["missing_member3_pipe_properties"]
        self.assertEqual(missing, [{"pipe_id": "PI-02", "missing": ["material"]}])
        water = json.loads(
            exported.outputs["water_network"].read_text(encoding="utf-8")
        )
        feature = next(
            item
            for item in water["features"]
            if item["properties"]["pipe_id"] == "PI-02"
        )
        self.assertTrue(_MEMBER3_PIPE_PROPERTIES.issubset(feature["properties"]))
        self.assertIsNone(feature["properties"]["material"])

    def test_partial_coordinates_do_not_export_geometry_or_mislabel_csv_crs(self) -> None:
        complete = self._complete_config()
        coordinates = dict(complete.node_coordinates)
        coordinates.pop("J-02")
        config = GeospatialConfig.model_validate(
            {
                **complete.model_dump(),
                "node_coordinates": coordinates,
            }
        )
        exported = export_geospatial_data(
            self.network,
            self.simulation,
            config,
            self.root / "partial-coordinates",
        )
        self.assertEqual(exported.validation["status"], "incomplete")
        self.assertFalse(exported.validation["geometry_export_available"])
        water = json.loads(
            exported.outputs["water_network"].read_text(encoding="utf-8")
        )
        self.assertEqual(water["features"], [])
        with exported.outputs["hydraulic_pressure"].open(
            encoding="utf-8",
            newline="",
        ) as stream:
            rows = list(csv.DictReader(stream))
        provided = next(row for row in rows if row["junction_id"] == "J-01")
        missing = next(row for row in rows if row["junction_id"] == "J-02")
        self.assertEqual(provided["coordinate_status"], "provided")
        self.assertEqual(provided["coordinate_crs"], "EPSG:3857")
        self.assertNotEqual(provided["x"], "10.0")
        self.assertEqual(missing["coordinate_status"], "unavailable")
        self.assertEqual(missing["x"], "")
        self.assertEqual(missing["coordinate_crs"], "")


if __name__ == "__main__":
    unittest.main()
