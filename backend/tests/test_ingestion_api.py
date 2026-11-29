"""Isolated temporary-SQLite integration tests for the Data Ingestion API."""

from __future__ import annotations

from collections.abc import Generator
from pathlib import Path

import pytest
from bluepulse_contracts import EvidenceItem
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import DetectedEvent, MonitoringReading
from app.db.repositories import record_evidence
from app.db.session import _build_engine, get_db, init_db
from app.main import create_app


@pytest.fixture()
def api_env(tmp_path: Path) -> Generator[tuple[TestClient, sessionmaker[Session]], None, None]:
    """Provide a TestClient wired to an isolated temporary SQLite database."""
    db_path = tmp_path / "ingestion_test.db"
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


def test_scenario_upsert_and_duplicate_handling(
    api_env: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """POST /api/v1/ingestion/scenarios creates and updates by (domain, name)."""
    client, _ = api_env
    first = client.post(
        "/api/v1/ingestion/scenarios",
        json={
            "domain": "sewer",
            "name": "heavy_rainfall",
            "title": "Heavy Rainfall",
            "source_module": "sewer_module",
            "metadata_json": {"peak_mm_hr": 60},
        },
    )
    assert first.status_code == 200
    first_id = first.json()["id"]

    updated = client.post(
        "/api/v1/ingestion/scenarios",
        json={
            "domain": "sewer",
            "name": "heavy_rainfall",
            "title": "Heavy Rainfall Updated",
            "source_module": "sewer_module",
            "metadata_json": {"peak_mm_hr": 65},
        },
    )
    assert updated.status_code == 200
    assert updated.json()["id"] == first_id
    assert updated.json()["title"] == "Heavy Rainfall Updated"

    # Same name in a different domain creates a separate scenario
    water = client.post(
        "/api/v1/ingestion/scenarios",
        json={
            "domain": "water_distribution",
            "name": "heavy_rainfall",
            "title": "Water Distribution High Demand",
            "source_module": "member1_water",
        },
    )
    assert water.status_code == 200
    assert water.json()["id"] != first_id


def test_readings_multi_domain_utc_idempotency_and_conflict(
    api_env: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """POST /readings supports all 3 domains, UTC conversion, dedup, and 409 conflict."""
    client, _ = api_env
    client.post(
        "/api/v1/ingestion/scenarios",
        json={"domain": "sewer", "name": "normal", "title": "Normal"},
    )

    sewer_payload = {
        "domain": "sewer",
        "scenario_name": "normal",
        "asset_id": "J2",
        "asset_type": "junction",
        "recorded_at": "2026-01-01T05:30:00+05:30",  # 00:00:00Z
        "source_module": "sewer_module",
        "unit": "SI",
        "metrics": {"depth_m": 0.45, "flooding_cms": 0.0},
        "idempotency_key": "sewer-j2-t0",
    }
    r1 = client.post("/api/v1/ingestion/readings", json=sewer_payload)
    assert r1.status_code == 200
    assert r1.json()["recorded_at"].startswith("2026-01-01T00:00:00")

    # Identical repeat returns existing record
    r1_dup = client.post("/api/v1/ingestion/readings", json=sewer_payload)
    assert r1_dup.status_code == 200
    assert r1_dup.json()["id"] == r1.json()["id"]

    # Reusing same idempotency_key with conflicting metrics returns 409 without overwriting
    conflict_payload = {**sewer_payload, "metrics": {"depth_m": 9.99}}
    conflict = client.post("/api/v1/ingestion/readings", json=conflict_payload)
    assert conflict.status_code == 409

    # Water distribution & water quality readings
    r_water = client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "water_distribution",
            "asset_id": "W_PIPE_1",
            "recorded_at": "2026-01-01T00:05:00Z",
            "source_module": "member1_water",
            "unit": "bar",
            "metrics": {"pressure_bar": 0.35},
        },
    )
    r_quality = client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "water_quality",
            "asset_id": "WQ_1",
            "recorded_at": "2026-01-01T00:10:00Z",
            "source_module": "member2_quality",
            "unit": "mg/L",
            "metrics": {"chlorine_residual_mg_l": 0.11, "turbidity_ntu": 5.8},
        },
    )
    assert r_water.status_code == 200
    assert r_quality.status_code == 200

    # Filtering, ordering (recorded_at DESC), and pagination
    listing = client.get("/api/v1/ingestion/readings?limit=2&offset=0")
    assert listing.status_code == 200
    body = listing.json()
    assert body["total"] == 3
    assert len(body["items"]) == 2
    assert body["items"][0]["asset_id"] == "WQ_1"
    assert body["items"][1]["asset_id"] == "W_PIPE_1"

    filtered = client.get("/api/v1/ingestion/readings?domain=sewer&scenario_name=normal")
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert filtered.json()["items"][0]["metrics"]["depth_m"] == 0.45


