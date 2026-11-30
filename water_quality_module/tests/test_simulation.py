from __future__ import annotations

import math
from datetime import timedelta

import pytest

from water_quality_module.config import ModuleConfig, find_scenario
from water_quality_module.runner import run_scenario
from water_quality_module.simulation import run_epanet_quality


def _record_at(output, measurement_type: str, location: str, hours_after_start: int):
    timestamp = output.manifest.start_time + timedelta(hours=hours_after_start)
    return next(
        item
        for item in output.measurements
        if item.measurement_type == measurement_type
        and item.location_id == location
        and item.timestamp == timestamp
    )


def _post_warmup_mean(output, measurement_type: str, locations: set[str]) -> float:
    warmup_end = output.manifest.start_time + timedelta(hours=24)
    values = [
        item.value
        for item in output.measurements
        if item.measurement_type == measurement_type
        and item.location_id in locations
        and item.timestamp >= warmup_end
    ]
    return sum(values) / len(values)


def test_normal_scenario_has_plausible_units_provenance_and_profile(
    scenario_outputs,
) -> None:
    output = scenario_outputs["wq-normal"]
    chlorine = [
        item for item in output.measurements if item.measurement_type == "chlorine_residual"
    ]
    assert chlorine
    assert all(item.unit == "mg/L" for item in chlorine)
    assert all(math.isfinite(item.value) and 0 <= item.value <= 5.0 for item in chlorine)
    assert {item.source_type for item in chlorine} == {"simulation", "virtual"}
    assert not any(item.source_type == "physical" for item in output.measurements)
    assert all(item.sensor_provenance.config_sha256 for item in output.measurements)

    source = _record_at(output, "chlorine_residual", "10", 24)
    downstream = _record_at(output, "chlorine_residual", "11", 24)
    assert source.value > downstream.value
    assert source.source_type == "simulation"

    age = [item for item in output.measurements if item.measurement_type == "water_age"]
    assert age and all(item.unit == "hours" and item.value >= 0 for item in age)
    reservoir = next(item for item in output.water_age_summary if item.location_id == "9")
    remote = next(item for item in output.water_age_summary if item.location_id == "31")
    assert reservoir.maximum_age_hours <= 1e-6
    assert remote.maximum_age_hours > reservoir.maximum_age_hours


def test_virtual_sensor_holdout_validation_is_computed(scenario_outputs) -> None:
    output = scenario_outputs["wq-normal"]
    virtual = [
        item
        for item in output.measurements
        if item.measurement_type == "chlorine_residual" and item.source_type == "virtual"
    ]
    assert virtual
    assert all(item.quality_status == "estimated" for item in virtual)
    assert all(item.uncertainty is None and item.uncertainty_note for item in virtual)
    assert output.virtual_sensor_validation
    assert all(item.sample_count > 0 and item.rmse_mg_l >= item.mae_mg_l for item in output.virtual_sensor_validation)


def test_fault_scenarios_change_real_epanet_outputs(scenario_outputs) -> None:
    normal = scenario_outputs["wq-normal"]
    failure = scenario_outputs["wq-dosing-failure"]
    assert _record_at(failure, "chlorine_residual", "31", 47).value < _record_at(
        normal, "chlorine_residual", "31", 47
    ).value
    assert failure.detector_evaluation["detected_event_count"] == 1
    assert failure.detector_evaluation["recall"] == 1.0
    assert failure.detector_evaluation["detection_delay_hours"] == 1.0

    low_age = scenario_outputs["wq-low-cl-high-age"]
    locations = {"11", "22", "31", "2", "12", "13", "21", "23", "32"}
    assert _post_warmup_mean(low_age, "water_age", locations) > _post_warmup_mean(
        normal, "water_age", locations
    )
    assert _post_warmup_mean(low_age, "chlorine_residual", locations) < _post_warmup_mean(
        normal, "chlorine_residual", locations
    )
    assert low_age.chlorine_age_association["pearson_r"] is not None


def test_synthetic_tracer_is_labeled_and_comes_from_epanet(scenario_outputs) -> None:
    output = scenario_outputs["wq-simulated-contamination"]
    tracer = [
        item
        for item in output.measurements
        if item.measurement_type == "simulated_contaminant_tracer"
    ]
    assert tracer
    assert all(item.synthetic and item.source_type == "simulation" for item in tracer)
    assert all("not evidence of real contamination" in item.disclaimer for item in tracer)
    start = output.manifest.start_time
    values = {
        (item.timestamp - start).total_seconds() // 3_600: item.value
        for item in tracer
        if item.location_id == "22"
    }
    assert values[35] == pytest.approx(0.0)
    assert values[37] == pytest.approx(1.0)
    assert values[41] == pytest.approx(0.0)
    assert "not evidence of real contamination" in output.manifest.disclaimer


def test_scenario_runs_are_deterministic(module_config: ModuleConfig) -> None:
    first = run_scenario("wq-normal", config=module_config)
    second = run_scenario("wq-normal", config=module_config)
    assert first.measurements == second.measurements
    assert first.alerts == second.alerts
    assert first.manifest == second.manifest


def test_zero_and_increased_reaction_rates_are_monotonic(
    module_config: ModuleConfig,
) -> None:
    scenario = find_scenario(module_config, "wq-normal")

    zero_chlorine = module_config.chlorine.model_copy(
        update={
            "bulk_decay": module_config.chlorine.bulk_decay.model_copy(update={"value": 0.0}),
            "wall_decay": module_config.chlorine.wall_decay.model_copy(update={"value": 0.0}),
        }
    )
    zero_config = module_config.model_copy(update={"chlorine": zero_chlorine})
    _, zero = run_epanet_quality(zero_config, scenario, "CHEMICAL")

    _, standard = run_epanet_quality(module_config, scenario, "CHEMICAL")
    increased_bulk_chlorine = module_config.chlorine.model_copy(
        update={
            "bulk_decay": module_config.chlorine.bulk_decay.model_copy(update={"value": 0.4})
        }
    )
    increased_bulk_config = module_config.model_copy(
        update={"chlorine": increased_bulk_chlorine}
    )
    _, increased_bulk = run_epanet_quality(increased_bulk_config, scenario, "CHEMICAL")
    increased_wall_chlorine = module_config.chlorine.model_copy(
        update={
            "wall_decay": module_config.chlorine.wall_decay.model_copy(update={"value": 0.2})
        }
    )
    increased_wall_config = module_config.model_copy(
        update={"chlorine": increased_wall_chlorine}
    )
    _, increased_wall = run_epanet_quality(increased_wall_config, scenario, "CHEMICAL")

    assert zero.iloc[-1]["31"] > standard.iloc[-1]["31"]
    assert increased_bulk.iloc[-1]["31"] < standard.iloc[-1]["31"]
    assert increased_wall.iloc[-1]["31"] < standard.iloc[-1]["31"]


def test_epanet_scratch_files_are_isolated(
    module_config: ModuleConfig,
    tmp_path,
    monkeypatch,
) -> None:
    scenario = find_scenario(module_config, "wq-normal")
    monkeypatch.chdir(tmp_path)

    run_epanet_quality(module_config, scenario, "CHEMICAL")

    assert list(tmp_path.iterdir()) == []
