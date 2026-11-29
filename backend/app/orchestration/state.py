"""Typed shared state for the LangGraph assessment orchestration workflow."""

from __future__ import annotations

from typing import Any, Literal, TypedDict


class AgentWorkflowState(TypedDict, total=False):
    """Serializable workflow state shared across LangGraph nodes and checkpoints."""

    # Workflow inputs
    workflow_id: str
    run_id: str
    domain: str | None
    scenario_name: str | None
    scenario_domain: str | None
    asset_id: str | None
    event_ids: list[int] | None
    reading_ids: list[int] | None
    limit: int
    model_version: str

    # Stage 1: Evidence collection
    collected_evidence_ids: list[str]
    evidence_count: int

    # Stage 2: Integrated diagnosis
    diagnosis_id: str
    diagnosis_status: str
    confidence: float
    uncertainty_level: Literal["LOW", "MODERATE", "HIGH"]
    available_domains: list[str]
    missing_inputs: list[str]
    potential_cross_contamination_risk: bool
    affected_assets: list[str]
    disclaimer: str

    # Stage 3: Impact assessment
    impact_id: str
    priority_score: float
    severity: Literal["low", "medium", "high", "critical"]
    population_impact_status: str
    estimated_affected_population: int | None
    investigation_steps: list[str]
    requires_human_review: bool

    # Stage 4 & 5: Human-in-the-loop review
    status: Literal[
        "running",
        "pending_human_review",
        "insufficient_evidence",
        "approved",
        "rejected",
        "failed",
    ]
    review_status: Literal["pending_review", "approved", "rejected"]
    reviewed_by: str | None
    reviewer_notes: str | None
    reviewed_at: str | None
    recommended_actions: list[dict[str, Any]]
    errors: list[str]
