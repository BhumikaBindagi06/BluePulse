"""WNTR/EPANET water-quality simulation primitives."""

from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Literal

import wntr
from wntr.network import WaterNetworkModel

from water_quality_module.config import ModuleConfig, ScenarioConfig
from water_quality_module.units import per_day_to_per_second

QualityParameter = Literal["CHEMICAL", "AGE"]


def _pattern_values(
    *,
    duration_hours: int,
    pattern_timestep_seconds: int,
    active_window_hours: tuple[int, int],
    inverse: bool,
) -> list[float]:
    duration_seconds = duration_hours * 3_600
    start_hour, end_hour = active_window_hours
    if duration_seconds % pattern_timestep_seconds:
        raise ValueError("simulation duration must align with the configured pattern timestep")
    if start_hour * 3_600 % pattern_timestep_seconds:
        raise ValueError("scenario start hour must align with the pattern timestep")
    if end_hour * 3_600 % pattern_timestep_seconds:
        raise ValueError("scenario end hour must align with the pattern timestep")
    if end_hour * 3_600 > duration_seconds:
        raise ValueError("scenario event window exceeds simulation duration")

    count = duration_seconds // pattern_timestep_seconds
    values = [0.0 if inverse else 1.0] * count
    start = start_hour * 3_600 // pattern_timestep_seconds
    end = end_hour * 3_600 // pattern_timestep_seconds
    values[start:end] = [1.0 if inverse else 0.0] * (end - start)
    return values


def _load_network(config: ModuleConfig, scenario: ScenarioConfig) -> WaterNetworkModel:
    if config.network.inp_path is None:
        network = WaterNetworkModel(config.network.example_model)
    else:
        network = WaterNetworkModel(config.network.inp_path)

    settings = config.time
    network.options.time.duration = settings.duration_hours * 3_600
    network.options.time.quality_timestep = settings.quality_timestep_seconds
    network.options.time.hydraulic_timestep = settings.hydraulic_timestep_seconds
    network.options.time.report_timestep = settings.report_timestep_seconds
    network.options.time.pattern_timestep = settings.pattern_timestep_seconds
    network.options.hydraulic.demand_multiplier = scenario.demand_multiplier
    network.options.reaction.bulk_order = config.chlorine.bulk_order
    network.options.reaction.wall_order = config.chlorine.wall_order
    network.options.reaction.tank_order = config.chlorine.bulk_order
    network.options.reaction.bulk_coeff = per_day_to_per_second(
        -config.chlorine.bulk_decay.value
    )
    network.options.reaction.wall_coeff = per_day_to_per_second(
        -config.chlorine.wall_decay.value
    )
    if config.chlorine.roughness_correlation is not None:
        network.options.reaction.roughness_correl = config.chlorine.roughness_correlation

    for node_name in network.node_name_list:
        node = network.get_node(node_name)
        if node is None:
            raise ValueError(f"Network node '{node_name}' could not be resolved")
        node.initial_quality = 0.0
    for node_name in (
        config.network.sensor_nodes
        + config.network.virtual_nodes
        + config.network.age_only_nodes
    ):
        if node_name not in network.node_name_list:
            raise ValueError(f"Configured sensor node '{node_name}' is not in the network")

    for pipe_name, override in config.chlorine.pipe_overrides.items():
        if pipe_name not in network.link_name_list:
            raise ValueError(f"Configured pipe override '{pipe_name}' is not in the network")
        pipe = network.get_link(pipe_name)
        if pipe is None:
            raise ValueError(f"Configured pipe override '{pipe_name}' is not in the network")
        if override.bulk_decay is not None:
            pipe.bulk_coeff = per_day_to_per_second(-override.bulk_decay.value)
        if override.wall_decay is not None:
            pipe.wall_coeff = per_day_to_per_second(-override.wall_decay.value)

    for tank_name, coefficient in config.chlorine.tank_bulk_decay_overrides.items():
        if tank_name not in network.tank_name_list:
            raise ValueError(f"Configured tank override '{tank_name}' is not a network tank")
        tank = network.get_node(tank_name)
        if tank is None:
            raise ValueError(f"Configured tank override '{tank_name}' is not a network tank")
        tank.bulk_coeff = per_day_to_per_second(-coefficient.value)

    if config.chlorine.source_node not in network.node_name_list:
        raise ValueError(
            f"Configured chlorine source node '{config.chlorine.source_node}' "
            "is not in the network"
        )
    if scenario.contaminant_node is not None and scenario.contaminant_node not in (
        network.node_name_list
    ):
        raise ValueError(
            f"Configured tracer node '{scenario.contaminant_node}' is not in the network"
        )
    return network


def run_epanet_quality(
    config: ModuleConfig,
    scenario: ScenarioConfig,
    parameter: QualityParameter,
    *,
    tracer: bool = False,
) -> tuple[WaterNetworkModel, Any]:
    """Run EPANET quality and return its network plus node-quality DataFrame.

    WNTR 1.5.0 accepts chemical source strengths and returns chemical values in
    the configured EPANET quality units (mg/L here). AGE values and the result
    time index are seconds. ReactionOptions coefficients are per-second.
    """
    network = _load_network(config, scenario)
    network.options.quality.inpfile_units = "mg/L"
    network.options.quality.parameter = parameter

    if parameter == "CHEMICAL":
        if tracer:
            if scenario.contaminant_node is None or scenario.contaminant_event_hours is None:
                raise ValueError(f"Scenario '{scenario.scenario_id}' has no tracer event")
            event_pattern = _pattern_values(
                duration_hours=config.time.duration_hours,
                pattern_timestep_seconds=config.time.pattern_timestep_seconds,
                active_window_hours=scenario.contaminant_event_hours,
                inverse=True,
            )
            network.add_pattern("synthetic_tracer_schedule", event_pattern)
            network.options.quality.chemical_name = "Synthetic tracer"
            network.add_source(
                "synthetic_tracer_injection",
                scenario.contaminant_node,
                "SETPOINT",
                scenario.contaminant_concentration_mg_l,
                "synthetic_tracer_schedule",
            )
        else:
            dose_pattern: str | None = None
            if scenario.dose_failure_window_hours is not None:
                if config.chlorine.source_type == "CONCEN" and isinstance(
                    network.get_node(config.chlorine.source_node),
                    wntr.network.Reservoir,
                ):
                    raise ValueError(
                        "A patterned CONCEN source at a reservoir did not respond to dose "
                        "patterns in the verified WNTR/EPANET runtime. Use a junction/tank "
                        "SETPOINT booster for a time-windowed dosing-failure scenario."
                    )
                failure_pattern = _pattern_values(
                    duration_hours=config.time.duration_hours,
                    pattern_timestep_seconds=config.time.pattern_timestep_seconds,
                    active_window_hours=scenario.dose_failure_window_hours,
                    inverse=False,
                )
                network.add_pattern("chlorine_dose_schedule", failure_pattern)
                dose_pattern = "chlorine_dose_schedule"
            network.add_source(
                "chlorine_booster",
                config.chlorine.source_node,
                config.chlorine.source_type,
                config.chlorine.dose_mg_l,
                dose_pattern,
            )

    with TemporaryDirectory(prefix="bluepulse-wq-") as workdir:
        results = wntr.sim.EpanetSimulator(network).run_sim(
            file_prefix=str(Path(workdir) / "simulation"),
            convergence_error=True,
        )
    quality = results.node.get("quality") if results.node is not None else None
    if quality is None:
        raise RuntimeError(f"EPANET did not return quality results for {scenario.scenario_id}")
    return network, quality
