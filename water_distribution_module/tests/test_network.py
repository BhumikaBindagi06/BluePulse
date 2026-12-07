"""Network configuration, construction, EPANET I/O, and simulator tests."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from pathlib import Path

import wntr
from pydantic import ValidationError

from water_distribution_module.network import (
    DEFAULT_CONFIG_PATH,
    NetworkConfig,
    NetworkValidationError,
    build_network,
    load_inp,
    load_network_config,
    validate_network,
    write_inp,
)


class NetworkFoundationTests(unittest.TestCase):
    def test_default_configuration_builds_all_component_types(self) -> None:
        config = load_network_config()
        network = build_network(config)

        self.assertEqual(
            validate_network(network),
            {
                "reservoirs": 1,
                "tanks": 1,
                "junctions": 30,
                "pipes": 29,
                "pumps": 2,
                "valves": 6,
            },
        )
        self.assertEqual(len(config.zones), 4)
        self.assertEqual(
            {len(zone.junction_ids) for zone in config.zones},
            {6},
        )
        self.assertEqual(len(config.demand_patterns), 4)
        self.assertEqual(network.options.hydraulic.headloss, "H-W")
        self.assertEqual(network.options.hydraulic.inpfile_units, "LPS")
        config_data = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        self.assertNotIn("coordinates", config_data)
        self.assertNotIn("crs", config_data)

    def test_config_rejects_bad_demand_and_disconnected_topology(self) -> None:
        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["junctions"][0]["base_demand_m3_s"] = -0.001
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["junctions"].append(
            {"id": "J-ISOLATED", "elevation_m": 90.0, "base_demand_m3_s": 0.0}
        )
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

    def test_config_rejects_unknown_nodes_and_bad_tank_levels(self) -> None:
        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["pipes"][0]["end_node_id"] = "J-MISSING"
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["tanks"][0]["initial_level_m"] = raw["tanks"][0]["maximum_level_m"]
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

    def test_config_rejects_duplicate_ids_and_invalid_pump_curve(self) -> None:
        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["pipes"][1]["id"] = raw["pipes"][0]["id"]
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["pump_curves"][0]["points"][1]["flow_m3_s"] = 0.0
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["valves"][0]["valve_type"] = "GPV"
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

    def test_config_requires_field_calibration_provenance(self) -> None:
        raw = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
        raw["data_classification"] = "field_calibrated"
        with self.assertRaises(ValidationError):
            NetworkConfig.model_validate(raw)

    def test_network_validator_rejects_disconnected_loaded_model(self) -> None:
        network = build_network()
        network.add_junction("J-ISOLATED", base_demand=0.0, elevation=90.0)

        with self.assertRaisesRegex(NetworkValidationError, "disconnected"):
            validate_network(network)

    def test_epanet_inp_round_trip_preserves_network_components(self) -> None:
        network = build_network()
        with tempfile.TemporaryDirectory(prefix="bluepulse-water-inp-") as directory:
            inp_path = Path(directory) / "synthetic-district.inp"
            write_inp(network, inp_path)
            self.assertNotIn("[COORDINATES]", inp_path.read_text(encoding="utf-8").upper())
            reloaded = load_inp(inp_path)

            self.assertEqual(validate_network(reloaded), validate_network(network))
            with self.assertRaises(FileExistsError):
                write_inp(network, inp_path)

    def test_epanet_simulator_returns_finite_hydraulic_results(self) -> None:
        network = build_network()
        network.options.time.duration = 7200
        with tempfile.TemporaryDirectory(prefix="bluepulse-water-hydraulics-") as directory:
            results = wntr.sim.EpanetSimulator(network).run_sim(
                file_prefix=str(Path(directory) / "hydraulics"),
                convergence_error=True,
            )

        pressure = results.node["pressure"]
        flow = results.link["flowrate"]
        self.assertIn("J-01", pressure.columns)
        self.assertIn("PI-02", flow.columns)
        self.assertGreater(len(pressure.index), 0)
        self.assertTrue(math.isfinite(float(pressure.loc[pressure.index[0], "J-01"])))
        self.assertTrue(math.isfinite(float(flow.loc[flow.index[0], "PI-02"])))


if __name__ == "__main__":
    unittest.main()
