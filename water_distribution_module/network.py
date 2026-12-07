"""Configurable WNTR network construction and EPANET model I/O."""

from __future__ import annotations

import json
import math
import re
from collections import deque
from pathlib import Path
from typing import Literal

import wntr
from pydantic import BaseModel, ConfigDict, Field, model_validator
from wntr.network import WaterNetworkModel
from wntr.network.io import write_inpfile

MODULE_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG_PATH = MODULE_DIR / "config" / "default_network.json"
_EPANET_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,30}$")


class NetworkValidationError(ValueError):
    """Raised when a configured or loaded hydraulic network is invalid."""


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ReservoirConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    base_head_m: float


class TankConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    elevation_m: float
    initial_level_m: float
    minimum_level_m: float
    maximum_level_m: float
    diameter_m: float = Field(gt=0)
    minimum_volume_m3: float = Field(ge=0)

    @model_validator(mode="after")
    def levels_are_ordered(self) -> TankConfig:
        if not self.minimum_level_m < self.initial_level_m < self.maximum_level_m:
            raise ValueError(
                "tank levels must satisfy minimum_level_m < initial_level_m < maximum_level_m"
            )
        return self


class JunctionConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    elevation_m: float
    base_demand_m3_s: float = Field(ge=0)
    zone_id: str | None = Field(default=None, min_length=1, max_length=31)
    demand_pattern_id: str | None = Field(default=None, min_length=1, max_length=31)


class DemandPatternConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    multipliers: list[float] = Field(min_length=1)

    @model_validator(mode="after")
    def multipliers_are_nonnegative(self) -> DemandPatternConfig:
        if any(value < 0 for value in self.multipliers):
            raise ValueError("demand-pattern multipliers cannot be negative")
        return self


class ZoneConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    name: str = Field(min_length=1)
    zone_type: Literal["residential", "commercial", "industrial", "mixed_use"]
    demand_pattern_id: str = Field(min_length=1, max_length=31)
    junction_ids: list[str] = Field(min_length=1)
    link_ids: list[str] = Field(min_length=1)
    shared_link_ids: list[str] = Field(default_factory=list)


class PipeConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    start_node_id: str = Field(min_length=1, max_length=31)
    end_node_id: str = Field(min_length=1, max_length=31)
    length_m: float = Field(gt=0)
    diameter_m: float = Field(gt=0)
    roughness: float = Field(gt=0)
    minor_loss_coefficient: float = Field(ge=0)
    initial_status: Literal["OPEN", "CLOSED"]


class PumpCurvePoint(StrictModel):
    flow_m3_s: float = Field(ge=0)
    head_m: float = Field(ge=0)


class PumpCurveConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    points: list[PumpCurvePoint] = Field(min_length=3)

    @model_validator(mode="after")
    def points_form_a_head_curve(self) -> PumpCurveConfig:
        for previous, current in zip(self.points, self.points[1:]):
            if current.flow_m3_s <= previous.flow_m3_s:
                raise ValueError("pump curve flow values must be strictly increasing")
            if current.head_m >= previous.head_m:
                raise ValueError("pump curve head values must be strictly decreasing")
        return self


class PumpConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    start_node_id: str = Field(min_length=1, max_length=31)
    end_node_id: str = Field(min_length=1, max_length=31)
    curve_id: str = Field(min_length=1, max_length=31)
    speed: float = Field(gt=0)
    initial_status: Literal["OPEN", "CLOSED"]


class ValveConfig(StrictModel):
    id: str = Field(min_length=1, max_length=31, pattern=_EPANET_ID_PATTERN)
    start_node_id: str = Field(min_length=1, max_length=31)
    end_node_id: str = Field(min_length=1, max_length=31)
    diameter_m: float = Field(gt=0)
    valve_type: Literal["PRV", "PSV", "PBV", "FCV", "TCV"]
    minor_loss_coefficient: float = Field(ge=0)
    initial_setting: float = Field(ge=0)
    initial_status: Literal["ACTIVE", "OPEN", "CLOSED"]

    @model_validator(mode="after")
    def setting_matches_valve_type(self) -> ValveConfig:
        if self.valve_type in {"PRV", "PSV", "PBV", "FCV"} and self.initial_setting <= 0:
            raise ValueError(f"{self.valve_type} initial_setting must be positive")
        return self


