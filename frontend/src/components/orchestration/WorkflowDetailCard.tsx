import type { WorkflowStateResponse } from "../../types/orchestration";

interface WorkflowDetailCardProps {
  workflow: WorkflowStateResponse;
}

function getReviewPillClass(reviewStatus: string): string {
  if (reviewStatus === "approved") return "pill--success";
  if (reviewStatus === "rejected") return "pill--danger";
  return "pill--warning";
}

export function WorkflowDetailCard({ workflow }: WorkflowDetailCardProps) {
  const isPending =
    workflow.review_status === "pending_review" &&
    workflow.next_nodes.includes("human_review");

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">
            Workflow: <code>{workflow.workflow_id}</code>
          </h2>
          <p className="card__subtitle">
            Run ID: <code>{workflow.run_id ?? "—"}</code> · Next Nodes:{" "}
            {workflow.next_nodes.length > 0
              ? workflow.next_nodes.join(", ")
              : "Completed (END)"}
          </p>
        </div>

        <div className="inline-badges">
          <span className="pill pill--info">Status: {workflow.status}</span>
          <span className={`pill ${getReviewPillClass(workflow.review_status)}`}>
            {isPending
              ? "Pending Human Review"
              : `Review: ${workflow.review_status}`}
          </span>
        </div>
      </div>

      <div className="card-grid card-grid--3">
        <div className="subcard">
          <div className="card__eyebrow">1. Evidence Collected</div>
          <div className="card__metric">{workflow.evidence_count} item(s)</div>
          <p className="card__meta">
            <strong>IDs:</strong>{" "}
            {workflow.collected_evidence_ids.length > 0
              ? workflow.collected_evidence_ids.join(", ")
              : "None"}
          </p>
        </div>

        <div className="subcard">
          <div className="card__eyebrow">2. Diagnosis Summary</div>
          <div className="card__metric">
            {workflow.confidence !== null
              ? `${(workflow.confidence * 100).toFixed(0)}% coverage`
              : "—"}
          </div>
          <p className="card__meta">
            <strong>ID:</strong> <code>{workflow.diagnosis_id ?? "—"}</code> ·{" "}
            <strong>Status:</strong> {workflow.diagnosis_status ?? "—"}
          </p>
          <p className="card__meta">
            <strong>Uncertainty:</strong> {workflow.uncertainty_level ?? "—"} ·{" "}
            <strong>Cross-Contam Risk Flag:</strong>{" "}
            {workflow.potential_cross_contamination_risk
              ? "Potential Risk Flagged"
              : "Not Flagged"}
          </p>
        </div>

        <div className="subcard">
          <div className="card__eyebrow">3. Impact Assessment</div>
          <div className="card__metric">
            {workflow.priority_score !== null
              ? `${workflow.priority_score.toFixed(2)} / 100`
              : "—"}
          </div>
          <p className="card__meta">
            <strong>ID:</strong> <code>{workflow.impact_id ?? "—"}</code> ·{" "}
            <strong>Severity:</strong> {workflow.severity ?? "—"}
          </p>
          <p className="card__meta">
            <strong>Population:</strong>{" "}
            {workflow.estimated_affected_population !== null
              ? workflow.estimated_affected_population.toLocaleString()
              : workflow.population_impact_status ??
                "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA"}
          </p>
        </div>
      </div>

      <div className="detail-columns">
        <div className="subcard">
          <div className="card__eyebrow">Missing Inputs &amp; Domains</div>
          <p className="card__meta">
            <strong>Available Domains:</strong>{" "}
            {workflow.available_domains.length > 0
              ? workflow.available_domains.join(", ")
              : "None"}
          </p>
          <p className="card__meta">
            <strong>Affected Assets:</strong>{" "}
            {workflow.affected_assets.length > 0
              ? workflow.affected_assets.join(", ")
              : "None"}
          </p>
          {workflow.missing_inputs.length > 0 && (
            <ul className="plain-list">
              {workflow.missing_inputs.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="subcard">
          <div className="card__eyebrow">Recommended Actions</div>
          {workflow.recommended_actions.length === 0 ? (
            <p className="card__meta">No recommended actions recorded.</p>
          ) : (
            <ul className="plain-list">
              {workflow.recommended_actions.map((action, idx) => (
                <li key={idx}>
                  <span>{String(action.step ?? "Investigation step")}</span>{" "}
                  <code>
                    [
                    {action.approved
                      ? "approved"
                      : action.rejected
                        ? "rejected"
                        : "pending_review"}
                    ]
                  </code>
                </li>
              ))}
            </ul>
          )}
          {workflow.disclaimer && (
            <p className="card__meta">
              <strong>Disclaimer:</strong> {workflow.disclaimer}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
