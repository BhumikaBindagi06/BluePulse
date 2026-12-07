"""Tests for virtual sensors driven by Phase 2 hydraulic results."""

from __future__ import annotations

import csv
import json
import tempfile
import unittest
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

from water_distribution_module.network import build_network, write_inp
from water_distribution_module.sensors import (
    SensorConfigurationError,
    SensorFleetConfig,
    SensorSourceDataError,
    export_sensor_results,
    load_sensor_config,
    load_simulation_result,
    run_virtual_sensors,
)
from water_distribution_module.simulation import (
    HydraulicMetric,
    SimulationConfig,
    export_results,
    run_hydraulic_simulation,
)

_UNITS = {
    "pressure": "m",
    "flow": "m^3/s",
    "tank_level": "m",
    "pump_status": "state",
    "valve_status": "state",
}


def _sensor(
    sensor_id: str,
    sensor_type: str,
    asset_id: str,
    **overrides: object,
) -> dict[str, object]:
    definition: dict[str, object] = {
        "sensor_id": sensor_id,
        "sensor_type": sensor_type,
        "asset_id": asset_id,
        "unit": _UNITS[sensor_type],
        "sampling_interval_seconds": 3600,
        "noise": {"distribution": "gaussian", "standard_deviation": 0.0},
        "drift": {"rate_per_hour": 0.0},
        "missing": {"probability": 0.0, "intervals": []},
        "failure": {"mode": "none"},
        "calibration": {"status": "uncalibrated", "reference": None},
    }
    definition.update(overrides)
    return definition


def _fleet(*sensors: dict[str, object], random_seed: int = 5678) -> SensorFleetConfig:
    return SensorFleetConfig.model_validate(
        {
            "placement_strategy": "manual",
            "random_seed": random_seed,
            "sensors": list(sensors),
        }
    )


class VirtualSensorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_directory = tempfile.TemporaryDirectory(
            prefix="bluepulse-sensor-tests-"
        )
        self.addCleanup(self.temp_directory.cleanup)
        self.root = Path(self.temp_directory.name)
        inp_path = self.root / "network.inp"
        write_inp(build_network(), inp_path)
        self.start_time = datetime(2026, 12, 5, 6, 30, tzinfo=UTC)
        self.simulation = run_hydraulic_simulation(
            inp_path,
            SimulationConfig(
                network_id="bluepulse-synthetic-district-v1",
                model_version="0.1.0",
                scenario_id="sensor-test",
                start_time=self.start_time,
                duration_seconds=7200,
                hydraulic_timestep_seconds=3600,
                reporting_timestep_seconds=3600,
            ),
        )

    def test_manual_sensors_map_to_actual_hydraulic_metrics_and_units(self) -> None:
        config = _fleet(
            _sensor("S-P", "pressure", "J-01"),
            _sensor("S-F", "flow", "PI-02"),
            _sensor("S-T", "tank_level", "T-STORAGE"),
            _sensor("S-PUMP", "pump_status", "P-01"),
            _sensor("S-VALVE", "valve_status", "V-01"),
        )

        result = run_virtual_sensors(self.simulation, config)
        self.assertEqual(len(result.observations), 15)
        for observation in result.observations:
            self.assertEqual(
                observation.timestamp,
                self.start_time.replace(
                    hour=6 + observation.elapsed_seconds // 3600,
                    minute=30,
                ),
            )
            matching_record = next(
                record
                for record in self.simulation.records
                if record.elapsed_seconds == observation.elapsed_seconds
                and record.asset_id == observation.asset_id
            )
            metric_name = {
                "pressure": "pressure",
                "flow": "flow_rate",
                "tank_level": "water_level",
                "pump_status": "status",
                "valve_status": "status",
            }[observation.sensor_type]
            self.assertEqual(
                observation.ground_truth_value,
                matching_record.metrics[metric_name].value,
            )
            self.assertEqual(observation.observed_value, observation.ground_truth_value)
            self.assertEqual(observation.unit, _UNITS[observation.sensor_type])
            self.assertEqual(observation.scenario_id, "sensor-test")
            self.assertEqual(observation.model_version, "0.1.0")

    def test_fixed_seed_reproduces_noise_and_drift_contributions(self) -> None:
        config = _fleet(
            _sensor(
                "S-NOISY",
                "pressure",
                "J-01",
                noise={"distribution": "gaussian", "standard_deviation": 0.25},
                drift={"rate_per_hour": 0.1},
            ),
            random_seed=42,
        )
        first = run_virtual_sensors(self.simulation, config)
        second = run_virtual_sensors(self.simulation, config)

        self.assertEqual(first.observations, second.observations)
        at_one_hour = first.observations[1]
        self.assertEqual(at_one_hour.drift_contribution, 0.1)
        self.assertAlmostEqual(
            at_one_hour.observed_value - at_one_hour.ground_truth_value,
            at_one_hour.noise_contribution + at_one_hour.drift_contribution,
        )
        self.assertEqual(at_one_hour.random_seed, 42)
        self.assertEqual(
            at_one_hour.sensor_seed,
            first.sensor_seeds["S-NOISY"],
        )

    def test_uniform_noise_uses_configured_standard_deviation(self) -> None:
        config = _fleet(
            _sensor(
                "S-UNIFORM",
                "flow",
                "PI-02",
                noise={"distribution": "uniform", "standard_deviation": 0.1},
            )
        )
        result = run_virtual_sensors(self.simulation, config)

        for observation in result.observations:
            self.assertLessEqual(
                abs(observation.noise_contribution),
                0.1 * 3**0.5,
            )
            self.assertAlmostEqual(
                observation.observed_value - observation.ground_truth_value,
                observation.noise_contribution,
            )

    def test_scheduled_and_probabilistic_missing_readings_keep_ground_truth(self) -> None:
        config = _fleet(
            _sensor(
                "S-SCHEDULED",
                "pressure",
                "J-01",
                missing={
                    "probability": 0.0,
                    "intervals": [
                        {
                            "start_elapsed_seconds": 3600,
                            "end_elapsed_seconds": 7200,
                        }
                    ],
                },
            ),
            _sensor(
                "S-PROBABILITY",
                "flow",
                "PI-02",
                missing={"probability": 1.0, "intervals": []},
            ),
        )
        result = run_virtual_sensors(self.simulation, config)

        scheduled = [
            item for item in result.observations if item.sensor_id == "S-SCHEDULED"
        ]
        self.assertEqual(
            [item.quality_status for item in scheduled],
            ["valid", "missing", "valid"],
        )
        for item in result.observations:
            if item.quality_status == "missing":
                self.assertIsNone(item.observed_value)
                self.assertIsNone(item.noise_contribution)
                self.assertIsNotNone(item.ground_truth_value)
                self.assertEqual(item.sensor_status, "missing")

    def test_sensor_failures_are_reported_without_mutating_ground_truth(self) -> None:
        config = _fleet(
            _sensor(
                "S-STUCK",
                "pressure",
                "J-01",
                failure={
                    "mode": "stuck_at",
                    "stuck_value": 7.5,
                    "start_elapsed_seconds": 3600,
                    "end_elapsed_seconds": 7200,
                },
            ),
            _sensor(
                "S-DISCONNECTED",
                "flow",
                "PI-02",
                failure={"mode": "disconnected"},
            ),
            _sensor(
                "S-RANGE",
                "tank_level",
                "T-STORAGE",
                valid_range={"minimum": 0.0, "maximum": 10.0},
                failure={
                    "mode": "out_of_range",
                    "out_of_range_value": 12.0,
                },
            ),
        )
        result = run_virtual_sensors(self.simulation, config)
        stuck = next(
            item
            for item in result.observations
            if item.sensor_id == "S-STUCK" and item.elapsed_seconds == 3600
        )
        disconnected = next(
            item
            for item in result.observations
            if item.sensor_id == "S-DISCONNECTED"
        )
        out_of_range = next(
            item for item in result.observations if item.sensor_id == "S-RANGE"
        )

        self.assertEqual(stuck.observed_value, 7.5)
        self.assertNotEqual(stuck.ground_truth_value, stuck.observed_value)
        self.assertEqual(stuck.quality_status, "failed")
        self.assertEqual(disconnected.observed_value, None)
        self.assertNotEqual(disconnected.ground_truth_value, disconnected.observed_value)
        self.assertEqual(disconnected.sensor_status, "disconnected")
        self.assertEqual(out_of_range.observed_value, 12.0)
        self.assertEqual(out_of_range.sensor_status, "out_of_range")
        self.assertTrue(all(item.quality_status == "failed" for item in (
            stuck,
            disconnected,
            out_of_range,
        )))
        self.assertEqual(result.quality_summary_dict()["totals"]["failed"], 7)

    def test_sampling_interval_and_quality_summary(self) -> None:
        config = _fleet(
            _sensor(
                "S-2H",
                "pressure",
                "J-01",
                sampling_interval_seconds=7200,
            )
        )
        result = run_virtual_sensors(self.simulation, config)

        self.assertEqual(
            [item.elapsed_seconds for item in result.observations],
            [0, 7200],
        )
        summary = result.quality_summary_dict()
        self.assertEqual(summary["totals"]["scheduled_observations"], 2)
        self.assertEqual(summary["totals"]["noisy"], 0)
        self.assertEqual(summary["totals"]["valid"], 2)
        with self.assertRaisesRegex(SensorConfigurationError, "multiple"):
            run_virtual_sensors(
                self.simulation,
                _fleet(
                    _sensor(
                        "S-INVALID-STEP",
                        "pressure",
                        "J-01",
                        sampling_interval_seconds=1800,
                    )
                ),
            )

    def test_invalid_source_simulation_values_are_rejected(self) -> None:
        config = _fleet(_sensor("S-P", "pressure", "J-01"))
        records = []
        for record in self.simulation.records:
            if (
                record.elapsed_seconds == 0
                and record.asset_type == "junction"
                and record.asset_id == "J-01"
            ):
                metrics = dict(record.metrics)
                metrics["pressure"] = HydraulicMetric(float("nan"), "m")
                record = replace(record, metrics=metrics)
            records.append(record)
        invalid_result = replace(self.simulation, records=records)

        with self.assertRaisesRegex(SensorSourceDataError, "non-finite"):
            run_virtual_sensors(invalid_result, config)

    def test_phase_two_json_input_and_three_sensor_exports(self) -> None:
        hydraulic_json = self.root / "hydraulics.json"
        export_results(
            self.simulation,
            hydraulic_json,
            self.root / "hydraulics.csv",
        )
        restored = load_simulation_result(hydraulic_json)
        loaded_config = load_sensor_config()
        config = SensorFleetConfig(
            placement_strategy=loaded_config.placement_strategy,
            random_seed=loaded_config.random_seed,
            sensors=[
                sensor.model_copy(update={"sampling_interval_seconds": 3600})
                for sensor in loaded_config.sensors
            ],
        )
        result = run_virtual_sensors(restored, config)
        readings_path = self.root / "sensor_readings.csv"
        metadata_path = self.root / "sensor_metadata.json"
        quality_path = self.root / "sensor_quality_summary.json"
        export_sensor_results(
            result,
            readings_path,
            metadata_path,
            quality_path,
        )

        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        quality = json.loads(quality_path.read_text(encoding="utf-8"))
        self.assertEqual(metadata["sensor_count"], len(config.sensors))
        self.assertEqual(metadata["placement_strategy"], "manual")
        self.assertEqual(quality["totals"]["scheduled_observations"], 69)
        self.assertEqual(
            sum(
                quality["totals"][category]
                for category in ("valid", "noisy", "missing", "failed")
            ),
            69,
        )
        with readings_path.open(encoding="utf-8", newline="") as input_file:
            readings = list(csv.DictReader(input_file))
        self.assertEqual(len(readings), 69)
        self.assertTrue(all(row["ground_truth_value"] for row in readings))
        self.assertTrue(all(row["random_seed"] == "74001" for row in readings))
        with self.assertRaises(FileExistsError):
            export_sensor_results(
                result,
                readings_path,
                metadata_path,
                quality_path,
            )

    def test_sensor_config_rejects_bad_units_and_failure_ranges(self) -> None:
        with self.assertRaises(ValueError):
            _fleet(_sensor("S-BAD-UNIT", "pressure", "J-01", unit="bar"))
        with self.assertRaises(ValueError):
            _fleet(
                _sensor(
                    "S-BAD-RANGE",
                    "flow",
                    "PI-02",
                    valid_range={"minimum": 0.0, "maximum": 1.0},
                    failure={"mode": "out_of_range", "out_of_range_value": 0.5},
                )
            )
        with self.assertRaises(ValueError):
            _fleet(
                _sensor(
                    "S-MISSING-OOR",
                    "flow",
                    "PI-02",
                    valid_range={"minimum": 0.0, "maximum": 1.0},
                    failure={"mode": "out_of_range", "out_of_range_value": None},
                )
            )


if __name__ == "__main__":
    unittest.main()
