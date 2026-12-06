from __future__ import annotations

from datetime import timedelta

from water_quality_module.config import find_scenario
from water_quality_module.detection import detect_alerts
from water_quality_module.schemas import MeasurementRecord, SensorProvenance


def test_normal_baseline_alert_event_rate_is_reported(scenario_outputs) -> None:
    output = scenario_outputs["wq-normal"]
    rate = output.detector_evaluation["alert_event_rate_per_100_measurements"]
    assert rate is not None
    assert rate < 5.0
    assert output.detector_evaluation["precision"] is None
    assert "no injected chlorine fault window" in output.evaluation_note


def test_threshold_alert_has_location_age_neighbour_and_lifecycle(scenario_outputs) -> None:
    output = scenario_outputs["wq-dosing-failure"]
    evaluation = output.detector_evaluation
    alert = next(
        item
        for item in output.alerts
        if item.location_id == "10" and item.detection_method == "threshold"
    )
    assert alert.status == "generated"
    assert alert.severity == "critical"
    assert "water_age_hours" in alert.evidence
    assert "neighbouring_chlorine_mg_l" in alert.evidence
    assert alert.sensor_provenance.location_id == alert.location_id
    assert evaluation["alerts_inside_fault_window"] + evaluation[
        "alerts_outside_fault_window"
    ] == evaluation["alert_episode_count"]
    assert evaluation["precision"] == evaluation["alerts_inside_fault_window"] / (
        evaluation["alerts_inside_fault_window"]
        + evaluation["alerts_outside_fault_window"]
    )
    assert "count against this strict-window metric" in output.evaluation_note


def test_rolling_zscore_skips_flat_series_without_false_certainty(module_config) -> None:
    scenario = find_scenario(module_config, "wq-normal")
    provenance = SensorProvenance(
        sensor_id="simulation-10",
        location_id="10",
        method="direct_epanet_result",
        model_version=module_config.model_version,
        scenario_id=scenario.scenario_id,
        network_id=module_config.network.network_id,
        config_sha256="a" * 64,
    )
    values = [
        MeasurementRecord(
            timestamp=module_config.time.start_datetime + timedelta(hours=24 + hour),
            scenario_id=scenario.scenario_id,
            location_id="10",
            measurement_type="chlorine_residual",
            value=0.8,
            unit="mg/L",
            source_type="simulation",
            quality_status="valid",
            model_version=module_config.model_version,
            sensor_provenance=provenance,
            synthetic=True,
        )
        for hour in range(20)
    ]
    assert detect_alerts(
        measurements=values,
        config=module_config,
        scenario=scenario,
        neighbours_by_node={"10": []},
    ) == []