class NetworkConfig(StrictModel):
    network_id: str = Field(min_length=1, max_length=100)
    model_version: str = Field(min_length=1, max_length=64)
    description: str = Field(min_length=1)
    data_classification: Literal["synthetic_example", "field_calibrated"]
    calibration_reference: str | None = None
    headloss_formula: Literal["H-W", "D-W", "C-M"]
    epanet_flow_units: Literal["LPS"]
    duration_seconds: int = Field(gt=0)
    hydraulic_timestep_seconds: int = Field(gt=0)
    report_timestep_seconds: int = Field(gt=0)
    pattern_timestep_seconds: int = Field(gt=0)
    demand_model: Literal["DDA", "PDA"]
    reservoirs: list[ReservoirConfig] = Field(min_length=1)
    tanks: list[TankConfig] = Field(default_factory=list)
    junctions: list[JunctionConfig] = Field(min_length=1)
    pipes: list[PipeConfig] = Field(min_length=1)
    pump_curves: list[PumpCurveConfig] = Field(default_factory=list)
    pumps: list[PumpConfig] = Field(default_factory=list)
    valves: list[ValveConfig] = Field(default_factory=list)
    demand_patterns: list[DemandPatternConfig] = Field(default_factory=list)
    zones: list[ZoneConfig] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_references_and_topology(self) -> NetworkConfig:
        if self.data_classification == "field_calibrated" and not self.calibration_reference:
            raise ValueError("field-calibrated networks require a calibration_reference")
        if self.data_classification == "synthetic_example" and self.calibration_reference:
            raise ValueError("synthetic examples cannot claim a calibration_reference")
        if self.duration_seconds % self.hydraulic_timestep_seconds:
            raise ValueError("duration_seconds must be divisible by the hydraulic timestep")
        if self.duration_seconds % self.report_timestep_seconds:
            raise ValueError("duration_seconds must be divisible by the report timestep")
        if self.pattern_timestep_seconds % self.hydraulic_timestep_seconds:
            raise ValueError(
                "pattern_timestep_seconds must be divisible by the hydraulic timestep"
            )

        node_ids = [
            item.id for item in (*self.reservoirs, *self.tanks, *self.junctions)
        ]
        link_ids = [item.id for item in (*self.pipes, *self.pumps, *self.valves)]
        curve_ids = [curve.id for curve in self.pump_curves]
        pattern_ids = [pattern.id for pattern in self.demand_patterns]
        for label, identifiers in (
            ("node", node_ids),
            ("link", link_ids),
            ("pump curve", curve_ids),
            ("demand pattern", pattern_ids),
        ):
            if len(identifiers) != len(set(identifiers)):
                raise ValueError(f"{label} IDs must be unique")

        node_set = set(node_ids)
        for link in (*self.pipes, *self.pumps, *self.valves):
            if link.start_node_id not in node_set or link.end_node_id not in node_set:
                raise ValueError(f"link '{link.id}' references an unknown node")
            if link.start_node_id == link.end_node_id:
                raise ValueError(f"link '{link.id}' cannot connect a node to itself")

        pump_curve_ids = set(curve_ids)
        for pump in self.pumps:
            if pump.curve_id not in pump_curve_ids:
                raise ValueError(f"pump '{pump.id}' references unknown curve '{pump.curve_id}'")
        pattern_id_set = set(pattern_ids)
        zone_ids = [zone.id for zone in self.zones]
        if len(zone_ids) != len(set(zone_ids)):
            raise ValueError("zone IDs must be unique")
        junctions_by_id = {junction.id: junction for junction in self.junctions}
        zone_links: set[str] = set()
        for junction in self.junctions:
            if junction.demand_pattern_id and junction.demand_pattern_id not in pattern_id_set:
                raise ValueError(
                    f"junction '{junction.id}' references unknown demand pattern "
                    f"'{junction.demand_pattern_id}'"
                )
            if junction.zone_id and junction.zone_id not in zone_ids:
                raise ValueError(
                    f"junction '{junction.id}' references unknown zone '{junction.zone_id}'"
                )
        for zone in self.zones:
            if zone.demand_pattern_id not in pattern_id_set:
                raise ValueError(
                    f"zone '{zone.id}' references unknown demand pattern "
                    f"'{zone.demand_pattern_id}'"
                )
            if len(zone.junction_ids) != len(set(zone.junction_ids)):
                raise ValueError(f"zone '{zone.id}' has duplicate junction IDs")
            if len(zone.link_ids) != len(set(zone.link_ids)):
                raise ValueError(f"zone '{zone.id}' has duplicate link IDs")
            if len(zone.shared_link_ids) != len(set(zone.shared_link_ids)):
                raise ValueError(f"zone '{zone.id}' has duplicate shared link IDs")
            for junction_id in zone.junction_ids:
                junction = junctions_by_id.get(junction_id)
                if junction is None:
                    raise ValueError(
                        f"zone '{zone.id}' references unknown junction '{junction_id}'"
                    )
                if junction.zone_id != zone.id:
                    raise ValueError(
                        f"junction '{junction_id}' zone_id does not match zone '{zone.id}'"
                    )
                if junction.demand_pattern_id != zone.demand_pattern_id:
                    raise ValueError(
                        f"junction '{junction_id}' demand pattern does not match zone "
                        f"'{zone.id}'"
                    )
            for link_id in (*zone.link_ids, *zone.shared_link_ids):
                if link_id not in link_ids:
                    raise ValueError(
                        f"zone '{zone.id}' references unknown link '{link_id}'"
                    )
            for link_id in zone.link_ids:
                if link_id in zone_links:
                    raise ValueError(
                        f"link '{link_id}' has multiple primary zone owners"
                    )
                zone_links.add(link_id)
        if self.zones:
            assigned_junctions = [
                junction_id for zone in self.zones for junction_id in zone.junction_ids
            ]
            if len(assigned_junctions) != len(set(assigned_junctions)):
                raise ValueError("a junction cannot belong to multiple zones")
            configured_zone_junctions = {
                junction.id for junction in self.junctions if junction.zone_id is not None
            }
            if set(assigned_junctions) != configured_zone_junctions:
                raise ValueError("zone mappings must include every zone-assigned junction")
        _validate_topology(
            node_set,
            [
                (link.start_node_id, link.end_node_id)
                for link in (*self.pipes, *self.pumps, *self.valves)
            ],
            self.reservoirs[0].id,
        )
        return self


