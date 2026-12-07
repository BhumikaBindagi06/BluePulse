"""Tests for the live WNTR topology and simulation API."""

from fastapi.testclient import TestClient

from app.main import app


def test_water_network_endpoint_returns_four_zones_and_connected_assets() -> None:
    response = TestClient(app).get("/api/v1/water-distribution/network")

    assert response.status_code == 200
    network = response.json()
    assert len(network["zones"]) == 4
    assert len(network["junctions"]) == 30
    assert len(network["pipes"]) == 29
    assert {zone["id"] for zone in network["zones"]} == {
        "residential",
        "commercial",
        "industrial",
        "mixed_use",
    }


def test_runtime_simulation_returns_wntr_results_and_fault_comparison() -> None:
    client = TestClient(app)
    baseline_response = client.post(
        "/api/v1/water-distribution/simulations",
        json={"scenario_id": "baseline"},
    )
    assert baseline_response.status_code == 200
    baseline = baseline_response.json()
    assert baseline["source"] == "simulation"
    assert baseline["simulation"]["metadata"]["duration_seconds"] == 86400
    assert len({row["elapsed_seconds"] for row in baseline["simulation"]["records"]}) == 97
    assert baseline["simulation"]["warnings"] == []
    assert baseline["sensors"]

    fault_response = client.post(
        "/api/v1/water-distribution/simulations",
        json={"scenario_id": "synthetic-demand-surge-01"},
    )
    assert fault_response.status_code == 200
    fault = fault_response.json()
    assert fault["scenario"]["fault_type"] == "demand_surge"
    assert fault["comparisons"]
    target_pressure = next(
        row
        for row in fault["comparisons"]
        if row["elapsed_seconds"] == fault["scenario"]["start_time_seconds"]
        and row["asset_type"] == "junction"
        and row["asset_id"] == "J-M03"
        and row["metric"] == "pressure"
    )
    assert target_pressure["affected"] is True
    assert target_pressure["delta"] < 0


def test_runtime_simulation_rejects_unknown_scenario() -> None:
    response = TestClient(app).post(
        "/api/v1/water-distribution/simulations",
        json={"scenario_id": "not-configured"},
    )

    assert response.status_code == 404
    assert "Unknown water-distribution scenario" in response.json()["detail"]
