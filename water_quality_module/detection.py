"""Threshold and rolling z-score chlorine anomaly detectors."""

from __future__ import annotations

import math
import statistics
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Literal
from uuid import NAMESPACE_URL, uuid5

from water_quality_module.config import ModuleConfig, ScenarioConfig
from water_quality_module.schemas import AlertRecord, MeasurementRecord


def _severity(
    value: float, lower: float, upper: float
) -> Literal["info", "low", "medium", "high", "critical"]:
    if value > upper:
        return "critical"
    if value < 0.05:
        return "critical"
    if value < 0.1:
        return "high"
    if value < lower:
        return "medium"
    return "low"


def _alert_id(
    scenario_id: str,
    location_id: str,
    timestamp: datetime,
    method: str,
) -> str:
    identity = f"{scenario_id}|{location_id}|{timestamp.isoformat()}|{method}"
    return str(uuid5(NAMESPACE_URL, identity))


def _supporting_evidence(
    *,
    measurement: MeasurementRecord,
    ages_by_location_time: dict[tuple[str, datetime], float],
    chlorine_by_location_time: dict[tuple[str, datetime], MeasurementRecord],
    neighbours: list[str],
) -> dict[str, object]:
    return {
        "observed_value_mg_l": measurement.value,
        "quality_status": measurement.quality_status,
        "source_type": measurement.source_type,
        "water_age_hours": ages_by_location_time.get(
            (measurement.location_id, measurement.timestamp)
        ),
        "neighbouring_chlorine_mg_l": {
            node: chlorine_by_location_time[(node, measurement.timestamp)].value
            for node in neighbours
            if (node, measurement.timestamp) in chlorine_by_location_time
        },
        "provenance_method": measurement.sensor_provenance.method,
        "uncertainty_note": measurement.uncertainty_note,
    }


def detect_alerts(
    *,
    measurements: list[MeasurementRecord],
    config: ModuleConfig,
    scenario: ScenarioConfig,
    neighbours_by_node: dict[str, list[str]],
) -> list[AlertRecord]:
    chlorine = [
        record for record in measurements if record.measurement_type == "chlorine_residual"
    ]
    chlorine.sort(key=lambda item: (item.location_id, item.timestamp))
    ages_by_location_time = {
        (record.location_id, record.timestamp): record.value
        for record in measurements
        if record.measurement_type == "water_age"
    }
    chlorine_by_location_time = {
        (record.location_id, record.timestamp): record for record in chlorine
    }
    warmup_end = config.time.start_datetime + timedelta(hours=config.time.warmup_hours)
    alerts: list[AlertRecord] = []
    by_location: dict[str, list[MeasurementRecord]] = defaultdict(list)
    threshold_active: dict[str, bool] = defaultdict(bool)
    threshold_alerted_at: set[tuple[str, datetime]] = set()
    threshold_outside_at: set[tuple[str, datetime]] = set()

    for measurement in chlorine:
        by_location[measurement.location_id].append(measurement)
        if measurement.timestamp < warmup_end:
            threshold_active[measurement.location_id] = False
            continue
        below_minimum = measurement.value < config.limits.chlorine_min_mg_l
        above_maximum = measurement.value > config.limits.chlorine_max_mg_l
        outside_limits = below_minimum or above_maximum
        if outside_limits:
            threshold_outside_at.add((measurement.location_id, measurement.timestamp))
        if outside_limits and not threshold_active[measurement.location_id]:
            threshold = (
                config.limits.chlorine_min_mg_l if below_minimum else config.limits.chlorine_max_mg_l
            )
            direction = "below the configured screening threshold" if below_minimum else (
                "above the configured screening threshold"
            )
            alerts.append(
                AlertRecord(
                    alert_id=_alert_id(
                        scenario.scenario_id,
                        measurement.location_id,
                        measurement.timestamp,
                        "threshold",
                    ),
                    scenario_id=scenario.scenario_id,
                    timestamp=measurement.timestamp,
                    location_id=measurement.location_id,
                    measurement_type="chlorine_residual",
                    observed_value=measurement.value,
                    unit="mg/L",
                    threshold=threshold,
                    severity=_severity(
                        measurement.value,
                        config.limits.chlorine_min_mg_l,
                        config.limits.chlorine_max_mg_l,
                    ),
                    detection_method="threshold",
                    summary=(
                        f"Possible chlorine residual {direction} at simulated location "
                        f"{measurement.location_id}."
                    ),
                    evidence={
                        **_supporting_evidence(
                            measurement=measurement,
                            ages_by_location_time=ages_by_location_time,
                            chlorine_by_location_time=chlorine_by_location_time,
                            neighbours=neighbours_by_node.get(measurement.location_id, []),
                        ),
                        "threshold_mg_l": threshold,
                        "threshold_source": (
                            config.limits.chlorine_min_source
                            if below_minimum
                            else config.limits.chlorine_max_source
                        ),
                    },
                    sensor_provenance=measurement.sensor_provenance,
                    uncertainty=measurement.uncertainty,
                    status="generated",
                    model_version=config.model_version,
                    synthetic=scenario.synthetic,
                    disclaimer="Simulation output; not a physical sensor observation.",
                )
            )
            threshold_alerted_at.add((measurement.location_id, measurement.timestamp))
        threshold_active[measurement.location_id] = outside_limits

    window = config.detector.rolling_window_samples
    epsilon = config.detector.near_zero_variance_epsilon
    zscore_active: dict[str, bool] = defaultdict(bool)
    for location_id, series in by_location.items():
        series.sort(key=lambda item: item.timestamp)
        for index, measurement in enumerate(series):
            if measurement.timestamp < warmup_end or index < window:
                zscore_active[location_id] = False
                continue
            baseline = series[index - window : index]
            values = [item.value for item in baseline]
            mean = statistics.fmean(values)
            standard_deviation = statistics.pstdev(values)
            if standard_deviation <= epsilon:
                zscore_active[location_id] = False
                continue
            z_score = (measurement.value - mean) / standard_deviation
            outside_zscore = (
                math.isfinite(z_score)
                and abs(z_score) >= config.detector.zscore_threshold
                and (location_id, measurement.timestamp) not in threshold_outside_at
            )
            if not outside_zscore or zscore_active[location_id]:
                zscore_active[location_id] = outside_zscore
                continue
            alerts.append(
                AlertRecord(
                    alert_id=_alert_id(
                        scenario.scenario_id,
                        location_id,
                        measurement.timestamp,
                        "rolling_zscore",
                    ),
                    scenario_id=scenario.scenario_id,
                    timestamp=measurement.timestamp,
                    location_id=location_id,
                    measurement_type="chlorine_residual",
                    observed_value=measurement.value,
                    unit="mg/L",
                    baseline_value=mean,
                    severity="medium",
                    detection_method="rolling_zscore",
                    summary=f"Possible unusual chlorine change at simulated location {location_id}.",
                    evidence={
                        **_supporting_evidence(
                            measurement=measurement,
                            ages_by_location_time=ages_by_location_time,
                            chlorine_by_location_time=chlorine_by_location_time,
                            neighbours=neighbours_by_node.get(location_id, []),
                        ),
                        "baseline_mean_mg_l": mean,
                        "baseline_standard_deviation_mg_l": standard_deviation,
                        "z_score": z_score,
                        "z_score_threshold": config.detector.zscore_threshold,
                        "window_samples": window,
                        "window_start": baseline[0].timestamp.isoformat(),
                        "window_end": baseline[-1].timestamp.isoformat(),
                    },
                    sensor_provenance=measurement.sensor_provenance,
                    uncertainty=measurement.uncertainty,
                    status="generated",
                    model_version=config.model_version,
                    synthetic=scenario.synthetic,
                    disclaimer="Simulation output; not a physical sensor observation.",
                )
            )
            zscore_active[location_id] = True

    return sorted(alerts, key=lambda item: (item.timestamp, item.location_id, item.detection_method))


