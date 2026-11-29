"""Pydantic schemas for Evidence Collection, Diagnosis, and Impact Assessment APIs."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.ingestion import DomainType


class EvidenceCollectRequest(BaseModel):
    """Request to collect persisted readings/events into EvidenceRecords."""

    domain: DomainType | None = None
    scenario_name: str | None = Field(default=None, min_length=1, max_length=100)
    asset_id: str | None = Field(default=None, min_length=1, max_length=64)
    event_ids: list[int] | None = None
    reading_ids: list[int] | None = None
    limit: int = Field(default=100, ge=1, le=500)


class EvidenceRecordResponse(BaseModel):
    """Persisted evidence record representation."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    external_id: str
    scenario_id: int | None
    domain: str
    source: str
    summary: str
    observed_at: datetime | None
    source_module: str
    source_id: str | None
    quality_status: str
    model_version: str | None
    metadata_json: dict[str, Any]
    created_at: datetime


class EvidenceCollectResponse(BaseModel):
    """Result of database-backed evidence collection."""

    count: int
    items: list[EvidenceRecordResponse]


class DiagnoseRequest(BaseModel):
    """Request to run integrated diagnosis over persisted evidence."""

    diagnosis_id: str = Field(..., min_length=1, max_length=128)
    evidence_ids: list[str] = Field(default_factory=list)
    scenario_name: str | None = Field(default=None, min_length=1, max_length=100)
    scenario_domain: DomainType | None = None
    model_version: str = Field(default="1.0.0", min_length=1, max_length=64)


class DiagnosisResponse(BaseModel):
    """Persisted integrated diagnosis representation."""

    id: int
    diagnosis_id: str
    scenario_id: int | None
    summary: str
    confidence: float
    status: str
    model_version: str | None
    evidence_ids: list[str]
    details: dict[str, Any]
    created_at: datetime


class ImpactAssessRequest(BaseModel):
    """Request to compute impact score and prioritisation for a diagnosis."""

    impact_id: str = Field(..., min_length=1, max_length=128)
    diagnosis_id: str = Field(..., min_length=1, max_length=128)
    affected_components: list[str] | None = None
    model_version: str = Field(default="1.0.0", min_length=1, max_length=64)


class ImpactResponse(BaseModel):
    """Persisted impact assessment representation."""

    id: int
    impact_id: str
    diagnosis_id: str
    severity: Literal["low", "medium", "high", "critical"]
    affected_components: list[str]
    summary: str
    model_version: str | None
    details: dict[str, Any]
    created_at: datetime


class ImpactListResponse(BaseModel):
    """Paginated, prioritised list of impact assessments."""

    total: int
    limit: int
    offset: int
    items: list[ImpactResponse]
