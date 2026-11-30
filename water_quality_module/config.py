"""Validated configuration loading for the water-quality module."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MODULE_DIR = Path(__file__).resolve().parent
DEFAULT_CONFIG_PATH = MODULE_DIR / "config" / "default.json"


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReactionCoefficient(StrictModel):
    value: float = Field(ge=0)
    unit: Literal["1/day"]
    source: str = Field(min_length=1)
    limitations: str = Field(min_length=1)


class PipeReactionOverride(StrictModel):
    bulk_decay: ReactionCoefficient | None = None
    wall_decay: ReactionCoefficient | None = None


class NetworkConfig(StrictModel):
    network_id: str = Field(min_length=1)
    example_model: str = Field(min_length=1)
    inp_path: str | None = None
    source_type: Literal["simulation"]
    sensor_nodes: list[str] = Field(min_length=1)
    virtual_nodes: list[str] = Field(min_length=1)
    age_only_nodes: list[str] = Field(default_factory=list)
    location_roles: dict[str, list[str]]
    dma_note: str = Field(min_length=1)

    @model_validator(mode="after")
    def nodes_are_disjoint(self) -> NetworkConfig:
        if set(self.sensor_nodes) & set(self.virtual_nodes):
            raise ValueError("sensor_nodes and virtual_nodes must be disjoint")
        if set(self.age_only_nodes) & (set(self.sensor_nodes) | set(self.virtual_nodes)):
            raise ValueError("age_only_nodes must not duplicate chlorine sensor locations")
        return self


class TimeConfig(StrictModel):
    duration_hours: int = Field(gt=0)
    warmup_hours: int = Field(ge=0)
    quality_timestep_seconds: int = Field(gt=0)
    hydraulic_timestep_seconds: int = Field(gt=0)
    report_timestep_seconds: int = Field(gt=0)
    pattern_timestep_seconds: int = Field(gt=0)
    start_datetime: datetime

    @field_validator("start_datetime")
    @classmethod
    def start_time_must_be_aware(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("start_datetime must include a UTC offset")
        return value

    @model_validator(mode="after")
    def warmup_fits_duration(self) -> TimeConfig:
        if self.warmup_hours >= self.duration_hours:
            raise ValueError("warmup_hours must be less than duration_hours")
        return self


class ChlorineConfig(StrictModel):
    source_node: str = Field(min_length=1)
    source_type: Literal["CONCEN", "MASS", "FLOWPACED", "SETPOINT"]
    dose_mg_l: float = Field(ge=0)
    bulk_order: float = Field(ge=0)
    bulk_decay: ReactionCoefficient
    wall_order: Literal[0, 1]
    wall_decay: ReactionCoefficient
    roughness_correlation: float | None = None
    pipe_overrides: dict[str, PipeReactionOverride] = Field(default_factory=dict)
    tank_bulk_decay_overrides: dict[str, ReactionCoefficient] = Field(default_factory=dict)
    tank_mixing_note: str = Field(min_length=1)


class LimitsConfig(StrictModel):
    chlorine_min_mg_l: float = Field(ge=0)
    chlorine_min_source: str = Field(min_length=1)
    chlorine_max_mg_l: float = Field(gt=0)
    chlorine_max_source: str = Field(min_length=1)
    jurisdiction: str = Field(min_length=1)

    @model_validator(mode="after")
    def minimum_is_below_maximum(self) -> LimitsConfig:
        if self.chlorine_min_mg_l >= self.chlorine_max_mg_l:
            raise ValueError("chlorine minimum must be below maximum")
        return self


class WaterAgeConfig(StrictModel):
    threshold_hours: float = Field(gt=0)
    threshold_source: str = Field(min_length=1)


class DetectorConfig(StrictModel):
    rolling_window_samples: int = Field(ge=2)
    zscore_threshold: float = Field(gt=0)
    near_zero_variance_epsilon: float = Field(gt=0)


class ScenarioConfig(StrictModel):
    scenario_id: str = Field(pattern=r"^wq-[a-z0-9-]+$")
    description: str = Field(min_length=1)
    seed: int
    is_baseline: bool
    synthetic: bool
    demand_multiplier: float = Field(gt=0)
    dose_failure_window_hours: tuple[int, int] | None = None
    contaminant_node: str | None = None
    contaminant_event_hours: tuple[int, int] | None = None
    contaminant_concentration_mg_l: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def event_windows_are_valid(self) -> ScenarioConfig:
        for label, window in (
            ("dose_failure_window_hours", self.dose_failure_window_hours),
            ("contaminant_event_hours", self.contaminant_event_hours),
        ):
            if window is not None and not 0 <= window[0] < window[1]:
                raise ValueError(f"{label} must be an increasing, non-negative interval")
        contaminant_values = (
            self.contaminant_node,
            self.contaminant_event_hours,
            self.contaminant_concentration_mg_l,
        )
        if any(value is not None for value in contaminant_values) and not all(
            value is not None for value in contaminant_values
        ):
            raise ValueError("contaminant node, window, and concentration must be set together")
        return self


class ModuleConfig(StrictModel):
    model_version: str = Field(min_length=1)
    network: NetworkConfig
    time: TimeConfig
    chlorine: ChlorineConfig
    limits: LimitsConfig
    water_age: WaterAgeConfig
    detector: DetectorConfig
    scenarios: list[ScenarioConfig] = Field(min_length=1)

    @model_validator(mode="after")
    def scenario_ids_are_unique(self) -> ModuleConfig:
        identifiers = [scenario.scenario_id for scenario in self.scenarios]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("scenario_id values must be unique")
        return self


def load_config(path: str | Path | None = None) -> ModuleConfig:
    config_path = Path(path) if path is not None else DEFAULT_CONFIG_PATH
    if not config_path.is_file():
        raise FileNotFoundError(f"Water-quality config not found: {config_path}")
    try:
        return ModuleConfig.model_validate_json(config_path.read_text(encoding="utf-8"))
    except ValueError as exc:
        raise ValueError(f"Invalid water-quality config {config_path}: {exc}") from exc


def config_hash(config: ModuleConfig) -> str:
    canonical = json.dumps(config.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def find_scenario(config: ModuleConfig, scenario_id: str) -> ScenarioConfig:
    for scenario in config.scenarios:
        if scenario.scenario_id == scenario_id:
            return scenario
    available = ", ".join(item.scenario_id for item in config.scenarios)
    raise ValueError(f"Unknown scenario '{scenario_id}'. Available: {available}")
