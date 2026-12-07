"""Reproducible virtual sensors over actual hydraulic simulation results."""

from __future__ import annotations

import csv
import hashlib
import itertools
import json
import math
import random
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from water_distribution_module.simulation import (
    HydraulicMetric,
    HydraulicRecord,
    SimulationDiagnostic,
    SimulationMetadata,
    SimulationResult,
)

SensorType = Literal["pressure", "flow", "tank_level", "pump_status", "valve_status"]
SensorValue = float | str
QualityStatus = Literal["valid", "noisy", "missing", "failed"]
SensorStatus = Literal[
    "operational", "missing", "stuck_at", "disconnected", "out_of_range"
]

DEFAULT_SENSOR_CONFIG_PATH = (
    Path(__file__).resolve().parent / "config" / "default_sensors.json"
)

_SOURCE_METRIC: dict[SensorType, tuple[str, str, str]] = {
    "pressure": ("junction", "pressure", "m"),
    "flow": ("pipe", "flow_rate", "m^3/s"),
    "tank_level": ("tank", "water_level", "m"),
    "pump_status": ("pump", "status", "state"),
    "valve_status": ("valve", "status", "state"),
}
_STATUS_VALUES = {
    "pump_status": {"OPEN", "CLOSED"},
    "valve_status": {"OPEN", "CLOSED", "ACTIVE"},
}
_QUALITY_CATEGORIES = ("valid", "noisy", "missing", "failed")


class SensorConfigurationError(ValueError):
    """Raised for invalid sensor placement or behavior configuration."""


class SensorSourceDataError(ValueError):
    """Raised when source hydraulic results cannot safely drive sensor readings."""


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class NoiseConfig(StrictModel):
    distribution: Literal["gaussian", "uniform"] = "gaussian"
    standard_deviation: float = Field(default=0.0, ge=0)


class DriftConfig(StrictModel):
    rate_per_hour: float = 0.0


class ElapsedInterval(StrictModel):
    start_elapsed_seconds: int = Field(ge=0)
    end_elapsed_seconds: int = Field(gt=0)

    @model_validator(mode="after")
    def interval_is_ordered(self) -> ElapsedInterval:
        if self.end_elapsed_seconds <= self.start_elapsed_seconds:
            raise ValueError("interval end must be after its start")
        return self


class MissingConfig(StrictModel):
    probability: float = Field(default=0.0, ge=0.0, le=1.0)
    intervals: list[ElapsedInterval] = Field(default_factory=list)

    @model_validator(mode="after")
    def intervals_do_not_overlap(self) -> MissingConfig:
        intervals = sorted(
            self.intervals,
            key=lambda item: item.start_elapsed_seconds,
        )
        for previous, current in itertools.pairwise(intervals):
            if current.start_elapsed_seconds < previous.end_elapsed_seconds:
                raise ValueError("scheduled missing intervals cannot overlap")
        return self


class NumericRange(StrictModel):
    minimum: float
    maximum: float

    @model_validator(mode="after")
    def range_is_ordered(self) -> NumericRange:
        if self.minimum >= self.maximum:
            raise ValueError("valid-range minimum must be less than maximum")
        return self


class FailureConfig(StrictModel):
    mode: Literal["none", "stuck_at", "disconnected", "out_of_range"] = "none"
    start_elapsed_seconds: int = Field(default=0, ge=0)
    end_elapsed_seconds: int | None = Field(default=None, gt=0)
    stuck_value: SensorValue | None = None
    out_of_range_value: float | None = None

    @model_validator(mode="after")
    def failure_window_is_valid(self) -> FailureConfig:
        if (
            self.end_elapsed_seconds is not None
            and self.end_elapsed_seconds <= self.start_elapsed_seconds
        ):
            raise ValueError("failure end must be after its start")
        if self.mode == "stuck_at" and self.stuck_value is None:
            raise ValueError("stuck_at failure requires a stuck_value")
        if self.mode != "stuck_at" and self.stuck_value is not None:
            raise ValueError("stuck_value is only valid for stuck_at failure")
        if self.mode == "out_of_range" and self.out_of_range_value is None:
            raise ValueError("out_of_range failure requires an out_of_range_value")
        if self.mode != "out_of_range" and self.out_of_range_value is not None:
            raise ValueError("out_of_range_value is only valid for out_of_range failure")
        return self


