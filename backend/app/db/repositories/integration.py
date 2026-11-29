"""Idempotent persistence helpers for multi-domain telemetry, events, and assessments.

Note on concurrency: Helpers use portable select-before-insert with DB unique constraints
to preserve SQLite and PostgreSQL compatibility. Under high-concurrency parallel writers
inserting the same natural/idempotency key simultaneously, an IntegrityError may still
occur unless callers retry or use dialect-specific conflict clauses.
"""

from __future__ import annotations

import hashlib
from datetime import datetime
from typing import Any

from bluepulse_contracts import DiagnosisResult, EvidenceItem, ImpactAssessment
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.db.models.assessment import (
    DiagnosisResultRecord,
    EvidenceRecord,
    ImpactAssessmentRecord,
)
from app.db.models.base import ensure_utc
from app.db.models.scenarios import Scenario
from app.db.models.telemetry import DetectedEvent, MonitoringReading


class IdempotencyConflictError(ValueError):
    """Raised when an idempotency key is reused with conflicting payload data."""


def _hash_key(*parts: object) -> str:
    """Build a deterministic SHA-256 idempotency key from normalized components."""
    joined = "|".join("" if p is None else str(p) for p in parts)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def upsert_scenario(
    db: Session,
    *,
    domain: str,
    name: str,
    title: str,
    description: str = "",
    is_baseline: bool = False,
    source_module: str = "integration",
    model_version: str | None = None,
    metadata_json: dict[str, Any] | None = None,
) -> Scenario:
    """Create or update a scenario keyed by (domain, name)."""
    existing = db.scalar(
        select(Scenario).where(Scenario.domain == domain, Scenario.name == name)
    )
    if existing is not None:
        existing.title = title
        existing.description = description
        existing.is_baseline = is_baseline
        existing.source_module = source_module
        existing.model_version = model_version
        if metadata_json is not None:
            existing.metadata_json = dict(metadata_json)
        db.flush()
        return existing

    scenario = Scenario(
        domain=domain,
        name=name,
        title=title,
        description=description,
        is_baseline=is_baseline,
        source_module=source_module,
        model_version=model_version,
        metadata_json=dict(metadata_json or {}),
    )
    db.add(scenario)
    db.flush()
    return scenario


def record_reading(
    db: Session,
    *,
    domain: str,
    asset_id: str,
    recorded_at: datetime,
    source_module: str,
    metrics: dict[str, Any],
    scenario: Scenario | None = None,
    asset_type: str | None = None,
    resolution: str = "step",
    source_id: str | None = None,
    unit: str | None = None,
    quality_status: str = "valid",
    model_version: str | None = None,
    idempotency_key: str | None = None,
) -> MonitoringReading:
    """Persist a monitoring reading idempotently."""
    recorded_utc = ensure_utc(recorded_at)
    assert recorded_utc is not None
    key = idempotency_key or _hash_key(
        "reading",
        domain,
        scenario.id if scenario else None,
        asset_id,
        recorded_utc.isoformat(),
        resolution,
        source_module,
        source_id,
    )
    existing = db.scalar(
        select(MonitoringReading).where(MonitoringReading.idempotency_key == key)
    )
    if existing is not None:
        if (
            existing.domain != domain
            or existing.scenario_id != (scenario.id if scenario else None)
            or existing.asset_id != asset_id
            or existing.recorded_at != recorded_utc
            or existing.resolution != resolution
            or existing.source_module != source_module
            or existing.metrics != dict(metrics)
        ):
            raise IdempotencyConflictError(
                f"Idempotency key '{key}' already exists with different reading payload."
            )
        return existing

    reading = MonitoringReading(
        idempotency_key=key,
        scenario_id=scenario.id if scenario else None,
        domain=domain,
        asset_id=asset_id,
        asset_type=asset_type,
        resolution=resolution,
        recorded_at=recorded_utc,
        source_module=source_module,
        source_id=source_id,
        unit=unit,
        quality_status=quality_status,
        model_version=model_version,
        metrics=dict(metrics),
    )
    db.add(reading)
    db.flush()
    return reading