def test_events_multi_links_validation_and_rollback(
    api_env: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """POST/GET /events links multiple readings/evidence, validates FKs, and rolls back."""
    client, session_factory = api_env
    client.post(
        "/api/v1/ingestion/scenarios",
        json={"domain": "sewer", "name": "severe_blockage", "title": "Severe Blockage"},
    )
    r1 = client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "sewer",
            "scenario_name": "severe_blockage",
            "asset_id": "J2",
            "recorded_at": "2026-01-01T01:00:00Z",
            "source_module": "sewer_module",
            "metrics": {"depth_m": 1.9},
        },
    ).json()
    r2 = client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "water_quality",
            "asset_id": "WQ_2",
            "recorded_at": "2026-01-01T01:05:00Z",
            "source_module": "member2_quality",
            "metrics": {"turbidity_ntu": 6.4},
        },
    ).json()

    with session_factory() as db:
        record_evidence(
            db,
            EvidenceItem(id="ev-int-1", source="sewer_module", summary="J2 flooding"),
            domain="integrated",
        )
        db.commit()

    # Unknown reading_id -> 404
    missing_reading = client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "integrated",
            "event_type": "risk_alert",
            "asset_id": "J2",
            "severity": "HIGH",
            "summary": "Missing reading test",
            "detected_at": "2026-01-01T01:05:00Z",
            "source_module": "integration",
            "reading_ids": [999999],
        },
    )
    assert missing_reading.status_code == 404

    # Incompatible domain between event ('sewer') and reading r2 ('water_quality') -> 422
    incompatible = client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "scenario_name": "severe_blockage",
            "event_type": "anomaly",
            "asset_id": "J2",
            "severity": "HIGH",
            "summary": "Incompatible domain test",
            "detected_at": "2026-01-01T01:05:00Z",
            "source_module": "sewer_module",
            "reading_ids": [r2["id"]],
        },
    )
    assert incompatible.status_code == 422

    # Valid integrated event linking multiple readings (sewer + water_quality) and evidence
    event_payload = {
        "domain": "integrated",
        "event_type": "risk_alert",
        "asset_id": "J2",
        "severity": "CRITICAL",
        "summary": "Cross-domain surcharge and turbidity spike",
        "detected_at": "2026-01-01T01:05:00Z",
        "source_module": "integration",
        "reading_ids": [r1["id"], r2["id"]],
        "evidence_ids": ["ev-int-1"],
        "details": {"uncertainty_level": "MODERATE"},
        "idempotency_key": "evt-integrated-1",
    }
    created = client.post("/api/v1/ingestion/events", json=event_payload)
    assert created.status_code == 200
    body = created.json()
    assert set(body["reading_ids"]) == {r1["id"], r2["id"]}
    assert body["evidence_ids"] == ["ev-int-1"]

    # Repeated identical submission returns same event without duplicating
    dup = client.post("/api/v1/ingestion/events", json=event_payload)
    assert dup.status_code == 200
    assert dup.json()["id"] == body["id"]

    # Conflicting idempotency key returns 409 and rolls back cleanly
    conflict = client.post(
        "/api/v1/ingestion/events",
        json={**event_payload, "severity": "LOW"},
    )
    assert conflict.status_code == 409

    with session_factory() as db:
        assert int(db.scalar(select(func.count(DetectedEvent.id))) or 0) == 1
        assert int(db.scalar(select(func.count(MonitoringReading.id))) or 0) == 2

    # GET /events filtering and pagination
    listed = client.get("/api/v1/ingestion/events?domain=integrated&severity=CRITICAL")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["id"] == body["id"]


