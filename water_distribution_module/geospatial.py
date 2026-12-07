"""CRS-aware GIS exports for the municipal water-distribution network."""

from __future__ import annotations

import csv
import json
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

import wntr
from pydantic import BaseModel, ConfigDict, Field, model_validator
from pyproj import CRS, Transformer
from pyproj.exceptions import CRSError, ProjError
from shapely import transform as transform_geometry
from shapely.geometry import LineString, MultiLineString, Point, mapping, shape

from water_distribution_module.simulation import (
    HydraulicMetric,
    SimulationResult,
)

Coordinate = tuple[float, float]
PRESSURE_METRES_TO_BAR = 0.0980665
DEFAULT_GEOSPATIAL_CONFIG_PATH = (
    Path(__file__).resolve().parent / "config" / "default_geospatial.json"
)
_MEMBER3_PIPE_PROPERTIES = (
    "pipe_id",
    "diameter_m",
    "material",
    "pressure_zone",
)


class GeospatialConfigurationError(ValueError):
    """Raised when geospatial settings contain an invalid CRS or coordinate."""


class GeospatialDataError(ValueError):
    """Raised when source network or hydraulic results cannot be exported safely."""


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class CoordinateSource(StrictModel):
    kind: Literal[
        "official_gis",
        "survey",
        "operator_provided",
        "synthetic_test_fixture",
        "unavailable",
        "schematic_epanet",
    ]
    description: str = Field(min_length=1)
    reference: str | None = None


class LineStringInput(StrictModel):
    type: Literal["LineString"]
    coordinates: list[Coordinate] = Field(min_length=2)


class MultiLineStringInput(StrictModel):
    type: Literal["MultiLineString"]
    coordinates: list[list[Coordinate]] = Field(min_length=1)

    @model_validator(mode="after")
    def line_parts_have_vertices(self) -> MultiLineStringInput:
        if any(len(part) < 2 for part in self.coordinates):
            raise ValueError("each MultiLineString part must contain at least two positions")
        return self


PipeGeometryInput = Annotated[
    LineStringInput | MultiLineStringInput,
    Field(discriminator="type"),
]


class PipeSpatialProperties(StrictModel):
    material: str | None = None
    pressure_zone: str | None = None

    @model_validator(mode="after")
    def optional_properties_are_not_blank(self) -> PipeSpatialProperties:
        for field_name in ("material", "pressure_zone"):
            value = getattr(self, field_name)
            if value is not None and not value.strip():
                raise ValueError(f"{field_name} must be a non-empty value or null")
        return self


class GeospatialConfig(StrictModel):
    network_id: str = Field(min_length=1, max_length=100)
    model_version: str = Field(min_length=1, max_length=64)
    coordinate_source: CoordinateSource
    source_crs: str | None = None
    target_metric_crs: str | None = None
    node_coordinates: dict[str, Coordinate] = Field(default_factory=dict)
    pipe_geometries: dict[str, PipeGeometryInput] = Field(default_factory=dict)
    pump_coordinates: dict[str, Coordinate] = Field(default_factory=dict)
    valve_coordinates: dict[str, Coordinate] = Field(default_factory=dict)
    pipe_properties: dict[str, PipeSpatialProperties] = Field(default_factory=dict)
    junction_pressure_zones: dict[str, str] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_crs_and_coordinate_provenance(self) -> GeospatialConfig:
        source_is_usable = self.coordinate_source.kind not in {
            "unavailable",
            "schematic_epanet",
        }
        coordinate_inputs = (
            self.node_coordinates,
            self.pipe_geometries,
            self.pump_coordinates,
            self.valve_coordinates,
        )
        if source_is_usable:
            if not self.source_crs:
                raise ValueError(
                    "a valid coordinate source requires an explicit source_crs"
                )
            source_crs = _parse_source_crs(self.source_crs)
            for x, y in _all_configured_positions(self):
                _validate_position(x, y, source_crs, self.source_crs)
        else:
            if self.source_crs is not None:
                raise ValueError(
                    "unavailable or schematic coordinates cannot declare a real-world CRS"
                )
            if any(coordinate_inputs):
                raise ValueError(
                    "unavailable or schematic coordinate sources cannot provide GIS geometry"
                )

        if self.target_metric_crs:
            if not source_is_usable:
                raise ValueError(
                    "a target metric CRS requires an explicit usable source CRS"
                )
            target_crs = _parse_target_metric_crs(self.target_metric_crs)
            try:
                transformer = Transformer.from_crs(
                    _parse_source_crs(self.source_crs),
                    target_crs,
                    always_xy=True,
                )
                for x, y in _all_configured_positions(self):
                    transformed = transformer.transform(x, y)
                    if not all(math.isfinite(value) for value in transformed):
                        raise ValueError(
                            f"coordinate transformation to {self.target_metric_crs} "
                            "produced a non-finite position"
                        )
            except ProjError as exc:
                raise ValueError(
                    f"coordinates cannot be transformed to {self.target_metric_crs}: {exc}"
                ) from exc

        if any(not value.strip() for value in self.junction_pressure_zones.values()):
            raise ValueError("junction pressure-zone IDs must not be blank")
        return self


