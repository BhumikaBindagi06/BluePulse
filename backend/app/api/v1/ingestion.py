"""Data Ingestion API routes for scenarios, monitoring readings, and detected events."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.db.models.assessment import EvidenceRecord
from app.db.models.base import ensure_utc
from app.db.models.scenarios import Scenario
from app.db.models.telemetry import DetectedEvent, MonitoringReading
from app.db.repositories import (
    IdempotencyConflictError,
    record_event,
    record_reading,
    upsert_scenario,
)
from app.db.session import get_db
from app.schemas.ingestion import (
    DomainType,
    EventIngestRequest,
    EventListResponse,
    EventResponse,
    EventStatusType,
    ReadingIngestRequest,
    ReadingListResponse,
    ReadingResponse,
    ScenarioResponse,
    ScenarioUpsertRequest,
)

router = APIRouter(prefix="/ingestion", tags=["ingestion"])


def _resolve_scenario(
    db: Session,
    *,
    scenario_name: str | None,
    domain: str,
) -> Scenario | None:
    """Look up a scenario by (domain, name) or raise 404 if requested but missing."""
    if scenario_name is None:
        return None
    scenario = db.scalar(
        select(Scenario).where(Scenario.domain == domain, Scenario.name == scenario_name)
    )
    if scenario is None:
        raise HTTPException(
            status_code=404,
            detail=f"Scenario '{scenario_name}' not found in domain '{domain}'.",
        )
    return scenario


def _validate_linked_records(
    db: Session,
    *,
    event_domain: str,
    event_scenario: Scenario | None,
    reading_ids: list[int],
    evidence_ids: list[str],
) -> tuple[list[MonitoringReading], list[EvidenceRecord]]:
    """Load and validate existence and domain/scenario compatibility for linked records."""
    unique_reading_ids = list(dict.fromkeys(reading_ids))
    unique_evidence_ids = list(dict.fromkeys(evidence_ids))

    readings: list[MonitoringReading] = []
    if unique_reading_ids:
        readings = list(
            db.scalars(
                select(MonitoringReading).where(MonitoringReading.id.in_(unique_reading_ids))
            ).all()
        )
        found_r_ids = {r.id for r in readings}
        missing_r_ids = [rid for rid in unique_reading_ids if rid not in found_r_ids]
        if missing_r_ids:
            raise HTTPException(
                status_code=404,
                detail=f"Referenced reading_ids not found: {missing_r_ids}",
            )

    evidence_records: list[EvidenceRecord] = []
    if unique_evidence_ids:
        evidence_records = list(
            db.scalars(
                select(EvidenceRecord).where(
                    EvidenceRecord.external_id.in_(unique_evidence_ids)
                )
            ).all()
        )
        found_e_ids = {e.external_id for e in evidence_records}
        missing_e_ids = [eid for eid in unique_evidence_ids if eid not in found_e_ids]
        if missing_e_ids:
            raise HTTPException(
                status_code=404,
                detail=f"Referenced evidence_ids not found: {missing_e_ids}",
            )

    for reading in readings:
        if event_domain != "integrated" and reading.domain not in (event_domain, "integrated"):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Reading {reading.id} has domain '{reading.domain}', "
                    f"incompatible with event domain '{event_domain}'."
                ),
            )
        if (
            event_scenario is not None
            and reading.scenario_id is not None
            and reading.scenario_id != event_scenario.id
        ):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Reading {reading.id} belongs to scenario_id={reading.scenario_id}, "
                    f"incompatible with event scenario_id={event_scenario.id}."
                ),
            )

    for evidence in evidence_records:
        if event_domain != "integrated" and evidence.domain not in (event_domain, "integrated"):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Evidence '{evidence.external_id}' has domain '{evidence.domain}', "
                    f"incompatible with event domain '{event_domain}'."
                ),
            )
        if (
            event_scenario is not None
            and evidence.scenario_id is not None
            and evidence.scenario_id != event_scenario.id
        ):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Evidence '{evidence.external_id}' belongs to "
                    f"scenario_id={evidence.scenario_id}, "
                    f"incompatible with event scenario_id={event_scenario.id}."
                ),
            )

    return readings, evidence_records


def _to_event_response(event_row: DetectedEvent) -> EventResponse:
    """Serialize a DetectedEvent ORM model including linked reading and evidence IDs."""
    return EventResponse(
        id=event_row.id,
        idempotency_key=event_row.idempotency_key,
        scenario_id=event_row.scenario_id,
        domain=event_row.domain,
        event_type=event_row.event_type,
        asset_id=event_row.asset_id,
        severity=event_row.severity,
        status=event_row.status,
        metric_name=event_row.metric_name,
        observed_value=event_row.observed_value,
        baseline_value=event_row.baseline_value,
        threshold=event_row.threshold,
        summary=event_row.summary,
        disclaimer=event_row.disclaimer,
        detected_at=event_row.detected_at,
        source_module=event_row.source_module,
        source_id=event_row.source_id,
        model_version=event_row.model_version,
        details=dict(event_row.details),
        reading_ids=[r.id for r in event_row.readings],
        evidence_ids=[e.external_id for e in event_row.evidence_records],
        created_at=event_row.created_at,
    )


@router.post("/scenarios", response_model=ScenarioResponse)
def ingest_scenario(
    payload: ScenarioUpsertRequest,
    db: Session = Depends(get_db),
) -> ScenarioResponse:
    """Create or update a scenario keyed by (domain, name)."""
    scenario = upsert_scenario(
        db,
        domain=payload.domain,
        name=payload.name,
        title=payload.title,
        description=payload.description,
        is_baseline=payload.is_baseline,
        source_module=payload.source_module,
        model_version=payload.model_version,
        metadata_json=payload.metadata_json,
    )
    db.commit()
    db.refresh(scenario)
    return ScenarioResponse.model_validate(scenario)


@router.post("/readings", response_model=ReadingResponse)
def ingest_reading(
    payload: ReadingIngestRequest,
    db: Session = Depends(get_db),
) -> ReadingResponse:
    """Idempotently ingest a monitoring reading for any supported domain."""
    scenario = _resolve_scenario(
        db,
        scenario_name=payload.scenario_name,
        domain=payload.scenario_domain or payload.domain,
    )
    try:
        reading = record_reading(
            db,
            domain=payload.domain,
            scenario=scenario,
            asset_id=payload.asset_id,
            asset_type=payload.asset_type,
            resolution=payload.resolution,
            recorded_at=payload.recorded_at,
            source_module=payload.source_module,
            source_id=payload.source_id,
            unit=payload.unit,
            quality_status=payload.quality_status,
            model_version=payload.model_version,
            metrics=payload.metrics,
            idempotency_key=payload.idempotency_key,
        )
    except IdempotencyConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    db.commit()
    db.refresh(reading)
    return ReadingResponse.model_validate(reading)


@router.post("/events", response_model=EventResponse)
def ingest_event(
    payload: EventIngestRequest,
    db: Session = Depends(get_db),
) -> EventResponse:
    """Idempotently ingest a detected event with optional linked readings and evidence."""
    scenario = _resolve_scenario(
        db,
        scenario_name=payload.scenario_name,
        domain=payload.scenario_domain or payload.domain,
    )
    readings, evidence_records = _validate_linked_records(
        db,
        event_domain=payload.domain,
        event_scenario=scenario,
        reading_ids=payload.reading_ids,
        evidence_ids=payload.evidence_ids,
    )
    try:
        event_row = record_event(
            db,
            domain=payload.domain,
            scenario=scenario,
            event_type=payload.event_type,
            asset_id=payload.asset_id,
            severity=payload.severity,
            status=payload.status,
            metric_name=payload.metric_name,
            observed_value=payload.observed_value,
            baseline_value=payload.baseline_value,
            threshold=payload.threshold,
            summary=payload.summary,
            disclaimer=payload.disclaimer,
            detected_at=payload.detected_at,
            source_module=payload.source_module,
            source_id=payload.source_id,
            model_version=payload.model_version,
            details=payload.details,
            readings=readings,
            evidence_records=evidence_records,
            idempotency_key=payload.idempotency_key,
        )
    except IdempotencyConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    db.commit()
    db.refresh(event_row)
    return _to_event_response(event_row)


@router.get("/readings", response_model=ReadingListResponse)
def list_readings(
    domain: DomainType | None = Query(default=None),
    scenario_name: str | None = Query(default=None),
    asset_id: str | None = Query(default=None),
    start_time: datetime | None = Query(default=None),
    end_time: datetime | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> ReadingListResponse:
    """Retrieve stored monitoring readings with filtering, ordering, and pagination."""
    stmt = select(MonitoringReading)
    if domain is not None:
        stmt = stmt.where(MonitoringReading.domain == domain)
    if scenario_name is not None:
        stmt = stmt.join(Scenario, MonitoringReading.scenario_id == Scenario.id).where(
            Scenario.name == scenario_name
        )
    if asset_id is not None:
        stmt = stmt.where(MonitoringReading.asset_id == asset_id)
    if start_time is not None:
        stmt = stmt.where(MonitoringReading.recorded_at >= ensure_utc(start_time))
    if end_time is not None:
        stmt = stmt.where(MonitoringReading.recorded_at <= ensure_utc(end_time))

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.order_by(MonitoringReading.recorded_at.desc(), MonitoringReading.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return ReadingListResponse(
        total=total,
        limit=limit,
        offset=offset,
        items=[ReadingResponse.model_validate(row) for row in rows],
    )


@router.get("/events", response_model=EventListResponse)
def list_events(
    domain: DomainType | None = Query(default=None),
    scenario_name: str | None = Query(default=None),
    asset_id: str | None = Query(default=None),
    event_type: str | None = Query(default=None),
    severity: str | None = Query(default=None),
    status: EventStatusType | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> EventListResponse:
    """Retrieve stored detected events with filtering, ordering, and pagination."""
    stmt = select(DetectedEvent)
    if domain is not None:
        stmt = stmt.where(DetectedEvent.domain == domain)
    if scenario_name is not None:
        stmt = stmt.join(Scenario, DetectedEvent.scenario_id == Scenario.id).where(
            Scenario.name == scenario_name
        )
    if asset_id is not None:
        stmt = stmt.where(DetectedEvent.asset_id == asset_id)
    if event_type is not None:
        stmt = stmt.where(DetectedEvent.event_type == event_type)
    if severity is not None:
        stmt = stmt.where(DetectedEvent.severity == severity)
    if status is not None:
        stmt = stmt.where(DetectedEvent.status == status)

    total = int(db.scalar(select(func.count()).select_from(stmt.subquery())) or 0)
    rows = db.scalars(
        stmt.options(
            selectinload(DetectedEvent.readings),
            selectinload(DetectedEvent.evidence_records),
        )
        .order_by(DetectedEvent.detected_at.desc(), DetectedEvent.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return EventListResponse(
        total=total,
        limit=limit,
        offset=offset,
        items=[_to_event_response(row) for row in rows],
    )
