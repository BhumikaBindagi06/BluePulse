"""Adapters from module records to Member 4's existing ingestion contracts."""

from __future__ import annotations

import hashlib
from datetime import UTC

from water_quality_module.config import ScenarioConfig
from water_quality_module.schemas import (
    AlertRecord,
    MeasurementRecord,
    ScenarioManifest,
)


def _deterministic_key(prefix: str, *parts: object) -> str:
    raw = "|".join(str(part) for part in parts)
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    return f"{prefix}:{digest}"


def scenario_to_ingestion(
    record: ScenarioConfig | ScenarioManifest,
    *,
    model_version: str | None = None,
) -> dict[str, object]:
    """Map a water-quality ScenarioConfig or ScenarioManifest to ScenarioUpsertRequest fields."""
    if isinstance(record, ScenarioConfig):
        is_baseline = record.is_baseline
        resolved_version = model_version
        metadata_json: dict[str, object] = {
            "seed": record.seed,
            "synthetic": record.synthetic,
            "demand_multiplier": record.demand_multiplier,
            "dose_failure_window_hours": record.dose_failure_window_hours,
            "contaminant_node": record.contaminant_node,
            "contaminant_event_hours": record.contaminant_event_hours,
            "contaminant_concentration_mg_l": record.contaminant_concentration_mg_l,
        }
    else:
        is_baseline = bool(record.parameters.get("is_baseline", record.scenario_id == "wq-normal"))
        resolved_version = model_version or record.model_version
        metadata_json = {
            "seed": record.seed,
            "synthetic": record.synthetic,
            "network_id": record.network_id,
            "source_type": record.source_type,
            "start_time": record.start_time.astimezone(UTC).isoformat(),
            "end_time": record.end_time.astimezone(UTC).isoformat(),
            "parameters": record.parameters,
            "disclaimer": record.disclaimer,
        }

    return {
        "domain": "water_quality",
        "name": record.scenario_id,
        "title": record.scenario_id.replace("-", " ").title(),
        "description": record.description,
        "is_baseline": is_baseline,
        "source_module": "water_quality_module",
        "model_version": resolved_version,
        "metadata_json": metadata_json,
    }


def measurement_to_ingestion(record: MeasurementRecord) -> dict[str, object]:
    """Map a quality measurement to backend ReadingIngestRequest fields."""
    utc_iso = record.timestamp.astimezone(UTC).isoformat()
    source_id = (
        f"{record.sensor_provenance.sensor_id}:{record.measurement_type}"
    )[:128]
    idempotency_key = _deterministic_key(
        "wq-m",
        record.scenario_id,
        record.location_id,
        record.measurement_type,
        utc_iso,
    )
    return {
        "domain": "water_quality",
        "asset_id": record.location_id,
        "recorded_at": record.timestamp.isoformat(),
        "source_module": "water_quality_module",
        "source_id": source_id,
        "idempotency_key": idempotency_key,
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
        "source_id": record.alert_id[:128],
        "idempotency_key": f"wq-a:{record.alert_id}"[:128],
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