def record_event(
    db: Session,
    *,
    domain: str,
    event_type: str,
    asset_id: str,
    severity: str,
    summary: str,
    detected_at: datetime,
    source_module: str,
    scenario: Scenario | None = None,
    readings: list[MonitoringReading] | None = None,
    evidence_records: list[EvidenceRecord] | None = None,
    status: str = "open",
    metric_name: str | None = None,
    observed_value: float | None = None,
    baseline_value: float | None = None,
    threshold: float | None = None,
    disclaimer: str | None = None,
    source_id: str | None = None,
    model_version: str | None = None,
    details: dict[str, Any] | None = None,
    idempotency_key: str | None = None,
) -> DetectedEvent:
    """Persist a detected event idempotently and link any supporting readings/evidence."""
    detected_utc = ensure_utc(detected_at)
    assert detected_utc is not None
    key = idempotency_key or _hash_key(
        "event",
        domain,
        event_type,
        scenario.id if scenario else None,
        asset_id,
        detected_utc.isoformat(),
        metric_name,
        source_module,
        source_id,
    )
    event_row = db.scalar(select(DetectedEvent).where(DetectedEvent.idempotency_key == key))
    if event_row is not None:
        if (
            event_row.domain != domain
            or event_row.event_type != event_type
            or event_row.scenario_id != (scenario.id if scenario else None)
            or event_row.asset_id != asset_id
            or event_row.severity != severity
            or event_row.summary != summary
            or event_row.detected_at != detected_utc
            or event_row.source_module != source_module
            or event_row.details != dict(details or {})
        ):
            raise IdempotencyConflictError(
                f"Idempotency key '{key}' already exists with different event payload."
            )
    else:
        event_row = DetectedEvent(
            idempotency_key=key,
            scenario_id=scenario.id if scenario else None,
            domain=domain,
            event_type=event_type,
            asset_id=asset_id,
            severity=severity,
            status=status,
            metric_name=metric_name,
            observed_value=observed_value,
            baseline_value=baseline_value,
            threshold=threshold,
            summary=summary,
            disclaimer=disclaimer,
            detected_at=detected_utc,
            source_module=source_module,
            source_id=source_id,
            model_version=model_version,
            details=dict(details or {}),
        )
        db.add(event_row)
        db.flush()

    for reading in readings or []:
        if reading not in event_row.readings:
            event_row.readings.append(reading)
    for evidence in evidence_records or []:
        if evidence not in event_row.evidence_records:
            event_row.evidence_records.append(evidence)
    db.flush()
    return event_row


def record_evidence(
    db: Session,
    item: EvidenceItem,
    *,
    domain: str = "integrated",
    scenario: Scenario | None = None,
    source_module: str = "integration",
    source_id: str | None = None,
    quality_status: str = "valid",
    model_version: str | None = None,
    idempotency_key: str | None = None,
) -> EvidenceRecord:
    """Persist a bluepulse_contracts.EvidenceItem idempotently.

    Checks both external_id and idempotency_key to prevent duplicate inserts or
    unique-constraint collisions when either key already exists.
    """
    key = idempotency_key or item.id
    existing = db.scalar(
        select(EvidenceRecord).where(
            or_(
                EvidenceRecord.external_id == item.id,
                EvidenceRecord.idempotency_key == key,
            )
        )
    )
    if existing is not None:
        return existing

    record = EvidenceRecord(
        external_id=item.id,
        idempotency_key=key,
        scenario_id=scenario.id if scenario else None,
        domain=domain,
        source=item.source,
        summary=item.summary,
        observed_at=ensure_utc(item.timestamp),
        source_module=source_module,
        source_id=source_id,
        quality_status=quality_status,
        model_version=model_version,
        metadata_json=dict(item.metadata),
    )
    db.add(record)
    db.flush()
    return record


