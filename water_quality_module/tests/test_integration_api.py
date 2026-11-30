from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from water_quality_module.api import router
from water_quality_module.integration import (
    alert_to_ingestion,
    measurement_to_ingestion,
)


def test_member4_ingestion_adapters_preserve_provenance_and_lifecycle(
    scenario_outputs,
) -> None:
    normal = scenario_outputs["wq-normal"]
    reading = measurement_to_ingestion(normal.measurements[0])
    assert reading["domain"] == "water_quality"
    assert reading["unit"] in {"mg/L", "hours"}
    assert reading["quality_status"] in {"valid", "estimated"}
    assert reading["metrics"]["sensor_provenance"]["scenario_id"] == "wq-normal"

    failure = scenario_outputs["wq-dosing-failure"]
    event = alert_to_ingestion(failure.alerts[0])
    assert event["status"] == "open"
    assert event["details"]["module_lifecycle_status"] == "generated"
    assert event["domain"] == "water_quality"


def test_quality_router_health_and_scenario_listing() -> None:
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    health = client.get("/api/v1/quality/health")
    scenarios = client.get("/api/v1/quality/scenarios")
    assert health.status_code == 200
    assert health.json()["status"] == "ready"
    assert scenarios.status_code == 200
    assert {item["scenario_id"] for item in scenarios.json()} == {
        "wq-normal",
        "wq-dosing-failure",
        "wq-low-cl-high-age",
        "wq-simulated-contamination",
    }
    measurements = client.get(
        "/api/v1/quality/measurements",
        params={
            "scenario_id": "wq-normal",
            "location_id": "10",
            "measurement_type": "chlorine_residual",
            "limit": 1,
        },
    )
    assert measurements.status_code == 200
    assert measurements.json()["total"] > 0
    assert len(measurements.json()["items"]) == 1
    assert measurements.json()["items"][0]["synthetic"] is True
    assert client.get(
        "/api/v1/quality/scenarios/wq-normal/water-age"
    ).status_code == 200
    assert client.get("/api/v1/quality/measurements?scenario_id=invalid").status_code == 404
