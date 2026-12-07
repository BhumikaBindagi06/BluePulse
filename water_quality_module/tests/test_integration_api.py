from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from water_quality_module.api import router
from water_quality_module.integration import (
    alert_to_ingestion,
    measurement_to_ingestion,
    scenario_to_ingestion,
)


def test_member4_ingestion_adapters_preserve_provenance_and_lifecycle(
    scenario_outputs,
) -> None:
    normal = scenario_outputs["wq-normal"]
    reading = measurement_to_ingestion(normal.measurements[0])
    assert reading["domain"] == "water_quality"
    assert reading["unit"] in {"mg/L", "hours"}
    assert reading["quality_status"] in {"valid", "estimated"}
    metrics = reading["metrics"]
    assert isinstance(metrics, dict)
    provenance = metrics["sensor_provenance"]
    assert isinstance(provenance, dict)
    assert provenance["scenario_id"] == "wq-normal"
    assert isinstance(reading["source_id"], str) and reading["source_id"]
    assert isinstance(reading["idempotency_key"], str) and len(reading["idempotency_key"]) <= 128

    failure = scenario_outputs["wq-dosing-failure"]
    event = alert_to_ingestion(failure.alerts[0])
    assert event["status"] == "open"
    details = event["details"]
    assert isinstance(details, dict)
    assert details["module_lifecycle_status"] == "generated"
    assert event["domain"] == "water_quality"
    assert event["source_id"] == failure.alerts[0].alert_id
    assert event["idempotency_key"] == f"wq-a:{failure.alerts[0].alert_id}"


def test_member4_adapters_distinct_keys_and_scenario_conversion(
    module_config,
    scenario_outputs,
) -> None:
    normal = scenario_outputs["wq-normal"]
    # Distinct measurement types at the same location and timestamp do not collide
    cl_m = next(
        m
        for m in normal.measurements
        if m.location_id == "10" and m.measurement_type == "chlorine_residual"
    )
    age_m = cl_m.model_copy(update={"measurement_type": "water_age", "unit": "hours"})
    cl_req = measurement_to_ingestion(cl_m)
    age_req = measurement_to_ingestion(age_m)
    assert cl_req["idempotency_key"] != age_req["idempotency_key"]
    assert cl_req["source_id"] != age_req["source_id"]

    # Replaying the same measurement produces the exact same idempotency_key
    assert measurement_to_ingestion(cl_m)["idempotency_key"] == cl_req["idempotency_key"]

    # Distinct alerts do not collide, and replaying the same alert is idempotent
    failure = scenario_outputs["wq-dosing-failure"]
    a1 = failure.alerts[0]
    a2 = a1.model_copy(update={"alert_id": "alt-alert-id-2", "detection_method": "rolling_zscore"})
    assert alert_to_ingestion(a1)["idempotency_key"] == alert_to_ingestion(a1)["idempotency_key"]
    assert alert_to_ingestion(a1)["idempotency_key"] != alert_to_ingestion(a2)["idempotency_key"]
    assert alert_to_ingestion(a1)["source_id"] != alert_to_ingestion(a2)["source_id"]

    # Scenario conversion supports both ScenarioConfig and ScenarioManifest
    cfg_req = scenario_to_ingestion(module_config.scenarios[0])
    assert cfg_req["domain"] == "water_quality"
    assert cfg_req["name"] == module_config.scenarios[0].scenario_id
    assert cfg_req["source_module"] == "water_quality_module"

    manifest_req = scenario_to_ingestion(normal.manifest)
    assert manifest_req["domain"] == "water_quality"
    assert manifest_req["name"] == normal.manifest.scenario_id
    assert manifest_req["model_version"] == normal.manifest.model_version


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
