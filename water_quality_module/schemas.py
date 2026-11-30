"""Pydantic output contracts for Member 2 and its Member 4 adapter."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SensorProvenance(ContractModel):
    sensor_id: str
    location_id: str
    method: Literal["direct_epanet_result", "inverse_pipe_path_distance"]
    model_version: str
    scenario_id: str
    network_id: str
    config_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class MeasurementRecord(ContractModel):
    timestamp: datetime
    scenario_id: str
    network_type: Literal["quality"] = "quality"
    location_id: str
    measurement_type: Literal[
        "chlorine_residual", "water_age", "simulated_contaminant_tracer"
    ]
    value: float
    unit: Literal["mg/L", "hours"]
    source_type: Literal["simulation", "virtual"]
    quality_status: Literal["valid", "estimated", "missing", "suspect"]
    uncertainty: float | None = None
    uncertainty_note: str | None = None
    model_version: str
    sensor_provenance: SensorProvenance
    synthetic: bool
    disclaimer: str | None = None


class AlertRecord(ContractModel):
    alert_id: str
    scenario_id: str
    timestamp: datetime
    location_id: str
    network_type: Literal["quality"] = "quality"
    measurement_type: Literal["chlorine_residual", "simulated_contaminant_tracer"]
    observed_value: float
    unit: Literal["mg/L"]
    baseline_value: float | None = None
    threshold: float | None = None
    severity: Literal["info", "low", "medium", "high", "critical"]
    detection_method: Literal["threshold", "rolling_zscore"]
    summary: str
    evidence: dict[str, Any]
    sensor_provenance: SensorProvenance
    uncertainty: float | None = None
    status: Literal["generated", "detected", "assessed", "reviewed", "resolved", "closed"]
    model_version: str
    synthetic: bool
    disclaimer: str | None = None


class ScenarioManifest(ContractModel):
    scenario_id: str
    description: str
    parameters: dict[str, Any]
    seed: int
    model_version: str
    network_id: str
    source_type: Literal["simulation"]
    synthetic: bool
    start_time: datetime
    end_time: datetime
    disclaimer: str | None = None


class VirtualSensorValidation(ContractModel):
    location_id: str
    phase: Literal["warmup", "post_warmup"]
    method: Literal["leave_one_sensor_out_inverse_pipe_path_distance"]
    sample_count: int = Field(ge=1)
    mae_mg_l: float = Field(ge=0)
    rmse_mg_l: float = Field(ge=0)


class WaterAgeSummary(ContractModel):
    location_id: str
    mean_age_hours: float = Field(ge=0)
    maximum_age_hours: float = Field(ge=0)
    threshold_hours: float = Field(gt=0)
    exceeds_threshold: bool


class ScenarioOutput(ContractModel):
    manifest: ScenarioManifest
    measurements: list[MeasurementRecord]
    alerts: list[AlertRecord]
    water_age_summary: list[WaterAgeSummary]
    chlorine_age_association: dict[str, float | int | None]
    virtual_sensor_validation: list[VirtualSensorValidation]
    detector_evaluation: dict[str, float | int | bool | None]
    evaluation_note: str