def load_network_config(path: str | Path | None = None) -> NetworkConfig:
    """Load and validate a JSON network configuration."""
    config_path = Path(path) if path is not None else DEFAULT_CONFIG_PATH
    if not config_path.is_file():
        raise FileNotFoundError(f"Water-distribution network config not found: {config_path}")
    return NetworkConfig.model_validate_json(config_path.read_text(encoding="utf-8"))


def build_network(config: NetworkConfig | None = None) -> WaterNetworkModel:
    """Build and validate a WNTR model from the configured network description."""
    network_config = config if config is not None else load_network_config()
    network = WaterNetworkModel()

    network.options.hydraulic.headloss = network_config.headloss_formula
    network.options.hydraulic.inpfile_units = network_config.epanet_flow_units
    network.options.hydraulic.demand_model = network_config.demand_model
    network.options.time.duration = network_config.duration_seconds
    network.options.time.hydraulic_timestep = network_config.hydraulic_timestep_seconds
    network.options.time.report_timestep = network_config.report_timestep_seconds
    network.options.time.pattern_timestep = network_config.pattern_timestep_seconds

    for pattern in network_config.demand_patterns:
        network.add_pattern(pattern.id, pattern.multipliers)

    for reservoir in network_config.reservoirs:
        network.add_reservoir(reservoir.id, base_head=reservoir.base_head_m)
    for tank in network_config.tanks:
        network.add_tank(
            tank.id,
            elevation=tank.elevation_m,
            init_level=tank.initial_level_m,
            min_level=tank.minimum_level_m,
            max_level=tank.maximum_level_m,
            diameter=tank.diameter_m,
            min_vol=tank.minimum_volume_m3,
        )
    for junction in network_config.junctions:
        network.add_junction(
            junction.id,
            base_demand=junction.base_demand_m3_s,
            elevation=junction.elevation_m,
            demand_pattern=junction.demand_pattern_id,
        )
    for pipe in network_config.pipes:
        network.add_pipe(
            pipe.id,
            pipe.start_node_id,
            pipe.end_node_id,
            length=pipe.length_m,
            diameter=pipe.diameter_m,
            roughness=pipe.roughness,
            minor_loss=pipe.minor_loss_coefficient,
            initial_status=pipe.initial_status,
        )
    for curve in network_config.pump_curves:
        network.add_curve(
            curve.id,
            "HEAD",
            [(point.flow_m3_s, point.head_m) for point in curve.points],
        )
    for pump in network_config.pumps:
        network.add_pump(
            pump.id,
            pump.start_node_id,
            pump.end_node_id,
            pump_type="HEAD",
            pump_parameter=pump.curve_id,
            speed=pump.speed,
            initial_status=pump.initial_status,
        )
    for valve in network_config.valves:
        network.add_valve(
            valve.id,
            valve.start_node_id,
            valve.end_node_id,
            diameter=valve.diameter_m,
            valve_type=valve.valve_type,
            minor_loss=valve.minor_loss_coefficient,
            initial_setting=valve.initial_setting,
            initial_status=valve.initial_status,
        )

    validate_network(network)
    return network