@dataclass(frozen=True)
class GeospatialExportResult:
    outputs: dict[str, Path]
    metadata: dict[str, object]
    validation: dict[str, object]


def load_geospatial_config(path: str | Path | None = None) -> GeospatialConfig:
    """Load geospatial source configuration; the default explicitly has no GIS data."""
    config_path = Path(path) if path is not None else DEFAULT_GEOSPATIAL_CONFIG_PATH
    if not config_path.is_file():
        raise FileNotFoundError(f"Geospatial configuration not found: {config_path}")
    return GeospatialConfig.model_validate_json(
        config_path.read_text(encoding="utf-8")
    )


def validate_geospatial_config(
    network: wntr.network.WaterNetworkModel,
    config: GeospatialConfig,
) -> dict[str, object]:
    """Validate asset coverage and geometry without reading WNTR placeholder coordinates."""
    node_ids = set(network.node_name_list)
    pipe_ids = set(network.pipe_name_list)
    pump_ids = set(network.pump_name_list)
    valve_ids = set(network.valve_name_list)
    valid_source = config.coordinate_source.kind not in {
        "unavailable",
        "schematic_epanet",
    }

    missing_node_ids = sorted(node_ids - set(config.node_coordinates))
    missing_pipe_ids = sorted(pipe_ids - set(config.pipe_geometries))
    missing_pump_ids = sorted(pump_ids - set(config.pump_coordinates))
    missing_valve_ids = sorted(valve_ids - set(config.valve_coordinates))
    unknown_node_ids = sorted(set(config.node_coordinates) - node_ids)
    unknown_pipe_ids = sorted(set(config.pipe_geometries) - pipe_ids)
    unknown_pump_ids = sorted(set(config.pump_coordinates) - pump_ids)
    unknown_valve_ids = sorted(set(config.valve_coordinates) - valve_ids)
    unknown_property_ids = sorted(set(config.pipe_properties) - pipe_ids)
    unknown_pressure_zone_ids = sorted(
        set(config.junction_pressure_zones) - set(network.junction_name_list)
    )

    invalid_geometry_ids: list[str] = []
    for pipe_id, geometry_input in config.pipe_geometries.items():
        if pipe_id not in pipe_ids:
            continue
        geometry = shape(geometry_input.model_dump())
        if (
            geometry.is_empty
            or not geometry.is_valid
            or geometry.length <= 0
            or not isinstance(geometry, (LineString, MultiLineString))
        ):
            invalid_geometry_ids.append(pipe_id)

    missing_pipe_properties = [
        {
            "pipe_id": pipe_id,
            "missing": [
                property_name
                for property_name in ("material", "pressure_zone")
                if getattr(config.pipe_properties.get(pipe_id), property_name, None)
                is None
            ],
        }
        for pipe_id in sorted(pipe_ids)
        if any(
            getattr(config.pipe_properties.get(pipe_id), property_name, None) is None
            for property_name in ("material", "pressure_zone")
        )
    ]

    errors = []
    if unknown_node_ids:
        errors.append(f"Coordinates reference unknown nodes: {unknown_node_ids}")
    if unknown_pipe_ids:
        errors.append(f"Pipe geometries reference unknown pipes: {unknown_pipe_ids}")
    if unknown_pump_ids:
        errors.append(f"Pump coordinates reference unknown pumps: {unknown_pump_ids}")
    if unknown_valve_ids:
        errors.append(f"Valve coordinates reference unknown valves: {unknown_valve_ids}")
    if unknown_property_ids:
        errors.append(f"Pipe properties reference unknown pipes: {unknown_property_ids}")
    if unknown_pressure_zone_ids:
        errors.append(
            "Junction pressure-zone mapping references unknown junctions: "
            f"{unknown_pressure_zone_ids}"
        )
    if invalid_geometry_ids:
        errors.append(f"Invalid pipe geometries: {sorted(invalid_geometry_ids)}")

    coverage_complete = not any(
        (
            missing_node_ids,
            missing_pipe_ids,
            missing_pump_ids,
            missing_valve_ids,
            unknown_node_ids,
            unknown_pipe_ids,
            unknown_pump_ids,
            unknown_valve_ids,
            unknown_property_ids,
            unknown_pressure_zone_ids,
            invalid_geometry_ids,
        )
    )
    geometry_available = valid_source and coverage_complete
    if not valid_source:
        status = "unavailable"
        reasons = [
            "No authoritative GIS coordinates are configured."
            if config.coordinate_source.kind == "unavailable"
            else "Schematic EPANET coordinates are not accepted as GIS coordinates."
        ]
    elif geometry_available:
        status = "available"
        reasons = []
    else:
        status = "incomplete"
        reasons = list(errors)
        for label, identifiers in (
            ("node coordinates", missing_node_ids),
            ("pipe geometries", missing_pipe_ids),
            ("pump coordinates", missing_pump_ids),
            ("valve coordinates", missing_valve_ids),
        ):
            if identifiers:
                reasons.append(f"Missing {label}: {identifiers}")

    return {
        "schema_version": "1.0",
        "network_id": config.network_id,
        "model_version": config.model_version,
        "status": status,
        "geometry_export_available": geometry_available,
        "member3_pipe_contract_ready": (
            geometry_available and not missing_pipe_properties
        ),
        "source_crs": config.source_crs,
        "target_metric_crs": config.target_metric_crs,
        "coordinate_source": config.coordinate_source.model_dump(mode="json"),
        "asset_coverage": {
            "missing_node_coordinates": missing_node_ids,
            "missing_pipe_geometries": missing_pipe_ids,
            "missing_pump_coordinates": missing_pump_ids,
            "missing_valve_coordinates": missing_valve_ids,
            "unknown_node_ids": unknown_node_ids,
            "unknown_pipe_ids": unknown_pipe_ids,
            "unknown_pump_ids": unknown_pump_ids,
            "unknown_valve_ids": unknown_valve_ids,
            "unknown_pipe_property_ids": unknown_property_ids,
            "unknown_junction_pressure_zone_ids": unknown_pressure_zone_ids,
            "invalid_pipe_geometries": sorted(invalid_geometry_ids),
        },
        "missing_member3_pipe_properties": missing_pipe_properties,
        "errors": errors,
        "reasons": reasons,
        "notes": [
            (
                "WNTR node coordinates are ignored; only coordinates in this "
                "explicitly sourced configuration are considered."
            ),
            (
                "Pipe routes must be supplied explicitly; lines are never inferred "
                "by connecting node coordinates."
            ),
        ],
    }


