"""Isolated temporary-SQLite integration tests for Member 2 Water Quality -> Member 4 backend."""

from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker
from water_quality_module.config import load_config
from water_quality_module.integration import (
    alert_to_ingestion,
    measurement_to_ingestion,
    scenario_to_ingestion,
)
from water_quality_module.runner import run_scenario
from water_quality_module.schemas import MeasurementRecord, ScenarioOutput

from app.db.models import DetectedEvent, ImpactAssessmentRecord, MonitoringReading, Scenario
from app.db.session import _build_engine, get_db, init_db
from app.main import create_app


@pytest.fixture(scope="module")
def wq_scenario_output() -> ScenarioOutput:
    """Run an actual Member 2 water-quality scenario in memory for integration tests."""
    config = load_config()
    return run_scenario("wq-dosing-failure", config=config)


@pytest.fixture()
def wq_env(tmp_path: Path) -> Generator[tuple[TestClient, sessionmaker[Session]], None, None]:
    """Provide a TestClient wired to an isolated temporary SQLite database."""
    db_path = tmp_path / "wq_integration_test.db"
    test_engine = _build_engine(f"sqlite:///{db_path}")
    init_db(test_engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    test_app = create_app(init_db_on_startup=False)

    def _override_get_db() -> Generator[Session, None, None]:
        db = session_factory()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    test_app.dependency_overrides[get_db] = _override_get_db
    client = TestClient(test_app)
    try:
        yield client, session_factory
    finally:
        test_app.dependency_overrides.clear()
        test_engine.dispose()


def _find_same_slot_pair(output: ScenarioOutput) -> tuple[MeasurementRecord, MeasurementRecord]:
    """Pick two different measurement_type records at the same location_id and timestamp."""
    by_slot: dict[tuple[str, str], dict[str, MeasurementRecord]] = {}
    for m in output.measurements:
        slot = (m.location_id, m.timestamp.isoformat())
        slot_map = by_slot.setdefault(slot, {})
        if m.measurement_type not in slot_map:
            slot_map[m.measurement_type] = m
        if len(slot_map) >= 2:
            values = list(slot_map.values())
            return values[0], values[1]
    raise AssertionError("Expected at least two measurement types at the same location/timestamp")


def test_quality_router_health(wq_env: tuple[TestClient, sessionmaker[Session]]) -> None:
    """A. GET /api/v1/quality/health returns HTTP 200 with module readiness metadata."""
    client, _ = wq_env
    response = client.get("/api/v1/quality/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ready"
    assert "wq-dosing-failure" in payload["configured_scenarios"]


def test_scenario_registration_via_ingestion(
    wq_env: tuple[TestClient, sessionmaker[Session]],
    wq_scenario_output: ScenarioOutput,
) -> None:
    """B. Convert Member 2 scenario with scenario_to_ingestion() and store under water_quality."""
    client, session_factory = wq_env
    payload = scenario_to_ingestion(wq_scenario_output.manifest)
    response = client.post("/api/v1/ingestion/scenarios", json=payload)
    assert response.status_code == 200
    body = response.json()
    assert body["domain"] == "water_quality"
    assert body["name"] == wq_scenario_output.manifest.scenario_id
    assert body["source_module"] == "water_quality_module"

    with session_factory() as db:
        stored = db.scalar(
            select(Scenario).where(
                Scenario.domain == "water_quality",
                Scenario.name == wq_scenario_output.manifest.scenario_id,
            )
        )
        assert stored is not None
        assert stored.id == body["id"]


def test_reading_ingestion_and_idempotency(
    wq_env: tuple[TestClient, sessionmaker[Session]],
    wq_scenario_output: ScenarioOutput,
) -> None:
    """C. Different types at same slot store distinctly and replay idempotently."""
    client, session_factory = wq_env
    client.post(
        "/api/v1/ingestion/scenarios",
        json=scenario_to_ingestion(wq_scenario_output.manifest),
    )

    m1, m2 = _find_same_slot_pair(wq_scenario_output)
    assert m1.location_id == m2.location_id
    assert m1.timestamp == m2.timestamp
    assert m1.measurement_type != m2.measurement_type

    req1 = measurement_to_ingestion(m1)
    req2 = measurement_to_ingestion(m2)
    assert req1["idempotency_key"] != req2["idempotency_key"]

    r1 = client.post("/api/v1/ingestion/readings", json=req1)
    r2 = client.post("/api/v1/ingestion/readings", json=req2)
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert r1.json()["id"] != r2.json()["id"]

    # Replay each measurement -> idempotent, returns existing row IDs without duplicates
    r1_replay = client.post("/api/v1/ingestion/readings", json=req1)
    r2_replay = client.post("/api/v1/ingestion/readings", json=req2)
    assert r1_replay.status_code == 200
    assert r2_replay.status_code == 200
    assert r1_replay.json()["id"] == r1.json()["id"]
    assert r2_replay.json()["id"] == r2.json()["id"]

    with session_factory() as db:
        count = db.scalar(
            select(func.count(MonitoringReading.id)).where(
                MonitoringReading.domain == "water_quality"
            )
        )
        assert count == 2


def test_alert_ingestion_and_idempotency(
    wq_env: tuple[TestClient, sessionmaker[Session]],
    wq_scenario_output: ScenarioOutput,
) -> None:
    """D. Distinct Member 2 alerts are stored and replays do not create duplicates."""
    client, session_factory = wq_env
    client.post(
        "/api/v1/ingestion/scenarios",
        json=scenario_to_ingestion(wq_scenario_output.manifest),
    )

    assert len(wq_scenario_output.alerts) >= 2
    a1, a2 = wq_scenario_output.alerts[0], wq_scenario_output.alerts[1]
    assert a1.alert_id != a2.alert_id

    req1 = alert_to_ingestion(a1)
    req2 = alert_to_ingestion(a2)
    e1 = client.post("/api/v1/ingestion/events", json=req1)
    e2 = client.post("/api/v1/ingestion/events", json=req2)
    assert e1.status_code == 200
    assert e2.status_code == 200
    assert e1.json()["id"] != e2.json()["id"]
    assert e1.json()["domain"] == "water_quality"
    assert e2.json()["domain"] == "water_quality"

    # Replay both alerts -> idempotent
    e1_replay = client.post("/api/v1/ingestion/events", json=req1)
    e2_replay = client.post("/api/v1/ingestion/events", json=req2)
    assert e1_replay.status_code == 200
    assert e2_replay.status_code == 200
    assert e1_replay.json()["id"] == e1.json()["id"]
    assert e2_replay.json()["id"] == e2.json()["id"]

    with session_factory() as db:
        count = db.scalar(
            select(func.count(DetectedEvent.id)).where(DetectedEvent.domain == "water_quality")
        )
        assert count == 2


def test_end_to_end_evidence_diagnosis_and_impact_assessment(
    wq_env: tuple[TestClient, sessionmaker[Session]],
    wq_scenario_output: ScenarioOutput,
) -> None:
    """E, F, G. Evidence collection, diagnosis, and impact assessment for water_quality."""
    client, session_factory = wq_env
    scenario_resp = client.post(
        "/api/v1/ingestion/scenarios",
        json=scenario_to_ingestion(wq_scenario_output.manifest),
    )
    assert scenario_resp.status_code == 200
    scenario_name = wq_scenario_output.manifest.scenario_id

    m1, m2 = _find_same_slot_pair(wq_scenario_output)
    a1 = wq_scenario_output.alerts[0]

    r1 = client.post("/api/v1/ingestion/readings", json=measurement_to_ingestion(m1))
    r2 = client.post("/api/v1/ingestion/readings", json=measurement_to_ingestion(m2))
    e1 = client.post("/api/v1/ingestion/events", json=alert_to_ingestion(a1))
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert e1.status_code == 200

    # E. Evidence collection
    collected = client.post(
        "/api/v1/assessments/evidence/collect",
        json={"domain": "water_quality", "scenario_name": scenario_name},
    )
    assert collected.status_code == 200
    ev_body = collected.json()
    assert ev_body["count"] == 3
    record_types = {item["metadata_json"]["record_type"] for item in ev_body["items"]}
    assert record_types == {"detected_event", "monitoring_reading"}
    assert all(item["domain"] == "water_quality" for item in ev_body["items"])
    evidence_ids = [item["external_id"] for item in ev_body["items"]]

    # F. Integrated diagnosis
    diag = client.post(
        "/api/v1/assessments/diagnose",
        json={
            "diagnosis_id": "diag-wq-only",
            "evidence_ids": evidence_ids,
            "scenario_name": scenario_name,
            "scenario_domain": "water_quality",
        },
    )
    assert diag.status_code == 200
    d_body = diag.json()
    assert d_body["status"] == "completed"
    assert d_body["details"]["available_domains"] == ["water_quality"]
    assert d_body["details"]["uncertainty_level"] == "HIGH"
    missing_joined = " ".join(d_body["details"]["missing_inputs"])
    assert "water_distribution" in missing_joined
    assert "sewer" in missing_joined
    assert d_body["details"]["requires_human_review"] is True

    # G. Impact assessment
    impact = client.post(
        "/api/v1/assessments/impact",
        json={"impact_id": "imp-wq-only", "diagnosis_id": "diag-wq-only"},
    )
    assert impact.status_code == 200
    i_body = impact.json()
    assert i_body["diagnosis_id"] == "diag-wq-only"
    assert i_body["details"]["requires_human_review"] is True
    assert i_body["details"]["population_impact_status"] == (
        "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"
    )
    assert i_body["details"]["estimated_affected_population"] is None
    assert len(i_body["details"]["investigation_steps"]) >= 2

    with session_factory() as db:
        persisted = db.scalar(
            select(ImpactAssessmentRecord).where(
                ImpactAssessmentRecord.external_id == "imp-wq-only"
            )
        )
        assert persisted is not None
        assert persisted.details["requires_human_review"] is True
