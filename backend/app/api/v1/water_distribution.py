"""Runtime WNTR simulation endpoints for the water-distribution digital twin."""

from __future__ import annotations

import math
import tempfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from water_distribution_module.faults import (
    FaultScenarioConfig,
    ScenarioConfigurationError,
    load_fault_scenario_config,
    run_fault_scenarios,
)
from water_distribution_module.network import (
    NetworkValidationError,
    build_network,
    load_network_config,
    write_inp,
)
from water_distribution_module.sensors import (
    SensorConfigurationError,
    SensorObservation,
    SensorSourceDataError,
    load_sensor_config,
    run_virtual_sensors,
)
from water_distribution_module.simulation import (
    HydraulicSimulationError,
    SimulationConfig,
    run_hydraulic_simulation,
)

router = APIRouter(prefix="/water-distribution", tags=["water-distribution"])
_BASELINE_SCENARIO_ID = "baseline"


class SimulationRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario_id: str = Field(
        min_length=1,
        max_length=64,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$",
    )


@router.get("/network")
def get_water_network() -> dict[str, Any]:
    """Return the validated, synthetic hydraulic topology used by WNTR."""
    return load_network_config().model_dump(mode="json")


@router.post("/simulations")
def run_water_simulation(request: SimulationRunRequest) -> dict[str, Any]:
    """Run a 24-hour WNTR baseline or configured fault and return source results."""
    network_config = load_network_config()
    sensor_config = load_sensor_config()
    scenario_config = load_fault_scenario_config()

    if request.scenario_id != _BASELINE_SCENARIO_ID:
        scenario = next(
            (
                item
                for item in scenario_config.scenarios
                if item.scenario_id == request.scenario_id
            ),
            None,
        )
        if scenario is None:
            raise HTTPException(
                status_code=404,
                detail=f"Unknown water-distribution scenario '{request.scenario_id}'.",
            )
        scenario_config = FaultScenarioConfig.model_validate(
            {
                **scenario_config.model_dump(),
                "scenarios": [scenario.model_dump()],
            }
        )

    try:
        with tempfile.TemporaryDirectory(prefix="bluepulse-water-twin-") as directory:
            inp_path = write_inp(
                build_network(network_config),
                Path(directory) / "network.inp",
            )
            if request.scenario_id == _BASELINE_SCENARIO_ID:
                simulation = run_hydraulic_simulation(
                    inp_path,
                    SimulationConfig(
                        network_id=network_config.network_id,
                        model_version=network_config.model_version,
                        scenario_id=_BASELINE_SCENARIO_ID,
                        start_time=scenario_config.simulation_start,
                    ),
                )
                sensors = run_virtual_sensors(simulation, sensor_config)
                return _dataset_payload(
                    simulation.to_dict(),
                    _scenario_payload(
                        _BASELINE_SCENARIO_ID,
                        "Baseline network",
                        description="Actual 24-hour WNTR/EPANET baseline simulation.",
                    ),
                    sensors.observations,
                    sensors.sensor_seeds,
                    [],
                )

            batch = run_fault_scenarios(inp_path, scenario_config, sensor_config)
            run = batch.scenarios[0]
            scenario = run.scenario
            return _dataset_payload(
                run.simulation.to_dict(),
                _scenario_payload(
                    scenario.scenario_id,
                    scenario.name,
                    fault_type=scenario.fault_type,
                    target_asset_id=scenario.target_asset_id,
                    description=scenario.description,
                    start_time_seconds=scenario.start_time_seconds,
                    end_time_seconds=scenario.end_time_seconds,
                ),
                run.sensors.observations,
                run.sensors.sensor_seeds,
                [_comparison_payload(comparison) for comparison in run.comparisons],
            )
    except (
        HydraulicSimulationError,
        NetworkValidationError,
        ScenarioConfigurationError,
        SensorConfigurationError,
        SensorSourceDataError,
    ) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _dataset_payload(
    simulation: dict[str, Any],
    scenario: dict[str, Any],
    observations: list[SensorObservation],
    sensor_seeds: dict[str, int],
    comparisons: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "simulation": simulation,
        "scenario": scenario,
        "sensors": [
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
                "sensor_seed": sensor_seeds[observation.sensor_id],
            }
            for observation in observations
        ],
        "comparisons": comparisons,
        "comparison_error": None,
        "events": [],
        "source": "simulation",
    }


def _scenario_payload(
    scenario_id: str,
    label: str,
    *,
    fault_type: str | None = None,
    target_asset_id: str | None = None,
    description: str | None = None,
    start_time_seconds: int | None = None,
    end_time_seconds: int | None = None,
) -> dict[str, Any]:
    return {
        "scenario_id": scenario_id,
        "label": label,
        "fault_type": fault_type,
        "target_asset_id": target_asset_id,
        "description": description,
        "start_time_seconds": start_time_seconds,
        "end_time_seconds": end_time_seconds,
    }


def _comparison_payload(comparison: Any) -> dict[str, Any]:
    baseline = comparison.baseline_value
    result = comparison.scenario_value
    if baseline is None:
        status = "missing_baseline"
    elif result is None:
        status = "missing_scenario"
    elif comparison.delta is None:
        status = "categorical"
    else:
        status = "comparable"
    percentage = None
    if (
        comparison.delta is not None
        and isinstance(baseline, (int, float))
        and not isinstance(baseline, bool)
        and baseline != 0
    ):
        candidate = comparison.delta / baseline * 100
        percentage = candidate if math.isfinite(candidate) else None
    return {
        "timestamp": comparison.timestamp.isoformat(),
        "elapsed_seconds": comparison.elapsed_seconds,
        "asset_type": comparison.asset_type,
        "asset_id": comparison.asset_id,
        "metric": comparison.metric,
        "unit": comparison.unit,
        "baseline_unit": comparison.unit,
        "scenario_unit": comparison.unit,
        "baseline_value": baseline,
        "scenario_value": result,
        "baseline_quality_status": None,
        "scenario_quality_status": None,
        "delta": comparison.delta,
        "percentage_change": percentage,
        "comparison_status": status,
        "status_changed": comparison.status_changed,
        "affected": comparison.affected,
        "change_type": comparison.change_type,
    }