def export_geospatial_data(
    network: wntr.network.WaterNetworkModel,
    simulation: SimulationResult,
    config: GeospatialConfig,
    output_directory: str | Path,
) -> GeospatialExportResult:
    """Export GIS layers and junction pressure values without inventing spatial data."""
    if simulation.metadata.network_id != config.network_id:
        raise GeospatialDataError(
            "geospatial network_id does not match hydraulic simulation"
        )
    if simulation.metadata.model_version != config.model_version:
        raise GeospatialDataError(
            "geospatial model_version does not match hydraulic simulation"
        )
    _validate_simulation_timebase(simulation)

    output_dir = Path(output_directory)
    output_paths = {
        "water_network": output_dir / "water_network.geojson",
        "junctions": output_dir / "junctions.geojson",
        "network_assets": output_dir / "network_assets.geojson",
        "hydraulic_pressure": output_dir / "hydraulic_pressure_spatial.csv",
        "metadata": output_dir / "geospatial_metadata.json",
        "validation": output_dir / "geospatial_validation.json",
    }
    for path in output_paths.values():
        if path.exists():
            raise FileExistsError(f"Refusing to overwrite geospatial output: {path}")
    output_dir.mkdir(parents=True, exist_ok=True)

    validation = validate_geospatial_config(network, config)
    geometry_available = bool(validation["geometry_export_available"])
    source_crs = (
        _parse_source_crs(config.source_crs)
        if config.source_crs is not None
        else None
    )
    output_crs = (
        _parse_target_metric_crs(config.target_metric_crs)
        if config.target_metric_crs
        else source_crs
    )
    transformer = (
        Transformer.from_crs(source_crs, output_crs, always_xy=True)
        if source_crs is not None and output_crs is not None
        else None
    )

    if geometry_available:
        collections = _build_geojson_collections(
            network,
            config,
            transformer,
            output_crs.to_string(),
            validation,
        )
        feature_counts = {
            name: len(collection["features"])
            for name, collection in collections.items()
        }
    else:
        feature_counts = {
            "water_network": 0,
            "junctions": 0,
            "network_assets": 0,
        }
        collections = {
            "water_network": _empty_feature_collection(validation),
            "junctions": _empty_feature_collection(validation),
            "network_assets": _empty_feature_collection(validation),
        }

    pressure_rows = _pressure_rows(network, simulation, config, transformer)
    export_timestamp = datetime.now(UTC).isoformat()
    metadata: dict[str, object] = {
        "schema_version": "1.0",
        "network_id": config.network_id,
        "model_version": config.model_version,
        "scenario_id": simulation.metadata.scenario_id,
        "simulation_id": simulation.metadata.simulation_id,
        "simulation_start": simulation.metadata.simulation_start.isoformat(),
        "simulation_end": simulation.metadata.simulation_end.isoformat(),
        "export_timestamp": export_timestamp,
        "coordinate_source": config.coordinate_source.model_dump(mode="json"),
        "source_crs": source_crs.to_string() if source_crs else None,
        "output_crs": output_crs.to_string() if output_crs else None,
        "geometry_export_status": validation["status"],
        "member3_pipe_contract_ready": validation["member3_pipe_contract_ready"],
        "feature_counts": feature_counts,
        "hydraulic_pressure": {
            "source_metric": "junction pressure head from hydraulic simulation",
            "source_unit": "m",
            "converted_metric": "pressure",
            "converted_unit": "bar",
            "conversion_factor_bar_per_m": PRESSURE_METRES_TO_BAR,
            "mapping_rule": (
                "Pressure remains keyed to its junction ID. A pressure zone is "
                "included only from the explicit junction_pressure_zones mapping. "
                "No junction pressure is propagated or assigned to a pipe."
            ),
            "missing_values": "Preserved as null/empty CSV fields; never replaced with zero.",
            "record_count": len(pressure_rows),
        },
    }
    _write_json(output_paths["water_network"], collections["water_network"])
    _write_json(output_paths["junctions"], collections["junctions"])
    _write_json(output_paths["network_assets"], collections["network_assets"])
    _write_pressure_csv(output_paths["hydraulic_pressure"], pressure_rows)
    _write_json(output_paths["metadata"], metadata)
    _write_json(output_paths["validation"], validation)

    return GeospatialExportResult(
        outputs=output_paths,
        metadata=metadata,
        validation=validation,
    )


