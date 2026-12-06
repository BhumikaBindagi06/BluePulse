"""LangGraph workflow definition, HITL pause/resume, and persistent checkpointers.

Checkpointer lifecycle & ownership:
- `open_checkpointer()` is a context manager for standalone scripts and tests: it opens
  the underlying SQLite/PostgreSQL connection, runs `saver.setup()`, yields the saver,
  and closes the connection on exit.
- In FastAPI, create and hold a long-lived checkpointer during application lifespan
  (using `open_checkpointer()` in `lifespan`) and pass it to `build_workflow_graph(checkpointer)`
  so requests reuse the open connection/pool rather than re-opening on every request.

Workflow start vs. resume:
- `run_assessment_workflow()` starts a new workflow execution (`thread_id=workflow_id`) and
  pauses at `interrupt_before=["human_review"]` with `review_status="pending_review"`.
- `submit_human_review()` resumes an interrupted workflow thread using `graph.update_state()`
  followed by `graph.invoke(None, ...)` and prevents overwriting an already finalized review.
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal
from uuid import uuid4

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.db.models.base import utc_now
from app.orchestration.nodes import (
    assess_impact_node,
    collect_evidence_node,
    diagnose_node,
    human_review_node,
    pending_human_review_node,
)
from app.orchestration.state import AgentWorkflowState


class WorkflowReviewError(ValueError):
    """Raised when a human review submission is invalid or already finalized."""


_review_locks_guard = threading.Lock()
_review_locks: dict[str, threading.Lock] = {}


def _get_review_lock(workflow_id: str) -> threading.Lock:
    """Return a per-workflow lock for serializing in-process review submissions."""
    with _review_locks_guard:
        lock = _review_locks.get(workflow_id)
        if lock is None:
            lock = threading.Lock()
            _review_locks[workflow_id] = lock
        return lock


@contextmanager
def open_checkpointer(
    database_url: str | None = None,
) -> Iterator[BaseCheckpointSaver[Any]]:
    """Open a persistent LangGraph checkpointer matching SQLite or PostgreSQL URLs."""
    url = database_url or get_settings().database_url
    if url.startswith("sqlite"):
        sqlite_target = url.removeprefix("sqlite:///") or ":memory:"
        with SqliteSaver.from_conn_string(sqlite_target) as saver:
            saver.setup()
            yield saver
        return

    if url.startswith("postgresql"):
        pg_url = url.replace("postgresql+psycopg://", "postgresql://", 1)
        with PostgresSaver.from_conn_string(pg_url) as saver:
            saver.setup()
            yield saver
        return

    raise ValueError(f"Unsupported database URL for LangGraph checkpointer: {url}")


def build_workflow_graph(
    checkpointer: BaseCheckpointSaver[Any] | None = None,
) -> CompiledStateGraph[AgentWorkflowState, Any, AgentWorkflowState, AgentWorkflowState]:
    """Build the Member 4 assessment orchestration graph with an HITL interrupt gate."""
    builder = StateGraph(AgentWorkflowState)
    builder.add_node("collect_evidence", collect_evidence_node)
    builder.add_node("diagnose", diagnose_node)
    builder.add_node("assess_impact", assess_impact_node)
    builder.add_node("pending_human_review", pending_human_review_node)
    builder.add_node("human_review", human_review_node)

    builder.add_edge(START, "collect_evidence")
    builder.add_edge("collect_evidence", "diagnose")
    builder.add_edge("diagnose", "assess_impact")
    builder.add_edge("assess_impact", "pending_human_review")
    builder.add_edge("pending_human_review", "human_review")
    builder.add_edge("human_review", END)

    return builder.compile(
        checkpointer=checkpointer,
        interrupt_before=["human_review"],
    )


def run_assessment_workflow(
    initial_state: AgentWorkflowState,
    *,
    database_url: str | None = None,
    session_factory: sessionmaker[Session] | None = None,
    checkpointer: BaseCheckpointSaver[Any] | None = None,
) -> AgentWorkflowState:
    """Start a workflow execution and pause before human review.

    Generates a fresh `run_id` per new workflow start unless explicitly supplied,
    preventing idempotency conflicts when restarting with changed evidence.
    """
    workflow_id = initial_state["workflow_id"]
    run_id = initial_state.get("run_id") or uuid4().hex[:12]
    state_to_run: AgentWorkflowState = {
        **initial_state,
        "run_id": run_id,
        "diagnosis_id": initial_state.get("diagnosis_id") or f"diag-{workflow_id}-{run_id}",
        "impact_id": initial_state.get("impact_id") or f"imp-{workflow_id}-{run_id}",
    }
    configurable: dict[str, Any] = {"thread_id": workflow_id}
    if session_factory is not None:
        configurable["session_factory"] = session_factory
    run_config: RunnableConfig = {"configurable": configurable}

    if checkpointer is not None:
        graph = build_workflow_graph(checkpointer=checkpointer)
        return graph.invoke(state_to_run, config=run_config)

    with open_checkpointer(database_url=database_url) as managed_checkpointer:
        graph = build_workflow_graph(checkpointer=managed_checkpointer)
        return graph.invoke(state_to_run, config=run_config)


def submit_human_review(
    *,
    workflow_id: str,
    decision: Literal["approved", "rejected"],
    reviewed_by: str,
    reviewer_notes: str = "",
    database_url: str | None = None,
    checkpointer: BaseCheckpointSaver[Any] | None = None,
) -> AgentWorkflowState:
    """Apply an operator review decision and resume an interrupted workflow.

    Concurrency note: Protected by a per-workflow in-memory `threading.Lock`, which
    serializes simultaneous review requests within a single application process
    (e.g., FastAPI worker threadpool). This does NOT coordinate across multiple
    separate OS processes; multi-process deployments require an external/DB lock.
    """
    if decision not in ("approved", "rejected"):
        raise WorkflowReviewError(f"Unsupported review decision: {decision}")
    if not reviewed_by.strip():
        raise WorkflowReviewError("reviewed_by must be a non-empty operator identifier.")

    config: RunnableConfig = {"configurable": {"thread_id": workflow_id}}

    def _apply_and_resume(active_cp: BaseCheckpointSaver[Any]) -> AgentWorkflowState:
        with _get_review_lock(workflow_id):
            graph = build_workflow_graph(checkpointer=active_cp)
            snapshot = graph.get_state(config)
            if not snapshot.values:
                raise WorkflowReviewError(f"Workflow '{workflow_id}' not found in checkpointer.")
            current_review = snapshot.values.get("review_status")
            if current_review in ("approved", "rejected") or "human_review" not in snapshot.next:
                raise WorkflowReviewError(
                    f"Workflow '{workflow_id}' has already been finalized ({current_review})."
                )

            graph.update_state(
                config,
                {
                    "review_status": decision,
                    "reviewed_by": reviewed_by.strip(),
                    "reviewer_notes": reviewer_notes,
                    "reviewed_at": utc_now().isoformat(),
                },
            )
            return graph.invoke(None, config=config)

    if checkpointer is not None:
        return _apply_and_resume(checkpointer)

    with open_checkpointer(database_url=database_url) as managed_checkpointer:
        return _apply_and_resume(managed_checkpointer)
