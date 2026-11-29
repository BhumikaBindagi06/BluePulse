"""Diagnosis orchestration service."""

from __future__ import annotations

from bluepulse_contracts import DiagnosisResult, EvidenceItem
from sqlalchemy.orm import Session

from app.db.models.assessment import DiagnosisResultRecord, EvidenceRecord
from app.db.models.scenarios import Scenario
from app.db.repositories import record_diagnosis

CORE_DOMAINS = ("sewer", "water_distribution", "water_quality")

CROSS_CONTAMINATION_DISCLAIMER = (
    "Potential cross-contamination risk indicator only; never confirms actual "
    "drinking-water contamination without physical inspection and laboratory confirmation."
)


class DiagnosisService:
    """Synthesizes structured diagnoses from normalized evidence items."""

    def diagnose(
        self,
        diagnosis_id: str,
        evidence: list[EvidenceItem],
    ) -> DiagnosisResult:
        """Produce a baseline diagnosis summary from collected evidence."""
        if not evidence:
            return DiagnosisResult(
                diagnosis_id=diagnosis_id,
                summary="Insufficient evidence to form a diagnosis.",
                confidence=0.0,
                evidence_ids=[],
            )

        return DiagnosisResult(
            diagnosis_id=diagnosis_id,
            summary=f"Evaluated {len(evidence)} evidence item(s).",
            confidence=0.5,
            evidence_ids=[item.id for item in evidence],
        )

    def diagnose_integrated(
        self,
        db: Session,
        *,
        diagnosis_id: str,
        evidence_records: list[EvidenceRecord],
        scenario: Scenario | None = None,
        model_version: str = "1.0.0",
    ) -> DiagnosisResultRecord:
        """Run an integrated multi-domain diagnosis and persist DiagnosisResultRecord.

        Missing domain inputs are reported explicitly and never treated as healthy/normal.
        """
        available_domains = sorted({ev.domain for ev in evidence_records})
        present_core = [d for d in CORE_DOMAINS if d in available_domains]

        missing_inputs: list[str] = []
        if "water_distribution" not in available_domains:
            missing_inputs.append(
                "Member 1: water_distribution (water_network_geojson, water_pressure_bar)"
            )
        if "water_quality" not in available_domains:
            missing_inputs.append(
                "Member 2: water_quality (chlorine_residual_mg_l, turbidity_ntu)"
            )
        if "sewer" not in available_domains:
            missing_inputs.append(
                "Member 3: sewer (hydraulic state, anomaly alerts, overflow risk)"
            )

        if not evidence_records:
            confidence = 0.0
            uncertainty_level = "HIGH"
            status = "insufficient_evidence"
            summary = "Insufficient evidence to form a diagnosis; awaiting module inputs."
            potential_cc_risk = False
        else:
            # Confidence reflects domain coverage (capped at 0.90 without lab/field proof)
            confidence = round(min(0.90, max(0.15, (len(present_core) / 3.0) * 0.90)), 2)
            if len(present_core) <= 1:
                uncertainty_level = "HIGH"
            elif len(present_core) == 2:
                uncertainty_level = "MODERATE"
            else:
                uncertainty_level = "LOW"
            status = "completed"
            severities = {
                str(ev.metadata_json.get("severity", "")).upper()
                for ev in evidence_records
                if ev.metadata_json.get("severity")
            }
            potential_cc_risk = bool(
                severities & {"HIGH", "CRITICAL", "FLOODING_SIMULATED", "SURCHARGED"}
                or len(present_core) >= 2
            )
            summary = (
                f"Evaluated {len(evidence_records)} evidence record(s) across "
                f"{available_domains}; uncertainty={uncertainty_level}."
            )

        affected_assets = sorted(
            {
                str(ev.metadata_json["asset_id"])
                for ev in evidence_records
                if ev.metadata_json.get("asset_id")
            }
        )

        contract = DiagnosisResult(
            diagnosis_id=diagnosis_id,
            summary=summary,
            confidence=confidence,
            evidence_ids=[ev.external_id for ev in evidence_records],
        )
        return record_diagnosis(
            db,
            contract,
            scenario=scenario,
            status=status,
            model_version=model_version,
            details={
                "available_domains": available_domains,
                "missing_inputs": missing_inputs,
                "uncertainty_level": uncertainty_level,
                "potential_cross_contamination_risk": potential_cc_risk,
                "affected_assets": affected_assets,
                "requires_human_review": True,
                "disclaimer": CROSS_CONTAMINATION_DISCLAIMER,
            },
        )
