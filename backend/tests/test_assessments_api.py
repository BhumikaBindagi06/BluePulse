"""Isolated temporary-SQLite tests for Evidence, Diagnosis, and Impact APIs."""

from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.db.session import _build_engine, get_db, init_db
from app.main import create_app


@pytest.fixture()
def assessment_client(tmp_path: Path) -> Generator[TestClient, None, None]:
    """Provide a TestClient wired to an isolated temporary SQLite database."""
    db_path = tmp_path / "assessments_test.db"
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
        yield client
    finally:
        test_app.dependency_overrides.clear()
        test_engine.dispose()


def test_sewer_only_diagnosis_and_impact_high_uncertainty(
    assessment_client: TestClient,
) -> None:
    """Sewer-only evidence yields HIGH uncertainty, missing inputs, and human review."""
    evt = assessment_client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "event_type": "risk_alert",
            "asset_id": "J2",
            "severity": "HIGH",
            "summary": "Sewer surcharge at J2",
            "detected_at": "2026-01-01T02:00:00Z",
            "source_module": "sewer_module",
        },
    )
    assert evt.status_code == 200
    event_id = evt.json()["id"]

    collected = assessment_client.post(
        "/api/v1/assessments/evidence/collect",
        json={"event_ids": [event_id]},
    )
    assert collected.status_code == 200
    assert collected.json()["count"] == 1
    ev_id = collected.json()["items"][0]["external_id"]

    # Repeat collection is idempotent
    collected_again = assessment_client.post(
        "/api/v1/assessments/evidence/collect",
        json={"event_ids": [event_id]},
    )
    assert collected_again.status_code == 200
    assert collected_again.json()["items"][0]["id"] == collected.json()["items"][0]["id"]

    diag = assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={"diagnosis_id": "diag-sewer-only", "evidence_ids": [ev_id]},
    )
    assert diag.status_code == 200
    d_body = diag.json()
    assert d_body["confidence"] == 0.3
    assert d_body["details"]["available_domains"] == ["sewer"]
    assert d_body["details"]["uncertainty_level"] == "HIGH"
    assert len(d_body["details"]["missing_inputs"]) == 2
    assert d_body["details"]["requires_human_review"] is True
    assert "never confirms actual" in d_body["details"]["disclaimer"].lower()

    impact = assessment_client.post(
        "/api/v1/assessments/impact",
        json={"impact_id": "imp-sewer-only", "diagnosis_id": "diag-sewer-only"},
    )
    assert impact.status_code == 200
    i_body = impact.json()
    # 38 (HIGH) + 10 (1 core domain) + 6 (0.3 * 20) = 54.0 -> high
    assert i_body["details"]["priority_score"] == 54.0
    assert i_body["severity"] == "high"
    assert i_body["details"]["population_impact_status"] == (
        "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"
    )
    assert i_body["details"]["estimated_affected_population"] is None
    assert i_body["details"]["requires_human_review"] is True
    assert len(i_body["details"]["investigation_steps"]) >= 2


