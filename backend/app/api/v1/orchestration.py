"""FastAPI endpoints for LangGraph workflow orchestration and human-in-the-loop review."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from langgraph.checkpoint.base import BaseCheckpointSaver
from sqlalchemy.orm import Session, sessionmaker

from app.orchestration import (
    AgentWorkflowState,
    AmbiguousScenarioError,
    WorkflowReviewError,
    build_workflow_graph,
    run_assessment_workflow,
    submit_human_review,
)
from app.schemas.orchestration import (
    WorkflowReviewRequest,
    WorkflowRunRequest,
    WorkflowStateResponse,
)

router = APIRouter(prefix="/orchestration", tags=["orchestration"])


def get_checkpointer(request: Request) -> BaseCheckpointSaver[Any]:
    """Return the application-managed checkpointer from FastAPI app state."""
    checkpointer = getattr(request.app.state, "checkpointer", None)
    if checkpointer is None:
        raise HTTPException(
            status_code=503,
            detail="Orchestration checkpointer is not initialized.",
        )
    return checkpointer


def get_workflow_session_factory(request: Request) -> sessionmaker[Session] | None:
    """Return an optional session_factory override from FastAPI app state."""
    return getattr(request.app.state, "session_factory", None)


def _to_workflow_response(
    values: AgentWorkflowState | dict[str, Any],
    *,
    next_nodes: list[str] | None = None,
) -> WorkflowStateResponse:
    return WorkflowStateResponse(
        workflow_id=str(values.get("workflow_id", "")),
        run_id=values.get("run_id"),
        status=str(values.get("status", "unknown")),
        review_status=str(values.get("review_status", "pending_review")),
        next_nodes=list(next_nodes or []),
        evidence_count=int(values.get("evidence_count", 0)),
        collected_evidence_ids=list(values.get("collected_evidence_ids", [])),
        diagnosis_id=values.get("diagnosis_id"),
        diagnosis_status=values.get("diagnosis_status"),
        confidence=values.get("confidence"),
        uncertainty_level=values.get("uncertainty_level"),
        available_domains=list(values.get("available_domains", [])),
        missing_inputs=list(values.get("missing_inputs", [])),
        potential_cross_contamination_risk=bool(
            values.get("potential_cross_contamination_risk", False)
        ),
        affected_assets=list(values.get("affected_assets", [])),
        disclaimer=str(values.get("disclaimer", "")),
        impact_id=values.get("impact_id"),
        priority_score=values.get("priority_score"),
        severity=values.get("severity"),
        population_impact_status=values.get("population_impact_status"),
        estimated_affected_population=values.get("estimated_affected_population"),
        investigation_steps=list(values.get("investigation_steps", [])),
        requires_human_review=bool(values.get("requires_human_review", True)),
        recommended_actions=list(values.get("recommended_actions", [])),
        reviewed_by=values.get("reviewed_by"),
        reviewer_notes=values.get("reviewer_notes"),
        reviewed_at=values.get("reviewed_at"),
    )


@router.post("/workflows/run", response_model=WorkflowStateResponse)
def start_workflow(
    payload: WorkflowRunRequest,
    checkpointer: BaseCheckpointSaver[Any] = Depends(get_checkpointer),
    session_factory: sessionmaker[Session] | None = Depends(get_workflow_session_factory),
) -> WorkflowStateResponse:
    """Start a new LangGraph assessment workflow and pause before human review."""
    workflow_id = f"wf-{uuid4().hex[:12]}"
    initial_state: AgentWorkflowState = {
        "workflow_id": workflow_id,
        "domain": payload.domain,
        "scenario_name": payload.scenario_name,
        "scenario_domain": payload.scenario_domain,
        "asset_id": payload.asset_id,
        "event_ids": payload.event_ids,
        "reading_ids": payload.reading_ids,
        "limit": payload.limit,
        "model_version": payload.model_version,
    }
    try:
        run_assessment_workflow(
            initial_state,
            session_factory=session_factory,
            checkpointer=checkpointer,
        )
    except AmbiguousScenarioError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    graph = build_workflow_graph(checkpointer=checkpointer)
    snapshot = graph.get_state({"configurable": {"thread_id": workflow_id}})
    return _to_workflow_response(snapshot.values, next_nodes=list(snapshot.next))


@router.get("/workflows/{workflow_id}", response_model=WorkflowStateResponse)
def get_workflow(
    workflow_id: str,
    checkpointer: BaseCheckpointSaver[Any] = Depends(get_checkpointer),
) -> WorkflowStateResponse:
    """Retrieve the checkpointed workflow state for a workflow_id."""
    graph = build_workflow_graph(checkpointer=checkpointer)
    snapshot = graph.get_state({"configurable": {"thread_id": workflow_id}})
    if not snapshot.values:
        raise HTTPException(status_code=404, detail=f"Workflow '{workflow_id}' not found.")
    return _to_workflow_response(snapshot.values, next_nodes=list(snapshot.next))


@router.post("/workflows/{workflow_id}/review", response_model=WorkflowStateResponse)
def review_workflow(
    workflow_id: str,
    payload: WorkflowReviewRequest,
    checkpointer: BaseCheckpointSaver[Any] = Depends(get_checkpointer),
) -> WorkflowStateResponse:
    """Submit operator approval/rejection and resume the interrupted workflow."""
    try:
        final_state = submit_human_review(
            workflow_id=workflow_id,
            decision=payload.decision,
            reviewed_by=payload.reviewed_by,
            reviewer_notes=payload.reviewer_notes,
            checkpointer=checkpointer,
        )
    except WorkflowReviewError as exc:
        message = str(exc)
        if "not found" in message.lower():
            raise HTTPException(status_code=404, detail=message) from exc
        if "already been finalized" in message.lower():
            raise HTTPException(status_code=409, detail=message) from exc
        raise HTTPException(status_code=422, detail=message) from exc

    graph = build_workflow_graph(checkpointer=checkpointer)
    snapshot = graph.get_state({"configurable": {"thread_id": workflow_id}})
    return _to_workflow_response(final_state, next_nodes=list(snapshot.next))
