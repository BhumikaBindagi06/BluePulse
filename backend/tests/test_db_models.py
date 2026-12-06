"""Isolated temporary-SQLite tests for ORM models, FKs, UTC, and repositories."""

from __future__ import annotations

from collections.abc import Generator
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

import pytest
from bluepulse_contracts import DiagnosisResult, EvidenceItem, ImpactAssessment
from sqlalchemy import func, inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import (
    DetectedEvent,
    DiagnosisResultRecord,
    EvidenceRecord,
    ImpactAssessmentRecord,
    MonitoringReading,
    Scenario,
)
from app.db.repositories import (
    record_diagnosis,
    record_event,
    record_evidence,
    record_impact,
    record_reading,
    to_diagnosis_contract,
    to_evidence_contract,
    to_impact_contract,
    upsert_scenario,
)
from app.db.session import _build_engine, get_db, init_db


@pytest.fixture()
def db_session(tmp_path: Path) -> Generator[Session, None, None]:
    """Create an isolated temporary SQLite database and yield a session."""
    db_path = tmp_path / "test_bluepulse.db"
    test_engine = _build_engine(f"sqlite:///{db_path}")
    init_db(test_engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    session = session_factory()
    try:
        yield session
    finally:
        session.close()
        test_engine.dispose()


def test_init_db_registers_all_tables(tmp_path: Path) -> None:
    """init_db creates all expected relational and M2M association tables."""
    db_path = tmp_path / "schema_check.db"
    test_engine = _build_engine(f"sqlite:///{db_path}")
    init_db(test_engine)
    table_names = set(inspect(test_engine).get_table_names())
    test_engine.dispose()

    expected = {
        "scenarios",
        "monitoring_readings",
        "detected_events",
        "event_readings",
        "event_evidence",
        "evidence_records",
        "diagnosis_results",
        "diagnosis_evidence",
        "impact_assessments",
    }
    assert expected.issubset(table_names)


def test_scenario_domain_name_uniqueness(db_session: Session) -> None:
    """Same scenario name is allowed across domains, but duplicate (domain, name) fails."""
    sewer_normal = upsert_scenario(
        db_session,
        domain="sewer",
        name="normal",
        title="Sewer Normal",
        is_baseline=True,
        source_module="sewer_module",
        metadata_json={"conduit_diameters_m": {"1": 0.3}},
    )
    water_normal = upsert_scenario(
        db_session,
        domain="water_distribution",
        name="normal",
        title="Water Distribution Normal",
        is_baseline=True,
        source_module="water_module",
    )
    db_session.commit()

    assert sewer_normal.id != water_normal.id

    # upsert_scenario updates existing (domain, name) without duplicating
    updated = upsert_scenario(
        db_session,
        domain="sewer",
        name="normal",
        title="Sewer Normal Updated",
        is_baseline=True,
        source_module="sewer_module",
    )
    db_session.commit()
    assert updated.id == sewer_normal.id
    assert updated.title == "Sewer Normal Updated"

    # Direct duplicate insert violates uq_scenarios_domain_name
    db_session.add(
        Scenario(domain="sewer", name="normal", title="Duplicate", source_module="test")
    )
    with pytest.raises(IntegrityError):
        db_session.flush()
    db_session.rollback()


def test_multi_domain_readings_utc_and_idempotency(db_session: Session) -> None:
    """Readings store multi-domain JSON metrics, traceability, UTC times, and dedup."""
    scenario = upsert_scenario(
        db_session,
        domain="sewer",
        name="heavy_rainfall",
        title="Heavy Rainfall",
        source_module="sewer_module",
    )

    ist = timezone(timedelta(hours=5, minutes=30))
    ts_ist = datetime(2026, 1, 1, 5, 30, 0, tzinfo=ist)  # 00:00:00 UTC

    sewer_r = record_reading(
        db_session,
        domain="sewer",
        scenario=scenario,
        asset_id="J2",
        asset_type="junction",
        recorded_at=ts_ist,
        source_module="sewer_module",
        source_id="swmm-step-1",
        unit="SI",
        quality_status="valid",
        model_version="1.0.0",
        metrics={"depth_m": 1.42, "flooding_cms": 0.02},
    )
    water_r = record_reading(
        db_session,
        domain="water_distribution",
        asset_id="W_MAIN_1",
        asset_type="pipe",
        recorded_at=datetime(2026, 1, 1, 0, 0, 0),  # naive -> UTC
        source_module="member1_water",
        unit="bar",
        metrics={"pressure_bar": 0.15, "flow_lps": 12.5},
    )
    quality_r = record_reading(
        db_session,
        domain="water_quality",
        asset_id="WQ_SENSOR_4",
        asset_type="sensor",
        recorded_at=datetime(2026, 1, 1, 0, 0, 0, tzinfo=UTC),
        source_module="member2_quality",
        unit="mg/L",
        metrics={"chlorine_residual_mg_l": 0.09, "turbidity_ntu": 6.1},
    )
    # Re-ingesting exact same sewer reading is idempotent
    sewer_dup = record_reading(
        db_session,
        domain="sewer",
        scenario=scenario,
        asset_id="J2",
        asset_type="junction",
        recorded_at=ts_ist,
        source_module="sewer_module",
        source_id="swmm-step-1",
        unit="SI",
        quality_status="valid",
        model_version="1.0.0",
        metrics={"depth_m": 1.42, "flooding_cms": 0.02},
    )
    db_session.commit()

    assert sewer_dup.id == sewer_r.id
    assert db_session.scalar(select(func.count(MonitoringReading.id))) == 3
    assert sewer_r.recorded_at == datetime(2026, 1, 1, 0, 0, 0, tzinfo=UTC)
    assert water_r.recorded_at.tzinfo == UTC
    assert quality_r.metrics["turbidity_ntu"] == 6.1


def test_event_supports_multiple_readings_and_evidence(db_session: Session) -> None:
    """One DetectedEvent can link multiple MonitoringReadings and EvidenceRecords."""
    r1 = record_reading(
        db_session,
        domain="sewer",
        asset_id="J2",
        recorded_at=datetime(2026, 1, 1, 1, 0, tzinfo=UTC),
        source_module="sewer_module",
        metrics={"depth_m": 1.8},
    )
    r2 = record_reading(
        db_session,
        domain="water_quality",
        asset_id="WQ_1",
        recorded_at=datetime(2026, 1, 1, 1, 5, tzinfo=UTC),
        source_module="member2_quality",
        metrics={"turbidity_ntu": 6.4},
    )
    ev1 = record_evidence(
        db_session,
        EvidenceItem(id="ev-sewer-1", source="sewer_module", summary="J2 surcharge"),
        domain="sewer",
        source_module="sewer_module",
    )
    ev2 = record_evidence(
        db_session,
        EvidenceItem(id="ev-wq-1", source="member2_quality", summary="Turbidity spike"),
        domain="water_quality",
        source_module="member2_quality",
    )

    event_row = record_event(
        db_session,
        domain="integrated",
        event_type="risk_alert",
        asset_id="J2",
        severity="HIGH",
        summary="Concurrent sewer surcharge and turbidity spike",
        detected_at=datetime(2026, 1, 1, 1, 5, tzinfo=UTC),
        source_module="integration",
        readings=[r1, r2],
        evidence_records=[ev1, ev2],
        details={"uncertainty_level": "MODERATE"},
    )
    db_session.commit()

    refreshed = db_session.get(DetectedEvent, event_row.id)
    assert refreshed is not None
    assert {r.asset_id for r in refreshed.readings} == {"J2", "WQ_1"}
    assert {e.external_id for e in refreshed.evidence_records} == {"ev-sewer-1", "ev-wq-1"}


def test_contracts_round_trip_and_fk_cascades(db_session: Session) -> None:
    """Evidence -> Diagnosis -> Impact round-trips cleanly and honors FK cascades."""
    scenario = upsert_scenario(
        db_session,
        domain="integrated",
        name="cross_contam_check",
        title="Cross Contamination Check",
    )
    ev_in = EvidenceItem(
        id="ev-100",
        source="sewer_module",
        summary="Flooding simulated at J2",
        timestamp=datetime(2026, 1, 1, 4, 24, tzinfo=UTC),
        metadata={"risk_score": 85.0},
    )
    ev_row = record_evidence(db_session, ev_in, scenario=scenario)

    diag_in = DiagnosisResult(
        diagnosis_id="diag-100",
        summary="Potential surcharge-driven intrusion risk",
        confidence=0.65,
        evidence_ids=["ev-100"],
    )
    diag_row = record_diagnosis(db_session, diag_in, scenario=scenario)

    imp_in = ImpactAssessment(
        impact_id="imp-100",
        severity="high",
        affected_components=["J2", "W_MAIN_1"],
        summary="High investigation priority",
    )
    imp_row = record_impact(db_session, imp_in, diagnosis=diag_row)
    db_session.commit()

    assert to_evidence_contract(ev_row) == ev_in
    assert to_diagnosis_contract(diag_row) == diag_in
    assert to_impact_contract(imp_row) == imp_in

    # Deleting diagnosis cascades to its impact_assessments
    db_session.delete(diag_row)
    db_session.commit()
    assert db_session.get(ImpactAssessmentRecord, imp_row.id) is None
    assert db_session.get(DiagnosisResultRecord, diag_row.id) is None
    # EvidenceRecord remains intact via M2M association deletion
    assert db_session.get(EvidenceRecord, ev_row.id) is not None

    # Deleting scenario sets EvidenceRecord.scenario_id to NULL (ON DELETE SET NULL)
    db_session.delete(scenario)
    db_session.commit()
    db_session.refresh(ev_row)
    assert ev_row.scenario_id is None


def test_event_evidence_diagnosis_impact_idempotency_and_detached_contract(
    tmp_path: Path,
) -> None:
    """Verify idempotency for event/evidence/diagnosis/impact and detached conversion."""
    db_path = tmp_path / "idempotency.db"
    test_engine = _build_engine(f"sqlite:///{db_path}")
    init_db(test_engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    with session_factory() as db:
        ev1 = record_evidence(
            db,
            EvidenceItem(id="ev-a", source="sewer", summary="First evidence"),
            idempotency_key="shared-ev-key",
        )
        # Same external_id -> returns existing
        ev1_dup = record_evidence(
            db,
            EvidenceItem(id="ev-a", source="sewer", summary="Duplicate external_id"),
        )
        # Different external_id but same idempotency_key -> safely returns existing
        ev1_conflict = record_evidence(
            db,
            EvidenceItem(id="ev-a-alt", source="sewer", summary="Conflicting key"),
            idempotency_key="shared-ev-key",
        )
        ev2 = record_evidence(
            db,
            EvidenceItem(id="ev-b", source="water_quality", summary="Second evidence"),
        )

        event_ts = datetime(2026, 1, 2, 12, 0, tzinfo=UTC)
        evt1 = record_event(
            db,
            domain="integrated",
            event_type="risk_alert",
            asset_id="J2",
            severity="HIGH",
            summary="Multi-evidence alert",
            detected_at=event_ts,
            source_module="integration",
            evidence_records=[ev1, ev2],
        )
        evt1_dup = record_event(
            db,
            domain="integrated",
            event_type="risk_alert",
            asset_id="J2",
            severity="HIGH",
            summary="Multi-evidence alert",
            detected_at=event_ts,
            source_module="integration",
            evidence_records=[ev1, ev2],
        )

        diag_contract = DiagnosisResult(
            diagnosis_id="diag-multi",
            summary="Combined diagnosis",
            confidence=0.8,
            evidence_ids=["ev-a", "ev-b"],
        )
        diag1 = record_diagnosis(db, diag_contract)
        diag1_dup = record_diagnosis(db, diag_contract)

        imp_contract = ImpactAssessment(
            impact_id="imp-multi",
            severity="high",
            affected_components=["J2"],
            summary="High impact",
        )
        imp1 = record_impact(db, imp_contract, diagnosis=diag1)
        imp1_dup = record_impact(db, imp_contract, diagnosis=diag1)

        db.commit()

        assert ev1_dup.id == ev1.id
        assert ev1_conflict.id == ev1.id
        assert evt1_dup.id == evt1.id
        assert diag1_dup.id == diag1.id
        assert imp1_dup.id == imp1.id
        assert db_session_count(db, EvidenceRecord) == 2
        assert db_session_count(db, DetectedEvent) == 1
        assert db_session_count(db, DiagnosisResultRecord) == 1
        assert db_session_count(db, ImpactAssessmentRecord) == 1

    # Session is now closed; to_diagnosis_contract must still work without DetachedInstanceError
    converted = to_diagnosis_contract(diag1)
    assert converted.diagnosis_id == "diag-multi"
    assert set(converted.evidence_ids) == {"ev-a", "ev-b"}
    test_engine.dispose()


def db_session_count(db: Session, model: type) -> int:
    """Return total row count for a given ORM model."""
    return int(db.scalar(select(func.count(model.id))) or 0)


def test_json_in_place_mutation_persists(db_session: Session) -> None:
    """In-place mutations to MutableDict/MutableList JSON columns persist on commit."""
    reading = record_reading(
        db_session,
        domain="sewer",
        asset_id="J1",
        recorded_at=datetime(2026, 1, 1, 0, 0, tzinfo=UTC),
        source_module="sewer_module",
        metrics={"depth_m": 0.5},
    )
    diag = record_diagnosis(
        db_session,
        DiagnosisResult(diagnosis_id="diag-mut", summary="Initial", confidence=0.5),
    )
    imp = record_impact(
        db_session,
        ImpactAssessment(
            impact_id="imp-mut",
            severity="low",
            affected_components=["J1"],
            summary="Initial",
        ),
        diagnosis=diag,
    )
    db_session.commit()

    # Mutate JSON dict and list in place
    reading.metrics["velocity_mps"] = 1.25
    imp.affected_components.append("C1")
    db_session.commit()

    db_session.expire_all()
    reloaded_reading = db_session.get(MonitoringReading, reading.id)
    reloaded_imp = db_session.get(ImpactAssessmentRecord, imp.id)
    assert reloaded_reading is not None
    assert reloaded_reading.metrics["velocity_mps"] == 1.25
    assert reloaded_imp is not None
    assert reloaded_imp.affected_components == ["J1", "C1"]


def test_scenario_deletion_nullifies_reading_and_event_fk(db_session: Session) -> None:
    """Deleting a Scenario sets reading.scenario_id and event.scenario_id to None."""
    scenario = upsert_scenario(
        db_session,
        domain="water_distribution",
        name="pipe_burst",
        title="Pipe Burst",
    )
    reading = record_reading(
        db_session,
        domain="water_distribution",
        scenario=scenario,
        asset_id="W_MAIN_2",
        recorded_at=datetime(2026, 1, 1, 2, 0, tzinfo=UTC),
        source_module="member1_water",
        metrics={"pressure_bar": 0.1},
    )
    event_row = record_event(
        db_session,
        domain="water_distribution",
        scenario=scenario,
        event_type="fault",
        asset_id="W_MAIN_2",
        severity="CRITICAL",
        summary="Pressure drop",
        detected_at=datetime(2026, 1, 1, 2, 0, tzinfo=UTC),
        source_module="member1_water",
    )
    db_session.commit()

    db_session.delete(scenario)
    db_session.commit()
    db_session.refresh(reading)
    db_session.refresh(event_row)

    assert reading.scenario_id is None
    assert event_row.scenario_id is None


def test_get_db_rolls_back_on_exception(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """get_db rolls back uncommitted work when an exception occurs."""
    db_path = tmp_path / "rollback.db"
    test_engine = _build_engine(f"sqlite:///{db_path}")
    init_db(test_engine)
    test_session_local = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    monkeypatch.setattr("app.db.session.SessionLocal", test_session_local)

    gen = get_db()
    db = next(gen)
    upsert_scenario(db, domain="sewer", name="uncommitted", title="Should Rollback")
    db.flush()

    with pytest.raises(RuntimeError, match="boom"):
        gen.throw(RuntimeError("boom"))

    with test_session_local() as verify_db:
        assert db_session_count(verify_db, Scenario) == 0
    test_engine.dispose()
