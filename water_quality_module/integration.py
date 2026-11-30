"""Adapters from module records to Member 4's existing ingestion contracts."""

from __future__ import annotations

from water_quality_module.schemas import AlertRecord, MeasurementRecord


def measurement_to_ingestion(record: MeasurementRecord) -> dict[str, object]:
    """Map a quality measurement to backend ReadingIngestRequest fields."""
    return {
        "domain": "water_quality",
        "asset_id": record.location_id,
        "recorded_at": record.timestamp.isoformat(),
        "source_module": "water_quality_module",
        "metrics": {
            record.measurement_type: record.value,
            "source_type": record.source_type,
            "sensor_provenance": record.sensor_provenance.model_dump(mode="json"),
            "synthetic": record.synthetic,
        },
        "scenario_name": record.scenario_id,
        "scenario_domain": "water_quality",
        "asset_type": "quality_location",
        "unit": record.unit,
        "quality_status": record.quality_status,
        "model_version": record.model_version,
    }


def alert_to_ingestion(record: AlertRecord) -> dict[str, object]:
    """Map a module alert to backend EventIngestRequest fields.

    Member 4 stores `open/acknowledged/resolved`; module `generated` is therefore
    sent as backend `open`, with the original module lifecycle state retained.
    """
    return {
        "domain": "water_quality",
        "event_type": "quality_anomaly",
        "asset_id": record.location_id,
        "severity": record.severity,
        "summary": record.summary,
        "detected_at": record.timestamp.isoformat(),
        "source_module": "water_quality_module",
        "scenario_name": record.scenario_id,
        "scenario_domain": "water_quality",
        "status": "open",
        "metric_name": record.measurement_type,
        "observed_value": record.observed_value,
        "baseline_value": record.baseline_value,
        "threshold": record.threshold,
        "disclaimer": record.disclaimer,
        "model_version": record.model_version,
        "details": {
            "alert_id": record.alert_id,
            "network_type": record.network_type,
            "detection_method": record.detection_method,
            "evidence": record.evidence,
            "sensor_provenance": record.sensor_provenance.model_dump(mode="json"),
            "uncertainty": record.uncertainty,
            "module_lifecycle_status": record.status,
            "synthetic": record.synthetic,
        },
    }
