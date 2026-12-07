"""Extended-period hydraulic simulation and result export."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import re
import tempfile
import uuid
import warnings as python_warnings
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal

import pandas as pd
import wntr
from wntr.sim.results import SimulationResults

from water_distribution_module.network import load_inp

AssetType = Literal["reservoir", "tank", "junction", "pipe", "pump", "valve"]
MetricValue = float | str


class HydraulicSimulationError(RuntimeError):
    """Raised when a hydraulic run cannot produce complete valid results."""


@dataclass(frozen=True)
class SimulationConfig:
    """Simulation timing and descriptive metadata for an EPANET model run."""

    network_id: str
    model_version: str
    start_time: datetime = field(default_factory=lambda: datetime.now(UTC))
    scenario_id: str = "baseline"
    duration_seconds: int | None = None
    hydraulic_timestep_seconds: int | None = None
    reporting_timestep_seconds: int | None = None

    def __post_init__(self) -> None:
        for field_name in ("network_id", "model_version", "scenario_id"):
            value = getattr(self, field_name)
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"{field_name} must not be empty")
        if not isinstance(self.start_time, datetime):
            raise ValueError("start_time must be a datetime")
        if self.start_time.tzinfo is None or self.start_time.utcoffset() is None:
            raise ValueError("start_time must include a timezone")
        if self.start_time.microsecond:
            raise ValueError("start_time precision must be whole seconds")
        for field_name in (
            "duration_seconds",
            "hydraulic_timestep_seconds",
            "reporting_timestep_seconds",
        ):
            value = getattr(self, field_name)
            if value is not None and (
                isinstance(value, bool) or not isinstance(value, int) or value <= 0
            ):
                raise ValueError(f"{field_name} must be a positive integer when provided")


@dataclass(frozen=True)
class HydraulicMetric:
    value: MetricValue
    unit: str


@dataclass(frozen=True)
class HydraulicRecord:
    timestamp: datetime
    elapsed_seconds: int
    asset_type: AssetType
    asset_id: str
    metrics: dict[str, HydraulicMetric]


@dataclass(frozen=True)
class SimulationDiagnostic:
    code: str
    message: str
    asset_id: str
    timestamp: datetime | None
    occurrences: int = 1
    scope: Literal["timestep", "run"] = "timestep"

    def __post_init__(self) -> None:
        if self.scope not in {"timestep", "run"}:
            raise ValueError("diagnostic scope must be 'timestep' or 'run'")
        if (self.scope == "run") != (self.timestamp is None):
            raise ValueError("run diagnostics must not have a timestamp")


@dataclass(frozen=True)
class SimulationMetadata:
    simulation_id: str
    network_id: str
    scenario_id: str
    model_version: str
    simulation_start: datetime
    simulation_end: datetime
    duration_seconds: int
    hydraulic_timestep_seconds: int
    reporting_timestep_seconds: int
    input_model_provenance: dict[str, str]

    def to_dict(self) -> dict[str, object]:
        return {
            "simulation_id": self.simulation_id,
            "network_id": self.network_id,
            "scenario_id": self.scenario_id,
            "model_version": self.model_version,
            "simulation_start": self.simulation_start.isoformat(),
            "simulation_end": self.simulation_end.isoformat(),
            "duration_seconds": self.duration_seconds,
            "time_resolution_seconds": {
                "hydraulic": self.hydraulic_timestep_seconds,
                "reporting": self.reporting_timestep_seconds,
            },
            "input_model_provenance": self.input_model_provenance,
        }


@dataclass(frozen=True)
class SimulationResult:
    metadata: SimulationMetadata
    records: list[HydraulicRecord]
    warnings: list[SimulationDiagnostic]

    def to_dict(self) -> dict[str, object]:
        return {
            "schema_version": "1.0",
            "metadata": self.metadata.to_dict(),
            "records": [
                {
                    "timestamp": record.timestamp.isoformat(),
                    "elapsed_seconds": record.elapsed_seconds,
                    "asset_type": record.asset_type,
                    "asset_id": record.asset_id,
                    "metrics": {
                        name: {"value": metric.value, "unit": metric.unit}
                        for name, metric in record.metrics.items()
                    },
                }
                for record in self.records
            ],
            "warnings": [
                {
                    "code": warning.code,
                    "message": warning.message,
                    "asset_id": warning.asset_id,
                    "timestamp": (
                        warning.timestamp.isoformat()
                        if warning.timestamp is not None
                        else None
                    ),
                    "occurrences": warning.occurrences,
                    "scope": warning.scope,
                }
                for warning in self.warnings
            ],
        }


def run_hydraulic_simulation(
    inp_path: str | Path,
    config: SimulationConfig,
) -> SimulationResult:
    """Run EPANET extended-period hydraulics and extract every report timestep."""
    model_path = Path(inp_path).expanduser().resolve(strict=True)
    if model_path.suffix.lower() != ".inp":
        raise ValueError(f"Expected an EPANET .inp model, got: {model_path}")
    network = load_inp(model_path)

    duration = config.duration_seconds or int(network.options.time.duration)
    hydraulic_step = (
        config.hydraulic_timestep_seconds
        or int(network.options.time.hydraulic_timestep)
    )
    reporting_step = (
        config.reporting_timestep_seconds
        or int(network.options.time.report_timestep)
    )
    _validate_time_resolution(duration, hydraulic_step, reporting_step)

    network.options.time.duration = duration
    network.options.time.hydraulic_timestep = hydraulic_step
    network.options.time.report_timestep = reporting_step
    network.options.time.report_start = 0
    network.options.time.start_clocktime = (
        config.start_time.hour * 3600
        + config.start_time.minute * 60
        + config.start_time.second
    )

    with (
        tempfile.TemporaryDirectory(prefix="bluepulse-hydraulic-") as workdir,
        python_warnings.catch_warnings(record=True) as runtime_warnings,
    ):
            python_warnings.simplefilter("always")
            results = wntr.sim.EpanetSimulator(network).run_sim(
                file_prefix=str(Path(workdir) / "simulation"),
                convergence_error=True,
            )

    provenance = {
        "format": "EPANET INP",
        "path": str(model_path),
        "sha256": _sha256_file(model_path),
    }
    return build_simulation_result_from_wntr(
        network,
        results,
        config,
        provenance,
        [str(item.message) for item in runtime_warnings],
        "epanet_runtime_warning",
        pump_curve_model="epanet",
    )


def build_simulation_result_from_wntr(
    network: wntr.network.WaterNetworkModel,
    results: SimulationResults,
    config: SimulationConfig,
    input_model_provenance: dict[str, str],
    runtime_warnings: list[str] | None = None,
    runtime_warning_code: str = "wntr_runtime_warning",
    pump_curve_model: Literal["epanet", "wntr"] = "wntr",
) -> SimulationResult:
    """Validate WNTR result frames and package them in the Phase 2 result schema."""
    duration = config.duration_seconds or int(network.options.time.duration)
    hydraulic_step = (
        config.hydraulic_timestep_seconds
        or int(network.options.time.hydraulic_timestep)
    )
    reporting_step = (
        config.reporting_timestep_seconds
        or int(network.options.time.report_timestep)
    )
    _validate_time_resolution(duration, hydraulic_step, reporting_step)
    expected_times = list(range(0, duration + 1, reporting_step))
    _validate_result_frames(network, results, expected_times)
    records, diagnostics = _extract_records(
        network,
        results,
        expected_times,
        config.start_time,
    )
    diagnostics.extend(
        _pump_curve_diagnostics(network, records, pump_curve_model)
    )
    for message, occurrences in Counter(runtime_warnings or []).items():
        pump_warning = re.match(
            r"Pump ([A-Za-z0-9_.-]+) has exceeded its maximum flow",
            message,
        )
        diagnostics.append(
            SimulationDiagnostic(
                code=runtime_warning_code,
                message=message,
                asset_id=pump_warning.group(1) if pump_warning else "simulation",
                timestamp=None,
                occurrences=occurrences,
                scope="run",
            )
        )
    end_time = config.start_time + timedelta(seconds=duration)
    metadata = SimulationMetadata(
        simulation_id=str(uuid.uuid4()),
        network_id=config.network_id,
        scenario_id=config.scenario_id,
        model_version=config.model_version,
        simulation_start=config.start_time,
        simulation_end=end_time,
        duration_seconds=duration,
        hydraulic_timestep_seconds=hydraulic_step,
        reporting_timestep_seconds=reporting_step,
        input_model_provenance=input_model_provenance,
    )
    return SimulationResult(metadata=metadata, records=records, warnings=diagnostics)


def _pump_curve_diagnostics(
    network: wntr.network.WaterNetworkModel,
    records: list[HydraulicRecord],
    pump_curve_model: Literal["epanet", "wntr"],
) -> list[SimulationDiagnostic]:
    diagnostics = []
    for record in records:
        if record.asset_type != "pump":
            continue
        pump = network.get_link(record.asset_id)
        if pump.pump_type != "HEAD":
            continue
        flow_rate = float(record.metrics["flow_rate"].value)
        if pump_curve_model == "wntr":
            coefficient_a, coefficient_b, coefficient_c = (
                pump.get_head_curve_coefficients()
            )
            maximum_flow = (coefficient_a / coefficient_b) ** (
                1.0 / coefficient_c
            )
        else:
            maximum_flow = max(
                point[0] for point in pump.get_pump_curve().points
            ) * pump.speed_timeseries.at(record.elapsed_seconds)
        if flow_rate > maximum_flow:
            diagnostics.append(
                SimulationDiagnostic(
                    code="pump_curve_exceeded",
                    message=(
                        f"Pump flow {flow_rate * 1000:.6g} L/s exceeds the "
                        f"{pump_curve_model.upper()} pump-curve limit "
                        f"{maximum_flow * 1000:.6g} L/s"
                    ),
                    asset_id=record.asset_id,
                    timestamp=record.timestamp,
                )
            )
    return diagnostics


def export_results(
    result: SimulationResult,
    json_path: str | Path,
    csv_path: str | Path,
) -> tuple[Path, Path]:
    """Export a simulation as structured JSON and long-form, unit-labelled CSV."""
    json_output = Path(json_path)
    csv_output = Path(csv_path)
    if json_output.resolve() == csv_output.resolve():
        raise ValueError("JSON and CSV outputs must use different paths")
    for output_path in (json_output, csv_output):
        if output_path.exists():
            raise FileExistsError(f"Refusing to overwrite simulation output: {output_path}")
        output_path.parent.mkdir(parents=True, exist_ok=True)

    json_output.write_text(
        json.dumps(result.to_dict(), indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    with csv_output.open("x", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(
            output_file,
            fieldnames=[
                "simulation_id",
                "network_id",
                "scenario_id",
                "model_version",
                "simulation_start",
                "simulation_end",
                "hydraulic_timestep_seconds",
                "reporting_timestep_seconds",
                "input_model_path",
                "input_model_sha256",
                "timestamp",
                "elapsed_seconds",
                "asset_type",
                "asset_id",
                "metric",
                "value",
                "unit",
            ],
        )
        writer.writeheader()
        metadata = result.metadata
        for record in result.records:
            for name, metric in record.metrics.items():
                writer.writerow(
                    {
                        "simulation_id": metadata.simulation_id,
                        "network_id": metadata.network_id,
                        "scenario_id": metadata.scenario_id,
                        "model_version": metadata.model_version,
                        "simulation_start": metadata.simulation_start.isoformat(),
                        "simulation_end": metadata.simulation_end.isoformat(),
                        "hydraulic_timestep_seconds": metadata.hydraulic_timestep_seconds,
                        "reporting_timestep_seconds": metadata.reporting_timestep_seconds,
                        "input_model_path": metadata.input_model_provenance["path"],
                        "input_model_sha256": metadata.input_model_provenance["sha256"],
                        "timestamp": record.timestamp.isoformat(),
                        "elapsed_seconds": record.elapsed_seconds,
                        "asset_type": record.asset_type,
                        "asset_id": record.asset_id,
                        "metric": name,
                        "value": metric.value,
                        "unit": metric.unit,
                    }
                )
    return json_output, csv_output


def _validate_time_resolution(duration: int, hydraulic_step: int, reporting_step: int) -> None:
    for label, value in (
        ("duration", duration),
        ("hydraulic timestep", hydraulic_step),
        ("reporting timestep", reporting_step),
    ):
        if value <= 0:
            raise ValueError(f"{label} must be positive")
    if duration % hydraulic_step:
        raise ValueError("duration must be divisible by the hydraulic timestep")
    if duration % reporting_step:
        raise ValueError("duration must be divisible by the reporting timestep")
    if reporting_step % hydraulic_step:
        raise ValueError("reporting timestep must be divisible by the hydraulic timestep")


def _validate_result_frames(
    network: wntr.network.WaterNetworkModel,
    results: SimulationResults,
    expected_times: list[int],
) -> None:
    if results.node is None:
        raise HydraulicSimulationError("WNTR result is missing node results")
    if results.link is None:
        raise HydraulicSimulationError("WNTR result is missing link results")
    required_node_fields = ("pressure", "head", "demand")
    required_link_fields = ("flowrate", "velocity", "headloss", "status")
    for collection_name, collection, fields, identifiers in (
        ("node", results.node, required_node_fields, network.node_name_list),
        ("link", results.link, required_link_fields, network.link_name_list),
    ):
        for field_name in fields:
            if field_name not in collection:
                raise HydraulicSimulationError(
                    f"WNTR result is missing {collection_name} field '{field_name}'"
                )
            frame = collection[field_name]
            actual_times = [int(value) for value in frame.index]
            if actual_times != expected_times:
                raise HydraulicSimulationError(
                    f"WNTR {collection_name} field '{field_name}' has timesteps "
                    f"{actual_times}; expected {expected_times}"
                )
            missing_ids = sorted(set(identifiers) - set(frame.columns))
            if missing_ids:
                raise HydraulicSimulationError(
                    f"WNTR {collection_name} field '{field_name}' is missing assets: "
                    f"{', '.join(missing_ids)}"
                )

    if network.valve_name_list:
        if "setting" not in results.link:
            raise HydraulicSimulationError("WNTR result is missing link field 'setting'")
        frame = results.link["setting"]
        missing_valves = sorted(set(network.valve_name_list) - set(frame.columns))
        if missing_valves:
            raise HydraulicSimulationError(
                f"WNTR link field 'setting' is missing valves: {', '.join(missing_valves)}"
            )


def _extract_records(
    network: wntr.network.WaterNetworkModel,
    results: SimulationResults,
    elapsed_times: list[int],
    start_time: datetime,
) -> tuple[list[HydraulicRecord], list[SimulationDiagnostic]]:
    node_results = results.node
    link_results = results.link
    if node_results is None:
        raise HydraulicSimulationError("WNTR result is missing node results")
    if link_results is None:
        raise HydraulicSimulationError("WNTR result is missing link results")
    records: list[HydraulicRecord] = []
    warnings: list[SimulationDiagnostic] = []

    for elapsed in elapsed_times:
        timestamp = start_time + timedelta(seconds=elapsed)
        for asset_id in network.reservoir_name_list:
            record = HydraulicRecord(
                timestamp=timestamp,
                elapsed_seconds=elapsed,
                asset_type="reservoir",
                asset_id=asset_id,
                metrics={
                    "hydraulic_head": _metric(node_results["head"], elapsed, asset_id, "m"),
                    "demand": _metric(node_results["demand"], elapsed, asset_id, "m^3/s"),
                },
            )
            records.append(record)

        for asset_id in network.tank_name_list:
            tank = network.get_node(asset_id)
            head = _finite_value(node_results["head"], elapsed, asset_id)
            level = head - float(tank.elevation)
            _require_finite(level, f"tank '{asset_id}' level at {elapsed} seconds")
            metrics = {
                "hydraulic_head": HydraulicMetric(head, "m"),
                "water_level": HydraulicMetric(level, "m"),
                "demand": _metric(node_results["demand"], elapsed, asset_id, "m^3/s"),
            }
            records.append(
                HydraulicRecord(timestamp, elapsed, "tank", asset_id, metrics)
            )
            if level < tank.min_level or level > tank.max_level:
                warnings.append(
                    SimulationDiagnostic(
                        code="tank_level_out_of_bounds",
                        message=(
                            f"Tank water level {level:.6g} m is outside configured bounds "
                            f"[{tank.min_level:g}, {tank.max_level:g}] m"
                        ),
                        asset_id=asset_id,
                        timestamp=timestamp,
                    )
                )

        for asset_id in network.junction_name_list:
            pressure = _finite_value(node_results["pressure"], elapsed, asset_id)
            metrics = {
                "pressure": HydraulicMetric(pressure, "m"),
                "hydraulic_head": _metric(node_results["head"], elapsed, asset_id, "m"),
                "demand": _metric(node_results["demand"], elapsed, asset_id, "m^3/s"),
            }
            records.append(
                HydraulicRecord(timestamp, elapsed, "junction", asset_id, metrics)
            )
            if pressure < 0:
                warnings.append(
                    SimulationDiagnostic(
                        code="negative_junction_pressure",
                        message=f"Junction pressure is {pressure:.6g} m",
                        asset_id=asset_id,
                        timestamp=timestamp,
                    )
                )

        for asset_id in network.pipe_name_list:
            records.append(
                HydraulicRecord(
                    timestamp,
                    elapsed,
                    "pipe",
                    asset_id,
                    {
                        "flow_rate": _metric(
                            link_results["flowrate"], elapsed, asset_id, "m^3/s"
                        ),
                        "velocity": _metric(link_results["velocity"], elapsed, asset_id, "m/s"),
                        "headloss": _metric(link_results["headloss"], elapsed, asset_id, "m"),
                    },
                )
            )

        for asset_id in network.pump_name_list:
            state = _status(link_results["status"], elapsed, asset_id)
            records.append(
                HydraulicRecord(
                    timestamp,
                    elapsed,
                    "pump",
                    asset_id,
                    {
                        "flow_rate": _metric(link_results["flowrate"], elapsed, asset_id, "m^3/s"),
                        "headloss": _metric(link_results["headloss"], elapsed, asset_id, "m"),
                        "status": HydraulicMetric(state, "state"),
                    },
                )
            )
            if state != "OPEN":
                warnings.append(
                    SimulationDiagnostic(
                        code="pump_not_open",
                        message=f"Pump status is {state}",
                        asset_id=asset_id,
                        timestamp=timestamp,
                    )
                )

        for asset_id in network.valve_name_list:
            valve = network.get_link(asset_id)
            state = _status(link_results["status"], elapsed, asset_id)
            setting_unit = {
                "PRV": "m",
                "PSV": "m",
                "PBV": "m",
                "FCV": "m^3/s",
                "TCV": "dimensionless",
            }[valve.valve_type]
            records.append(
                HydraulicRecord(
                    timestamp,
                    elapsed,
                    "valve",
                    asset_id,
                    {
                        "flow_rate": _metric(link_results["flowrate"], elapsed, asset_id, "m^3/s"),
                        "velocity": _metric(link_results["velocity"], elapsed, asset_id, "m/s"),
                        "headloss": _metric(link_results["headloss"], elapsed, asset_id, "m"),
                        "setting": _metric(
                            link_results["setting"], elapsed, asset_id, setting_unit
                        ),
                        "status": HydraulicMetric(state, "state"),
                    },
                )
            )
            if state == "CLOSED":
                warnings.append(
                    SimulationDiagnostic(
                        code="valve_closed",
                        message="Valve is reported closed by EPANET",
                        asset_id=asset_id,
                        timestamp=timestamp,
                    )
                )
    return records, warnings


def _metric(
    frame: pd.DataFrame,
    elapsed: int,
    asset_id: str,
    unit: str,
) -> HydraulicMetric:
    return HydraulicMetric(_finite_value(frame, elapsed, asset_id), unit)


def _finite_value(frame: pd.DataFrame, elapsed: int, asset_id: str) -> float:
    try:
        raw_value = frame.loc[elapsed, asset_id]
    except KeyError as exc:
        raise HydraulicSimulationError(
            f"WNTR result is missing asset '{asset_id}' at {elapsed} seconds"
        ) from exc
    try:
        value = float(raw_value)
    except (TypeError, ValueError) as exc:
        raise HydraulicSimulationError(
            f"WNTR result for '{asset_id}' at {elapsed} seconds is not numeric"
        ) from exc
    _require_finite(value, f"result for '{asset_id}' at {elapsed} seconds")
    return value


def _require_finite(value: float, description: str) -> None:
    if not math.isfinite(value):
        raise HydraulicSimulationError(f"{description} is not finite: {value}")


def _status(frame: pd.DataFrame, elapsed: int, asset_id: str) -> str:
    code = _finite_value(frame, elapsed, asset_id)
    statuses = {0.0: "CLOSED", 1.0: "OPEN", 2.0: "ACTIVE"}
    for numeric_code, label in statuses.items():
        if math.isclose(code, numeric_code, abs_tol=1e-6):
            return label
    raise HydraulicSimulationError(
        f"WNTR returned unknown EPANET status code {code} for '{asset_id}' "
        f"at {elapsed} seconds"
    )


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as input_file:
        for chunk in iter(lambda: input_file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()