class CalibrationMetadata(StrictModel):
    status: Literal["uncalibrated", "simulated", "field_calibrated"] = "uncalibrated"
    reference: str | None = None

    @model_validator(mode="after")
    def calibrated_sensor_has_reference(self) -> CalibrationMetadata:
        if self.status == "field_calibrated" and not self.reference:
            raise ValueError("field-calibrated sensors require a calibration reference")
        return self


class SensorDefinition(StrictModel):
    sensor_id: str = Field(min_length=1, max_length=64)
    sensor_type: SensorType
    asset_id: str = Field(min_length=1, max_length=31)
    unit: str = Field(min_length=1)
    sampling_interval_seconds: int = Field(gt=0)
    noise: NoiseConfig = Field(default_factory=NoiseConfig)
    drift: DriftConfig = Field(default_factory=DriftConfig)
    missing: MissingConfig = Field(default_factory=MissingConfig)
    failure: FailureConfig = Field(default_factory=FailureConfig)
    valid_range: NumericRange | None = None
    calibration: CalibrationMetadata = Field(default_factory=CalibrationMetadata)

    @model_validator(mode="after")
    def configuration_matches_sensor_type(self) -> SensorDefinition:
        expected_unit = _SOURCE_METRIC[self.sensor_type][2]
        if self.unit != expected_unit:
            raise ValueError(
                f"{self.sensor_type} sensors require unit '{expected_unit}'"
            )

        is_status_sensor = self.sensor_type in _STATUS_VALUES
        if is_status_sensor and (
            self.noise.standard_deviation != 0 or self.drift.rate_per_hour != 0
        ):
            raise ValueError("status sensors cannot use numeric noise or drift")
        if is_status_sensor and self.valid_range is not None:
            raise ValueError("status sensors cannot define a numeric valid_range")
        if self.failure.mode == "stuck_at":
            self._validate_stuck_value(is_status_sensor)
        if self.failure.mode == "out_of_range":
            if is_status_sensor:
                raise ValueError("out_of_range failure is only supported for numeric sensors")
            if self.valid_range is None:
                raise ValueError("out_of_range failure requires a numeric valid_range")
            value = self.failure.out_of_range_value
            if value is None:
                raise ValueError("out_of_range failure requires an out_of_range_value")
            if self.valid_range.minimum <= value <= self.valid_range.maximum:
                raise ValueError("out_of_range_value must be outside the sensor valid_range")
        return self

    def _validate_stuck_value(self, is_status_sensor: bool) -> None:
        value = self.failure.stuck_value
        if is_status_sensor:
            if not isinstance(value, str) or value not in _STATUS_VALUES[self.sensor_type]:
                raise ValueError(
                    f"{self.sensor_type} stuck_value must be a supported status"
                )
        elif isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("numeric sensors require a numeric stuck_value")
        elif not math.isfinite(float(value)):
            raise ValueError("stuck_value must be finite")


class SensorFleetConfig(StrictModel):
    placement_strategy: Literal["manual"]
    random_seed: int = Field(ge=0)
    sensors: list[SensorDefinition] = Field(min_length=1)

    @model_validator(mode="after")
    def sensor_ids_are_unique(self) -> SensorFleetConfig:
        identifiers = [sensor.sensor_id for sensor in self.sensors]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("sensor IDs must be unique")
        return self


@dataclass(frozen=True)
class SensorObservation:
    timestamp: datetime
    elapsed_seconds: int
    sensor_id: str
    sensor_type: SensorType
    asset_id: str
    ground_truth_value: SensorValue
    observed_value: SensorValue | None
    unit: str
    noise_contribution: float | None
    drift_contribution: float | None
    sensor_status: SensorStatus
    quality_status: QualityStatus
    scenario_id: str
    model_version: str
    random_seed: int
    sensor_seed: int


