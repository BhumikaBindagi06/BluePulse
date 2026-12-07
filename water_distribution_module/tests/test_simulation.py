"""Tests for EPANET simulation extraction and exports."""

from __future__ import annotations

import csv
import json
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

import wntr

from water_distribution_module.faults import _add_result_fields
from water_distribution_module.network import (
    build_network,
    load_inp,
    load_network_config,
    write_inp,
)
from water_distribution_module.simulation import (
    HydraulicSimulationError,
    SimulationConfig,
    _extract_records,
    build_simulation_result_from_wntr,
    export_results,
    run_hydraulic_simulation,
)


class HydraulicSimulationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory(
            prefix="bluepulse-hydraulic-tests-"
        )
        self.addCleanup(self.temp_directory.cleanup)
        self.root = Path(self.temp_directory.name)
        self.inp_path = self.root / "network.inp"
        write_inp(build_network(), self.inp_path)
        self.start_time = datetime(2026, 12, 5, 6, 30, tzinfo=UTC)
        self.config = SimulationConfig(
            network_id="bluepulse-synthetic-district-v1",
            model_version="0.1.0",
            scenario_id="baseline-test",
            start_time=self.start_time,
            duration_seconds=7200,
            hydraulic_timestep_seconds=3600,
            reporting_timestep_seconds=3600,
        )

    def test_simulation_extracts_assets_at_each_report_timestep(self) -> None:
        result = run_hydraulic_simulation(self.inp_path, self.config)
        network = load_inp(self.inp_path)

        self.assertEqual(
            sorted({record.elapsed_seconds for record in result.records}),
            [0, 3600, 7200],
        )
        self.assertEqual(
            {record.timestamp for record in result.records},
            {
                self.start_time,
                self.start_time.replace(hour=7, minute=30),
                self.start_time.replace(hour=8, minute=30),
            },
        )
        expected_assets = set(network.node_name_list)
        expected_assets.update(network.link_name_list)
        for elapsed in (0, 3600, 7200):
            records = [record for record in result.records if record.elapsed_seconds == elapsed]
            self.assertEqual({record.asset_id for record in records}, expected_assets)
            self.assertEqual(len(records), len(expected_assets))

        self.assertEqual(result.metadata.simulation_end, self.start_time.replace(hour=8, minute=30))
        self.assertEqual(result.metadata.reporting_timestep_seconds, 3600)
        self.assertEqual(len(result.metadata.input_model_provenance["sha256"]), 64)

        pump = next(record for record in result.records if record.asset_type == "pump")
        valve = next(
            record
            for record in result.records
            if record.asset_type == "valve" and record.asset_id == "V-01"
        )
        tank = next(record for record in result.records if record.asset_type == "tank")
        junction = next(record for record in result.records if record.asset_type == "junction")
        pipe = next(record for record in result.records if record.asset_type == "pipe")
        self.assertEqual(pump.metrics["status"].value, "OPEN")
        self.assertEqual(pump.metrics["flow_rate"].unit, "m^3/s")
        self.assertEqual(valve.metrics["status"].value, "ACTIVE")
        self.assertEqual(valve.metrics["setting"].unit, "dimensionless")
        self.assertEqual(tank.metrics["water_level"].unit, "m")
        self.assertEqual(
            {name: metric.unit for name, metric in junction.metrics.items()},
            {"pressure": "m", "hydraulic_head": "m", "demand": "m^3/s"},
        )
        self.assertEqual(
            {name: metric.unit for name, metric in pipe.metrics.items()},
            {"flow_rate": "m^3/s", "velocity": "m/s", "headloss": "m"},
        )

    def test_selected_metrics_match_underlying_epanet_results(self) -> None:
        result = run_hydraulic_simulation(self.inp_path, self.config)
        network = load_inp(self.inp_path)
        network.options.time.duration = self.config.duration_seconds
        network.options.time.hydraulic_timestep = self.config.hydraulic_timestep_seconds
        network.options.time.report_timestep = self.config.reporting_timestep_seconds
        network.options.time.report_start = 0
        network.options.time.start_clocktime = 6 * 3600 + 30 * 60
        with tempfile.TemporaryDirectory(prefix="bluepulse-hydraulic-reference-") as directory:
            reference = wntr.sim.EpanetSimulator(network).run_sim(
                file_prefix=str(Path(directory) / "reference"),
                convergence_error=True,
            )

        junction = next(
            record
            for record in result.records
            if record.elapsed_seconds == 3600
            and record.asset_type == "junction"
            and record.asset_id == "J-01"
        )
        pipe = next(
            record
            for record in result.records
            if record.elapsed_seconds == 3600
            and record.asset_type == "pipe"
            and record.asset_id == "PI-02"
        )
        self.assertAlmostEqual(
            junction.metrics["pressure"].value,
            float(reference.node["pressure"].loc[3600, "J-01"]),
        )
        self.assertAlmostEqual(
            pipe.metrics["flow_rate"].value,
            float(reference.link["flowrate"].loc[3600, "PI-02"]),
        )

    def test_invalid_non_finite_hydraulic_result_is_rejected(self) -> None:
        network = load_inp(self.inp_path)
        with tempfile.TemporaryDirectory(prefix="bluepulse-hydraulic-invalid-") as directory:
            raw = wntr.sim.EpanetSimulator(network).run_sim(
                file_prefix=str(Path(directory) / "raw"),
                convergence_error=True,
            )
        raw.node["pressure"].loc[0, "J-01"] = float("nan")

        with self.assertRaisesRegex(HydraulicSimulationError, "not finite"):
            _extract_records(network, raw, [0], self.start_time)

    def test_missing_result_collections_raise_hydraulic_simulation_error(self) -> None:
        network = load_inp(self.inp_path)
        missing_node = wntr.sim.SimulationResults()
        missing_node.node = None
        missing_node.link = {}
        with self.assertRaisesRegex(HydraulicSimulationError, "missing node results"):
            build_simulation_result_from_wntr(
                network,
                missing_node,
                self.config,
                {"format": "EPANET INP"},
            )
        with self.assertRaisesRegex(HydraulicSimulationError, "missing node results"):
            _extract_records(network, missing_node, [0], self.start_time)
        with self.assertRaisesRegex(HydraulicSimulationError, "missing node results"):
            _add_result_fields(network, missing_node)

        missing_link = wntr.sim.SimulationResults()
        missing_link.node = {}
        missing_link.link = None
        with self.assertRaisesRegex(HydraulicSimulationError, "missing link results"):
            build_simulation_result_from_wntr(
                network,
                missing_link,
                self.config,
                {"format": "EPANET INP"},
            )
        with self.assertRaisesRegex(HydraulicSimulationError, "missing link results"):
            _extract_records(network, missing_link, [0], self.start_time)
        with self.assertRaisesRegex(HydraulicSimulationError, "missing link results"):
            _add_result_fields(network, missing_link)

    def test_out_of_bounds_tank_level_is_reported_without_replacement(self) -> None:
        network = load_inp(self.inp_path)
        with tempfile.TemporaryDirectory(prefix="bluepulse-hydraulic-tank-") as directory:
            raw = wntr.sim.EpanetSimulator(network).run_sim(
                file_prefix=str(Path(directory) / "raw"),
                convergence_error=True,
            )
        tank = network.get_node("T-STORAGE")
        raw.node["head"].loc[0, "T-STORAGE"] = tank.elevation + tank.max_level + 1

        records, warnings = _extract_records(network, raw, [0], self.start_time)
        level = next(
            record.metrics["water_level"].value
            for record in records
            if record.asset_type == "tank"
        )
        self.assertEqual(level, tank.max_level + 1)
        self.assertTrue(
            any(warning.code == "tank_level_out_of_bounds" for warning in warnings)
        )

    def test_json_and_csv_exports_include_metadata_assets_and_units(self) -> None:
        result = run_hydraulic_simulation(self.inp_path, self.config)
        json_path = self.root / "exports" / "simulation.json"
        csv_path = self.root / "exports" / "simulation.csv"

        exported_json, exported_csv = export_results(result, json_path, csv_path)
        payload = json.loads(exported_json.read_text(encoding="utf-8"))
        self.assertEqual(payload["metadata"]["network_id"], self.config.network_id)
        self.assertEqual(
            payload["metadata"]["time_resolution_seconds"]["reporting"],
            3600,
        )
        self.assertTrue(payload["metadata"]["input_model_provenance"]["sha256"])
        self.assertEqual(payload["warnings"], [])

        with exported_csv.open(encoding="utf-8", newline="") as input_file:
            rows = list(csv.DictReader(input_file))
        pressure = next(
            row
            for row in rows
            if row["asset_id"] == "J-01"
            and row["metric"] == "pressure"
            and row["elapsed_seconds"] == "0"
        )
        self.assertEqual(pressure["unit"], "m")
        self.assertEqual(pressure["network_id"], self.config.network_id)
        with self.assertRaises(FileExistsError):
            export_results(result, json_path, csv_path)

    def test_default_24_hour_model_stays_within_hydraulic_operating_limits(self) -> None:
        model_config = load_network_config()
        inp_path = (
            Path(__file__).parent.parent
            / "outputs"
            / "four_zone_v1_1"
            / "baseline"
            / "network.inp"
        )
        network = load_inp(inp_path)
        self.assertEqual(network.options.time.duration, model_config.duration_seconds)
        self.assertEqual(
            network.options.time.hydraulic_timestep,
            model_config.hydraulic_timestep_seconds,
        )
        self.assertEqual(
            network.options.time.report_timestep,
            model_config.report_timestep_seconds,
        )

        result = run_hydraulic_simulation(
            inp_path,
            SimulationConfig(
                network_id=model_config.network_id,
                model_version=model_config.model_version,
                scenario_id="baseline-stability-test",
                start_time=datetime(2025, 1, 1, tzinfo=UTC),
            ),
        )
        junction_pressures = [
            record.metrics["pressure"].value
            for record in result.records
            if record.asset_type == "junction"
        ]
        tank_levels = [
            record.metrics["water_level"].value
            for record in result.records
            if record.asset_type == "tank"
        ]
        pump_flows = [
            record.metrics["flow_rate"].value
            for record in result.records
            if record.asset_type == "pump"
        ]
        pump_curve_maximum = max(
            point.flow_m3_s
            for curve in model_config.pump_curves
            for point in curve.points
        )

        self.assertEqual(len({record.elapsed_seconds for record in result.records}), 97)
        self.assertGreater(min(junction_pressures), 0)
        self.assertGreaterEqual(min(tank_levels), model_config.tanks[0].minimum_level_m)
        self.assertLessEqual(max(tank_levels), model_config.tanks[0].maximum_level_m)
        self.assertTrue(all(0 <= flow <= pump_curve_maximum for flow in pump_flows))
        self.assertEqual(result.warnings, [])

    def test_invalid_time_resolution_is_rejected(self) -> None:
        config = SimulationConfig(
            network_id="network",
            model_version="1",
            start_time=self.start_time,
            duration_seconds=7200,
            hydraulic_timestep_seconds=3600,
            reporting_timestep_seconds=1800,
        )
        with self.assertRaisesRegex(ValueError, "reporting timestep"):
            run_hydraulic_simulation(self.inp_path, config)


if __name__ == "__main__":
    unittest.main()
