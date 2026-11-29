"""Thin LangGraph node wrappers around existing Evidence, Diagnosis, and Impact services.

Transaction boundary note:
Each database-writing node commits its own independent SQLAlchemy transaction and rolls
back cleanly if an exception occurs inside that node. Earlier successfully committed
node transactions are independent and are NOT automatically rolled back if a later
node fails.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from langchain_core.runnables import RunnableConfig
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload, sessionmaker

from app.db.models.assessment import DiagnosisResultRecord, EvidenceRecord
from app.db.models.scenarios import Scenario
from app.db.session import SessionLocal
from app.orchestration.state import AgentWorkflowState
from app.services.diagnosis import DiagnosisService
from app.services.evidence import EvidenceService
from app.services.impact import ImpactService


class AmbiguousScenarioError(ValueError):
    """Raised when scenario_name matches multiple domains and no domain is supplied."""


def _get_session_factory(config: RunnableConfig) -> sessionmaker[Session]:
    configurable = config.get("configurable", {})
    factory = configurable.get("session_factory")
    return factory if factory is not None else SessionLocal


def _resolve_scenario(db: Session, state: AgentWorkflowState) -> Scenario | None:
    scenario_name = state.get("scenario_name")
    if not scenario_name:
        return None
    stmt = select(Scenario).where(Scenario.name == scenario_name)
    domain = state.get("scenario_domain") or state.get("domain")
    if domain:
        stmt = stmt.where(Scenario.domain == domain)
    matches = list(db.scalars(stmt).all())
    if len(matches) > 1:
        raise AmbiguousScenarioError(
            f"Scenario '{scenario_name}' matches multiple domains; "
            "specify 'domain' or 'scenario_domain'."
        )
    return matches[0] if matches else None


def collect_evidence_node(
    state: AgentWorkflowState,
    config: RunnableConfig,
) -> dict[str, Any]:
    """Collect persisted events/readings via EvidenceService.collect_from_db()."""
    session_factory = _get_session_factory(config)
    run_id = state.get("run_id") or uuid4().hex[:12]

    with session_factory() as db:
        try:
            scenario = _resolve_scenario(db, state)
            records = EvidenceService().collect_from_db(
                db,
                domain=state.get("domain"),
                scenario_id=scenario.id if scenario else None,
                asset_id=state.get("asset_id"),
                event_ids=state.get("event_ids"),
                reading_ids=state.get("reading_ids"),
                limit=state.get("limit", 100),
            )
            db.commit()
            evidence_ids = [rec.external_id for rec in records]
        except Exception:
            db.rollback()
            raise

    return {
        "run_id": run_id,
        "collected_evidence_ids": evidence_ids,
        "evidence_count": len(evidence_ids),
    }


def diagnose_node(
    state: AgentWorkflowState,
    config: RunnableConfig,
) -> dict[str, Any]:
    """Run integrated diagnosis via DiagnosisService.diagnose_integrated()."""
    session_factory = _get_session_factory(config)
    workflow_id = state["workflow_id"]
    run_id = state.get("run_id") or "default"
    diagnosis_id = state.get("diagnosis_id") or f"diag-{workflow_id}-{run_id}"
    evidence_ids = state.get("collected_evidence_ids", [])

    with session_factory() as db:
        try:
            scenario = _resolve_scenario(db, state)
            evidence_records: list[EvidenceRecord] = []
            if evidence_ids:
                evidence_records = list(
                    db.scalars(
                        select(EvidenceRecord).where(
                            EvidenceRecord.external_id.in_(evidence_ids)
                        )
                    ).all()
                )
            diag = DiagnosisService().diagnose_integrated(
                db,
                diagnosis_id=diagnosis_id,
                evidence_records=evidence_records,
                scenario=scenario,
                model_version=state.get("model_version", "1.0.0"),
            )
            db.commit()
            db.refresh(diag)
            details = dict(diag.details)
        except Exception:
            db.rollback()
            raise

        return {
            "diagnosis_id": diag.external_id,
            "diagnosis_status": diag.status,
            "confidence": diag.confidence,
            "uncertainty_level": details.get("uncertainty_level", "HIGH"),
            "available_domains": list(details.get("available_domains", [])),
            "missing_inputs": list(details.get("missing_inputs", [])),
            "potential_cross_contamination_risk": bool(
                details.get("potential_cross_contamination_risk", False)
            ),
            "affected_assets": list(details.get("affected_assets", [])),
            "disclaimer": str(details.get("disclaimer", "")),
        }


def assess_impact_node(
    state: AgentWorkflowState,
    config: RunnableConfig,
) -> dict[str, Any]:
    """Run impact scoring via ImpactService.assess_integrated()."""
    session_factory = _get_session_factory(config)
    workflow_id = state["workflow_id"]
    run_id = state.get("run_id") or "default"
    diagnosis_id = state["diagnosis_id"]
    impact_id = state.get("impact_id") or f"imp-{workflow_id}-{run_id}"

    with session_factory() as db:
        try:
            diag = db.scalar(
                select(DiagnosisResultRecord)
                .options(selectinload(DiagnosisResultRecord.evidence_records))
                .where(DiagnosisResultRecord.external_id == diagnosis_id)
            )
            if diag is None:
                raise ValueError(f"Diagnosis '{diagnosis_id}' not found.")

            impact = ImpactService().assess_integrated(
                db,
                impact_id=impact_id,
                diagnosis_record=diag,
                model_version=state.get("model_version", "1.0.0"),
            )
            db.commit()
            db.refresh(impact)
            details = dict(impact.details)
        except Exception:
            db.rollback()
            raise

        return {
            "impact_id": impact.external_id,
            "priority_score": float(details.get("priority_score", 0.0)),
            "severity": impact.severity,  # type: ignore[typeddict-item]
            "population_impact_status": str(
                details.get(
                    "population_impact_status", "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"
                )
            ),
            "estimated_affected_population": details.get("estimated_affected_population"),
            "investigation_steps": list(details.get("investigation_steps", [])),
            "requires_human_review": bool(details.get("requires_human_review", True)),
        }


def pending_human_review_node(state: AgentWorkflowState) -> dict[str, Any]:
    """Prepare pre-review state before LangGraph pauses at the human_review interrupt."""
    if state.get("status") == "failed":
        return {}

    diag_status = state.get("diagnosis_status", "completed")
    workflow_status = (
        "insufficient_evidence"
        if diag_status == "insufficient_evidence"
        else "pending_human_review"
    )
    recommended_actions = [
        {
            "step": step,
            "action_type": "human_investigation",
            "requires_human_review": True,
            "approved": False,
        }
        for step in state.get("investigation_steps", [])
    ]
    return {
        "status": workflow_status,
        "review_status": "pending_review",
        "requires_human_review": True,
        "recommended_actions": recommended_actions,
    }


def human_review_node(state: AgentWorkflowState) -> dict[str, Any]:
    """Finalize operator review decision without executing real-world control actions."""
    decision = state.get("review_status")
    if decision not in ("approved", "rejected"):
        raise ValueError(
            "Operator review decision ('approved' or 'rejected') is required to resume."
        )

    is_approved = decision == "approved"
    finalized_actions = [
        {
            **action,
            "approved": is_approved,
            "rejected": not is_approved,
            "requires_human_review": True,
        }
        for action in state.get("recommended_actions", [])
    ]
    return {
        "status": decision,
        "review_status": decision,
        "recommended_actions": finalized_actions,
    }