@dataclass(frozen=True)
class SensorRunResult:
    simulation_metadata: SimulationMetadata
    sensor_config: SensorFleetConfig
    sensor_seeds: dict[str, int]
    observations: list[SensorObservation]

    def metadata_dict(self) -> dict[str, object]:
        metadata = self.simulation_metadata
        return {
            "schema_version": "1.0",
            "simulation": metadata.to_dict(),
            "placement_strategy": self.sensor_config.placement_strategy,
            "random_seed": self.sensor_config.random_seed,
            "sensor_count": len(self.sensor_config.sensors),
            "sensors": [
                {
                    **sensor.model_dump(mode="json"),
                    "sensor_seed": self.sensor_seeds[sensor.sensor_id],
                }
                for sensor in self.sensor_config.sensors
            ],
        }

    def quality_summary_dict(self) -> dict[str, object]:
        summaries: list[dict[str, object]] = []
        total_counts = {category: 0 for category in _QUALITY_CATEGORIES}
        for sensor in self.sensor_config.sensors:
            readings = [
                observation
                for observation in self.observations
                if observation.sensor_id == sensor.sensor_id
            ]
            counts = {
                category: sum(
                    observation.quality_status == category for observation in readings
                )
                for category in _QUALITY_CATEGORIES
            }
            for category, count in counts.items():
                total_counts[category] += count
            sample_count = len(readings)
            summaries.append(
                {
                    "sensor_id": sensor.sensor_id,
                    "sensor_type": sensor.sensor_type,
                    "asset_id": sensor.asset_id,
                    "unit": sensor.unit,
                    "scheduled_observations": sample_count,
                    **counts,
                    "reliability": (
                        (counts["valid"] + counts["noisy"]) / sample_count
                        if sample_count
                        else 0.0
                    ),
                }
            )

        total_observations = len(self.observations)
        return {
            "schema_version": "1.0",
            "simulation_id": self.simulation_metadata.simulation_id,
            "network_id": self.simulation_metadata.network_id,
            "scenario_id": self.simulation_metadata.scenario_id,
            "model_version": self.simulation_metadata.model_version,
            "random_seed": self.sensor_config.random_seed,
            "totals": {
                "scheduled_observations": total_observations,
                **total_counts,
                "reliability": (
                    (total_counts["valid"] + total_counts["noisy"])
                    / total_observations
                    if total_observations
                    else 0.0
                ),
            },
            "sensors": summaries,
        }


def load_sensor_config(path: str | Path | None = None) -> SensorFleetConfig:
    """Load a strict, manually placed virtual-sensor configuration."""
    config_path = Path(path) if path is not None else DEFAULT_SENSOR_CONFIG_PATH
    if not config_path.is_file():
        raise FileNotFoundError(f"Sensor configuration not found: {config_path}")
    return SensorFleetConfig.model_validate_json(
        config_path.read_text(encoding="utf-8")
    )


