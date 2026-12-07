"""Isolated temporary-SQLite integration tests for FastAPI orchestration endpoints."""

from __future__ import annotations

from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.db.repositories import record_event, upsert_scenario
from app.db.session import _build_engine, get_db, init_db
from app.main import create_app


@pytest.fixture()
def orch_api_env(
    tmp_path: Path,
) -> Generator[tuple[TestClient, sessionmaker[Session], str], None, None]:
    """Provide a TestClient with lifespan-managed persistent SQLite checkpointer."""
    app_db = tmp_path / "api_app.db"
    ckpt_db = tmp_path / "api_ckpt.db"
    ckpt_url = f"sqlite:///{ckpt_db}"

    test_engine = _build_engine(f"sqlite:///{app_db}")
    init_db(test_engine)
    session_factory = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    test_app = create_app(
        init_db_on_startup=False,
        checkpointer_database_url=ckpt_url,
        session_factory=session_factory,
    )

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

    with TestClient(test_app) as client:
        yield client, session_factory, ckpt_url

    test_app.dependency_overrides.clear()
    test_engine.dispose()


def test_start_workflow_rejects_client_id_and_returns_pending_review(
    orch_api_env: tuple[TestClient, sessionmaker[Session], str],
) -> None:
    """POST /workflows/run assigns server workflow_id and pauses for human review."""
    client, session_factory, _ = orch_api_env
    with session_factory() as db:
        scenario = upsert_scenario(
            db, domain="sewer", name="heavy_rainfall", title="Heavy Rainfall"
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

    # Client-supplied workflow_id must be rejected (422)
    bad = client.post(
        "/api/v1/orchestration/workflows/run",
        json={"workflow_id": "client-supplied-id", "domain": "sewer"},
    )
    assert bad.status_code == 422

    started = client.post(
        "/api/v1/orchestration/workflows/run",
        json={"domain": "sewer", "scenario_name": "heavy_rainfall"},
    )
    assert started.status_code == 200
    body = started.json()
    assert body["workflow_id"].startswith("wf-")
    assert body["status"] == "pending_human_review"
    assert body["review_status"] == "pending_review"
    assert body["next_nodes"] == ["human_review"]
    assert body["uncertainty_level"] == "HIGH"
    assert len(body["missing_inputs"]) == 2
    assert body["potential_cross_contamination_risk"] is True
    assert body["population_impact_status"] == "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"
    assert body["requires_human_review"] is True


def test_get_workflow_approve_and_prevent_duplicate_review(
    orch_api_env: tuple[TestClient, sessionmaker[Session], str],
) -> None:
    """GET retrieves checkpointed state; POST /review approves and blocks duplicates."""
    client, session_factory, ckpt_url = orch_api_env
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

    # Unknown workflow -> 404
    assert client.get("/api/v1/orchestration/workflows/wf-does-not-exist").status_code == 404
    assert (
        client.post(
            "/api/v1/orchestration/workflows/wf-does-not-exist/review",
            json={"decision": "approved", "reviewed_by": "op-1"},
        ).status_code
        == 404
    )

    # Checkpointer instance is reused across requests
    assert isinstance(client.app, FastAPI)
    cp_before = client.app.state.checkpointer
    started = client.post("/api/v1/orchestration/workflows/run", json={"domain": "sewer"})
    assert started.status_code == 200
    wf_id = started.json()["workflow_id"]
    assert client.app.state.checkpointer is cp_before

    fetched = client.get(f"/api/v1/orchestration/workflows/{wf_id}")
    assert fetched.status_code == 200
    assert fetched.json()["workflow_id"] == wf_id
    assert fetched.json()["review_status"] == "pending_review"
    assert fetched.json()["next_nodes"] == ["human_review"]

    # Invalid decision -> 422
    invalid_dec = client.post(
        f"/api/v1/orchestration/workflows/{wf_id}/review",
        json={"decision": "auto_execute", "reviewed_by": "op-1"},
    )
    assert invalid_dec.status_code == 422

    # Approve and resume
    approved = client.post(
        f"/api/v1/orchestration/workflows/{wf_id}/review",
        json={
            "decision": "approved",
            "reviewed_by": "operator-alice",
            "reviewer_notes": "Approved for field inspection only.",
        },
    )
    assert approved.status_code == 200
    a_body = approved.json()
    assert a_body["status"] == "approved"
    assert a_body["review_status"] == "approved"
    assert a_body["reviewed_by"] == "operator-alice"
    assert a_body["next_nodes"] == []

    # Duplicate review (and reviewing when not pending) -> 409
    dup_review = client.post(
        f"/api/v1/orchestration/workflows/{wf_id}/review",
        json={"decision": "rejected", "reviewed_by": "operator-bob"},
    )
    assert dup_review.status_code == 409

    # Verify checkpoint persists across a simulated app restart on the same ckpt_db
    restarted_app = create_app(
        init_db_on_startup=False,
        checkpointer_database_url=ckpt_url,
        session_factory=session_factory,
    )
    with TestClient(restarted_app) as restarted_client:
        persisted = restarted_client.get(f"/api/v1/orchestration/workflows/{wf_id}")
        assert persisted.status_code == 200
        assert persisted.json()["review_status"] == "approved"
        assert persisted.json()["reviewed_by"] == "operator-alice"


def test_reject_workflow_and_existing_apis_preserved(
    orch_api_env: tuple[TestClient, sessionmaker[Session], str],
) -> None:
    """POST /review supports rejection and leaves existing APIs unaffected."""
    client, session_factory, _ = orch_api_env
    with session_factory() as db:
        record_event(
            db,
            domain="sewer",
            event_type="risk_alert",
            asset_id="J2",
            severity="CRITICAL",
            summary="Overflow alert",
            detected_at=datetime(2026, 1, 1, 3, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        db.commit()

    wf_id = client.post("/api/v1/orchestration/workflows/run", json={}).json()["workflow_id"]
    rejected = client.post(
        f"/api/v1/orchestration/workflows/{wf_id}/review",
        json={
            "decision": "rejected",
            "reviewed_by": "operator-bob",
            "reviewer_notes": "Sensor calibration in progress.",
        },
    )
    assert rejected.status_code == 200
    r_body = rejected.json()
    assert r_body["status"] == "rejected"
    assert r_body["review_status"] == "rejected"
    assert all(
        action["approved"] is False and action["rejected"] is True
        for action in r_body["recommended_actions"]
    )

    # Existing health and sewer routes remain healthy
    assert client.get("/api/v1/health").status_code == 200
    assert client.get("/api/v1/sewer/health").status_code == 200


def test_ambiguous_scenario_missing_checkpointer_whitespace_and_concurrent_review(
    orch_api_env: tuple[TestClient, sessionmaker[Session], str],
) -> None:
    """Verify 422 on ambiguous scenario/whitespace, 503 on missing CP, and 409 race."""
    client, session_factory, _ = orch_api_env
    with session_factory() as db:
        upsert_scenario(db, domain="sewer", name="ambig_scen", title="Sewer Ambig")
        upsert_scenario(
            db, domain="water_distribution", name="ambig_scen", title="Water Ambig"
        )
        record_event(
            db,
            domain="sewer",
            event_type="risk_alert",
            asset_id="J2",
            severity="HIGH",
            summary="Concurrent review test event",
            detected_at=datetime(2026, 1, 1, 5, 0, tzinfo=UTC),
            source_module="sewer_module",
        )
        db.commit()

    # 1. Ambiguous scenario without domain -> 422
    ambig_resp = client.post(
        "/api/v1/orchestration/workflows/run",
        json={"scenario_name": "ambig_scen"},
    )
    assert ambig_resp.status_code == 422

    # 2. Missing checkpointer (lifespan not entered) -> 503
    uninit_client = TestClient(create_app(init_db_on_startup=False))
    assert (
        uninit_client.post("/api/v1/orchestration/workflows/run", json={}).status_code
        == 503
    )

    # 3. Whitespace-only reviewed_by -> 422
    wf_id = client.post(
        "/api/v1/orchestration/workflows/run",
        json={"domain": "sewer"},
    ).json()["workflow_id"]
    ws_resp = client.post(
        f"/api/v1/orchestration/workflows/{wf_id}/review",
        json={"decision": "approved", "reviewed_by": "   "},
    )
    assert ws_resp.status_code == 422

    # 4. Concurrent duplicate review submissions -> exactly one 200 and one 409
    def _submit(operator: str) -> int:
        resp = client.post(
            f"/api/v1/orchestration/workflows/{wf_id}/review",
            json={"decision": "approved", "reviewed_by": operator},
        )
        return resp.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(_submit, ["operator-1", "operator-2"]))

    assert sorted(statuses) == [200, 409]
