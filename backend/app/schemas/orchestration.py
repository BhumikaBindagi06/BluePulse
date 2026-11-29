"""Pydantic schemas for FastAPI LangGraph orchestration and human-review endpoints."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.ingestion import DomainType


class WorkflowRunRequest(BaseModel):
    """Request payload to start a new assessment workflow (server assigns workflow_id)."""

    model_config = ConfigDict(extra="forbid")

    domain: DomainType | None = None
    scenario_name: str | None = Field(default=None, min_length=1, max_length=100)
    scenario_domain: DomainType | None = None
    asset_id: str | None = Field(default=None, min_length=1, max_length=64)
    event_ids: list[int] | None = None
    reading_ids: list[int] | None = None
    limit: int = Field(default=100, ge=1, le=500)
    model_version: str = Field(default="1.0.0", min_length=1, max_length=64)


class WorkflowReviewRequest(BaseModel):
    """Operator approval or rejection decision for a paused workflow.

    Note: `reviewed_by` is caller-supplied and unverified in this prototype;
    authentication/RBAC is intentionally out of scope.
    """

    decision: Literal["approved", "rejected"]
    reviewed_by: str = Field(..., min_length=1, max_length=128)
    reviewer_notes: str = ""


class WorkflowStateResponse(BaseModel):
    """Sanitized workflow state summary exposed by orchestration endpoints."""

    workflow_id: str
    run_id: str | None = None
    status: str
    review_status: str
    next_nodes: list[str] = Field(default_factory=list)

    evidence_count: int = 0
    collected_evidence_ids: list[str] = Field(default_factory=list)

    diagnosis_id: str | None = None
    diagnosis_status: str | None = None
    confidence: float | None = None
    uncertainty_level: str | None = None
    available_domains: list[str] = Field(default_factory=list)
    missing_inputs: list[str] = Field(default_factory=list)
    potential_cross_contamination_risk: bool = False
    affected_assets: list[str] = Field(default_factory=list)
    disclaimer: str = ""

    impact_id: str | None = None
    priority_score: float | None = None
    severity: str | None = None
    population_impact_status: str | None = None
    estimated_affected_population: int | None = None
    investigation_steps: list[str] = Field(default_factory=list)
    requires_human_review: bool = True

    recommended_actions: list[dict[str, Any]] = Field(default_factory=list)
    reviewed_by: str | None = None
    reviewer_notes: str | None = None
    reviewed_at: str | None = None