def _build_geojson_collections(
    network: wntr.network.WaterNetworkModel,
    config: GeospatialConfig,
    transformer: Transformer | None,
    output_crs: str,
    validation: dict[str, object],
) -> dict[str, dict[str, object]]:
    common_metadata = {
        "network_id": config.network_id,
        "model_version": config.model_version,
        "coordinate_source": config.coordinate_source.model_dump(mode="json"),
    }
    junction_features = []
    all_asset_features = []
    for asset_type, identifiers in (
        ("junction", network.junction_name_list),
        ("reservoir", network.reservoir_name_list),
        ("tank", network.tank_name_list),
    ):
        for asset_id in identifiers:
            point = _transform_point(
                config.node_coordinates[asset_id],
                transformer,
            )
            properties: dict[str, object] = {
                "asset_type": asset_type,
                "asset_id": asset_id,
                **common_metadata,
            }
            if asset_type == "junction":
                properties["junction_id"] = asset_id
                properties["pressure_zone"] = config.junction_pressure_zones.get(
                    asset_id
                )
                junction_features.append(
                    _feature(asset_id, mapping(point), properties)
                )
            all_asset_features.append(
                _feature(asset_id, mapping(point), properties)
            )

    water_pipe_features = []
    for pipe_id in network.pipe_name_list:
        pipe = network.get_link(pipe_id)
        geometry_input = config.pipe_geometries[pipe_id]
        geometry = shape(geometry_input.model_dump())
        if transformer is not None:
            geometry = transform_geometry(
                geometry,
                transformer.transform,
                interleaved=False,
            )
        properties_config = config.pipe_properties.get(pipe_id)
        material = properties_config.material if properties_config else None
        pressure_zone = (
            properties_config.pressure_zone if properties_config else None
        )
        properties: dict[str, object] = {
            "asset_type": "pipe",
            "asset_id": pipe_id,
            "pipe_id": pipe_id,
            "diameter_m": float(pipe.diameter),
            "material": material,
            "pressure_zone": pressure_zone,
            **common_metadata,
        }
        feature = _feature(pipe_id, mapping(geometry), properties)
        water_pipe_features.append(feature)
        all_asset_features.append(feature)

    for asset_type, identifiers, coordinates in (
        ("pump", network.pump_name_list, config.pump_coordinates),
        ("valve", network.valve_name_list, config.valve_coordinates),
    ):
        for asset_id in identifiers:
            point = _transform_point(coordinates[asset_id], transformer)
            all_asset_features.append(
                _feature(
                    asset_id,
                    mapping(point),
                    {
                        "asset_type": asset_type,
                        "asset_id": asset_id,
                        **common_metadata,
                    },
                )
            )

    return {
        "water_network": _feature_collection(
            water_pipe_features,
            output_crs,
            common_metadata,
            validation,
        ),
        "junctions": _feature_collection(
            junction_features,
            output_crs,
            common_metadata,
            validation,
        ),
        "network_assets": _feature_collection(
            all_asset_features,
            output_crs,
            common_metadata,
            validation,
        ),
    }