def run_virtual_sensors(
    source: SimulationResult | str | Path,
    config: SensorFleetConfig,
) -> SensorRunResult:
    """Generate sensor observations from Phase 2 output without changing ground truth."""
    simulation = (
        load_simulation_result(source)
        if isinstance(source, (str, Path))
        else source
    )
    source_records = _validate_source(simulation)
    metadata = simulation.metadata
    report_step = metadata.reporting_timestep_seconds
    sensors = sorted(config.sensors, key=lambda sensor: sensor.sensor_id)
    sensor_seeds = {
        sensor.sensor_id: _sensor_seed(config.random_seed, sensor.sensor_id)
        for sensor in sensors
    }
    random_generators = {
        sensor.sensor_id: random.Random(sensor_seeds[sensor.sensor_id])
        for sensor in sensors
    }
    observations: list[SensorObservation] = []

    for sensor in sensors:
        if sensor.sampling_interval_seconds % report_step:
            raise SensorConfigurationError(
                f"sensor '{sensor.sensor_id}' sampling interval must be a multiple "
                "of the simulation reporting timestep"
            )
        asset_type, metric_name, unit = _SOURCE_METRIC[sensor.sensor_type]
        if sensor.unit != unit:
            raise SensorConfigurationError(
                f"sensor '{sensor.sensor_id}' has unit '{sensor.unit}', expected '{unit}'"
            )
        generator = random_generators[sensor.sensor_id]
        sensor_seed = sensor_seeds[sensor.sensor_id]

        for elapsed in range(0, metadata.duration_seconds + 1, report_step):
            if elapsed % sensor.sampling_interval_seconds:
                continue
            record = source_records.get((elapsed, asset_type, sensor.asset_id))
            if record is None:
                raise SensorSourceDataError(
                    f"simulation is missing {asset_type} '{sensor.asset_id}' "
                    f"at {elapsed} seconds for sensor '{sensor.sensor_id}'"
                )
            ground_truth = _ground_truth(record, metric_name, unit, sensor)
            timestamp = record.timestamp
            failure_active = (
                sensor.failure.mode != "none"
                and elapsed >= sensor.failure.start_elapsed_seconds
                and (
                    sensor.failure.end_elapsed_seconds is None
                    or elapsed < sensor.failure.end_elapsed_seconds
                )
            )

            if failure_active:
                observation = _failed_observation(
                    sensor,
                    ground_truth,
                    timestamp,
                    elapsed,
                    metadata.scenario_id,
                    metadata.model_version,
                    config.random_seed,
                    sensor_seed,
                )
            elif _is_missing(sensor, elapsed, generator):
                observation = SensorObservation(
                    timestamp=timestamp,
                    elapsed_seconds=elapsed,
                    sensor_id=sensor.sensor_id,
                    sensor_type=sensor.sensor_type,
                    asset_id=sensor.asset_id,
                    ground_truth_value=ground_truth,
                    observed_value=None,
                    unit=sensor.unit,
                    noise_contribution=None,
                    drift_contribution=None,
                    sensor_status="missing",
                    quality_status="missing",
                    scenario_id=metadata.scenario_id,
                    model_version=metadata.model_version,
                    random_seed=config.random_seed,
                    sensor_seed=sensor_seed,
                )
            else:
                observation = _normal_observation(
                    sensor,
                    ground_truth,
                    timestamp,
                    elapsed,
                    metadata.scenario_id,
                    metadata.model_version,
                    config.random_seed,
                    sensor_seed,
                    generator,
                )
            observations.append(observation)

    return SensorRunResult(
        simulation_metadata=metadata,
        sensor_config=config,
        sensor_seeds=sensor_seeds,
        observations=observations,
    )


