"""Configurable WNTR fault scenarios and baseline impact analysis."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import warnings as python_warnings
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

import pandas as pd
import wntr
from pydantic import BaseModel, ConfigDict, Field, model_validator
from wntr.network.base import LinkStatus
from wntr.network.controls import Comparison, Control, ControlAction, SimTimeCondition
from wntr.sim.results import SimulationResults

from water_distribution_module.network import load_inp, validate_network
from water_distribution_module.sensors import (
    SensorFleetConfig,
    SensorRunResult,
    export_sensor_results,
    load_sensor_config,
    run_virtual_sensors,
)
from water_distribution_module.simulation import (
    HydraulicMetric,
    HydraulicSimulationError,
    SimulationConfig,
    SimulationResult,
    build_simulation_result_from_wntr,
)

ComparisonValue = float | str | None
FaultType = Literal[
    "pipe_leak",
    "pipe_burst",
    "pump_failure",
    "valve_malfunction",
    "demand_surge",
]
_IMPACT_RELATIVE_TOLERANCE = 1e-3
_IMPACT_ABSOLUTE_FLOORS = {
    "m": 1e-3,
    "m/s": 1e-3,
    "m3/s": 1e-6,
    "m^3/s": 1e-6,
}
_IMPACT_ABSOLUTE_FLOOR = 1e-12


class ScenarioConfigurationError(ValueError):
    """Raised when a configured fault cannot be applied to the baseline model."""


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ScenarioProvenance(StrictModel):
    origin: Literal["synthetic_example", "field_report", "operator_defined"]
    description: str = Field(min_length=1)
    reference: str | None = None


class FaultScenarioBase(StrictModel):
    scenario_id: str = Field(
        min_length=1,
        max_length=64,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$",
    )
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(min_length=1)
    fault_type: FaultType
    target_asset_id: str = Field(min_length=1, max_length=31)
    start_time_seconds: int = Field(ge=0)
    end_time_seconds: int = Field(gt=0)
    random_seed: int | None = Field(default=None, ge=0)
    baseline_network_id: str = Field(min_length=1, max_length=100)
    provenance: ScenarioProvenance

    @model_validator(mode="after")
    def time_window_is_valid(self) -> FaultScenarioBase:
        if self.end_time_seconds <= self.start_time_seconds:
            raise ValueError("scenario end time must be after its start time")
        return self


class PipeLeakScenario(FaultScenarioBase):
    fault_type: Literal["pipe_leak"]
    location_fraction: float = Field(gt=0.0, lt=1.0)
    opening_area_m2: float = Field(gt=0.0)
    discharge_coefficient: float = Field(gt=0.0, le=1.0)
    leak_elevation_m: float | None = None


class PipeBurstScenario(FaultScenarioBase):
    fault_type: Literal["pipe_burst"]
    location_fraction: float = Field(gt=0.0, lt=1.0)
    opening_diameter_m: float = Field(gt=0.0)
    discharge_coefficient: float = Field(gt=0.0, le=1.0)
    leak_elevation_m: float | None = None


class PumpFailureScenario(FaultScenarioBase):
    fault_type: Literal["pump_failure"]
    mode: Literal["shutdown"] = "shutdown"


class ValveMalfunctionScenario(FaultScenarioBase):
    fault_type: Literal["valve_malfunction"]
    mode: Literal["unexpected_closure", "partial_closure", "incorrect_setting"]
    setting: float | None = None

    @model_validator(mode="after")
    def setting_matches_mode(self) -> ValveMalfunctionScenario:
        needs_setting = self.mode in {"partial_closure", "incorrect_setting"}
        if needs_setting and self.setting is None:
            raise ValueError(f"{self.mode} requires a setting")
        if not needs_setting and self.setting is not None:
            raise ValueError("unexpected_closure does not accept a setting")
        return self


class DemandSurgeScenario(FaultScenarioBase):
    fault_type: Literal["demand_surge"]
    demand_multiplier: float = Field(gt=1.0)
    additional_junction_ids: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def demand_targets_are_unique(self) -> DemandSurgeScenario:
        if self.target_asset_id in self.additional_junction_ids:
            raise ValueError("target_asset_id cannot be repeated in additional junction IDs")
        if len(self.additional_junction_ids) != len(set(self.additional_junction_ids)):
            raise ValueError("demand-surge junction IDs must be unique")
        return self


FaultScenario = Annotated[
    PipeLeakScenario | PipeBurstScenario | PumpFailureScenario | ValveMalfunctionScenario | DemandSurgeScenario,
    Field(discriminator="fault_type"),
]


class FaultScenarioConfig(StrictModel):
    baseline_network_id: str = Field(min_length=1, max_length=100)
    model_version: str = Field(min_length=1, max_length=64)
    simulation_start: datetime
    scenarios: list[FaultScenario] = Field(min_length=1)

    @model_validator(mode="after")
    def validate_scenario_ids_and_provenance(self) -> FaultScenarioConfig:
        if self.simulation_start.tzinfo is None or self.simulation_start.utcoffset() is None:
            raise ValueError("simulation_start must include a timezone")
        if self.simulation_start.microsecond:
            raise ValueError("simulation_start precision must be whole seconds")
        identifiers = [scenario.scenario_id for scenario in self.scenarios]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("scenario IDs must be unique")
        for scenario in self.scenarios:
            if scenario.baseline_network_id != self.baseline_network_id:
                raise ValueError(
                    f"scenario '{scenario.scenario_id}' has a different baseline network ID"
                )
        return self


@dataclass(frozen=True)
class ImpactComparison:
    timestamp: datetime
    elapsed_seconds: int
    asset_type: str
    asset_id: str
    metric: str
    unit: str
    baseline_value: ComparisonValue
    scenario_value: ComparisonValue
    delta: float | None
    status_changed: bool | None
    affected: bool
    change_type: Literal["added", "removed", "changed", "unchanged"]


@dataclass(frozen=True)
class FaultScenarioRun:
    scenario: FaultScenario
    baseline: SimulationResult
    simulation: SimulationResult
    comparisons: list[ImpactComparison]
    impact_summary: dict[str, object]
    sensors: SensorRunResult

    def metadata_dict(self) -> dict[str, object]:
        return {
            "schema_version": "1.0",
            "scenario": self.scenario.model_dump(mode="json"),
            "baseline_simulation": self.baseline.metadata.to_dict(),
            "fault_simulation": self.simulation.metadata.to_dict(),
            "scenario_warnings": [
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
                for warning in self.simulation.warnings
            ],
        }


@dataclass(frozen=True)
class FaultScenarioBatch:
    baseline: SimulationResult
    scenarios: list[FaultScenarioRun]


def load_fault_scenario_config(
    path: str | Path | None = None,
) -> FaultScenarioConfig:
    """Load scenario definitions from a standalone JSON configuration file."""
    config_path = (
        Path(path)
        if path is not None
        else Path(__file__).resolve().parent / "config" / "default_fault_scenarios.json"
    )
    if not config_path.is_file():
        raise FileNotFoundError(f"Fault scenario configuration not found: {config_path}")
    return FaultScenarioConfig.model_validate_json(
        config_path.read_text(encoding="utf-8")
    )


def run_fault_scenarios(
    baseline_inp_path: str | Path,
    config: FaultScenarioConfig,
    sensor_config: SensorFleetConfig | None = None,
) -> FaultScenarioBatch:
    """Run isolated WNTR baseline/fault models, compare results, and simulate sensors."""
    model_path = Path(baseline_inp_path).expanduser().resolve(strict=True)
    if model_path.suffix.lower() != ".inp":
        raise ValueError(f"Expected an EPANET .inp baseline model, got: {model_path}")
    sensors = sensor_config if sensor_config is not None else load_sensor_config()
    model_hash = _sha256_file(model_path)

    baseline_network = load_inp(model_path)
    _validate_scenario_timebase(baseline_network, config)
    baseline_result = _run_network(
        baseline_network,
        SimulationConfig(
            network_id=config.baseline_network_id,
            model_version=config.model_version,
            scenario_id="baseline",
            start_time=config.simulation_start,
        ),
        {
            "format": "EPANET INP",
            "path": str(model_path),
            "sha256": model_hash,
            "simulator": "WNTRSimulator",
            "baseline_network_id": config.baseline_network_id,
        },
    )
    comparison_tolerance = float(baseline_network.options.hydraulic.accuracy)

    runs: list[FaultScenarioRun] = []
    for scenario in config.scenarios:
        network = load_inp(model_path)
        _validate_scenario_timebase(network, config, scenario)
        _apply_scenario(network, scenario)
        validate_network(network)
        scenario_config_hash = _scenario_hash(scenario)
        fault_result = _run_network(
            network,
            SimulationConfig(
                network_id=config.baseline_network_id,
                model_version=config.model_version,
                scenario_id=scenario.scenario_id,
                start_time=config.simulation_start,
            ),
            {
                "format": "EPANET INP baseline with WNTR fault",
                "path": str(model_path),
                "sha256": model_hash,
                "simulator": "WNTRSimulator",
                "baseline_network_id": config.baseline_network_id,
                "scenario_id": scenario.scenario_id,
                "scenario_config_sha256": scenario_config_hash,
            },
        )
        comparisons = _compare_results(
            baseline_result,
            fault_result,
            scenario,
            comparison_tolerance,
        )
        impact_summary = _impact_summary(
            scenario,
            baseline_result,
            fault_result,
            comparisons,
            comparison_tolerance,
        )
        sensor_results = run_virtual_sensors(fault_result, sensors)
        runs.append(
            FaultScenarioRun(
                scenario=scenario,
                baseline=baseline_result,
                simulation=fault_result,
                comparisons=comparisons,
                impact_summary=impact_summary,
                sensors=sensor_results,
            )
        )
    return FaultScenarioBatch(baseline=baseline_result, scenarios=runs)


def export_fault_scenarios(
    batch: FaultScenarioBatch,
    output_directory: str | Path,
) -> dict[str, dict[str, Path]]:
    """Export per-scenario metadata, hydraulics, comparisons, impacts, and sensors."""
    root = Path(output_directory)
    planned_exports: dict[str, dict[str, Path]] = {}
    for run in batch.scenarios:
        scenario_dir = root / run.scenario.scenario_id
        planned_exports[run.scenario.scenario_id] = {
            "metadata": scenario_dir / "scenario_metadata.json",
            "simulation": scenario_dir / "fault_simulation_results.csv",
            "comparison": scenario_dir / "baseline_comparison.csv",
            "impact": scenario_dir / "impact_summary.json",
            "sensor_readings": scenario_dir / "sensor_readings.csv",
            "sensor_metadata": scenario_dir / "sensor_metadata.json",
            "sensor_quality": scenario_dir / "sensor_quality_summary.json",
        }
    for scenario_paths in planned_exports.values():
        for path in scenario_paths.values():
            if path.exists():
                raise FileExistsError(f"Refusing to overwrite scenario output: {path}")

    exports: dict[str, dict[str, Path]] = {}
    for run in batch.scenarios:
        scenario_paths = planned_exports[run.scenario.scenario_id]
        scenario_paths["metadata"].parent.mkdir(parents=True, exist_ok=True)
        _write_json(scenario_paths["metadata"], run.metadata_dict())
        _write_simulation_csv(scenario_paths["simulation"], run.simulation)
        _write_comparison_csv(scenario_paths["comparison"], run.comparisons)
        _write_json(scenario_paths["impact"], run.impact_summary)
        export_sensor_results(
            run.sensors,
            scenario_paths["sensor_readings"],
            scenario_paths["sensor_metadata"],
            scenario_paths["sensor_quality"],
        )
        exports[run.scenario.scenario_id] = scenario_paths
    return exports


def _validate_scenario_timebase(
    network: wntr.network.WaterNetworkModel,
    config: FaultScenarioConfig,
    scenario: FaultScenario | None = None,
) -> None:
    duration = int(network.options.time.duration)
    hydraulic_step = int(network.options.time.hydraulic_timestep)
    reporting_step = int(network.options.time.report_timestep)
    if duration <= 0 or hydraulic_step <= 0 or reporting_step <= 0:
        raise ScenarioConfigurationError(
            "baseline duration and hydraulic/reporting timesteps must be positive"
        )
    if (
        duration % hydraulic_step
        or duration % reporting_step
        or reporting_step % hydraulic_step
    ):
        raise ScenarioConfigurationError(
            "baseline duration and reporting timestep must align with the "
            "hydraulic timestep"
        )
    if scenario is None:
        return
    if scenario.baseline_network_id != config.baseline_network_id:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' baseline ID does not match configuration"
        )
    if scenario.end_time_seconds > duration:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' ends after the simulation duration"
        )
    for label, event_time in (
        ("start", scenario.start_time_seconds),
        ("end", scenario.end_time_seconds),
    ):
        if event_time % hydraulic_step:
            raise ScenarioConfigurationError(
                f"scenario '{scenario.scenario_id}' {label} time must align "
                "with the hydraulic timestep"
            )
        if event_time % reporting_step:
            raise ScenarioConfigurationError(
                f"scenario '{scenario.scenario_id}' {label} time must align "
                "with the reporting timestep"
            )


def _apply_scenario(
    network: wntr.network.WaterNetworkModel,
    scenario: FaultScenario,
) -> None:
    if isinstance(scenario, (PipeLeakScenario, PipeBurstScenario)):
        _apply_pipe_failure(network, scenario)
    elif isinstance(scenario, PumpFailureScenario):
        _apply_pump_failure(network, scenario)
    elif isinstance(scenario, ValveMalfunctionScenario):
        _apply_valve_malfunction(network, scenario)
    else:
        _apply_demand_surge(network, scenario)


def _apply_pipe_failure(
    network: wntr.network.WaterNetworkModel,
    scenario: PipeLeakScenario | PipeBurstScenario,
) -> None:
    if scenario.target_asset_id not in network.pipe_name_list:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' target '{scenario.target_asset_id}' "
            "is not a pipe"
        )
    pipe = network.get_link(scenario.target_asset_id)
    if isinstance(scenario, PipeLeakScenario):
        area = scenario.opening_area_m2
        discharge_coefficient = scenario.discharge_coefficient
        explicit_elevation = scenario.leak_elevation_m
    else:
        area = math.pi * scenario.opening_diameter_m**2 / 4.0
        discharge_coefficient = scenario.discharge_coefficient
        explicit_elevation = scenario.leak_elevation_m
        pipe_area = math.pi * pipe.diameter**2 / 4.0
        if scenario.opening_diameter_m > pipe.diameter:
            raise ScenarioConfigurationError(
                f"burst opening on '{pipe.name}' cannot exceed its pipe diameter"
            )
        if area >= pipe_area:
            raise ScenarioConfigurationError(
                f"burst opening area on '{pipe.name}' must be smaller than pipe area"
            )

    pipe_area = math.pi * pipe.diameter**2 / 4.0
    if area >= pipe_area:
        raise ScenarioConfigurationError(
            f"leak opening area on '{pipe.name}' must be smaller than pipe area"
        )
    start_node = network.get_node(pipe.start_node_name)
    end_node = network.get_node(pipe.end_node_name)
    leak_elevation = explicit_elevation
    if leak_elevation is None:
        if not hasattr(start_node, "elevation") or not hasattr(end_node, "elevation"):
            raise ScenarioConfigurationError(
                f"pipe '{pipe.name}' needs leak_elevation_m because an endpoint "
                "does not define ground elevation"
            )
        leak_elevation = (
            float(start_node.elevation)
            + scenario.location_fraction
            * (float(end_node.elevation) - float(start_node.elevation))
        )

    digest = hashlib.sha256(
        f"{scenario.scenario_id}:{pipe.name}".encode()
    ).hexdigest()[:10].upper()
    leak_node_id = f"LEAKNODE-{digest}"
    downstream_pipe_id = f"LEAKPIPE-{digest}"
    if leak_node_id in network.node_name_list or downstream_pipe_id in network.link_name_list:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' generated a colliding leak asset ID"
        )

    start_node_name = pipe.start_node_name
    end_node_name = pipe.end_node_name
    original_length = float(pipe.length)
    original_diameter = float(pipe.diameter)
    original_roughness = float(pipe.roughness)
    original_minor_loss = float(pipe.minor_loss)
    original_status = pipe.initial_status
    original_check_valve = pipe.check_valve
    original_bulk_coeff = pipe.bulk_coeff
    original_wall_coeff = pipe.wall_coeff
    network.remove_link(pipe.name)
    network.add_junction(
        leak_node_id,
        base_demand=0.0,
        elevation=leak_elevation,
    )
    upstream_length = original_length * scenario.location_fraction
    downstream_length = original_length - upstream_length
    if upstream_length <= 0 or downstream_length <= 0:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' creates a zero-length pipe segment"
        )
    network.add_pipe(
        scenario.target_asset_id,
        start_node_name,
        leak_node_id,
        length=upstream_length,
        diameter=original_diameter,
        roughness=original_roughness,
        minor_loss=original_minor_loss * scenario.location_fraction,
        initial_status=original_status,
        check_valve=original_check_valve,
    )
    network.add_pipe(
        downstream_pipe_id,
        leak_node_id,
        end_node_name,
        length=downstream_length,
        diameter=original_diameter,
        roughness=original_roughness,
        minor_loss=original_minor_loss * (1.0 - scenario.location_fraction),
        initial_status=original_status,
    )
    upstream_pipe = network.get_link(scenario.target_asset_id)
    downstream_pipe = network.get_link(downstream_pipe_id)
    upstream_pipe.bulk_coeff = original_bulk_coeff
    upstream_pipe.wall_coeff = original_wall_coeff
    downstream_pipe.bulk_coeff = original_bulk_coeff
    downstream_pipe.wall_coeff = original_wall_coeff
    network.get_node(leak_node_id).add_leak(
        network,
        area=area,
        discharge_coeff=discharge_coefficient,
        start_time=scenario.start_time_seconds,
        end_time=scenario.end_time_seconds,
    )


def _apply_pump_failure(
    network: wntr.network.WaterNetworkModel,
    scenario: PumpFailureScenario,
) -> None:
    if scenario.target_asset_id not in network.pump_name_list:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' target '{scenario.target_asset_id}' "
            "is not a pump"
        )
    pump = network.get_link(scenario.target_asset_id)
    _add_scheduled_control(
        network,
        scenario.scenario_id,
        scenario.start_time_seconds,
        ControlAction(pump, "status", LinkStatus.Closed),
        "pump_off",
    )
    _add_scheduled_control(
        network,
        scenario.scenario_id,
        scenario.end_time_seconds,
        ControlAction(pump, "status", pump.initial_status),
        "pump_restore",
    )


def _apply_valve_malfunction(
    network: wntr.network.WaterNetworkModel,
    scenario: ValveMalfunctionScenario,
) -> None:
    if scenario.target_asset_id not in network.valve_name_list:
        raise ScenarioConfigurationError(
            f"scenario '{scenario.scenario_id}' target '{scenario.target_asset_id}' "
            "is not a valve"
        )
    valve = network.get_link(scenario.target_asset_id)
    if scenario.mode == "unexpected_closure":
        start_attribute = "status"
        start_value = LinkStatus.Closed
        end_value = valve.initial_status
    else:
        if scenario.mode == "partial_closure" and valve.valve_type != "TCV":
            raise ScenarioConfigurationError(
                "partial_closure currently requires a TCV with a headloss setting"
            )
        setting = float(scenario.setting)
        if valve.valve_type in {"PRV", "PSV", "PBV", "FCV"} and setting <= 0:
            raise ScenarioConfigurationError(
                f"{valve.valve_type} malfunction setting must be positive"
            )
        if valve.valve_type == "TCV" and setting < 0:
            raise ScenarioConfigurationError("TCV malfunction setting cannot be negative")
        if (
            scenario.mode == "partial_closure"
            and setting <= float(valve.initial_setting)
        ):
            raise ScenarioConfigurationError(
                "partial_closure must increase the TCV headloss setting"
            )
        if (
            scenario.mode == "incorrect_setting"
            and setting == float(valve.initial_setting)
        ):
            raise ScenarioConfigurationError(
                "incorrect_setting must differ from the valve's initial setting"
            )
        start_attribute = "setting"
        start_value = setting
        end_value = valve.initial_setting
    _add_scheduled_control(
        network,
        scenario.scenario_id,
        scenario.start_time_seconds,
        ControlAction(valve, start_attribute, start_value),
        "valve_fault",
    )
    _add_scheduled_control(
        network,
        scenario.scenario_id,
        scenario.end_time_seconds,
        ControlAction(valve, start_attribute, end_value),
        "valve_restore",
    )


def _apply_demand_surge(
    network: wntr.network.WaterNetworkModel,
    scenario: DemandSurgeScenario,
) -> None:
    targets = [scenario.target_asset_id, *scenario.additional_junction_ids]
    if any(target not in network.junction_name_list for target in targets):
        invalid_targets = sorted(
            target for target in targets if target not in network.junction_name_list
        )
        raise ScenarioConfigurationError(
            f"demand surge references non-junction assets: {', '.join(invalid_targets)}"
        )
    pattern_step = int(network.options.time.pattern_timestep)
    if pattern_step <= 0:
        raise ScenarioConfigurationError(
            "baseline demand-pattern timestep must be positive"
        )
    if (
        scenario.start_time_seconds % pattern_step
        or scenario.end_time_seconds % pattern_step
    ):
        raise ScenarioConfigurationError(
            "demand-surge times must align with the configured pattern timestep"
        )
    duration = int(network.options.time.duration)
    pattern_length = duration // pattern_step + 2
    pattern_values = [
        1.0
        if scenario.start_time_seconds <= index * pattern_step < scenario.end_time_seconds
        else 0.0
        for index in range(pattern_length)
    ]
    pattern_id = _generated_id("SURGE", scenario.scenario_id)
    network.add_pattern(pattern_id, pattern_values)
    for target in targets:
        junction = network.get_node(target)
        base_demand = float(junction.base_demand)
        if base_demand <= 0:
            raise ScenarioConfigurationError(
                f"demand surge target '{target}' requires positive configured base demand"
            )
        junction.add_demand(
            base_demand * (scenario.demand_multiplier - 1.0),
            pattern_id,
            category=f"surge-{scenario.scenario_id}",
        )


def _add_scheduled_control(
    network: wntr.network.WaterNetworkModel,
    scenario_id: str,
    time_seconds: int,
    action: ControlAction,
    suffix: str,
) -> None:
    control_name = _generated_id(f"CTRL-{suffix}", f"{scenario_id}:{suffix}")
    condition = SimTimeCondition(
        model=network,
        relation=Comparison.eq,
        threshold=time_seconds,
        repeat=False,
    )
    network.add_control(control_name, Control(condition, action, name=control_name))


def _run_network(
    network: wntr.network.WaterNetworkModel,
    config: SimulationConfig,
    provenance: dict[str, str],
) -> SimulationResult:
    start_time = config.start_time
    network.options.time.start_clocktime = (
        start_time.hour * 3600 + start_time.minute * 60 + start_time.second
    )
    validate_network(network)
    with python_warnings.catch_warnings(record=True) as captured_warnings:
        python_warnings.simplefilter("always")
        raw_results = wntr.sim.WNTRSimulator(network).run_sim(
            convergence_error=True
        )
    _add_result_fields(network, raw_results)
    result_provenance = {
        **provenance,
        "link_headloss_derivation": (
            "start-node hydraulic head minus end-node hydraulic head; "
            "signed energy difference from WNTR result heads"
        ),
        "junction_demand_includes_leakage": "true",
    }
    return build_simulation_result_from_wntr(
        network,
        raw_results,
        config,
        result_provenance,
        [str(item.message) for item in captured_warnings],
        pump_curve_model="wntr",
    )


def _add_result_fields(
    network: wntr.network.WaterNetworkModel,
    results: SimulationResults,
) -> None:
    if results.node is None:
        raise HydraulicSimulationError("WNTR result is missing node results")
    if results.link is None:
        raise HydraulicSimulationError("WNTR result is missing link results")
    if "leak_demand" in results.node:
        results.node["demand"] = (
            results.node["demand"] + results.node["leak_demand"]
        )
    head = results.node["head"]
    headloss = pd.DataFrame(index=head.index)
    for link_id in network.link_name_list:
        link = network.get_link(link_id)
        headloss[link_id] = (
            head[link.start_node_name] - head[link.end_node_name]
        )
    results.link["headloss"] = headloss


def _compare_results(
    baseline: SimulationResult,
    scenario: SimulationResult,
    fault_window: FaultScenario,
    relative_tolerance: float,
) -> list[ImpactComparison]:
    baseline_metrics = _comparison_values(baseline)
    scenario_metrics = _comparison_values(scenario)
    fault_has_temporary_topology = fault_window.fault_type in {
        "pipe_leak",
        "pipe_burst",
    }
    comparisons: list[ImpactComparison] = []
    for key in sorted(set(baseline_metrics) | set(scenario_metrics)):
        elapsed, asset_type, asset_id, metric_name = key
        baseline_metric = baseline_metrics.get(key)
        scenario_metric = scenario_metrics.get(key)
        baseline_value = baseline_metric.value if baseline_metric else None
        scenario_value = scenario_metric.value if scenario_metric else None
        unit = (
            scenario_metric.unit
            if scenario_metric is not None
            else baseline_metric.unit
        )
        delta = None
        status_changed = None
        if (
            isinstance(baseline_value, (int, float))
            and not isinstance(baseline_value, bool)
            and isinstance(scenario_value, (int, float))
            and not isinstance(scenario_value, bool)
        ):
            delta = float(scenario_value) - float(baseline_value)
        elif isinstance(baseline_value, str) and isinstance(scenario_value, str):
            status_changed = baseline_value != scenario_value
        if baseline_metric is None:
            change_type: Literal["added", "removed", "changed", "unchanged"] = "added"
            changed = True
        elif scenario_metric is None:
            change_type = "removed"
            changed = True
        elif delta is not None:
            changed = _is_significant_numeric_change(
                delta,
                float(baseline_value),
                float(scenario_value),
                unit,
                relative_tolerance,
            )
            change_type = "changed" if changed else "unchanged"
        else:
            changed = bool(status_changed)
            change_type = "changed" if changed else "unchanged"
        within_fault_window = (
            fault_window.start_time_seconds
            <= elapsed
            < fault_window.end_time_seconds
        )
        unmatched_asset = baseline_metric is None or scenario_metric is None
        if fault_has_temporary_topology and unmatched_asset:
            affected = within_fault_window and changed
        else:
            affected = elapsed >= fault_window.start_time_seconds and changed
        timestamp = scenario.metadata.simulation_start + timedelta(seconds=elapsed)
        comparisons.append(
            ImpactComparison(
                timestamp=timestamp,
                elapsed_seconds=elapsed,
                asset_type=asset_type,
                asset_id=asset_id,
                metric=metric_name,
                unit=unit,
                baseline_value=baseline_value,
                scenario_value=scenario_value,
                delta=delta,
                status_changed=status_changed,
                affected=affected,
                change_type=change_type,
            )
        )
    return comparisons


def _comparison_values(
    result: SimulationResult,
) -> dict[tuple[int, str, str, str], HydraulicMetric]:
    selected_metrics = {
        "junction": {"pressure"},
        "pipe": {"flow_rate"},
        "tank": {"water_level"},
        "pump": {"flow_rate", "status"},
        "valve": {"flow_rate", "status", "setting"},
    }
    values: dict[tuple[int, str, str, str], HydraulicMetric] = {}
    for record in result.records:
        for metric_name in selected_metrics.get(record.asset_type, set()):
            metric = record.metrics.get(metric_name)
            if metric is not None:
                values[
                    (
                        record.elapsed_seconds,
                        record.asset_type,
                        record.asset_id,
                        metric_name,
                    )
                ] = metric
    return values


def _is_significant_numeric_change(
    delta: float,
    baseline_value: float,
    scenario_value: float,
    unit: str,
    relative_tolerance: float,
) -> bool:
    scale = max(abs(baseline_value), abs(scenario_value))
    absolute_floor = _IMPACT_ABSOLUTE_FLOORS.get(unit, _IMPACT_ABSOLUTE_FLOOR)
    return abs(delta) > max(absolute_floor, relative_tolerance * scale)


def _impact_summary(
    scenario: FaultScenario,
    baseline: SimulationResult,
    fault: SimulationResult,
    comparisons: list[ImpactComparison],
    comparison_tolerance: float,
) -> dict[str, object]:
    affected_assets = {
        (item.asset_type, item.asset_id)
        for item in comparisons
        if item.affected
    }
    metric_ranking: dict[str, list[dict[str, object]]] = {}
    grouped: dict[str, dict[tuple[str, str], dict[str, object]]] = {}
    for item in comparisons:
        if item.delta is None or not item.affected:
            continue
        asset_key = (item.asset_type, item.asset_id)
        candidate = {
            "asset_type": item.asset_type,
            "asset_id": item.asset_id,
            "maximum_absolute_delta": abs(item.delta),
            "signed_delta": item.delta,
            "unit": item.unit,
            "timestamp": item.timestamp.isoformat(),
        }
        current = grouped.setdefault(item.metric, {}).get(asset_key)
        if current is None or candidate["maximum_absolute_delta"] > current[
            "maximum_absolute_delta"
        ]:
            grouped[item.metric][asset_key] = candidate
    for metric, assets in grouped.items():
        metric_ranking[metric] = sorted(
            assets.values(),
            key=lambda item: (
                -float(item["maximum_absolute_delta"]),
                str(item["asset_id"]),
            ),
        )
    status_changes = [
        {
            "asset_type": item.asset_type,
            "asset_id": item.asset_id,
            "timestamp": item.timestamp.isoformat(),
            "baseline_status": item.baseline_value,
            "scenario_status": item.scenario_value,
        }
        for item in comparisons
        if item.status_changed
    ]
    return {
        "schema_version": "1.0",
        "scenario_id": scenario.scenario_id,
        "fault_type": scenario.fault_type,
        "baseline_network_id": scenario.baseline_network_id,
        "simulation_id": fault.metadata.simulation_id,
        "comparison_tolerance": comparison_tolerance,
        "affected_assets": [
            {"asset_type": asset_type, "asset_id": asset_id}
            for asset_type, asset_id in sorted(affected_assets)
        ],
        "affected_asset_count": len(affected_assets),
        "most_affected_by_metric": {
            metric: assets[0] for metric, assets in metric_ranking.items() if assets
        },
        "ranking_by_metric": metric_ranking,
        "status_changes": status_changes,
        "baseline_warnings": [
            {
                "code": warning.code,
                "asset_id": warning.asset_id,
                "timestamp": (
                    warning.timestamp.isoformat()
                    if warning.timestamp is not None
                    else None
                ),
                "scope": warning.scope,
                "message": warning.message,
            }
            for warning in baseline.warnings
        ],
        "scenario_warnings": [
            {
                "code": warning.code,
                "asset_id": warning.asset_id,
                "timestamp": (
                    warning.timestamp.isoformat()
                    if warning.timestamp is not None
                    else None
                ),
                "scope": warning.scope,
                "message": warning.message,
            }
            for warning in fault.warnings
        ],
    }


def _write_simulation_csv(path: Path, result: SimulationResult) -> None:
    with path.open("x", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(
            output_file,
            fieldnames=[
                "simulation_id",
                "network_id",
                "scenario_id",
                "model_version",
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
        for record in result.records:
            for metric_name, metric in record.metrics.items():
                writer.writerow(
                    {
                        "simulation_id": result.metadata.simulation_id,
                        "network_id": result.metadata.network_id,
                        "scenario_id": result.metadata.scenario_id,
                        "model_version": result.metadata.model_version,
                        "timestamp": record.timestamp.isoformat(),
                        "elapsed_seconds": record.elapsed_seconds,
                        "asset_type": record.asset_type,
                        "asset_id": record.asset_id,
                        "metric": metric_name,
                        "value": metric.value,
                        "unit": metric.unit,
                    }
                )


def _write_comparison_csv(path: Path, comparisons: list[ImpactComparison]) -> None:
    with path.open("x", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(
            output_file,
            fieldnames=[
                "timestamp",
                "elapsed_seconds",
                "asset_type",
                "asset_id",
                "metric",
                "unit",
                "baseline_value",
                "scenario_value",
                "delta",
                "status_changed",
                "affected",
                "change_type",
            ],
        )
        writer.writeheader()
        for item in comparisons:
            writer.writerow(
                {
                    "timestamp": item.timestamp.isoformat(),
                    "elapsed_seconds": item.elapsed_seconds,
                    "asset_type": item.asset_type,
                    "asset_id": item.asset_id,
                    "metric": item.metric,
                    "unit": item.unit,
                    "baseline_value": item.baseline_value,
                    "scenario_value": item.scenario_value,
                    "delta": item.delta,
                    "status_changed": item.status_changed,
                    "affected": item.affected,
                    "change_type": item.change_type,
                }
            )


def _write_json(path: Path, payload: dict[str, object]) -> None:
    with path.open("x", encoding="utf-8") as output_file:
        json.dump(payload, output_file, indent=2, allow_nan=False)
        output_file.write("\n")


def _generated_id(prefix: str, seed: str) -> str:
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:10].upper()
    return f"{prefix[:10]}-{digest}"


def _scenario_hash(scenario: FaultScenario) -> str:
    serialized = scenario.model_dump_json()
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as input_file:
        for chunk in iter(lambda: input_file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()
