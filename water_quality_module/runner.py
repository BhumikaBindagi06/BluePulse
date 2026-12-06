"""Scenario orchestration for chlorine, water age, sensors, and alerts."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from water_quality_module.config import (
    ModuleConfig,
    ScenarioConfig,
    config_hash,
    find_scenario,
    load_config,
)
from water_quality_module.detection import detect_alerts, evaluate_alerts
from water_quality_module.schemas import (
    MeasurementRecord,
    ScenarioManifest,
    ScenarioOutput,
    SensorProvenance,
    WaterAgeSummary,
)
from water_quality_module.simulation import run_epanet_quality
from water_quality_module.units import kg_m3_to_mg_l, mg_l_to_kg_m3, seconds_to_hours
from water_quality_module.virtual_sensors import (
    build_pipe_graph,
    estimate_virtual_trace,
    validate_virtual_trace,
)

SIMULATION_DISCLAIMER = "Synthetic WNTR/EPANET simulation; not a physical sensor observation."
CONTAMINATION_DISCLAIMER = "Simulated event, not evidence of real contamination."


def _utc_datetime(value: datetime) -> datetime:
    return value.astimezone(UTC)


def _timestamp(start_time: datetime, seconds: int) -> datetime:
    return start_time + timedelta(seconds=seconds)


def _provenance(
    *,
    config: ModuleConfig,
    scenario: ScenarioConfig,
    location_id: str,
    method: Literal["direct_epanet_result", "inverse_pipe_path_distance"],
    config_digest: str,
) -> SensorProvenance:
    prefix = "virtual" if method == "inverse_pipe_path_distance" else "simulation"
    return SensorProvenance(
        sensor_id=f"{prefix}-{location_id}",
        location_id=location_id,
        method=method,
        model_version=config.model_version,
        scenario_id=scenario.scenario_id,
        network_id=config.network.network_id,
        config_sha256=config_digest,
    )


def _finite_nonnegative(value: float, description: str) -> float:
    if not math.isfinite(value) or value < -1e-8:
        raise RuntimeError(f"EPANET returned invalid {description}: {value}")
    return max(0.0, value)


def _correlation(
    measurements: list[MeasurementRecord],
    warmup_end: Any,
) -> dict[str, float | int | None]:
    chlorine = {
        (item.location_id, item.timestamp): item.value
        for item in measurements
        if item.measurement_type == "chlorine_residual" and item.timestamp >= warmup_end
    }
    pairs = [
        (age.value, chlorine[(age.location_id, age.timestamp)])
        for age in measurements
        if age.measurement_type == "water_age"
        and age.timestamp >= warmup_end
        and (age.location_id, age.timestamp) in chlorine
    ]
    if len(pairs) < 2:
        return {"sample_count": len(pairs), "pearson_r": None}
    ages = [pair[0] for pair in pairs]
    concentrations = [pair[1] for pair in pairs]
    mean_age = sum(ages) / len(ages)
    mean_chlorine = sum(concentrations) / len(concentrations)
    covariance = sum(
        (age - mean_age) * (chlorine_value - mean_chlorine)
        for age, chlorine_value in pairs
    )
    age_variance = sum((age - mean_age) ** 2 for age in ages)
    chlorine_variance = sum((value - mean_chlorine) ** 2 for value in concentrations)
    denominator = math.sqrt(age_variance * chlorine_variance)
    return {
        "sample_count": len(pairs),
        "pearson_r": covariance / denominator if denominator > 0 else None,
    }


def _scenario_parameters(config: ModuleConfig, scenario: ScenarioConfig) -> dict[str, Any]:
    return {
        "chlorine_source_node": config.chlorine.source_node,
        "chlorine_source_type": config.chlorine.source_type,
        "chlorine_dose_mg_l": config.chlorine.dose_mg_l,
        "bulk_decay_per_day": config.chlorine.bulk_decay.value,
        "wall_decay_per_day": config.chlorine.wall_decay.value,
        "demand_multiplier": scenario.demand_multiplier,
        "dose_failure_window_hours": scenario.dose_failure_window_hours,
        "contaminant_node": scenario.contaminant_node,
        "contaminant_event_hours": scenario.contaminant_event_hours,
        "contaminant_concentration_mg_l": scenario.contaminant_concentration_mg_l,
        "duration_hours": config.time.duration_hours,
        "warmup_hours": config.time.warmup_hours,
    }


def run_scenario(
    scenario_id: str,
    *,
    config: ModuleConfig | None = None,
) -> ScenarioOutput:
    """Run the configured scenario and return validated, provenance-rich records."""
    settings = config or load_config()
    scenario = find_scenario(settings, scenario_id)
    digest = config_hash(settings)
    chlorine_network, chlorine_frame = run_epanet_quality(
        settings,
        scenario,
        "CHEMICAL",
    )
    _, age_frame = run_epanet_quality(settings, scenario, "AGE")
    virtual_trace = estimate_virtual_trace(
        quality_frame=chlorine_frame,
        network=chlorine_network,
        config=settings,
    )
    validation = validate_virtual_trace(
        quality_frame=chlorine_frame,
        network=chlorine_network,
        config=settings,
    )

    start_time = _utc_datetime(settings.time.start_datetime)
    direct_nodes = settings.network.sensor_nodes
    virtual_nodes = settings.network.virtual_nodes
    configured_nodes = direct_nodes + virtual_nodes
    age_nodes = list(dict.fromkeys(configured_nodes + settings.network.age_only_nodes))
    measurements: list[MeasurementRecord] = []

    for time_seconds in chlorine_frame.index:
        second = int(time_seconds)
        timestamp = _timestamp(start_time, second)
        for node in direct_nodes:
            concentration_kg_m3 = mg_l_to_kg_m3(
                float(chlorine_frame.loc[time_seconds, node])
            )
            value_mg_l = kg_m3_to_mg_l(
                _finite_nonnegative(concentration_kg_m3, "chlorine concentration")
            )
            measurements.append(
                MeasurementRecord(
                    timestamp=timestamp,
                    scenario_id=scenario.scenario_id,
                    location_id=node,
                    measurement_type="chlorine_residual",
                    value=value_mg_l,
                    unit="mg/L",
                    source_type="simulation",
                    quality_status="valid",
                    uncertainty=None,
                    uncertainty_note="No physical uncertainty estimate is available.",
                    model_version=settings.model_version,
                    sensor_provenance=_provenance(
                        config=settings,
                        scenario=scenario,
                        location_id=node,
                        method="direct_epanet_result",
                        config_digest=digest,
                    ),
                    synthetic=scenario.synthetic,
                    disclaimer=SIMULATION_DISCLAIMER,
                )
            )
        for node in virtual_nodes:
            concentration_kg_m3 = virtual_trace[node][second]
            value_mg_l = kg_m3_to_mg_l(
                _finite_nonnegative(concentration_kg_m3, "virtual chlorine estimate")
            )
            measurements.append(
                MeasurementRecord(
                    timestamp=timestamp,
                    scenario_id=scenario.scenario_id,
                    location_id=node,
                    measurement_type="chlorine_residual",
                    value=value_mg_l,
                    unit="mg/L",
                    source_type="virtual",
                    quality_status="estimated",
                    uncertainty=None,
                    uncertainty_note=(
                        "No prediction interval is computed; simulation hold-out MAE/RMSE "
                        "is reported separately."
                    ),
                    model_version=settings.model_version,
                    sensor_provenance=_provenance(
                        config=settings,
                        scenario=scenario,
                        location_id=node,
                        method="inverse_pipe_path_distance",
                        config_digest=digest,
                    ),
                    synthetic=scenario.synthetic,
                    disclaimer=SIMULATION_DISCLAIMER,
                )
            )

        for node in age_nodes:
            age_seconds = _finite_nonnegative(
                float(age_frame.loc[time_seconds, node]),
                "water age",
            )
            measurements.append(
                MeasurementRecord(
                    timestamp=timestamp,
                    scenario_id=scenario.scenario_id,
                    location_id=node,
                    measurement_type="water_age",
                    value=seconds_to_hours(age_seconds),
                    unit="hours",
                    source_type="simulation",
                    quality_status="valid",
                    uncertainty=None,
                    uncertainty_note="Deterministic EPANET age output; no physical uncertainty estimate.",
                    model_version=settings.model_version,
                    sensor_provenance=_provenance(
                        config=settings,
                        scenario=scenario,
                        location_id=node,
                        method="direct_epanet_result",
                        config_digest=digest,
                    ),
                    synthetic=scenario.synthetic,
                    disclaimer=SIMULATION_DISCLAIMER,
                )
            )

    if scenario.contaminant_node is not None:
        _, tracer_frame = run_epanet_quality(
            settings,
            scenario,
            "CHEMICAL",
            tracer=True,
        )
        for time_seconds in tracer_frame.index:
            timestamp = _timestamp(start_time, int(time_seconds))
            for node in direct_nodes:
                concentration_kg_m3 = mg_l_to_kg_m3(
                    float(tracer_frame.loc[time_seconds, node])
                )
                measurements.append(
                    MeasurementRecord(
                        timestamp=timestamp,
                        scenario_id=scenario.scenario_id,
                        location_id=node,
                        measurement_type="simulated_contaminant_tracer",
                        value=kg_m3_to_mg_l(
                            _finite_nonnegative(
                                concentration_kg_m3,
                                "simulated tracer concentration",
                            )
                        ),
                        unit="mg/L",
                        source_type="simulation",
                        quality_status="valid",
                        uncertainty=None,
                        uncertainty_note="Synthetic tracer run; no physical uncertainty estimate.",
                        model_version=settings.model_version,
                        sensor_provenance=_provenance(
                            config=settings,
                            scenario=scenario,
                            location_id=node,
                            method="direct_epanet_result",
                            config_digest=digest,
                        ),
                        synthetic=True,
                        disclaimer=CONTAMINATION_DISCLAIMER,
                    )
                )
    graph = build_pipe_graph(chlorine_network)
    monitored_nodes = set(configured_nodes)
    neighbours_by_node = {
        node: sorted(set(graph.neighbors(node)) & monitored_nodes)
        for node in configured_nodes
    }
    alerts = detect_alerts(
        measurements=measurements,
        config=settings,
        scenario=scenario,
        neighbours_by_node=neighbours_by_node,
    )
    evaluation = evaluate_alerts(
        alerts=alerts,
        measurements=measurements,
        config=settings,
        scenario=scenario,
    )
    warmup_end = start_time + timedelta(hours=settings.time.warmup_hours)
    association = _correlation(measurements, warmup_end)

    age_summaries: list[WaterAgeSummary] = []
    for node in age_nodes:
        ages = [
            item.value
            for item in measurements
            if item.location_id == node and item.measurement_type == "water_age"
        ]
        age_summaries.append(
            WaterAgeSummary(
                location_id=node,
                mean_age_hours=sum(ages) / len(ages),
                maximum_age_hours=max(ages),
                threshold_hours=settings.water_age.threshold_hours,
                exceeds_threshold=max(ages) > settings.water_age.threshold_hours,
            )
        )

    manifest = ScenarioManifest(
        scenario_id=scenario.scenario_id,
        description=scenario.description,
        parameters=_scenario_parameters(settings, scenario),
        seed=scenario.seed,
        model_version=settings.model_version,
        network_id=settings.network.network_id,
        source_type="simulation",
        synthetic=scenario.synthetic,
        start_time=start_time,
        end_time=start_time + timedelta(hours=settings.time.duration_hours),
        disclaimer=(
            CONTAMINATION_DISCLAIMER
            if scenario.contaminant_node is not None
            else SIMULATION_DISCLAIMER
        ),
    )
    return ScenarioOutput(
        manifest=manifest,
        measurements=measurements,
        alerts=alerts,
        water_age_summary=age_summaries,
        chlorine_age_association=association,
        virtual_sensor_validation=validation,
        detector_evaluation=evaluation,
        evaluation_note=(
            (
                "Fault-window precision is the fraction of all post-warmup chlorine alert "
                "episodes whose timestamps fall inside the configured half-open fault window; "
                "episodes outside that window count against this strict-window metric and are "
                "counted separately. This is a screening evaluation, not causal proof."
            )
            if scenario.dose_failure_window_hours is not None
            else (
                "Fault-window precision, recall, and detection delay are not applicable because "
                "no injected chlorine fault window is configured. Baseline alert event rate is "
                "a simulation-only screening statistic."
            )
        ),
    )
