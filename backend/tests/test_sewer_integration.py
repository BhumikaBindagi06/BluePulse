"""Integration tests for the mounted Member 3 sewer router and backend health."""

from fastapi.testclient import TestClient

from app.main import app


def test_backend_health_preserved() -> None:
    """GET /api/v1/health remains available after mounting the sewer router."""
    client = TestClient(app)
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["database"] == "ok"


def test_sewer_health_endpoint() -> None:
    """GET /api/v1/sewer/health is mounted without a duplicate /api/v1 prefix."""
    client = TestClient(app)
    response = client.get("/api/v1/sewer/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "healthy"
    assert len(payload["configured_scenarios"]) == 6
    assert len(payload["simulated_scenarios_ready"]) == 6


def test_sewer_scenarios_endpoint() -> None:
    """GET /api/v1/sewer/scenarios returns the 6 configured hydraulic scenarios."""
    client = TestClient(app)
    response = client.get("/api/v1/sewer/scenarios")
    assert response.status_code == 200
    scenarios = response.json()
    assert isinstance(scenarios, list)
    assert len(scenarios) == 6
    names = {item["name"] for item in scenarios}
    assert "normal" in names
    assert "heavy_rainfall" in names


def test_sewer_readings_endpoint() -> None:
    """GET /api/v1/sewer/readings/{scenario} returns paginated telemetry and 404 on unknown."""
    client = TestClient(app)
    response = client.get("/api/v1/sewer/readings/normal?limit=5&offset=0&resolution=step")
    assert response.status_code == 200
    payload = response.json()
    assert payload["scenario"] == "normal"
    assert payload["resolution"] == "step"
    assert payload["offset"] == 0
    assert payload["returned_records"] == 5
    assert len(payload["records"]) == 5
    assert payload["total_records"] > 0

    missing = client.get("/api/v1/sewer/readings/nonexistent_scenario")
    assert missing.status_code == 404


def test_sewer_anomalies_endpoint() -> None:
    """GET /api/v1/sewer/anomalies/{scenario} returns matching anomaly alerts."""
    client = TestClient(app)
    response = client.get("/api/v1/sewer/anomalies/heavy_rainfall?limit=10")
    assert response.status_code == 200
    payload = response.json()
    assert payload["scenario"] == "heavy_rainfall"
    assert payload["returned_alerts"] <= 10
    assert payload["total_matching_alerts"] >= payload["returned_alerts"]
    assert isinstance(payload["alerts"], list)


def test_sewer_risk_endpoint() -> None:
    """GET /api/v1/sewer/risk/{scenario} returns network and asset risk summary."""
    client = TestClient(app)
    response = client.get("/api/v1/sewer/risk/normal")
    assert response.status_code == 200
    payload = response.json()
    assert "network_max_risk_score" in payload
    assert "network_highest_status" in payload
    assert isinstance(payload["asset_summaries"], list)


def test_sewer_integration_schemas_endpoint() -> None:
    """GET /api/v1/sewer/schemas/integration documents Member 1/2/3 contracts."""
    client = TestClient(app)
    response = client.get("/api/v1/sewer/schemas/integration")
    assert response.status_code == 200
    payload = response.json()
    assert payload["module"] == "BluePulse Member 3 - Sewer & Sanitation"
    assert "endpoints" in payload
    assert "required_from_member_1" in payload
    assert "required_from_member_2" in payload


def test_sewer_spatial_proximity_missing_inputs() -> None:
    """POST /api/v1/sewer/spatial/proximity safely reports awaiting Member 1 data."""
    client = TestClient(app)
    response = client.post("/api/v1/sewer/spatial/proximity", json={})
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "awaiting_member1_water_network_data"
    assert payload["proximity_pairs"] == []
    assert payload["sewer_inp_coordinate_metadata"]["is_schematic_unprojected"] is True


def test_sewer_cross_contamination_missing_external_inputs() -> None:
    """POST /api/v1/sewer/cross-contamination/assess tracks missing inputs without confirming."""
    client = TestClient(app)
    response = client.post(
        "/api/v1/sewer/cross-contamination/assess",
        json={
            "sewer_asset_id": "J2",
            "timestamp": "2026-01-01T04:24:01",
            "sewer_hydraulic_state": "FLOODING_SIMULATED",
            "sewer_risk_score": 90.0,
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["status_label"] == "INSUFFICIENT_DATA_AWAITING_TEAM_INPUTS"
    assert payload["investigation_priority"] == "INDETERMINATE_AWAITING_TEAM_INPUTS"
    assert payload["uncertainty_level"] == "HIGH"
    assert payload["input_completeness_pct"] == 20.0
    assert len(payload["missing_inputs"]) == 4
    assert "never proves actual drinking-water contamination" in payload["disclaimer"].lower()
