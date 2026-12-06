"""Tests for integration services and shared contracts."""

from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy.orm import sessionmaker

from app.db.repositories import record_event
from app.db.session import _build_engine, init_db
from app.services.diagnosis import DiagnosisService
from app.services.evidence import EvidenceService
from app.services.impact import SEVERITY_SCORE_WEIGHTS, ImpactService


def test_evidence_diagnosis_impact_pipeline() -> None:
    """Services produce valid contract models across the integration pipeline."""
    evidence_svc = EvidenceService()
    diagnosis_svc = DiagnosisService()
    impact_svc = ImpactService()

    evidence = evidence_svc.collect(
        source="sample",
        raw_records=[{"id": "ev-1", "summary": "Elevated turbidity detected"}],
    )
    assert len(evidence) == 1
    assert evidence[0].id == "ev-1"

    diagnosis = diagnosis_svc.diagnose(diagnosis_id="diag-1", evidence=evidence)
    assert diagnosis.confidence == 0.5
    assert diagnosis.evidence_ids == ["ev-1"]

    impact = impact_svc.assess(
        impact_id="imp-1",
        diagnosis=diagnosis,
        affected_components=["sensor-grid"],
    )
    assert impact.severity == "medium"
    assert impact.affected_components == ["sensor-grid"]


def test_diagnosis_without_evidence() -> None:
    """DiagnosisService handles empty evidence gracefully."""
    diagnosis_svc = DiagnosisService()
    diagnosis = diagnosis_svc.diagnose(diagnosis_id="diag-empty", evidence=[])
    assert diagnosis.confidence == 0.0
    assert diagnosis.evidence_ids == []


def test_impact_severity_weights_info_and_low(tmp_path: Path) -> None:
    """INFO receives 5.0 pts while LOW stays 10.0 pts and other weights are unchanged."""
    assert SEVERITY_SCORE_WEIGHTS == {
        "CRITICAL": 50.0,
        "FLOODING_SIMULATED": 50.0,
        "HIGH": 38.0,
        "SURCHARGED": 38.0,
        "MODERATE": 24.0,
        "MEDIUM": 24.0,
        "LOW": 10.0,
        "INFO": 5.0,
    }

    db_path = tmp_path / "impact_weights.db"
    engine = _build_engine(f"sqlite:///{db_path}")
    init_db(engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    try:
        with session_factory() as db:
            evt_info = record_event(
                db,
                domain="water_quality",
                event_type="quality_anomaly",
                asset_id="10",
                severity="info",
                summary="Informational quality notice",
                detected_at=datetime(2026, 1, 1, 2, 0, tzinfo=UTC),
                source_module="water_quality_module",
            )
            evt_low = record_event(
                db,
                domain="water_quality",
                event_type="quality_anomaly",
                asset_id="10",
                severity="low",
                summary="Low severity quality notice",
                detected_at=datetime(2026, 1, 1, 3, 0, tzinfo=UTC),
                source_module="water_quality_module",
            )
            ev_records = EvidenceService().collect_from_db(
                db, event_ids=[evt_info.id, evt_low.id]
            )
            ev_info = next(e for e in ev_records if e.external_id == f"event-{evt_info.id}")
            ev_low = next(e for e in ev_records if e.external_id == f"event-{evt_low.id}")

            diag_info = DiagnosisService().diagnose_integrated(
                db, diagnosis_id="diag-info", evidence_records=[ev_info]
            )
            diag_low = DiagnosisService().diagnose_integrated(
                db, diagnosis_id="diag-low", evidence_records=[ev_low]
            )

            imp_info = ImpactService().assess_integrated(
                db, impact_id="imp-info", diagnosis_record=diag_info
            )
            imp_low = ImpactService().assess_integrated(
                db, impact_id="imp-low", diagnosis_record=diag_low
            )

            assert imp_info.details["score_breakdown"]["evidence_severity_pts"] == 5.0
            assert imp_low.details["score_breakdown"]["evidence_severity_pts"] == 10.0
            assert imp_info.details["priority_score"] < imp_low.details["priority_score"]
    finally:
        engine.dispose()