def test_multi_domain_synthetic_diagnosis_and_prioritised_retrieval(
    assessment_client: TestClient,
) -> None:
    """Multi-domain synthetic evidence reduces uncertainty and raises priority score."""
    r_sewer = assessment_client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "sewer",
            "asset_id": "J2",
            "recorded_at": "2026-01-01T04:00:00Z",
            "source_module": "sewer_module",
            "metrics": {"depth_m": 2.0},
        },
    ).json()
    r_water = assessment_client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "water_distribution",
            "asset_id": "SYNTHETIC_W_1",
            "recorded_at": "2026-01-01T04:01:00Z",
            "source_module": "synthetic_member1",
            "metrics": {"water_pressure_bar": 0.1},
        },
    ).json()
    r_wq = assessment_client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "water_quality",
            "asset_id": "SYNTHETIC_WQ_1",
            "recorded_at": "2026-01-01T04:02:00Z",
            "source_module": "synthetic_member2",
            "metrics": {"chlorine_residual_mg_l": 0.08, "turbidity_ntu": 6.4},
        },
    ).json()
    evt_crit = assessment_client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "event_type": "risk_alert",
            "asset_id": "J2",
            "severity": "CRITICAL",
            "summary": "Flooding simulated at J2",
            "detected_at": "2026-01-01T04:02:00Z",
            "source_module": "sewer_module",
            "reading_ids": [r_sewer["id"]],
        },
    ).json()

    collected = assessment_client.post(
        "/api/v1/assessments/evidence/collect",
        json={
            "event_ids": [evt_crit["id"]],
            "reading_ids": [r_water["id"], r_wq["id"]],
        },
    )
    assert collected.status_code == 200
    ev_ids = [item["external_id"] for item in collected.json()["items"]]
    assert len(ev_ids) == 3

    diag = assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={"diagnosis_id": "diag-multi-domain", "evidence_ids": ev_ids},
    )
    assert diag.status_code == 200
    d_body = diag.json()
    assert d_body["confidence"] == 0.9
    assert d_body["details"]["uncertainty_level"] == "LOW"
    assert d_body["details"]["missing_inputs"] == []
    assert d_body["details"]["potential_cross_contamination_risk"] is True

    imp_high = assessment_client.post(
        "/api/v1/assessments/impact",
        json={"impact_id": "imp-multi-high", "diagnosis_id": "diag-multi-domain"},
    )
    assert imp_high.status_code == 200
    # 50 (CRITICAL) + 30 (3 core domains) + 18 (0.9 * 20) = 98.0 -> critical
    assert imp_high.json()["details"]["priority_score"] == 98.0
    assert imp_high.json()["severity"] == "critical"

    # Also create a low-priority diagnosis (empty evidence) to verify ordering
    assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={"diagnosis_id": "diag-empty", "evidence_ids": []},
    )
    assessment_client.post(
        "/api/v1/assessments/impact",
        json={"impact_id": "imp-low", "diagnosis_id": "diag-empty"},
    )

    fetched_diag = assessment_client.get("/api/v1/assessments/diagnoses/diag-multi-domain")
    assert fetched_diag.status_code == 200
    assert fetched_diag.json()["diagnosis_id"] == "diag-multi-domain"

    listed_impacts = assessment_client.get("/api/v1/assessments/impacts")
    assert listed_impacts.status_code == 200
    items = listed_impacts.json()["items"]
    assert listed_impacts.json()["total"] == 2
    assert [item["impact_id"] for item in items] == ["imp-multi-high", "imp-low"]


def test_assessment_endpoints_404_on_invalid_ids(
    assessment_client: TestClient,
) -> None:
    """Assessment endpoints return 404 for nonexistent event, evidence, or diagnosis IDs."""
    assert (
        assessment_client.post(
            "/api/v1/assessments/evidence/collect",
            json={"event_ids": [99999]},
        ).status_code
        == 404
    )
    assert (
        assessment_client.post(
            "/api/v1/assessments/diagnose",
            json={"diagnosis_id": "diag-bad", "evidence_ids": ["ev-missing"]},
        ).status_code
        == 404
    )
    assert (
        assessment_client.post(
            "/api/v1/assessments/impact",
            json={"impact_id": "imp-bad", "diagnosis_id": "diag-nonexistent"},
        ).status_code
        == 404
    )
    assert (
        assessment_client.get("/api/v1/assessments/diagnoses/diag-nonexistent").status_code
        == 404
    )
    assert (
        assessment_client.post(
            "/api/v1/assessments/evidence/collect",
            json={"scenario_name": "unknown_scenario"},
        ).status_code
        == 404
    )
    assert (
        assessment_client.post(
            "/api/v1/assessments/diagnose",
            json={"diagnosis_id": "diag-unknown-scen", "scenario_name": "unknown_scenario"},
        ).status_code
        == 404
    )


