"""Pydantic schemas for the Data Ingestion API."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.db.models.base import ensure_utc

DomainType = Literal["sewer", "water_distribution", "water_quality", "integrated"]
QualityStatusType = Literal["valid", "estimated", "missing", "suspect"]
EventStatusType = Literal["open", "acknowledged", "resolved"]


class ScenarioUpsertRequest(BaseModel):
    """Request payload to create or update a scenario keyed by (domain, name)."""

    domain: DomainType
    name: str = Field(..., min_length=1, max_length=100)
    title: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    is_baseline: bool = False
    source_module: str = Field(default="integration", min_length=1, max_length=64)
    model_version: str | None = Field(default=None, max_length=64)
    metadata_json: dict[str, Any] = Field(default_factory=dict)


class ScenarioResponse(BaseModel):
    """Persisted scenario representation."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    domain: str
    name: str
    title: str
    description: str
    is_baseline: bool
    source_module: str
    model_version: str | None
    metadata_json: dict[str, Any]
    created_at: datetime


class ReadingIngestRequest(BaseModel):
    """Request payload to idempotently ingest a monitoring reading."""

    domain: DomainType
    asset_id: str = Field(..., min_length=1, max_length=64)
    recorded_at: datetime
    source_module: str = Field(..., min_length=1, max_length=64)
    metrics: dict[str, Any] = Field(..., min_length=1)
    scenario_name: str | None = Field(default=None, min_length=1, max_length=100)
    scenario_domain: DomainType | None = None
    asset_type: str | None = Field(default=None, max_length=32)
    resolution: str = Field(default="step", min_length=1, max_length=32)
    source_id: str | None = Field(default=None, max_length=128)
    unit: str | None = Field(default=None, max_length=32)
    quality_status: QualityStatusType = "valid"
    model_version: str | None = Field(default=None, max_length=64)
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("recorded_at")
    @classmethod
    def _normalize_recorded_at(cls, value: datetime) -> datetime:
        normalized = ensure_utc(value)
        assert normalized is not None
        return normalized


class ReadingResponse(BaseModel):
    """Persisted monitoring reading representation."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    idempotency_key: str
    scenario_id: int | None
    domain: str
    asset_id: str
    asset_type: str | None
    resolution: str
    recorded_at: datetime
    source_module: str
    source_id: str | None
    unit: str | None
    quality_status: str
    model_version: str | None
    metrics: dict[str, Any]
    created_at: datetime


class ReadingListResponse(BaseModel):
    """Paginated list of monitoring readings."""

    total: int
    limit: int
    offset: int
    items: list[ReadingResponse]


class EventIngestRequest(BaseModel):
    """Request payload to idempotently ingest a detected event."""

    domain: DomainType
    event_type: str = Field(..., min_length=1, max_length=32)
    asset_id: str = Field(..., min_length=1, max_length=64)
    severity: str = Field(..., min_length=1, max_length=32)
    summary: str = Field(..., min_length=1)
    detected_at: datetime
    source_module: str = Field(..., min_length=1, max_length=64)
    scenario_name: str | None = Field(default=None, min_length=1, max_length=100)
    scenario_domain: DomainType | None = None
    reading_ids: list[int] = Field(default_factory=list)
    evidence_ids: list[str] = Field(default_factory=list)
    status: EventStatusType = "open"
    metric_name: str | None = Field(default=None, max_length=64)
    observed_value: float | None = None
    baseline_value: float | None = None
    threshold: float | None = None
    disclaimer: str | None = None
    source_id: str | None = Field(default=None, max_length=128)
    model_version: str | None = Field(default=None, max_length=64)
    details: dict[str, Any] = Field(default_factory=dict)
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("detected_at")
    @classmethod
    def _normalize_detected_at(cls, value: datetime) -> datetime:
        normalized = ensure_utc(value)
        assert normalized is not None
        return normalized


class EventResponse(BaseModel):
    """Persisted detected event representation."""

    id: int
    idempotency_key: str
    scenario_id: int | None
    domain: str
    event_type: str
    asset_id: str
    severity: str
    status: str
    metric_name: str | None
    observed_value: float | None
    baseline_value: float | None
    threshold: float | None
    summary: str
    disclaimer: str | None
    detected_at: datetime
    source_module: str
    source_id: str | None
    model_version: str | None
    details: dict[str, Any]
    reading_ids: list[int]
    evidence_ids: list[str]
    created_at: datetime


class EventListResponse(BaseModel):
    """Paginated list of detected events."""

    total: int
    limit: int
    offset: int
    items: list[EventResponse]
