import type { DiagnosisResponse } from "../../types/diagnosis";

interface DiagnosisResultCardProps {
  diagnosis: DiagnosisResponse;
}

function getUncertaintyPillClass(level: string | undefined): string {
  const upper = (level ?? "").toUpperCase();
  if (upper === "HIGH") return "pill--danger";
  if (upper === "MODERATE") return "pill--warning";
  if (upper === "LOW") return "pill--success";
  return "pill--info";
}

export function DiagnosisResultCard({ diagnosis }: DiagnosisResultCardProps) {
  const { details } = diagnosis;
  const availableDomains = details.available_domains ?? [];
  const missingInputs = details.missing_inputs ?? [];
  const affectedAssets = details.affected_assets ?? [];
  const uncertaintyLevel = details.uncertainty_level ?? "UNKNOWN";
  const potentialCrossContam = Boolean(details.potential_cross_contamination_risk);
  const requiresHumanReview = details.requires_human_review ?? true;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">
            Diagnosis Result: <code>{diagnosis.diagnosis_id}</code>
          </h2>
          <p className="card__subtitle">
            DB #{diagnosis.id} · Scenario ID:{" "}
            {diagnosis.scenario_id !== null ? diagnosis.scenario_id : "None"} · Model:{" "}
            {diagnosis.model_version ?? "—"} · Created:{" "}
            <code>{diagnosis.created_at}</code>
          </p>
        </div>

        <div className="inline-badges">
          <span
            className={`pill ${
              diagnosis.status === "completed" ? "pill--success" : "pill--warning"
            }`}
          >
            {diagnosis.status}
          </span>
          <span className={`pill ${getUncertaintyPillClass(uncertaintyLevel)}`}>
            Uncertainty: {uncertaintyLevel}
          </span>
          {requiresHumanReview && (
            <span className="pill pill--info">Human Review Required</span>
          )}
        </div>
      </div>

      <p className="diagnosis-summary">{diagnosis.summary}</p>

      <div className="card-grid card-grid--3">
        <div className="subcard">
          <div className="card__eyebrow">Evidence Coverage Confidence</div>
          <div className="card__metric">{(diagnosis.confidence * 100).toFixed(0)}%</div>
          <p className="card__meta">
            Raw score: <code>{diagnosis.confidence.toFixed(2)}</code>. Confidence
            reflects available core-domain evidence coverage (capped at 0.90) and{" "}
            <strong>does not prove</strong> that a suspected incident or contamination
            occurred.
          </p>
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Cross-Contamination Indicator</div>
          <div className="card__metric">
            {potentialCrossContam ? "Potential Risk Flagged" : "Not Flagged"}
          </div>
          <p className="card__meta">
            {potentialCrossContam
              ? "Indicates potential risk requiring field investigation only — never confirmed contamination."
              : "No high-severity or multi-domain trigger flagged from supplied evidence."}
          </p>
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Domains &amp; Assets</div>
          <div className="card__meta">
            <strong>Available Domains:</strong>{" "}
            {availableDomains.length > 0 ? availableDomains.join(", ") : "None"}
          </div>
          <div className="card__meta">
            <strong>Affected Assets:</strong>{" "}
            {affectedAssets.length > 0 ? affectedAssets.join(", ") : "None"}
          </div>
          <div className="card__meta">
            <strong>Evidence IDs ({diagnosis.evidence_ids.length}):</strong>{" "}
            {diagnosis.evidence_ids.length > 0
              ? diagnosis.evidence_ids.join(", ")
              : "None (empty evidence set)"}
          </div>
        </div>
      </div>

      <div className="detail-columns">
        <div className="subcard">
          <div className="card__eyebrow">Missing Domain Inputs</div>
          {missingInputs.length === 0 ? (
            <p className="card__meta">All three core domains represented.</p>
          ) : (
            <ul className="plain-list">
              {missingInputs.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Governance &amp; Evidence Scope</div>
          <p className="card__meta">
            {details.disclaimer ??
              "Potential cross-contamination risk indicator only; physical inspection and laboratory confirmation are required."}
          </p>
          <p className="card__meta">
            <strong>Human Review Required:</strong>{" "}
            {requiresHumanReview ? "Yes (operator approval required)" : "No"}
          </p>
        </div>
      </div>
    </section>
  );
}
