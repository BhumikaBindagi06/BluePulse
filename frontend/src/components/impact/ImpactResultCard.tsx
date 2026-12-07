import type { ImpactResponse, ImpactSeverity } from "../../types/impact";

interface ImpactResultCardProps {
  impact: ImpactResponse;
}

export function getImpactSeverityPillClass(severity: ImpactSeverity): string {
  switch (severity) {
    case "critical":
    case "high":
      return "pill--danger";
    case "medium":
      return "pill--warning";
    case "low":
      return "pill--info";
  }
}

export function ImpactResultCard({ impact }: ImpactResultCardProps) {
  const { details } = impact;
  const priorityScore = details.priority_score;
  const breakdown = details.score_breakdown;
  const populationStatus =
    details.population_impact_status ?? "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA";
  const estimatedPopulation = details.estimated_affected_population;
  const investigationSteps = details.investigation_steps ?? [];
  const missingInputs = details.missing_inputs ?? [];
  const requiresHumanReview = details.requires_human_review ?? true;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">
            Selected Impact Assessment: <code>{impact.impact_id}</code>
          </h2>
          <p className="card__subtitle">
            DB #{impact.id} · Diagnosis: <code>{impact.diagnosis_id}</code> · Model:{" "}
            {impact.model_version ?? "—"} · Created: <code>{impact.created_at}</code>
          </p>
        </div>

        <div className="inline-badges">
          <span className={`pill ${getImpactSeverityPillClass(impact.severity)}`}>
            Severity: {impact.severity.toUpperCase()}
          </span>
          {requiresHumanReview && (
            <span className="pill pill--info">Human Review Required</span>
          )}
        </div>
      </div>

      <p className="diagnosis-summary">{impact.summary}</p>

      <div className="card-grid card-grid--3">
        <div className="subcard">
          <div className="card__eyebrow">Rule-Based Priority Score</div>
          <div className="card__metric">
            {typeof priorityScore === "number"
              ? `${priorityScore.toFixed(2)} / 100`
              : "—"}
          </div>
          {breakdown && (
            <p className="card__meta">
              Severity: <code>{breakdown.evidence_severity_pts ?? 0}/50</code> ·
              Corroboration: <code>{breakdown.corroboration_pts ?? 0}/30</code> ·
              Confidence: <code>{breakdown.confidence_pts ?? 0}/20</code>
            </p>
          )}
          <p className="card__meta">
            Thresholds: ≥75 critical · ≥50 high · ≥25 medium · &lt;25 low.
          </p>
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Population Impact</div>
          <div className="card__metric">
            {typeof estimatedPopulation === "number"
              ? estimatedPopulation.toLocaleString()
              : "Unavailable"}
          </div>
          <p className="card__meta">
            <strong>Status:</strong> <code>{populationStatus}</code>
          </p>
          <p className="card__meta">
            {typeof estimatedPopulation === "number"
              ? "Estimated affected population provided by upstream service-area data."
              : "Awaiting service-area data; BluePulse never invents population figures."}
          </p>
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Affected Assets &amp; Governance</div>
          <p className="card__meta">
            <strong>Affected Components:</strong>{" "}
            {impact.affected_components.length > 0
              ? impact.affected_components.join(", ")
              : "None"}
          </p>
          <p className="card__meta">
            <strong>Human Review Required:</strong>{" "}
            {requiresHumanReview ? "Yes (mandatory before field action)" : "No"}
          </p>
        </div>
      </div>

      <div className="detail-columns">
        <div className="subcard">
          <div className="card__eyebrow">Recommended Investigation Steps</div>
          {investigationSteps.length === 0 ? (
            <p className="card__meta">No investigation steps returned.</p>
          ) : (
            <ul className="plain-list">
              {investigationSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Missing Upstream Inputs</div>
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
      </div>
    </section>
  );
}