def load_inp(path: str | Path) -> WaterNetworkModel:
    """Load and validate an existing EPANET `.inp` model with WNTR."""
    inp_path = Path(path)
    if not inp_path.is_file():
        raise FileNotFoundError(f"EPANET input file not found: {inp_path}")
    network = WaterNetworkModel(str(inp_path))
    validate_network(network)
    return network


def write_inp(network: WaterNetworkModel, path: str | Path) -> Path:
    """Write a validated WNTR model to a new EPANET `.inp` file.

    Existing files are not overwritten. The coordinate section is omitted
    because this module does not manage coordinate provenance or CRS metadata.
    """
    validate_network(network)
    inp_path = Path(path)
    if inp_path.exists():
        raise FileExistsError(f"Refusing to overwrite existing EPANET input file: {inp_path}")
    inp_path.parent.mkdir(parents=True, exist_ok=True)
    write_inpfile(
        network,
        str(inp_path),
        units=network.options.hydraulic.inpfile_units,
    )
    _remove_coordinates_section(inp_path)
    return inp_path


def validate_network(network: WaterNetworkModel) -> dict[str, int]:
    """Validate core hydraulic components, parameters, references, and connectivity."""
    reservoirs = list(network.reservoir_name_list)
    tanks = list(network.tank_name_list)
    junctions = list(network.junction_name_list)
    pipes = list(network.pipe_name_list)
    pumps = list(network.pump_name_list)
    valves = list(network.valve_name_list)
    node_ids = list(network.node_name_list)
    link_ids = list(network.link_name_list)
    curve_ids = list(network.curve_name_list)

    if not reservoirs:
        raise NetworkValidationError("network requires at least one reservoir")
    if not junctions:
        raise NetworkValidationError("network requires at least one junction")
    if not pipes:
        raise NetworkValidationError("network requires at least one pipe")
    for label, identifiers in (
        ("node", node_ids),
        ("link", link_ids),
        ("curve", curve_ids),
    ):
        _validate_epanet_ids(label, identifiers)
        if len(identifiers) != len(set(identifiers)):
            raise NetworkValidationError(f"{label} IDs must be unique")

    for name in reservoirs:
        _require_finite(network.get_node(name).base_head, f"reservoir '{name}' base head")
    for name in junctions:
        junction = network.get_node(name)
        _require_finite(junction.elevation, f"junction '{name}' elevation")
        _require_finite(junction.base_demand, f"junction '{name}' base demand")
        if junction.base_demand < 0:
            raise NetworkValidationError(f"junction '{name}' base demand cannot be negative")
    for name in tanks:
        tank = network.get_node(name)
        for attribute in ("elevation", "init_level", "min_level", "max_level", "diameter"):
            _require_finite(getattr(tank, attribute), f"tank '{name}' {attribute}")
        if tank.diameter <= 0:
            raise NetworkValidationError(f"tank '{name}' diameter must be positive")
        _require_finite(tank.min_vol, f"tank '{name}' minimum volume")
        if tank.min_vol < 0:
            raise NetworkValidationError(f"tank '{name}' minimum volume cannot be negative")
        if not tank.min_level < tank.init_level < tank.max_level:
            raise NetworkValidationError(
                f"tank '{name}' levels must satisfy min_level < init_level < max_level"
            )

    for name in pipes:
        pipe = network.get_link(name)
        for attribute in ("length", "diameter", "roughness"):
            value = getattr(pipe, attribute)
            _require_finite(value, f"pipe '{name}' {attribute}")
            if value <= 0:
                raise NetworkValidationError(f"pipe '{name}' {attribute} must be positive")
        _require_finite(pipe.minor_loss, f"pipe '{name}' minor loss")
        if pipe.minor_loss < 0:
            raise NetworkValidationError(f"pipe '{name}' minor loss cannot be negative")

    for name in pumps:
        pump = network.get_link(name)
        _require_finite(pump.base_speed, f"pump '{name}' speed")
        if pump.base_speed <= 0:
            raise NetworkValidationError(f"pump '{name}' speed must be positive")
        if pump.pump_type == "HEAD":
            curve_name = pump.pump_curve_name
            if not curve_name or curve_name not in network.curve_name_list:
                raise NetworkValidationError(f"pump '{name}' references a missing head curve")
            curve = network.get_curve(curve_name)
            if curve.curve_type != "HEAD" or not curve.points:
                raise NetworkValidationError(f"pump '{name}' requires a non-empty head curve")
            for index, (flow, head) in enumerate(curve.points):
                _require_finite(flow, f"pump '{name}' curve flow")
                _require_finite(head, f"pump '{name}' curve head")
                if flow < 0 or head < 0:
                    raise NetworkValidationError(
                        f"pump '{name}' curve flow and head cannot be negative"
                    )
                if index:
                    previous_flow, previous_head = curve.points[index - 1]
                    if flow <= previous_flow or head >= previous_head:
                        raise NetworkValidationError(
                            f"pump '{name}' head curve must have increasing flow "
                            "and decreasing head"
                        )
        elif pump.pump_type == "POWER":
            _require_finite(pump.power, f"pump '{name}' power")
            if pump.power <= 0:
                raise NetworkValidationError(f"pump '{name}' power must be positive")
        else:
            raise NetworkValidationError(f"pump '{name}' has unsupported type '{pump.pump_type}'")

    supported_valve_types = {"PRV", "PSV", "PBV", "FCV", "TCV"}
    for name in valves:
        valve = network.get_link(name)
        if valve.valve_type not in supported_valve_types:
            raise NetworkValidationError(
                f"valve '{name}' has unsupported type '{valve.valve_type}'"
            )
        _require_finite(valve.diameter, f"valve '{name}' diameter")
        if valve.diameter <= 0:
            raise NetworkValidationError(f"valve '{name}' diameter must be positive")
        _require_finite(valve.minor_loss, f"valve '{name}' minor loss")
        if valve.minor_loss < 0:
            raise NetworkValidationError(f"valve '{name}' minor loss cannot be negative")
        _require_finite(valve.initial_setting, f"valve '{name}' setting")
        if valve.valve_type in {"PRV", "PSV", "PBV", "FCV"} and valve.initial_setting <= 0:
            raise NetworkValidationError(
                f"valve '{name}' {valve.valve_type} setting must be positive"
            )
        if valve.valve_type == "TCV" and valve.initial_setting < 0:
            raise NetworkValidationError(f"valve '{name}' TCV setting cannot be negative")

    _validate_connectivity(network)
    return {
        "reservoirs": len(reservoirs),
        "tanks": len(tanks),
        "junctions": len(junctions),
        "pipes": len(pipes),
        "pumps": len(pumps),
        "valves": len(valves),
    }


