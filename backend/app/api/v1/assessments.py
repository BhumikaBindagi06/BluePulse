"""API routes for evidence collection, integrated diagnosis, and impact assessment."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.db.models.assessment import (
    DiagnosisResultRecord,
    EvidenceRecord,
    ImpactAssessmentRecord,
)
from app.db.models.scenarios import Scenario
from app.db.models.telemetry import DetectedEvent, MonitoringReading
from app.db.repositories import IdempotencyConflictError
from app.db.session import get_db
from app.schemas.assessments import (
    DiagnoseRequest,
    DiagnosisResponse,
    EvidenceCollectRequest,
    EvidenceCollectResponse,
    EvidenceRecordResponse,
    ImpactAssessRequest,
    ImpactListResponse,
    ImpactResponse,
)
from app.services.diagnosis import DiagnosisService
from app.services.evidence import EvidenceService
from app.services.impact import ImpactService

router = APIRouter(prefix="/assessments", tags=["assessments"])


def _resolve_optional_scenario(
    db: Session,
    *,
    scenario_name: str | None,
    domain: str | None,
    domain_field: str = "scenario_domain",
) -> Scenario | None:
    if scenario_name is None:
        return None
    stmt = select(Scenario).where(Scenario.name == scenario_name)
    if domain is not None:
        stmt = stmt.where(Scenario.domain == domain)
    matches = list(db.scalars(stmt).all())
    if not matches:
        raise HTTPException(
            status_code=404,
            detail=f"Scenario '{scenario_name}' not found.",
        )
    if len(matches) > 1:
        raise HTTPException(
            status_code=422,
            detail=(
                f"Scenario '{scenario_name}' matches multiple domains; "
                f"specify '{domain_field}'."
            ),
        )
    return matches[0]


def _to_diagnosis_response(record: DiagnosisResultRecord) -> DiagnosisResponse:
    return DiagnosisResponse(
        id=record.id,
        diagnosis_id=record.external_id,
        scenario_id=record.scenario_id,
        summary=record.summary,
        confidence=record.confidence,
        status=record.status,
        model_version=record.model_version,
        evidence_ids=[ev.external_id for ev in record.evidence_records],
        details=dict(record.details),
        created_at=record.created_at,
    )


def _to_impact_response(
    record: ImpactAssessmentRecord,
    *,
    diagnosis_external_id: str,
) -> ImpactResponse:
    return ImpactResponse(
        id=record.id,
        impact_id=record.external_id,
        diagnosis_id=diagnosis_external_id,
        severity=record.severity,  # type: ignore[arg-type]
        affected_components=list(record.affected_components),
        summary=record.summary,
        model_version=record.model_version,
        details=dict(record.details),
        created_at=record.created_at,
    )


@router.post("/evidence/collect", response_model=EvidenceCollectResponse)
def collect_evidence(
    payload: EvidenceCollectRequest,
    db: Session = Depends(get_db),
) -> EvidenceCollectResponse:
    """Collect persisted events/readings into idempotent EvidenceRecords."""
    scenario = _resolve_optional_scenario(
        db,
        scenario_name=payload.scenario_name,
        domain=payload.domain,
        domain_field="domain",
    )
    if payload.event_ids:
        found_events = set(
            db.scalars(
                select(DetectedEvent.id).where(DetectedEvent.id.in_(payload.event_ids))
            ).all()
        )
        missing_events = [eid for eid in payload.event_ids if eid not in found_events]
        if missing_events:
            raise HTTPException(
                status_code=404, detail=f"event_ids not found: {missing_events}"
            )
    if payload.reading_ids:
        found_readings = set(
            db.scalars(
                select(MonitoringReading.id).where(
                    MonitoringReading.id.in_(payload.reading_ids)
                )
            ).all()
        )
        missing_readings = [rid for rid in payload.reading_ids if rid not in found_readings]
        if missing_readings:
            raise HTTPException(
                status_code=404, detail=f"reading_ids not found: {missing_readings}"
            )

    records = EvidenceService().collect_from_db(
        db,
        domain=payload.domain,
        scenario_id=scenario.id if scenario else None,
        asset_id=payload.asset_id,
        event_ids=payload.event_ids,
        reading_ids=payload.reading_ids,
        limit=payload.limit,
    )
    db.commit()
    for rec in records:
        db.refresh(rec)
    return EvidenceCollectResponse(
        count=len(records),
        items=[EvidenceRecordResponse.model_validate(rec) for rec in records],
    )


@router.post("/diagnose", response_model=DiagnosisResponse)
def run_diagnosis(
    payload: DiagnoseRequest,
    db: Session = Depends(get_db),
) -> DiagnosisResponse:
    """Run integrated diagnosis over persisted evidence and store DiagnosisResultRecord."""
    scenario = _resolve_optional_scenario(
        db,
        scenario_name=payload.scenario_name,
        domain=payload.scenario_domain,
    )
    unique_ids = list(dict.fromkeys(payload.evidence_ids))
    evidence_records: list[EvidenceRecord] = []
    if unique_ids:
        evidence_records = list(
            db.scalars(
                select(EvidenceRecord).where(EvidenceRecord.external_id.in_(unique_ids))
            ).all()
        )
        found = {ev.external_id for ev in evidence_records}
        missing = [eid for eid in unique_ids if eid not in found]
        if missing:
            raise HTTPException(status_code=404, detail=f"evidence_ids not found: {missing}")

    try:
        record = DiagnosisService().diagnose_integrated(
            db,
            diagnosis_id=payload.diagnosis_id,
            evidence_records=evidence_records,
            scenario=scenario,
            model_version=payload.model_version,
        )
    except IdempotencyConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    db.commit()
    db.refresh(record)
    return _to_diagnosis_response(record)


@router.post("/impact", response_model=ImpactResponse)
def run_impact_assessment(
    payload: ImpactAssessRequest,
    db: Session = Depends(get_db),
) -> ImpactResponse:
    """Compute priority score and persist an ImpactAssessmentRecord."""
    diag = db.scalar(
        select(DiagnosisResultRecord)
        .options(selectinload(DiagnosisResultRecord.evidence_records))
        .where(DiagnosisResultRecord.external_id == payload.diagnosis_id)
    )
    if diag is None:
        raise HTTPException(
            status_code=404,
            detail=f"Diagnosis '{payload.diagnosis_id}' not found.",
        )

    try:
        impact = ImpactService().assess_integrated(
            db,
            impact_id=payload.impact_id,
            diagnosis_record=diag,
            affected_components=payload.affected_components,
            model_version=payload.model_version,
        )
    except IdempotencyConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    db.commit()
    db.refresh(impact)
    return _to_impact_response(impact, diagnosis_external_id=diag.external_id)


@router.get("/diagnoses/{diagnosis_id}", response_model=DiagnosisResponse)
def get_diagnosis(
    diagnosis_id: str,
    db: Session = Depends(get_db),
) -> DiagnosisResponse:
    """Retrieve a persisted diagnosis by external diagnosis_id."""
    record = db.scalar(
        select(DiagnosisResultRecord)
        .options(selectinload(DiagnosisResultRecord.evidence_records))
        .where(DiagnosisResultRecord.external_id == diagnosis_id)
    )
    if record is None:
        raise HTTPException(status_code=404, detail=f"Diagnosis '{diagnosis_id}' not found.")
    return _to_diagnosis_response(record)


@router.get("/impacts", response_model=ImpactListResponse)
def list_impacts(
    severity: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> ImpactListResponse:
    """Retrieve persisted impact assessments ordered by priority_score DESC."""
    stmt = select(ImpactAssessmentRecord).options(
        selectinload(ImpactAssessmentRecord.diagnosis)
    )
    if severity is not None:
        stmt = stmt.where(ImpactAssessmentRecord.severity == severity.lower())

    all_rows = list(db.scalars(stmt).all())
    all_rows.sort(
        key=lambda row: (
            float(row.details.get("priority_score", 0.0)),
            row.created_at,
            row.id,
        ),
        reverse=True,
    )
    total = len(all_rows)
    sliced = all_rows[offset : offset + limit]
    return ImpactListResponse(
        total=total,
        limit=limit,
        offset=offset,
        items=[
            _to_impact_response(row, diagnosis_external_id=row.diagnosis.external_id)
            for row in sliced
        ],
    )