def test_events_missing_evidence_unknown_scenario_and_scenario_mismatch(
    api_env: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """Verify 404 for unknown scenario/evidence and 422 for scenario_id mismatch."""
    client, _ = api_env
    client.post(
        "/api/v1/ingestion/scenarios",
        json={"domain": "sewer", "name": "scenario_a", "title": "Scenario A"},
    )
    client.post(
        "/api/v1/ingestion/scenarios",
        json={"domain": "sewer", "name": "scenario_b", "title": "Scenario B"},
    )
    reading_a = client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "sewer",
            "scenario_name": "scenario_a",
            "asset_id": "J1",
            "recorded_at": "2026-01-01T01:00:00Z",
            "source_module": "sewer_module",
            "metrics": {"depth_m": 0.4},
        },
    ).json()

    # 404 when reading references unknown scenario
    unknown_r_scen = client.post(
        "/api/v1/ingestion/readings",
        json={
            "domain": "sewer",
            "scenario_name": "does_not_exist",
            "asset_id": "J1",
            "recorded_at": "2026-01-01T01:05:00Z",
            "source_module": "sewer_module",
            "metrics": {"depth_m": 0.4},
        },
    )
    assert unknown_r_scen.status_code == 404

    # 404 when event references unknown scenario
    unknown_e_scen = client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "scenario_name": "does_not_exist",
            "event_type": "anomaly",
            "asset_id": "J1",
            "severity": "LOW",
            "summary": "Unknown scenario",
            "detected_at": "2026-01-01T01:05:00Z",
            "source_module": "sewer_module",
        },
    )
    assert unknown_e_scen.status_code == 404

    # 404 when event references nonexistent evidence_id
    missing_ev = client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "scenario_name": "scenario_a",
            "event_type": "anomaly",
            "asset_id": "J1",
            "severity": "LOW",
            "summary": "Missing evidence",
            "detected_at": "2026-01-01T01:05:00Z",
            "source_module": "sewer_module",
            "evidence_ids": ["ev-missing-999"],
        },
    )
    assert missing_ev.status_code == 404

    # 422 when event (scenario_b) links reading from scenario_a
    mismatched = client.post(
        "/api/v1/ingestion/events",
        json={
            "domain": "sewer",
            "scenario_name": "scenario_b",
            "event_type": "anomaly",
            "asset_id": "J1",
            "severity": "HIGH",
            "summary": "Scenario mismatch",
            "detected_at": "2026-01-01T01:05:00Z",
            "source_module": "sewer_module",
            "reading_ids": [reading_a["id"]],
        },
    )
    assert mismatched.status_code == 422


def test_readings_time_asset_filters_and_events_pagination_ordering(
    api_env: tuple[TestClient, sessionmaker[Session]],
) -> None:
    """Verify GET /readings time/asset filters and GET /events DESC ordering + pagination."""
    client, _ = api_env
    for idx, (asset, ts) in enumerate(
        [
            ("J1", "2026-01-01T01:00:00Z"),
            ("J2", "2026-01-01T02:00:00Z"),
            ("J1", "2026-01-01T03:00:00Z"),
        ],
        start=1,
    ):
        resp = client.post(
            "/api/v1/ingestion/readings",
            json={
                "domain": "sewer",
                "asset_id": asset,
                "recorded_at": ts,
                "source_module": "sewer_module",
                "metrics": {"depth_m": 0.1 * idx},
            },
        )
        assert resp.status_code == 200

    filtered_r = client.get(
        "/api/v1/ingestion/readings"
        "?asset_id=J1"
        "&start_time=2026-01-01T00:30:00Z"
        "&end_time=2026-01-01T02:30:00Z"
    )
    assert filtered_r.status_code == 200
    r_body = filtered_r.json()
    assert r_body["total"] == 1
    assert r_body["items"][0]["asset_id"] == "J1"
    assert r_body["items"][0]["recorded_at"].startswith("2026-01-01T01:00:00")

    for label, ts in [
        ("oldest", "2026-01-01T01:00:00Z"),
        ("middle", "2026-01-01T02:00:00Z"),
        ("newest", "2026-01-01T03:00:00Z"),
    ]:
        resp = client.post(
            "/api/v1/ingestion/events",
            json={
                "domain": "sewer",
                "event_type": "anomaly",
                "asset_id": "J1",
                "severity": "MODERATE",
                "summary": label,
                "detected_at": ts,
                "source_module": "sewer_module",
            },
        )
        assert resp.status_code == 200

    page1 = client.get("/api/v1/ingestion/events?limit=2&offset=0")
    page2 = client.get("/api/v1/ingestion/events?limit=2&offset=2")
    assert page1.status_code == 200
    assert page2.status_code == 200
    p1 = page1.json()
    p2 = page2.json()
    assert p1["total"] == 3
    assert [item["summary"] for item in p1["items"]] == ["newest", "middle"]
    assert [item["summary"] for item in p2["items"]] == ["oldest"]
