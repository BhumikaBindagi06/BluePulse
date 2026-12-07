"""Topology-distance estimates and hold-out validation for virtual sensors."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Literal

import networkx as nx

from water_quality_module.config import ModuleConfig
from water_quality_module.schemas import VirtualSensorValidation
from water_quality_module.units import kg_m3_to_mg_l, mg_l_to_kg_m3


def build_pipe_graph(network: Any) -> nx.Graph:
    """Build an undirected pipe-length graph for a documented simple estimator."""
    graph = nx.Graph()
    graph.add_nodes_from(network.node_name_list)
    for link_name in network.link_name_list:
        link = network.get_link(link_name)
        length = getattr(link, "length", None)
        weight = max(float(length or 1.0), 1e-6)
        graph.add_edge(link.start_node_name, link.end_node_name, weight=weight)
    return graph


def _estimate_from_sensors(
    *,
    target: str,
    direct_values_kg_m3: dict[str, float],
    graph: nx.Graph,
) -> float:
    distances = nx.single_source_dijkstra_path_length(graph, target, weight="weight")
    candidates = [
        (distances[node], node, value)
        for node, value in direct_values_kg_m3.items()
        if node in distances and node != target and distances[node] > 0
    ]
    if not candidates:
        raise ValueError(f"No directly simulated sensor is connected to virtual node '{target}'")
    nearest = sorted(candidates)[:3]
    weights = [1.0 / distance for distance, _, _ in nearest]
    return sum(weight * item[2] for weight, item in zip(weights, nearest, strict=True)) / sum(
        weights
    )


def estimate_virtual_trace(
    *,
    quality_frame: Any,
    network: Any,
    config: ModuleConfig,
) -> dict[str, dict[int, float]]:
    """Estimate each virtual node at each result time; values are internal kg/m³."""
    graph = build_pipe_graph(network)
    estimates: dict[str, dict[int, float]] = {
        node: {} for node in config.network.virtual_nodes
    }
    for time_seconds in quality_frame.index:
        direct_values = {
            node: mg_l_to_kg_m3(float(quality_frame.loc[time_seconds, node]))
            for node in config.network.sensor_nodes
        }
        for node in config.network.virtual_nodes:
            estimates[node][int(time_seconds)] = _estimate_from_sensors(
                target=node,
                direct_values_kg_m3=direct_values,
                graph=graph,
            )
    return estimates


def validate_virtual_trace(
    *,
    quality_frame: Any,
    network: Any,
    config: ModuleConfig,
) -> list[VirtualSensorValidation]:
    """Leave one configured simulated sensor out and compare estimates to EPANET truth."""
    graph = build_pipe_graph(network)
    errors: dict[tuple[str, Literal["warmup", "post_warmup"]], list[float]] = defaultdict(list)
    warmup_seconds = config.time.warmup_hours * 3_600

    for time_seconds in quality_frame.index:
        phase: Literal["warmup", "post_warmup"] = (
            "warmup" if time_seconds < warmup_seconds else "post_warmup"
        )
        all_values = {
            node: mg_l_to_kg_m3(float(quality_frame.loc[time_seconds, node]))
            for node in config.network.sensor_nodes
        }
        for held_out in config.network.sensor_nodes:
            observed = all_values[held_out]
            remaining = {node: value for node, value in all_values.items() if node != held_out}
            estimate = _estimate_from_sensors(
                target=held_out,
                direct_values_kg_m3=remaining,
                graph=graph,
            )
            errors[(held_out, phase)].append(
                kg_m3_to_mg_l(abs(observed - estimate))
            )

    summaries: list[VirtualSensorValidation] = []
    for (location_id, phase), absolute_errors in sorted(errors.items()):
        mae = sum(absolute_errors) / len(absolute_errors)
        rmse = (sum(error**2 for error in absolute_errors) / len(absolute_errors)) ** 0.5
        summaries.append(
            VirtualSensorValidation(
                location_id=location_id,
                phase=phase,
                method="leave_one_sensor_out_inverse_pipe_path_distance",
                sample_count=len(absolute_errors),
                mae_mg_l=mae,
                rmse_mg_l=rmse,
            )
        )
    return summaries