def evaluate_alerts(
    *,
    alerts: list[AlertRecord],
    measurements: list[MeasurementRecord],
    config: ModuleConfig,
    scenario: ScenarioConfig,
) -> dict[str, float | int | bool | None]:
    """Report observed alert rates and, for dosing failure, window-based evaluation."""
    warmup_end = config.time.start_datetime + timedelta(hours=config.time.warmup_hours)
    chlorine_measurements = [
        item
        for item in measurements
        if item.measurement_type == "chlorine_residual" and item.timestamp >= warmup_end
    ]
    eligible_alerts = [
        item
        for item in alerts
        if item.measurement_type == "chlorine_residual" and item.timestamp >= warmup_end
    ]

    summary: dict[str, float | int | bool | None] = {
        "eligible_chlorine_measurements": len(chlorine_measurements),
        "alert_episode_count": len(eligible_alerts),
        "alert_event_rate_per_100_measurements": (
            100.0 * len(eligible_alerts) / len(chlorine_measurements)
            if chlorine_measurements
            else None
        ),
        "ground_truth_event_count": 0,
        "detected_event_count": 0,
        "precision": None,
        "recall": None,
        "detection_delay_hours": None,
        "alerts_inside_fault_window": 0,
        "alerts_outside_fault_window": 0,
    }
    if scenario.dose_failure_window_hours is None:
        return summary

    event_start = config.time.start_datetime + timedelta(
        hours=scenario.dose_failure_window_hours[0]
    )
    event_end = config.time.start_datetime + timedelta(
        hours=scenario.dose_failure_window_hours[1]
    )
    in_window = [
        alert for alert in eligible_alerts if event_start <= alert.timestamp < event_end
    ]
    outside_window = len(eligible_alerts) - len(in_window)
    detected = bool(in_window)
    first_detection = min((item.timestamp for item in in_window), default=None)
    summary.update(
        {
            "ground_truth_event_count": 1,
            "detected_event_count": int(detected),
            "precision": len(in_window) / len(eligible_alerts) if eligible_alerts else 0.0,
            "recall": float(detected),
            "detection_delay_hours": (
                (first_detection - event_start).total_seconds() / 3_600
                if first_detection is not None
                else None
            ),
            "alerts_inside_fault_window": len(in_window),
            "alerts_outside_fault_window": outside_window,
        }
    )
    return summary
