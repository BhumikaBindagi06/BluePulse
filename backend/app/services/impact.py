"""Impact assessment and prioritisation service."""

from __future__ import annotations

from typing import Literal

from bluepulse_contracts import DiagnosisResult, ImpactAssessment
from sqlalchemy.orm import Session

from app.db.models.assessment import DiagnosisResultRecord, ImpactAssessmentRecord
from app.db.repositories import record_impact

SeverityType = Literal["low", "medium", "high", "critical"]

# Documented rule-based priority score weights (total max = 100.0):
# - Evidence severity: up to 50.0 pts
# - Multi-domain corroboration: up to 30.0 pts (10.0 pts per core domain)
# - Diagnosis confidence: up to 20.0 pts (confidence * 20.0)
SEVERITY_SCORE_WEIGHTS: dict[str, float] = {
    "CRITICAL": 50.0,
    "FLOODING_SIMULATED": 50.0,
    "HIGH": 38.0,
    "SURCHARGED": 38.0,
    "MODERATE": 24.0,
    "MEDIUM": 24.0,
    "LOW": 10.0,
    "INFO": 5.0,
}


def _score_to_severity(priority_score: float) -> SeverityType:
    if priority_score >= 75.0:
        return "critical"
    if priority_score >= 50.0:
        return "high"
    if priority_score >= 25.0:
        return "medium"
    return "low"


class ImpactService:
    """Evaluates operational and system impact from a diagnosis result."""

    def assess(
        self,
        impact_id: str,
        diagnosis: DiagnosisResult,
        affected_components: list[str] | None = None,
    ) -> ImpactAssessment:
        """Compute a baseline impact assessment for a diagnosis."""
        severity: SeverityType = "medium" if diagnosis.confidence >= 0.5 else "low"
        return ImpactAssessment(
            impact_id=impact_id,
            severity=severity,
            affected_components=affected_components or [],
            summary=f"Impact assessment for {diagnosis.diagnosis_id}: {diagnosis.summary}",
        )

    def assess_integrated(
        self,
        db: Session,
        *,
        impact_id: str,
        diagnosis_record: DiagnosisResultRecord,
        affected_components: list[str] | None = None,
        population_data: dict[str, object] | None = None,
        model_version: str = "1.0.0",
    ) -> ImpactAssessmentRecord:
        """Compute rule-based priority score (0-100) and persist ImpactAssessmentRecord."""
        evidence_records = diagnosis_record.evidence_records
        if not evidence_records:
            severity_pts = 0.0
        else:
            severity_pts = max(
                SEVERITY_SCORE_WEIGHTS.get(
                    str(ev.metadata_json.get("severity", "")).upper(), 15.0
                )
                for ev in evidence_records
            )

        available_domains = diagnosis_record.details.get("available_domains", [])
        core_count = sum(
            1 for d in ("sewer", "water_distribution", "water_quality") if d in available_domains
        )
        corroboration_pts = min(30.0, core_count * 10.0)
        confidence_pts = round(diagnosis_record.confidence * 20.0, 2)
        priority_score = round(min(100.0, severity_pts + corroboration_pts + confidence_pts), 2)
        severity = _score_to_severity(priority_score)

        components = (
            affected_components
            if affected_components is not None
            else list(diagnosis_record.details.get("affected_assets", []))
        )

        if population_data is None:
            population_status = "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"
            estimated_population = None
        else:
            population_status = "PROVIDED"
            estimated_population = population_data.get("estimated_population")

        investigation_steps = [
            "Require operator review of diagnosis uncertainty and missing module inputs.",
            "Inspect affected assets on site before any operational valve or pump changes.",
        ]
        if diagnosis_record.details.get("potential_cross_contamination_risk"):
            investigation_steps.append(
                "Collect field water-quality grab samples for laboratory confirmation; "
                "do not treat indicator as confirmed contamination."
            )

        contract = ImpactAssessment(
            impact_id=impact_id,
            severity=severity,
            affected_components=components,
            summary=(
                f"Priority score {priority_score}/100 ({severity}) for "
                f"{diagnosis_record.external_id}; human review required."
            ),
        )
        return record_impact(
            db,
            contract,
            diagnosis=diagnosis_record,
            model_version=model_version,
            details={
                "priority_score": priority_score,
                "score_breakdown": {
                    "evidence_severity_pts": severity_pts,
                    "corroboration_pts": corroboration_pts,
                    "confidence_pts": confidence_pts,
                },
                "population_impact_status": population_status,
                "estimated_affected_population": estimated_population,
                "requires_human_review": True,
                "investigation_steps": investigation_steps,
                "missing_inputs": list(diagnosis_record.details.get("missing_inputs", [])),
            },
        )
