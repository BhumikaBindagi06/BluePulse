import csv
import hashlib
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from pydantic import ValidationError

from water_distribution_module.faults import (
    DemandSurgeScenario,
    FaultScenarioConfig,
    PipeBurstScenario,
    PipeLeakScenario,
    PumpFailureScenario,
    ScenarioConfigurationError,
    ValveMalfunctionScenario,
    _compare_results,
    _is_significant_numeric_change,
    export_fault_scenarios,
    load_fault_scenario_config,
    run_fault_scenarios,
)
from water_distribution_module.network import (
    build_network,
    load_inp,
    load_network_config,
    write_inp,
)
from water_distribution_module.sensors import (
    load_sensor_config,
    load_simulation_result,
    run_virtual_sensors,
)
from water_distribution_module.simulation import (
    HydraulicMetric,
    HydraulicRecord,
    SimulationMetadata,
    SimulationResult,
    export_results,
)


_NETWORK_ID = "bluepulse-synthetic-district-v1"
_PROVENANCE = {
    "origin": "synthetic_example",
    "description": "Focused test scenario; not calibrated field data.",
}


class HydraulicFaultScenarioTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory(prefix="bluepulse-fault-tests-")
        self.addCleanup(self.temp_directory.cleanup)
        self.root = Path(self.temp_directory.name)
        network = build_network()
        network.options.time.duration = 7200
        network.options.time.hydraulic_timestep = 900
        network.options.time.report_timestep = 900
        self.inp_path = write_inp(network, self.root / "short-baseline.inp")
        self.sensor_config = load_sensor_config()

    def _scenario_set(self, scenarios) -> FaultScenarioConfig:
        return FaultScenarioConfig(
            baseline_network_id=_NETWORK_ID,
            model_version="test-0.1",
            simulation_start="2025-01-01T00:00:00Z",
            scenarios=scenarios,
        )

    def _all_scenarios(self):
        common = {
            "start_time_seconds": 3600,
            "end_time_seconds": 7200,
            "baseline_network_id": _NETWORK_ID,
            "provenance": _PROVENANCE,
        }
        return [
            PipeLeakScenario(
                scenario_id="test-leak",
                name="Test leak",
                description="Timed leak on a synthetic pipe.",
                fault_type="pipe_leak",
                target_asset_id="PI-02",
                location_fraction=0.5,
                opening_area_m2=0.003,
                discharge_coefficient=0.75,
                **common,
            ),
            PipeBurstScenario(
                scenario_id="test-burst",
                name="Test burst",
                description="Severe opening on a synthetic pipe.",
                fault_type="pipe_burst",
                target_asset_id="PI-03",
                location_fraction=0.5,
                opening_diameter_m=0.1,
                discharge_coefficient=0.75,
                **common,
            ),
            PumpFailureScenario(
                scenario_id="test-pump-failure",
                name="Test pump failure",
                description="Timed pump shutdown.",
                fault_type="pump_failure",
                target_asset_id="P-01",
                **common,
            ),
            ValveMalfunctionScenario(
                scenario_id="test-valve-malfunction",
                name="Test valve malfunction",
                description="Increased TCV headloss.",
                fault_type="valve_malfunction",
                target_asset_id="V-01",
                mode="partial_closure",
                setting=15.0,
                **common,
            ),
            DemandSurgeScenario(
                scenario_id="test-demand-surge",
                name="Test demand surge",
                description="Timed demand increase at a junction.",
                fault_type="demand_surge",
                target_asset_id="J-M03",
                demand_multiplier=2.0,
                **common,
            ),
        ]

    def test_all_fault_types_run_compare_and_generate_grounded_sensors(self) -> None:
        original_hash = _sha256_file(self.inp_path)
        batch = run_fault_scenarios(
            self.inp_path,
            self._scenario_set(self._all_scenarios()),
            self.sensor_config,
        )

        self.assertEqual(len(batch.scenarios), 5)
        self.assertEqual(
            [record.elapsed_seconds for record in batch.baseline.records[:1]],
            [0],
        )
        asset_count = len(
            {(record.asset_type, record.asset_id) for record in batch.baseline.records}
        )
        self.assertEqual(len(batch.baseline.records), asset_count * 9)
        self.assertEqual(_sha256_file(self.inp_path), original_hash)
        self.assertEqual(
            {run.scenario.fault_type for run in batch.scenarios},
            {
                "pipe_leak",
                "pipe_burst",
                "pump_failure",
                "valve_malfunction",
                "demand_surge",
            },
        )

        for run in batch.scenarios:
            timestamps = sorted({record.elapsed_seconds for record in run.simulation.records})
            self.assertEqual(timestamps, list(range(0, 7201, 900)))
            self.assertTrue(any(item.affected for item in run.comparisons))
            self.assertGreater(run.impact_summary["affected_asset_count"], 0)
            self.assertTrue(run.sensors.observations)
            self.assertTrue(
                all(
                    observation.scenario_id == run.scenario.scenario_id
                    for observation in run.sensors.observations
                )
            )
            self.assertEqual(
                run.simulation.metadata.input_model_provenance[
                    "link_headloss_derivation"
                ],
                "start-node hydraulic head minus end-node hydraulic head; "
                "signed energy difference from WNTR result heads",
            )

        leak, burst, pump_failure, valve_fault, demand_surge = batch.scenarios
        for run in (leak, burst):
            leak_records = [
                record
                for record in run.simulation.records
                if record.asset_type == "junction"
                and record.asset_id.startswith("LEAKNODE-")
                and record.elapsed_seconds == 3600
            ]
            self.assertEqual(len(leak_records), 1)
            self.assertGreater(leak_records[0].metrics["demand"].value, 0)
            self.assertNotIn(
                leak_records[0].asset_id,
                {record.asset_id for record in batch.baseline.records},
            )

        pump_at_start = _metric_value(
            pump_failure.simulation, 3600, "pump", "P-01", "status"
        )
        pump_at_end = _metric_value(
            pump_failure.simulation, 7200, "pump", "P-01", "status"
        )
        self.assertEqual(pump_at_start, "CLOSED")
        self.assertEqual(pump_at_end, "OPEN")
        self.assertNotEqual(
            _metric_value(batch.baseline, 3600, "valve", "V-01", "setting"),
            _metric_value(valve_fault.simulation, 3600, "valve", "V-01", "setting"),
        )
        self.assertNotEqual(
            _metric_value(batch.baseline, 3600, "junction", "J-M03", "demand"),
            _metric_value(demand_surge.simulation, 3600, "junction", "J-M03", "demand"),
        )

        pressure_reading = next(
            observation
            for observation in leak.sensors.observations
            if observation.sensor_id == "PS-R-IN" and observation.elapsed_seconds == 3600
        )
        pressure_ground_truth = _metric_value(
            leak.simulation, 3600, "junction", "J-R02", "pressure"
        )
        self.assertEqual(pressure_reading.ground_truth_value, pressure_ground_truth)

        repeated = run_virtual_sensors(leak.simulation, self.sensor_config)
        self.assertEqual(
            [
                (item.sensor_id, item.elapsed_seconds, item.observed_value)
                for item in leak.sensors.observations
            ],
            [
                (item.sensor_id, item.elapsed_seconds, item.observed_value)
                for item in repeated.observations
            ],
        )

        exports = export_fault_scenarios(batch, self.root / "exports")
        self.assertEqual(len(exports), 5)
        for paths in exports.values():
            self.assertTrue(all(path.is_file() for path in paths.values()))
            metadata = json.loads(paths["metadata"].read_text(encoding="utf-8"))
            self.assertIn("scenario", metadata)
            with paths["comparison"].open(encoding="utf-8", newline="") as stream:
                self.assertTrue(next(csv.DictReader(stream)))
        with self.assertRaises(FileExistsError):
            export_fault_scenarios(batch, self.root / "exports")

    def test_valve_closure_and_incorrect_setting_restore_initial_state(self) -> None:
        common = {
            "start_time_seconds": 3600,
            "end_time_seconds": 7200,
            "baseline_network_id": _NETWORK_ID,
            "provenance": _PROVENANCE,
        }
        scenarios = [
            ValveMalfunctionScenario(
                scenario_id="test-valve-closure",
                name="Unexpected valve closure",
                description="Close the valve, then restore it.",
                fault_type="valve_malfunction",
                target_asset_id="V-01",
                mode="unexpected_closure",
                **common,
            ),
            ValveMalfunctionScenario(
                scenario_id="test-valve-setting",
                name="Incorrect valve setting",
                description="Apply a different TCV setting, then restore it.",
                fault_type="valve_malfunction",
                target_asset_id="V-01",
                mode="incorrect_setting",
                setting=4.0,
                **common,
            ),
        ]
        batch = run_fault_scenarios(
            self.inp_path,
            self._scenario_set(scenarios),
            self.sensor_config,
        )
        closure, setting_fault = batch.scenarios
        self.assertEqual(
            _metric_value(closure.simulation, 3600, "valve", "V-01", "status"),
            "CLOSED",
        )
        self.assertEqual(
            _metric_value(closure.simulation, 7200, "valve", "V-01", "status"),
            "ACTIVE",
        )
        self.assertEqual(
            _metric_value(setting_fault.simulation, 3600, "valve", "V-01", "setting"),
            4.0,
        )
        self.assertEqual(
            _metric_value(setting_fault.simulation, 7200, "valve", "V-01", "setting"),
            1.5,
        )

    def test_default_configuration_loads_five_explicit_synthetic_scenarios(self) -> None:
        config = load_fault_scenario_config()
        self.assertEqual(len(config.scenarios), 5)
        self.assertTrue(
            all(item.provenance.origin == "synthetic_example" for item in config.scenarios)
        )
        burst = next(item for item in config.scenarios if item.fault_type == "pipe_burst")
        self.assertEqual(burst.opening_diameter_m, 0.075)

    def test_comparisons_use_fault_window_and_hydraulic_relative_accuracy(self) -> None:
        config = load_fault_scenario_config()
        burst = next(item for item in config.scenarios if item.fault_type == "pipe_burst")
        start = config.simulation_start

        def result(
            scenario_id: str,
            samples: list[tuple[int, str, float]],
        ) -> SimulationResult:
            return SimulationResult(
                metadata=SimulationMetadata(
                    simulation_id=f"{scenario_id}-simulation",
                    network_id=config.baseline_network_id,
                    scenario_id=scenario_id,
                    model_version=config.model_version,
                    simulation_start=start,
                    simulation_end=start + timedelta(days=1),
                    duration_seconds=86400,
                    hydraulic_timestep_seconds=900,
                    reporting_timestep_seconds=900,
                    input_model_provenance={},
                ),
                records=[
                    HydraulicRecord(
                        timestamp=start + timedelta(seconds=elapsed),
                        elapsed_seconds=elapsed,
                        asset_type="junction",
                        asset_id=asset_id,
                        metrics={"pressure": HydraulicMetric(value, "m")},
                    )
                    for elapsed, asset_id, value in samples
                ],
                warnings=[],
            )

        baseline = result(
            "baseline",
            [
                (0, "J1", 10.0),
                (21600, "J1", 10.0),
                (21600, "J2", 10.0),
                (43200, "J1", 10.0),
                (43200, "J3", 10.0),
            ],
        )
        fault = result(
            burst.scenario_id,
            [
                (0, "J1", 10.00001),
                (0, "LEAKNODE-1", 1.0),
                (21600, "J1", 10.005),
                (21600, "J2", 10.02),
                (21600, "LEAKNODE-1", 1.0),
                (43200, "J1", 10.005),
                (43200, "J3", 10.02),
                (43200, "LEAKNODE-1", 1.0),
            ],
        )

        rows = _compare_results(baseline, fault, burst, 1e-3)

        def comparison(elapsed: int, asset_id: str):
            return next(
                item
                for item in rows
                if item.elapsed_seconds == elapsed and item.asset_id == asset_id
            )

        self.assertFalse(comparison(0, "J1").affected)
        self.assertAlmostEqual(comparison(0, "J1").delta, 0.00001)
        self.assertFalse(comparison(21600, "J1").affected)
        self.assertTrue(comparison(21600, "J2").affected)
        self.assertTrue(comparison(43200, "J3").affected)
        self.assertFalse(comparison(0, "LEAKNODE-1").affected)
        self.assertTrue(comparison(21600, "LEAKNODE-1").affected)
        self.assertFalse(comparison(43200, "LEAKNODE-1").affected)
        self.assertFalse(
            _is_significant_numeric_change(
                5e-8,
                1e-7,
                1.5e-7,
                "m^3/s",
                1e-3,
            )
        )
        self.assertTrue(
            _is_significant_numeric_change(
                2e-6,
                1e-3,
                1.002e-3,
                "m^3/s",
                1e-3,
            )
        )

    def test_default_burst_stays_on_pump_curve_and_preserves_fault_impact(self) -> None:
        config = load_fault_scenario_config()
        burst = next(item for item in config.scenarios if item.fault_type == "pipe_burst")
        burst_config = config.model_copy(update={"scenarios": [burst]})
        full_inp = write_inp(build_network(), self.root / "full-burst-baseline.inp")
        original_hash = _sha256_file(full_inp)
        network = load_inp(full_inp)
        pump = network.get_link("P-01")
        coefficient_a, coefficient_b, coefficient_c = pump.get_head_curve_coefficients()
        curve_flow_limit = (coefficient_a / coefficient_b) ** (1 / coefficient_c)

        batch = run_fault_scenarios(full_inp, burst_config, self.sensor_config)
        run = batch.scenarios[0]
        pump_records = [
            record
            for record in run.simulation.records
            if record.asset_type == "pump" and record.asset_id == "P-01"
        ]
        for record in pump_records:
            flow = record.metrics["flow_rate"].value
            pump_head = -record.metrics["headloss"].value
            curve_head = coefficient_a - coefficient_b * flow**coefficient_c
            self.assertLessEqual(flow, curve_flow_limit)
            self.assertAlmostEqual(pump_head, curve_head, delta=1e-4)

        baseline_pressures = {
            (record.elapsed_seconds, record.asset_id): record.metrics["pressure"].value
            for record in batch.baseline.records
            if record.asset_type == "junction"
        }
        burst_pressures = {
            (record.elapsed_seconds, record.asset_id): record.metrics["pressure"].value
            for record in run.simulation.records
            if record.asset_type == "junction"
        }
        tank_levels = [
            record.metrics["water_level"].value
            for record in run.simulation.records
            if record.asset_type == "tank"
        ]
        pressure_deltas_during_burst = [
            burst_pressures[key] - baseline_pressures[key]
            for key in baseline_pressures.keys() & burst_pressures.keys()
            if burst.start_time_seconds <= key[0] < burst.end_time_seconds
        ]
        self.assertLess(min(pressure_deltas_during_burst), -1.0)
        tank_config = load_network_config().tanks[0]
        self.assertGreaterEqual(min(tank_levels), tank_config.minimum_level_m)
        self.assertLessEqual(max(tank_levels), tank_config.maximum_level_m)
        self.assertFalse(
            any(warning.code == "tank_level_out_of_bounds" for warning in run.simulation.warnings)
        )
        self.assertFalse(
            any(
                warning.code in {"pump_curve_exceeded", "wntr_runtime_warning"}
                for warning in run.simulation.warnings
            )
        )
        self.assertEqual(_sha256_file(full_inp), original_hash)
        self.assertEqual(
            run.simulation.metadata.input_model_provenance["sha256"],
            original_hash,
        )
        fault_start = burst.start_time_seconds
        fault_end = burst.end_time_seconds
        self.assertFalse(
            any(
                item.affected
                for item in run.comparisons
                if item.elapsed_seconds < fault_start
            )
        )
        self.assertTrue(
            any(
                item.affected
                for item in run.comparisons
                if item.elapsed_seconds == fault_start
            )
        )
        synthetic_topology_rows = [
            item
            for item in run.comparisons
            if item.asset_id.startswith(("LEAKNODE-", "LEAKPIPE-"))
        ]
        self.assertTrue(synthetic_topology_rows)
        self.assertFalse(
            any(item.affected for item in synthetic_topology_rows if item.elapsed_seconds == 0)
        )
        self.assertTrue(
            any(
                item.affected
                for item in synthetic_topology_rows
                if item.elapsed_seconds == fault_start
            )
        )
        self.assertFalse(
            any(
                item.affected
                for item in synthetic_topology_rows
                if item.elapsed_seconds == fault_end
            )
        )

    def test_large_burst_retains_tank_diagnostics_without_pump_curve_warnings(
        self,
    ) -> None:
        config = load_fault_scenario_config()
        burst = next(item for item in config.scenarios if item.fault_type == "pipe_burst")
        severe_burst = burst.model_copy(update={"opening_diameter_m": 0.1})
        full_inp = write_inp(build_network(), self.root / "full-severe-burst.inp")
        burst_config = config.model_copy(update={"scenarios": [severe_burst]})

        run = run_fault_scenarios(
            full_inp,
            burst_config,
            self.sensor_config,
        ).scenarios[0]
        pump_diagnostics = [
            warning
            for warning in run.simulation.warnings
            if warning.code in {"pump_curve_exceeded", "wntr_runtime_warning"}
        ]
        tank_diagnostics = [
            warning
            for warning in run.simulation.warnings
            if warning.code == "tank_level_out_of_bounds"
        ]

        self.assertFalse(pump_diagnostics)
        self.assertTrue(tank_diagnostics)
        self.assertTrue(all(warning.timestamp is not None for warning in tank_diagnostics))
        self.assertTrue(all(warning.scope == "timestep" for warning in tank_diagnostics))

        scenario_metadata = run.metadata_dict()
        serialized_tank_warning = next(
            item
            for item in scenario_metadata["scenario_warnings"]
            if item["code"] == "tank_level_out_of_bounds"
        )
        self.assertIsNotNone(serialized_tank_warning["timestamp"])
        self.assertEqual(serialized_tank_warning["scope"], "timestep")

        json_path = self.root / "severe-burst.json"
        export_results(run.simulation, json_path, self.root / "severe-burst.csv")
        restored = load_simulation_result(json_path)
        restored_tank_warning = next(
            warning
            for warning in restored.warnings
            if warning.code == "tank_level_out_of_bounds"
        )
        self.assertIsNotNone(restored_tank_warning.timestamp)
        self.assertEqual(restored_tank_warning.scope, "timestep")

    def test_pump_failure_preserves_pressure_impact_without_tank_limit_violations(self) -> None:
        config = load_fault_scenario_config()
        failure = next(
            item for item in config.scenarios if item.fault_type == "pump_failure"
        )
        full_inp = write_inp(build_network(), self.root / "full-pump-failure.inp")
        run = run_fault_scenarios(
            full_inp,
            config.model_copy(update={"scenarios": [failure]}),
            self.sensor_config,
        ).scenarios[0]

        zero_pressure = [
            record
            for record in run.simulation.records
            if record.asset_type == "junction"
            and record.metrics["pressure"].value == 0
        ]
        tank_levels = [
            record.metrics["water_level"].value
            for record in run.simulation.records
            if record.asset_type == "tank"
        ]
        tank_config = load_network_config().tanks[0]
        tank_limits = [
            warning
            for warning in run.simulation.warnings
            if warning.code == "tank_level_out_of_bounds"
        ]
        pump_closures = [
            warning
            for warning in run.simulation.warnings
            if warning.code == "pump_not_open"
        ]

        junction_pressures = [
            record.metrics["pressure"].value
            for record in run.simulation.records
            if record.asset_type == "junction"
        ]
        self.assertFalse(zero_pressure)
        self.assertGreater(min(junction_pressures), 0)
        self.assertTrue(
            any(
                item.affected
                for item in run.comparisons
                if item.metric == "pressure"
                and failure.start_time_seconds
                <= item.elapsed_seconds
                < failure.end_time_seconds
            )
        )
        self.assertGreaterEqual(min(tank_levels), tank_config.minimum_level_m)
        self.assertLessEqual(max(tank_levels), tank_config.maximum_level_m)
        self.assertFalse(tank_limits)
        self.assertTrue(pump_closures)
        self.assertTrue(all(warning.scope == "timestep" for warning in pump_closures))
        self.assertFalse(
            any(item.affected for item in run.comparisons if item.elapsed_seconds < failure.start_time_seconds)
        )
        self.assertTrue(
            any(
                item.affected
                for item in run.comparisons
                if item.elapsed_seconds == failure.start_time_seconds
                and item.asset_type == "pump"
                and item.asset_id == failure.target_asset_id
                and item.metric == "status"
            )
        )
        self.assertFalse(
            next(
                item.affected
                for item in run.comparisons
                if item.elapsed_seconds == failure.end_time_seconds
                and item.asset_type == "pump"
                and item.asset_id == failure.target_asset_id
                and item.metric == "status"
            )
        )

    def test_default_valve_malfunction_changes_zone_pressure_and_restores(self) -> None:
        config = load_fault_scenario_config()
        valve_scenario = next(
            scenario
            for scenario in config.scenarios
            if scenario.fault_type == "valve_malfunction"
        )
        valve_config = config.model_copy(update={"scenarios": [valve_scenario]})
        full_network = build_network()
        full_inp = write_inp(full_network, self.root / "full-baseline.inp")

        batch = run_fault_scenarios(full_inp, valve_config, self.sensor_config)
        run = batch.scenarios[0]
        baseline_pressure_at_start = _metric_value(
            batch.baseline, 21600, "junction", "J-R02", "pressure"
        )
        fault_pressure_at_start = _metric_value(
            run.simulation, 21600, "junction", "J-R02", "pressure"
        )
        baseline_pressure_at_end = _metric_value(
            batch.baseline, 43200, "junction", "J-R02", "pressure"
        )
        fault_pressure_at_end = _metric_value(
            run.simulation, 43200, "junction", "J-R02", "pressure"
        )

        self.assertAlmostEqual(
            baseline_pressure_at_start - fault_pressure_at_start,
            6.0,
            delta=0.01,
        )
        self.assertAlmostEqual(fault_pressure_at_end, baseline_pressure_at_end, delta=1e-9)
        pressure_comparisons = [
            item
            for item in run.comparisons
            if item.asset_type == "junction"
            and item.asset_id == "J-R02"
            and item.metric == "pressure"
        ]
        self.assertTrue(
            next(
                item.affected
                for item in pressure_comparisons
                if item.elapsed_seconds == valve_scenario.start_time_seconds
            )
        )
        self.assertFalse(
            next(
                item.affected
                for item in pressure_comparisons
                if item.elapsed_seconds == valve_scenario.end_time_seconds
            )
        )

    def test_invalid_fault_parameters_and_asset_ids_are_reported(self) -> None:
        common = {
            "start_time_seconds": 3600,
            "end_time_seconds": 7200,
            "baseline_network_id": _NETWORK_ID,
            "provenance": _PROVENANCE,
        }
        with self.assertRaises(ValidationError):
            PipeLeakScenario(
                scenario_id="bad-leak",
                name="Bad leak",
                description="Invalid area.",
                fault_type="pipe_leak",
                target_asset_id="PI-02",
                location_fraction=0.5,
                opening_area_m2=0,
                discharge_coefficient=0.75,
                **common,
            )

        wrong_asset_type = PumpFailureScenario(
            scenario_id="wrong-target",
            name="Wrong target",
            description="A junction is not a pump.",
            fault_type="pump_failure",
            target_asset_id="J-01",
            **common,
        )
        with self.assertRaisesRegex(ScenarioConfigurationError, "is not a pump"):
            run_fault_scenarios(
                self.inp_path,
                self._scenario_set([wrong_asset_type]),
                self.sensor_config,
            )

        too_large_burst = PipeBurstScenario(
            scenario_id="oversized-burst",
            name="Oversized burst",
            description="Opening exceeds the target pipe diameter.",
            fault_type="pipe_burst",
            target_asset_id="PI-03",
            location_fraction=0.5,
            opening_diameter_m=0.3,
            discharge_coefficient=0.75,
            **common,
        )
        with self.assertRaisesRegex(ScenarioConfigurationError, "must be smaller"):
            run_fault_scenarios(
                self.inp_path,
                self._scenario_set([too_large_burst]),
                self.sensor_config,
            )

    def test_scenario_time_must_align_with_network_timesteps(self) -> None:
        scenario = DemandSurgeScenario(
            scenario_id="unaligned-surge",
            name="Unaligned surge",
            description="Starts between hydraulic reports.",
            fault_type="demand_surge",
            target_asset_id="J-M03",
            start_time_seconds=1800,
            end_time_seconds=7200,
            baseline_network_id=_NETWORK_ID,
            demand_multiplier=2.0,
            provenance=_PROVENANCE,
        )
        with self.assertRaisesRegex(ScenarioConfigurationError, "align"):
            run_fault_scenarios(
                self.inp_path,
                self._scenario_set([scenario]),
                self.sensor_config,
            )


def _metric_value(result, elapsed: int, asset_type: str, asset_id: str, metric: str):
    record = next(
        item
        for item in result.records
        if item.elapsed_seconds == elapsed
        and item.asset_type == asset_type
        and item.asset_id == asset_id
    )
    return record.metrics[metric].value


def _sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


if __name__ == "__main__":
    unittest.main()