def export_sensor_results(
    result: SensorRunResult,
    readings_csv_path: str | Path,
    metadata_json_path: str | Path,
    quality_summary_json_path: str | Path,
) -> tuple[Path, Path, Path]:
    """Export sensor observations, configuration metadata, and quality summaries."""
    paths = tuple(
        Path(path)
        for path in (
            readings_csv_path,
            metadata_json_path,
            quality_summary_json_path,
        )
    )
    if len({path.resolve() for path in paths}) != len(paths):
        raise ValueError("sensor export paths must be distinct")
    for path in paths:
        if path.exists():
            raise FileExistsError(f"Refusing to overwrite sensor output: {path}")
        path.parent.mkdir(parents=True, exist_ok=True)

    readings_path, metadata_path, quality_path = paths
    with readings_path.open("x", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(
            output_file,
            fieldnames=[
                "timestamp",
                "elapsed_seconds",
                "sensor_id",
                "sensor_type",
                "asset_id",
                "ground_truth_value",
                "observed_value",
                "measurement_unit",
                "noise_contribution",
                "drift_contribution",
                "sensor_status",
                "quality_status",
                "scenario_id",
                "model_version",
                "random_seed",
                "sensor_seed",
                "simulation_id",
                "network_id",
            ],
        )
        writer.writeheader()
        for observation in result.observations:
            writer.writerow(
                {
                    "timestamp": observation.timestamp.isoformat(),
                    "elapsed_seconds": observation.elapsed_seconds,
                    "sensor_id": observation.sensor_id,
                    "sensor_type": observation.sensor_type,
                    "asset_id": observation.asset_id,
                    "ground_truth_value": observation.ground_truth_value,
                    "observed_value": observation.observed_value,
                    "measurement_unit": observation.unit,
                    "noise_contribution": observation.noise_contribution,
                    "drift_contribution": observation.drift_contribution,
                    "sensor_status": observation.sensor_status,
                    "quality_status": observation.quality_status,
                    "scenario_id": observation.scenario_id,
                    "model_version": observation.model_version,
                    "random_seed": observation.random_seed,
                    "sensor_seed": observation.sensor_seed,
                    "simulation_id": result.simulation_metadata.simulation_id,
                    "network_id": result.simulation_metadata.network_id,
                }
            )

    metadata_path.write_text(
        json.dumps(result.metadata_dict(), indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    quality_path.write_text(
        json.dumps(result.quality_summary_dict(), indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    return readings_path, metadata_path, quality_path


def _validate_source(
    simulation: SimulationResult,
) -> dict[tuple[int, str, str], HydraulicRecord]:
    if not isinstance(simulation, SimulationResult):
        raise SensorSourceDataError("source must be a Phase 2 SimulationResult")
    metadata = simulation.metadata
    for label, value in (
        ("duration", metadata.duration_seconds),
        ("reporting timestep", metadata.reporting_timestep_seconds),
    ):
        if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
            raise SensorSourceDataError(f"simulation {label} must be a positive integer")
    if (
        not isinstance(metadata.simulation_start, datetime)
        or not isinstance(metadata.simulation_end, datetime)
        or metadata.simulation_start.tzinfo is None
        or metadata.simulation_start.utcoffset() is None
        or metadata.simulation_end.tzinfo is None
        or metadata.simulation_end.utcoffset() is None
    ):
        raise SensorSourceDataError("simulation timestamps must be timezone-aware datetimes")
    if not metadata.network_id or not metadata.scenario_id or not metadata.model_version:
        raise SensorSourceDataError("simulation network, scenario, and model IDs are required")
    if not simulation.records:
        raise SensorSourceDataError("simulation contains no hydraulic records")
    if metadata.duration_seconds % metadata.reporting_timestep_seconds:
        raise SensorSourceDataError(
            "simulation duration must be divisible by the reporting timestep"
        )
    expected_end = metadata.simulation_start + timedelta(
        seconds=metadata.duration_seconds
    )
    if metadata.simulation_end != expected_end:
        raise SensorSourceDataError("simulation end does not match duration and start")

    expected_elapsed = set(
        range(0, metadata.duration_seconds + 1, metadata.reporting_timestep_seconds)
    )
    lookup: dict[tuple[int, str, str], HydraulicRecord] = {}
    seen_elapsed: set[int] = set()
    for record in simulation.records:
        if (
            isinstance(record.elapsed_seconds, bool)
            or not isinstance(record.elapsed_seconds, int)
            or record.elapsed_seconds not in expected_elapsed
        ):
            raise SensorSourceDataError(
                f"invalid simulation elapsed time: {record.elapsed_seconds}"
            )
        expected_timestamp = metadata.simulation_start + timedelta(
            seconds=record.elapsed_seconds
        )
        if (
            not isinstance(record.timestamp, datetime)
            or record.timestamp != expected_timestamp
        ):
            raise SensorSourceDataError(
                f"record timestamp does not match elapsed time for '{record.asset_id}'"
            )
        key = (record.elapsed_seconds, record.asset_type, record.asset_id)
        if key in lookup:
            raise SensorSourceDataError(
                f"duplicate simulation result for {record.asset_type} "
                f"'{record.asset_id}' at {record.elapsed_seconds} seconds"
            )
        lookup[key] = record
        seen_elapsed.add(record.elapsed_seconds)
    if seen_elapsed != expected_elapsed:
        missing_times = sorted(expected_elapsed - seen_elapsed)
        raise SensorSourceDataError(
            f"simulation is missing reporting timesteps: {missing_times}"
        )
    return lookup


def _ground_truth(
    record: HydraulicRecord,
    metric_name: str,
    expected_unit: str,
    sensor: SensorDefinition,
) -> SensorValue:
    metric = record.metrics.get(metric_name)
    if not isinstance(metric, HydraulicMetric):
        raise SensorSourceDataError(
            f"simulation record for '{record.asset_id}' lacks metric '{metric_name}'"
        )
    if metric.unit != expected_unit:
        raise SensorSourceDataError(
            f"simulation metric '{metric_name}' for '{record.asset_id}' uses "
            f"'{metric.unit}', expected '{expected_unit}'"
        )
    value = metric.value
    if sensor.sensor_type in _STATUS_VALUES:
        if not isinstance(value, str) or value not in _STATUS_VALUES[sensor.sensor_type]:
            raise SensorSourceDataError(
                f"invalid status value for '{record.asset_id}': {value!r}"
            )
        return value
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise SensorSourceDataError(
            f"non-numeric ground truth for '{record.asset_id}' metric '{metric_name}'"
        )
    numeric_value = float(value)
    if not math.isfinite(numeric_value):
        raise SensorSourceDataError(
            f"non-finite ground truth for '{record.asset_id}' metric '{metric_name}'"
        )
    return numeric_value


def _is_missing(
    sensor: SensorDefinition,
    elapsed: int,
    generator: random.Random,
) -> bool:
    scheduled = any(
        interval.start_elapsed_seconds <= elapsed < interval.end_elapsed_seconds
        for interval in sensor.missing.intervals
    )
    probabilistic = (
        generator.random() < sensor.missing.probability
        if sensor.missing.probability
        else False
    )
    return scheduled or probabilistic


def _normal_observation(
    sensor: SensorDefinition,
    ground_truth: SensorValue,
    timestamp: datetime,
    elapsed: int,
    scenario_id: str,
    model_version: str,
    random_seed: int,
    sensor_seed: int,
    generator: random.Random,
) -> SensorObservation:
    if sensor.sensor_type in _STATUS_VALUES:
        return SensorObservation(
            timestamp,
            elapsed,
            sensor.sensor_id,
            sensor.sensor_type,
            sensor.asset_id,
            ground_truth,
            ground_truth,
            sensor.unit,
            0.0,
            0.0,
            "operational",
            "valid",
            scenario_id,
            model_version,
            random_seed,
            sensor_seed,
        )

    standard_deviation = sensor.noise.standard_deviation
    if sensor.noise.distribution == "gaussian":
        noise = generator.gauss(0.0, standard_deviation)
    else:
        half_width = standard_deviation * math.sqrt(3.0)
        noise = generator.uniform(-half_width, half_width)
    drift = sensor.drift.rate_per_hour * elapsed / 3600.0
    observed = float(ground_truth) + noise + drift
    if not math.isfinite(observed):
        raise SensorSourceDataError(
            f"sensor '{sensor.sensor_id}' produced a non-finite observation"
        )

    quality_status: QualityStatus = (
        "noisy" if noise != 0.0 or drift != 0.0 else "valid"
    )
    sensor_status: SensorStatus = "operational"
    valid_range = sensor.valid_range
    if valid_range is not None and not (
        valid_range.minimum <= observed <= valid_range.maximum
    ):
        quality_status = "failed"
        sensor_status = "out_of_range"

    return SensorObservation(
        timestamp=timestamp,
        elapsed_seconds=elapsed,
        sensor_id=sensor.sensor_id,
        sensor_type=sensor.sensor_type,
        asset_id=sensor.asset_id,
        ground_truth_value=ground_truth,
        observed_value=observed,
        unit=sensor.unit,
        noise_contribution=noise,
        drift_contribution=drift,
        sensor_status=sensor_status,
        quality_status=quality_status,
        scenario_id=scenario_id,
        model_version=model_version,
        random_seed=random_seed,
        sensor_seed=sensor_seed,
    )


def _failed_observation(
    sensor: SensorDefinition,
    ground_truth: SensorValue,
    timestamp: datetime,
    elapsed: int,
    scenario_id: str,
    model_version: str,
    random_seed: int,
    sensor_seed: int,
) -> SensorObservation:
    mode = sensor.failure.mode
    if mode == "stuck_at":
        observed_value = sensor.failure.stuck_value
        sensor_status: SensorStatus = "stuck_at"
    elif mode == "disconnected":
        observed_value = None
        sensor_status = "disconnected"
    else:
        observed_value = sensor.failure.out_of_range_value
        sensor_status = "out_of_range"
    return SensorObservation(
        timestamp=timestamp,
        elapsed_seconds=elapsed,
        sensor_id=sensor.sensor_id,
        sensor_type=sensor.sensor_type,
        asset_id=sensor.asset_id,
        ground_truth_value=ground_truth,
        observed_value=observed_value,
        unit=sensor.unit,
        noise_contribution=0.0 if observed_value is not None else None,
        drift_contribution=0.0 if observed_value is not None else None,
        sensor_status=sensor_status,
        quality_status="failed",
        scenario_id=scenario_id,
        model_version=model_version,
        random_seed=random_seed,
        sensor_seed=sensor_seed,
    )


def _sensor_seed(random_seed: int, sensor_id: str) -> int:
    digest = hashlib.sha256(f"{random_seed}:{sensor_id}".encode()).digest()
    return int.from_bytes(digest[:8], "big")


def load_simulation_result(path: str | Path) -> SimulationResult:
    """Load the structured JSON export produced by Phase 2."""
    source_path = Path(path)
    if not source_path.is_file():
        raise FileNotFoundError(f"Hydraulic simulation result not found: {source_path}")
    try:
        payload = json.loads(source_path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise SensorSourceDataError("hydraulic result JSON root must be an object")
        if payload.get("schema_version") != "1.0":
            raise SensorSourceDataError("unsupported hydraulic result schema version")
        metadata_payload = payload["metadata"]
        resolution = metadata_payload["time_resolution_seconds"]
        metadata = SimulationMetadata(
            simulation_id=metadata_payload["simulation_id"],
            network_id=metadata_payload["network_id"],
            scenario_id=metadata_payload["scenario_id"],
            model_version=metadata_payload["model_version"],
            simulation_start=datetime.fromisoformat(metadata_payload["simulation_start"]),
            simulation_end=datetime.fromisoformat(metadata_payload["simulation_end"]),
            duration_seconds=metadata_payload["duration_seconds"],
            hydraulic_timestep_seconds=resolution["hydraulic"],
            reporting_timestep_seconds=resolution["reporting"],
            input_model_provenance=metadata_payload["input_model_provenance"],
        )
        records = [
            HydraulicRecord(
                timestamp=datetime.fromisoformat(item["timestamp"]),
                elapsed_seconds=item["elapsed_seconds"],
                asset_type=item["asset_type"],
                asset_id=item["asset_id"],
                metrics={
                    name: HydraulicMetric(value=metric["value"], unit=metric["unit"])
                    for name, metric in item["metrics"].items()
                },
            )
            for item in payload["records"]
        ]
        warnings = [
            SimulationDiagnostic(
                code=item["code"],
                message=item["message"],
                asset_id=item["asset_id"],
                timestamp=(
                    datetime.fromisoformat(item["timestamp"])
                    if item.get("timestamp") is not None
                    else None
                ),
                occurrences=item.get("occurrences", 1),
                scope=item.get("scope", "timestep"),
            )
            for item in payload.get("warnings", [])
        ]
    except SensorSourceDataError:
        raise
    except (OSError, json.JSONDecodeError, KeyError, TypeError, ValueError, AttributeError) as exc:
        raise SensorSourceDataError(
            f"invalid hydraulic simulation JSON at {source_path}: {exc}"
        ) from exc
    return SimulationResult(metadata=metadata, records=records, warnings=warnings)