def _feature_collection(
    features: list[dict[str, object]],
    crs: str,
    common_metadata: dict[str, object],
    validation: dict[str, object],
) -> dict[str, object]:
    return {
        "type": "FeatureCollection",
        "crs": {"type": "name", "properties": {"name": crs}},
        "bluepulse_metadata": {
            **common_metadata,
            "status": validation["status"],
            "member3_pipe_contract_ready": validation[
                "member3_pipe_contract_ready"
            ],
        },
        "features": features,
    }


def _empty_feature_collection(
    validation: dict[str, object],
) -> dict[str, object]:
    return {
        "type": "FeatureCollection",
        "bluepulse_metadata": {
            "status": validation["status"],
            "geometry_export_available": False,
            "reasons": validation["reasons"],
            "crs": None,
        },
        "features": [],
    }


def _feature(
    asset_id: str,
    geometry: dict[str, object],
    properties: dict[str, object],
) -> dict[str, object]:
    return {
        "type": "Feature",
        "id": asset_id,
        "geometry": geometry,
        "properties": properties,
    }


def _pressure_rows(
    network: wntr.network.WaterNetworkModel,
    simulation: SimulationResult,
    config: GeospatialConfig,
    transformer: Transformer | None,
) -> list[dict[str, object]]:
    records: dict[tuple[int, str], object] = {}
    for record in simulation.records:
        if record.asset_type != "junction":
            continue
        expected_timestamp = simulation.metadata.simulation_start + timedelta(
            seconds=record.elapsed_seconds
        )
        if record.timestamp != expected_timestamp:
            raise GeospatialDataError(
                f"pressure source timestamp does not match junction "
                f"'{record.asset_id}' elapsed time"
            )
        key = (record.elapsed_seconds, record.asset_id)
        if key in records:
            raise GeospatialDataError(
                f"duplicate pressure source record for junction '{record.asset_id}' "
                f"at {record.elapsed_seconds} seconds"
            )
        records[key] = record

    report_step = simulation.metadata.reporting_timestep_seconds
    rows: list[dict[str, object]] = []
    for elapsed in range(
        0,
        simulation.metadata.duration_seconds + 1,
        report_step,
    ):
        timestamp = simulation.metadata.simulation_start + timedelta(
            seconds=elapsed
        )
        for junction_id in network.junction_name_list:
            record = records.get((elapsed, junction_id))
            pressure_metric = (
                record.metrics.get("pressure")
                if record is not None
                else None
            )
            pressure_head: float | None = None
            pressure_bar: float | None = None
            if pressure_metric is None:
                pressure_status = (
                    "missing_record" if record is None else "missing_metric"
                )
            else:
                if not isinstance(pressure_metric, HydraulicMetric):
                    raise GeospatialDataError(
                        f"invalid pressure metric for junction '{junction_id}'"
                    )
                if pressure_metric.unit != "m":
                    raise GeospatialDataError(
                        f"junction '{junction_id}' pressure has unit "
                        f"'{pressure_metric.unit}', expected 'm'"
                    )
                value = pressure_metric.value
                if value is None:
                    pressure_status = "missing_value"
                elif isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise GeospatialDataError(
                        f"junction '{junction_id}' pressure is not numeric"
                    )
                elif not math.isfinite(float(value)):
                    raise GeospatialDataError(
                        f"junction '{junction_id}' pressure is not finite"
                    )
                else:
                    pressure_head = float(value)
                    pressure_bar = pressure_head * PRESSURE_METRES_TO_BAR
                    pressure_status = "valid"

            coordinate = config.node_coordinates.get(junction_id)
            transformed_coordinate = (
                _transform_xy(coordinate, transformer)
                if coordinate is not None and config.source_crs is not None
                else None
            )
            rows.append(
                {
                    "network_id": simulation.metadata.network_id,
                    "scenario_id": simulation.metadata.scenario_id,
                    "model_version": simulation.metadata.model_version,
                    "timestamp": timestamp.isoformat(),
                    "elapsed_seconds": elapsed,
                    "junction_id": junction_id,
                    "pressure_head_m": pressure_head,
                    "pressure_bar": pressure_bar,
                    "pressure_status": pressure_status,
                    "pressure_zone": config.junction_pressure_zones.get(junction_id),
                    "x": transformed_coordinate[0] if transformed_coordinate else None,
                    "y": transformed_coordinate[1] if transformed_coordinate else None,
                    "coordinate_crs": (
                        config.target_metric_crs or config.source_crs
                        if transformed_coordinate
                        else None
                    ),
                    "coordinate_status": (
                        "provided" if transformed_coordinate else "unavailable"
                    ),
                }
            )
    return rows