def test_ambiguous_scenario_and_idempotency_conflicts_and_impact_pagination(
    assessment_client: TestClient,
) -> None:
    """Verify 422 on ambiguous scenario, 409 on diagnosis/impact conflict, and pagination."""
    assessment_client.post(
        "/api/v1/ingestion/scenarios",
        json={"domain": "sewer", "name": "shared_name", "title": "Sewer Shared"},
    )
    assessment_client.post(
        "/api/v1/ingestion/scenarios",
        json={
            "domain": "water_distribution",
            "name": "shared_name",
            "title": "Water Shared",
        },
    )

    # Ambiguous without domain -> 422
    ambig_collect = assessment_client.post(
        "/api/v1/assessments/evidence/collect",
        json={"scenario_name": "shared_name"},
    )
    assert ambig_collect.status_code == 422

    ambig_diag = assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={"diagnosis_id": "diag-ambig", "scenario_name": "shared_name"},
    )
    assert ambig_diag.status_code == 422

    # Explicit scenario_domain resolves cleanly -> 200
    ev_resp = assessment_client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "scenario_name": "shared_name",
            "event_type": "risk_alert",
            "asset_id": "J2",
            "severity": "CRITICAL",
            "summary": "Critical overflow",
            "detected_at": "2026-01-01T03:00:00Z",
            "source_module": "sewer_module",
        },
    )
    assert ev_resp.status_code == 200
    collected = assessment_client.post(
        "/api/v1/assessments/evidence/collect",
        json={"domain": "sewer", "scenario_name": "shared_name"},
    )
    assert collected.status_code == 200
    ev_id = collected.json()["items"][0]["external_id"]

    # Diagnosis idempotent replay succeeds, conflicting evidence_ids returns 409
    d_ok = assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={
            "diagnosis_id": "diag-conflict-test",
            "evidence_ids": [ev_id],
            "scenario_name": "shared_name",
            "scenario_domain": "sewer",
        },
    )
    assert d_ok.status_code == 200
    d_replay = assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={
            "diagnosis_id": "diag-conflict-test",
            "evidence_ids": [ev_id],
            "scenario_name": "shared_name",
            "scenario_domain": "sewer",
        },
    )
    assert d_replay.status_code == 200
    assert d_replay.json()["id"] == d_ok.json()["id"]

    d_conflict = assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={
            "diagnosis_id": "diag-conflict-test",
            "evidence_ids": [],
            "scenario_name": "shared_name",
            "scenario_domain": "sewer",
        },
    )
    assert d_conflict.status_code == 409

    # Impact idempotent replay succeeds, conflicting affected_components returns 409
    i_ok = assessment_client.post(
        "/api/v1/assessments/impact",
        json={
            "impact_id": "imp-conflict-test",
            "diagnosis_id": "diag-conflict-test",
            "affected_components": ["J2"],
        },
    )
    assert i_ok.status_code == 200
    i_replay = assessment_client.post(
        "/api/v1/assessments/impact",
        json={
            "impact_id": "imp-conflict-test",
            "diagnosis_id": "diag-conflict-test",
            "affected_components": ["J2"],
        },
    )
    assert i_replay.status_code == 200
    i_conflict = assessment_client.post(
        "/api/v1/assessments/impact",
        json={
            "impact_id": "imp-conflict-test",
            "diagnosis_id": "diag-conflict-test",
            "affected_components": ["J1"],
        },
    )
    assert i_conflict.status_code == 409

    # Second low-severity impact for filter + pagination check
    assessment_client.post(
        "/api/v1/assessments/diagnose",
        json={"diagnosis_id": "diag-low-only", "evidence_ids": []},
    )
    assessment_client.post(
        "/api/v1/assessments/impact",
        json={"impact_id": "imp-low-only", "diagnosis_id": "diag-low-only"},
    )

    filtered = assessment_client.get("/api/v1/assessments/impacts?severity=high")
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert filtered.json()["items"][0]["impact_id"] == "imp-conflict-test"

    page = assessment_client.get("/api/v1/assessments/impacts?limit=1&offset=1")
    assert page.status_code == 200
    assert page.json()["total"] == 2
    assert len(page.json()["items"]) == 1
    assert page.json()["items"][0]["impact_id"] == "imp-low-only"