def record_diagnosis(
    db: Session,
    result: DiagnosisResult,
    *,
    scenario: Scenario | None = None,
    status: str = "completed",
    model_version: str | None = None,
    details: dict[str, Any] | None = None,
) -> DiagnosisResultRecord:
    """Persist a bluepulse_contracts.DiagnosisResult and link its EvidenceRecords."""
    existing = db.scalar(
        select(DiagnosisResultRecord)
        .options(selectinload(DiagnosisResultRecord.evidence_records))
        .where(DiagnosisResultRecord.external_id == result.diagnosis_id)
    )
    if existing is not None:
        existing_ev_ids = sorted(ev.external_id for ev in existing.evidence_records)
        if (
            existing.scenario_id != (scenario.id if scenario else None)
            or existing.summary != result.summary
            or existing.confidence != result.confidence
            or existing_ev_ids != sorted(result.evidence_ids)
        ):
            raise IdempotencyConflictError(
                f"Diagnosis '{result.diagnosis_id}' already exists with different payload."
            )
        return existing

    record = DiagnosisResultRecord(
        external_id=result.diagnosis_id,
        scenario_id=scenario.id if scenario else None,
        summary=result.summary,
        confidence=result.confidence,
        status=status,
        model_version=model_version,
        details=dict(details or {}),
    )
    if result.evidence_ids:
        evidence_rows = db.scalars(
            select(EvidenceRecord).where(EvidenceRecord.external_id.in_(result.evidence_ids))
        ).all()
        record.evidence_records.extend(evidence_rows)

    db.add(record)
    db.flush()
    return record


def record_impact(
    db: Session,
    assessment: ImpactAssessment,
    *,
    diagnosis: DiagnosisResultRecord,
    model_version: str | None = None,
    details: dict[str, Any] | None = None,
) -> ImpactAssessmentRecord:
    """Persist a bluepulse_contracts.ImpactAssessment linked to a DiagnosisResultRecord."""
    existing = db.scalar(
        select(ImpactAssessmentRecord).where(
            ImpactAssessmentRecord.external_id == assessment.impact_id
        )
    )
    if existing is not None:
        if (
            existing.diagnosis_id != diagnosis.id
            or existing.severity != assessment.severity
            or existing.affected_components != list(assessment.affected_components)
            or existing.summary != assessment.summary
        ):
            raise IdempotencyConflictError(
                f"Impact '{assessment.impact_id}' already exists with different payload."
            )
        return existing

    record = ImpactAssessmentRecord(
        external_id=assessment.impact_id,
        diagnosis_id=diagnosis.id,
        severity=assessment.severity,
        affected_components=list(assessment.affected_components),
        summary=assessment.summary,
        model_version=model_version,
        details=dict(details or {}),
    )
    db.add(record)
    db.flush()
    return record


def to_evidence_contract(record: EvidenceRecord) -> EvidenceItem:
    """Convert an EvidenceRecord ORM row back to a contract EvidenceItem."""
    return EvidenceItem(
        id=record.external_id,
        source=record.source,
        summary=record.summary,
        timestamp=record.observed_at,
        metadata=dict(record.metadata_json),
    )


def to_diagnosis_contract(record: DiagnosisResultRecord) -> DiagnosisResult:
    """Convert a DiagnosisResultRecord ORM row back to a contract DiagnosisResult."""
    return DiagnosisResult(
        diagnosis_id=record.external_id,
        summary=record.summary,
        confidence=record.confidence,
        evidence_ids=[ev.external_id for ev in record.evidence_records],
    )


def to_impact_contract(record: ImpactAssessmentRecord) -> ImpactAssessment:
    """Convert an ImpactAssessmentRecord ORM row back to a contract ImpactAssessment."""
    return ImpactAssessment(
        impact_id=record.external_id,
        severity=record.severity,  # type: ignore[arg-type]
        affected_components=list(record.affected_components),
        summary=record.summary,
    )
