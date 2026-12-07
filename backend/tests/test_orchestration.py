"""Isolated temporary-SQLite tests for LangGraph HITL orchestration."""

from __future__ import annotations

from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import ImpactAssessmentRecord
from app.db.repositories import record_event, record_reading, upsert_scenario
from app.db.session import _build_engine, init_db
from app.orchestration import (
    AmbiguousScenarioError,
    WorkflowReviewError,
    build_workflow_graph,
    open_checkpointer,
    run_assessment_workflow,
    submit_human_review,
)


@pytest.fixture()
def orch_env(tmp_path: Path) -> Generator[tuple[str, sessionmaker[Session]], None, None]:
    """Create isolated app and checkpoint SQLite databases."""
    app_db = tmp_path / "app_orch.db"
    ckpt_db = tmp_path / "checkpoints_orch.db"
    test_engine = _build_engine(f"sqlite:///{app_db}")
    init_db(test_engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    try:
        yield f"sqlite:///{ckpt_db}", session_factory
    finally:
        test_engine.dispose()


def test_graph_construction_contains_expected_nodes() -> None:
    """build_workflow_graph compiles with all five expected workflow nodes."""
    graph = build_workflow_graph()
    node_names = set(graph.nodes.keys())
    assert {
        "collect_evidence",
        "diagnose",
        "assess_impact",
        "pending_human_review",
        "human_review",
    }.issubset(node_names)


def test_workflow_pauses_persists_and_resumes_with_approval(
    orch_env: tuple[str, sessionmaker[Session]],
) -> None:
    """Workflow pauses before human_review, persists state, and resumes on approval."""
    ckpt_url, session_factory = orch_env
    with session_factory() as db:
        scenario = upsert_scenario(
            db,
            domain="sewer",
            name="heavy_rainfall",
            title="Heavy Rainfall",
        )
        record_event(
            db,
            domain="sewer",
            scenario=scenario,
            event_type="risk_alert",
            asset_id="J2",
            severity="HIGH",
            summary="Sewer surcharge at J2",
            detected_at=datetime(2026, 1, 1, 2, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        db.commit()

    paused = run_assessment_workflow(
        {
            "workflow_id": "wf-sewer-approve",
            "domain": "sewer",
            "scenario_name": "heavy_rainfall",
        },
        database_url=ckpt_url,
        session_factory=session_factory,
    )

    assert paused["evidence_count"] == 1
    assert paused["confidence"] == 0.3
    assert paused["uncertainty_level"] == "HIGH"
    assert len(paused["missing_inputs"]) == 2
    assert paused["potential_cross_contamination_risk"] is True
    assert "never confirms actual" in paused["disclaimer"].lower()
    assert paused["priority_score"] == 54.0
    assert paused["severity"] == "high"
    assert paused["population_impact_status"] == "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"
    assert paused["status"] == "pending_human_review"
    assert paused["review_status"] == "pending_review"
    assert paused["requires_human_review"] is True

    # Reload in fresh checkpointer context and verify genuine interrupt before human_review
    with open_checkpointer(ckpt_url) as checkpointer:
        reloaded_graph = build_workflow_graph(checkpointer=checkpointer)
        snapshot = reloaded_graph.get_state(
            {"configurable": {"thread_id": "wf-sewer-approve"}}
        )
        assert snapshot.next == ("human_review",)
        assert snapshot.values["review_status"] == "pending_review"

    # Resume with operator approval
    resumed = submit_human_review(
        workflow_id="wf-sewer-approve",
        decision="approved",
        reviewed_by="operator-1",
        reviewer_notes="Dispatch field crew for manhole inspection.",
        database_url=ckpt_url,
    )
    assert resumed["status"] == "approved"
    assert resumed["review_status"] == "approved"
    assert resumed["reviewed_by"] == "operator-1"
    assert resumed["reviewer_notes"] == "Dispatch field crew for manhole inspection."
    assert resumed["reviewed_at"] is not None
    assert all(
        action["action_type"] == "human_investigation"
        and action["approved"] is True
        and action["requires_human_review"] is True
        for action in resumed["recommended_actions"]
    )

    # Repeated review submission must be rejected
    with pytest.raises(WorkflowReviewError, match="already been finalized"):
        submit_human_review(
            workflow_id="wf-sewer-approve",
            decision="rejected",
            reviewed_by="operator-2",
            database_url=ckpt_url,
        )


def test_workflow_rejection_and_long_lived_checkpointer_reuse(
    orch_env: tuple[str, sessionmaker[Session]],
) -> None:
    """Reused checkpointer supports start -> pause -> reject without overwriting."""
    ckpt_url, session_factory = orch_env
    with session_factory() as db:
        record_event(
            db,
            domain="sewer",
            event_type="risk_alert",
            asset_id="J2",
            severity="CRITICAL",
            summary="Flooding simulated at J2",
            detected_at=datetime(2026, 1, 1, 4, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        db.commit()

    with open_checkpointer(ckpt_url) as shared_cp:
        paused = run_assessment_workflow(
            {"workflow_id": "wf-reject-reuse"},
            session_factory=session_factory,
            checkpointer=shared_cp,
        )
        assert paused["review_status"] == "pending_review"

        rejected = submit_human_review(
            workflow_id="wf-reject-reuse",
            decision="rejected",
            reviewed_by="operator-lead",
            reviewer_notes="False positive during sensor maintenance.",
            checkpointer=shared_cp,
        )
        assert rejected["status"] == "rejected"
        assert rejected["review_status"] == "rejected"
        assert all(
            action["approved"] is False and action["rejected"] is True
            for action in rejected["recommended_actions"]
        )

        with pytest.raises(WorkflowReviewError, match="already been finalized"):
            submit_human_review(
                workflow_id="wf-reject-reuse",
                decision="approved",
                reviewed_by="operator-lead",
                checkpointer=shared_cp,
            )


def test_empty_evidence_and_multi_domain_progression(
    orch_env: tuple[str, sessionmaker[Session]],
) -> None:
    """Workflow handles empty evidence safely and scores multi-domain synthetic data."""
    ckpt_url, session_factory = orch_env
    empty_res = run_assessment_workflow(
        {"workflow_id": "wf-empty-1", "domain": "water_quality"},
        database_url=ckpt_url,
        session_factory=session_factory,
    )
    assert empty_res["evidence_count"] == 0
    assert empty_res["diagnosis_status"] == "insufficient_evidence"
    assert empty_res["confidence"] == 0.0
    assert empty_res["priority_score"] == 0.0
    assert empty_res["review_status"] == "pending_review"

    with session_factory() as db:
        record_event(
            db,
            domain="sewer",
            event_type="risk_alert",
            asset_id="J2",
            severity="CRITICAL",
            summary="Flooding simulated at J2",
            detected_at=datetime(2026, 1, 1, 4, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        record_reading(
            db,
            domain="water_distribution",
            asset_id="SYNTHETIC_W_1",
            recorded_at=datetime(2026, 1, 1, 4, 1, tzinfo=UTC),
            source_module="synthetic_member1",
            metrics={"water_pressure_bar": 0.1},
        )
        record_reading(
            db,
            domain="water_quality",
            asset_id="SYNTHETIC_WQ_1",
            recorded_at=datetime(2026, 1, 1, 4, 2, tzinfo=UTC),
            source_module="synthetic_member2",
            metrics={"chlorine_residual_mg_l": 0.08, "turbidity_ntu": 6.4},
        )
        db.commit()

    multi_res = run_assessment_workflow(
        {"workflow_id": "wf-multi-1"},
        database_url=ckpt_url,
        session_factory=session_factory,
    )
    assert multi_res["evidence_count"] == 3
    assert multi_res["confidence"] == 0.9
    assert multi_res["uncertainty_level"] == "LOW"
    assert multi_res["priority_score"] == 98.0
    assert multi_res["severity"] == "critical"


def test_ambiguous_scenario_raises_error(
    orch_env: tuple[str, sessionmaker[Session]],
) -> None:
    """Ambiguous scenario_name across multiple domains raises AmbiguousScenarioError."""
    ckpt_url, session_factory = orch_env
    with session_factory() as db:
        upsert_scenario(db, domain="sewer", name="shared_scen", title="Sewer Shared")
        upsert_scenario(
            db, domain="water_distribution", name="shared_scen", title="Water Shared"
        )
        db.commit()

    with pytest.raises(AmbiguousScenarioError, match="multiple domains"):
        run_assessment_workflow(
            {"workflow_id": "wf-ambig-1", "scenario_name": "shared_scen"},
            database_url=ckpt_url,
            session_factory=session_factory,
        )


def test_node_failure_rolls_back_transaction(
    orch_env: tuple[str, sessionmaker[Session]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """If assess_impact_node fails, its DB transaction rolls back cleanly."""
    ckpt_url, session_factory = orch_env
    with session_factory() as db:
        record_event(
            db,
            domain="sewer",
            event_type="risk_alert",
            asset_id="J2",
            severity="HIGH",
            summary="Surcharge",
            detected_at=datetime(2026, 1, 1, 2, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        db.commit()

    def _boom(*_args, **_kwargs):
        raise RuntimeError("impact calculation failure")

    monkeypatch.setattr("app.services.impact.ImpactService.assess_integrated", _boom)

    with pytest.raises(RuntimeError, match="impact calculation failure"):
        run_assessment_workflow(
            {"workflow_id": "wf-rollback-1"},
            database_url=ckpt_url,
            session_factory=session_factory,
        )

    with session_factory() as db:
        assert int(db.scalar(select(func.count(ImpactAssessmentRecord.id))) or 0) == 0


def test_restart_workflow_with_changed_evidence_avoids_idempotency_conflict(
    orch_env: tuple[str, sessionmaker[Session]],
) -> None:
    """Restarting a workflow after new evidence arrives generates a new run_id."""
    ckpt_url, session_factory = orch_env
    with session_factory() as db:
        record_event(
            db,
            domain="sewer",
            event_type="risk_alert",
            asset_id="J2",
            severity="HIGH",
            summary="Initial event",
            detected_at=datetime(2026, 1, 1, 2, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        db.commit()

    first = run_assessment_workflow(
        {"workflow_id": "wf-retry-same-id"},
        database_url=ckpt_url,
        session_factory=session_factory,
    )
    assert first["evidence_count"] == 1

    # Add new evidence and deliberately start a new run under the same workflow_id
    with session_factory() as db:
        record_reading(
            db,
            domain="water_quality",
            asset_id="WQ_1",
            recorded_at=datetime(2026, 1, 1, 2, 5, tzinfo=UTC),
            source_module="member2_quality",
            metrics={"turbidity_ntu": 6.5},
        )
        db.commit()

    second = run_assessment_workflow(
        {"workflow_id": "wf-retry-same-id"},
        database_url=ckpt_url,
        session_factory=session_factory,
    )
    assert second["evidence_count"] == 2
    assert second["diagnosis_id"] != first["diagnosis_id"]
    assert second["impact_id"] != first["impact_id"]