def _validate_connectivity(network: WaterNetworkModel) -> None:
    node_ids = set(network.node_name_list)
    edges = []
    for link_id in network.link_name_list:
        link = network.get_link(link_id)
        edges.append((link.start_node_name, link.end_node_name))

    _validate_topology(node_ids, edges, network.reservoir_name_list[0])


def _validate_topology(
    node_ids: set[str],
    edges: list[tuple[str, str]],
    source_node_id: str,
) -> None:
    adjacency = {node_id: set() for node_id in node_ids}
    for start, end in edges:
        if start not in node_ids or end not in node_ids:
            raise NetworkValidationError("link references an unknown node")
        if start == end:
            raise NetworkValidationError("network contains a self-referencing link")
        adjacency[start].add(end)
        adjacency[end].add(start)

    visited = {source_node_id}
    pending = deque([source_node_id])
    while pending:
        current = pending.popleft()
        for neighbor in adjacency[current] - visited:
            visited.add(neighbor)
            pending.append(neighbor)
    disconnected = sorted(node_ids - visited)
    if disconnected:
        raise NetworkValidationError(
            "network contains nodes disconnected from reservoir "
            f"'{source_node_id}': {', '.join(disconnected)}"
        )


def _remove_coordinates_section(inp_path: Path) -> None:
    lines = inp_path.read_text(encoding="utf-8").splitlines(keepends=True)
    remaining: list[str] = []
    in_coordinates = False
    for line in lines:
        section_name = line.strip().upper()
        if section_name.startswith("[") and section_name.endswith("]"):
            in_coordinates = section_name == "[COORDINATES]"
        if not in_coordinates:
            remaining.append(line)
    inp_path.write_text("".join(remaining), encoding="utf-8")


def _require_finite(value: object, description: str) -> None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise NetworkValidationError(f"{description} must be a finite number")


def _validate_epanet_ids(label: str, identifiers: list[str]) -> None:
    for identifier in identifiers:
        if (
            not isinstance(identifier, str)
            or not identifier
            or len(identifier) > 31
            or any(character.isspace() for character in identifier)
        ):
            raise NetworkValidationError(
                f"{label} ID '{identifier}' must be non-empty, at most 31 characters, "
                "and contain no whitespace"
            )