def _write_pressure_csv(path: Path, rows: list[dict[str, object]]) -> None:
    columns = [
        "network_id",
        "scenario_id",
        "model_version",
        "timestamp",
        "elapsed_seconds",
        "junction_id",
        "pressure_head_m",
        "pressure_bar",
        "pressure_status",
        "pressure_zone",
        "x",
        "y",
        "coordinate_crs",
        "coordinate_status",
    ]
    with path.open("x", encoding="utf-8", newline="") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)


def _write_json(path: Path, value: dict[str, object]) -> None:
    with path.open("x", encoding="utf-8") as output_file:
        json.dump(value, output_file, indent=2, allow_nan=False)
        output_file.write("\n")


def _transform_point(
    coordinate: Coordinate,
    transformer: Transformer | None,
) -> Point:
    return Point(*_transform_xy(coordinate, transformer))


def _transform_xy(
    coordinate: Coordinate,
    transformer: Transformer | None,
) -> Coordinate:
    if transformer is None:
        return coordinate
    x, y = transformer.transform(coordinate[0], coordinate[1])
    if not math.isfinite(x) or not math.isfinite(y):
        raise GeospatialDataError("coordinate transformation produced a non-finite value")
    return (float(x), float(y))


def _parse_source_crs(value: str) -> CRS:
    try:
        crs = CRS.from_user_input(value)
    except CRSError as exc:
        raise ValueError(f"invalid source CRS '{value}': {exc}") from exc
    if crs.is_geographic:
        return crs
    if not _is_projected_in_metres(crs):
        raise ValueError(
            f"source CRS '{crs.to_string()}' must be geographic or projected in metres"
        )
    return crs


def _parse_target_metric_crs(value: str) -> CRS:
    try:
        crs = CRS.from_user_input(value)
    except CRSError as exc:
        raise ValueError(f"invalid target CRS '{value}': {exc}") from exc
    if not _is_projected_in_metres(crs):
        raise ValueError(
            f"target CRS '{crs.to_string()}' must be projected and use metres"
        )
    return crs


def _is_projected_in_metres(crs: CRS) -> bool:
    return crs.is_projected and bool(crs.axis_info) and all(
        axis.unit_name.lower() in {"metre", "meter", "metres", "meters"}
        and math.isclose(axis.unit_conversion_factor, 1.0, rel_tol=0.0, abs_tol=1e-12)
        for axis in crs.axis_info
    )


def _validate_position(x: float, y: float, crs: CRS, crs_label: str) -> None:
    if not math.isfinite(x) or not math.isfinite(y):
        raise ValueError(f"coordinates in {crs_label} must be finite")
    if crs.is_geographic and not (-180 <= x <= 180 and -90 <= y <= 90):
        raise ValueError(
            f"geographic coordinate ({x}, {y}) is outside longitude/latitude bounds"
        )


def _all_configured_positions(
    config: GeospatialConfig,
) -> list[Coordinate]:
    positions = [
        *config.node_coordinates.values(),
        *config.pump_coordinates.values(),
        *config.valve_coordinates.values(),
    ]
    for geometry in config.pipe_geometries.values():
        if isinstance(geometry, LineStringInput):
            positions.extend(geometry.coordinates)
        else:
            for part in geometry.coordinates:
                positions.extend(part)
    return positions


def _validate_simulation_timebase(simulation: SimulationResult) -> None:
    metadata = simulation.metadata
    if (
        metadata.duration_seconds <= 0
        or metadata.reporting_timestep_seconds <= 0
        or metadata.duration_seconds % metadata.reporting_timestep_seconds
    ):
        raise GeospatialDataError(
            "hydraulic simulation duration must align with a positive reporting timestep"
        )
    if metadata.simulation_start.tzinfo is None or metadata.simulation_end.tzinfo is None:
        raise GeospatialDataError("hydraulic simulation timestamps must include a timezone")
    expected_end = metadata.simulation_start + timedelta(
        seconds=metadata.duration_seconds
    )
    if metadata.simulation_end != expected_end:
        raise GeospatialDataError(
            "hydraulic simulation end time does not match start time and duration"
        )
