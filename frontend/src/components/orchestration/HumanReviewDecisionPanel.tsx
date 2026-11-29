import { useState } from "react";

import type {
  WorkflowReviewRequest,
  WorkflowStateResponse,
} from "../../types/orchestration";

interface HumanReviewDecisionPanelProps {
  workflow: WorkflowStateResponse;
  isSubmitting: boolean;
  onSubmitReview: (payload: WorkflowReviewRequest) => void;
}

export function HumanReviewDecisionPanel({
  workflow,
  isSubmitting,
  onSubmitReview,
}: HumanReviewDecisionPanelProps) {
  const [reviewedBy, setReviewedBy] = useState("");
  const [reviewerNotes, setReviewerNotes] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const isPending =
    workflow.review_status === "pending_review" &&
    workflow.next_nodes.includes("human_review");

  const handleDecision = (decision: "approved" | "rejected") => {
    setValidationError(null);
    if (!isPending || isSubmitting) {
      return;
    }

    const trimmedReviewer = reviewedBy.trim();
    if (!trimmedReviewer) {
      setValidationError(
        "Reviewer name/identifier (reviewed_by) is required and cannot be whitespace.",
      );
      return;
    }

    onSubmitReview({
      decision,
      reviewed_by: trimmedReviewer,
      reviewer_notes: reviewerNotes.trim(),
    });
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Operator Human-in-the-Loop Decision</h2>
          <p className="card__subtitle">
            Resume the interrupted LangGraph workflow via{" "}
            <code>
              POST /api/v1/orchestration/workflows/&#123;workflow_id&#125;/review
            </code>
            .
          </p>
        </div>
        <span className={`pill ${isPending ? "pill--warning" : "pill--info"}`}>
          {isPending ? "Awaiting Decision" : "Finalized (Locked)"}
        </span>
      </div>

      {!isPending ? (
        <div className="subcard">
          <div className="inline-badges">
            <span
              className={`pill ${
                workflow.review_status === "approved"
                  ? "pill--success"
                  : "pill--danger"
              }`}
            >
              Final Decision: {workflow.review_status.toUpperCase()}
            </span>
          </div>
          <p className="card__meta">
            <strong>Reviewed By:</strong> {workflow.reviewed_by ?? "—"} ·{" "}
            <strong>Reviewed At:</strong>{" "}
            <code>{workflow.reviewed_at ?? "—"}</code>
          </p>
          <p className="card__meta">
            <strong>Reviewer Notes:</strong>{" "}
            {workflow.reviewer_notes ? workflow.reviewer_notes : "None provided"}
          </p>
          <p className="card__meta">
            This workflow is finalized; duplicate review submissions are blocked by both
            the UI and the backend (HTTP 409). Approval records an investigation
            decision only and does not execute automated physical control actions.
          </p>
        </div>
      ) : (
        <div className="evidence-form">
          <div className="notice-banner" role="note">
            <strong>Prototype Auth &amp; Safety Notice:</strong>{" "}
            <code>reviewed_by</code> is caller-supplied and is{" "}
            <strong>not authenticated</strong> by the current prototype. Approving
            recommendations records human sign-off for field investigation only and{" "}
            <strong>never executes automated physical control actions</strong>.
          </div>

          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="hr-reviewed-by" className="field-label">
                Reviewer Name / ID (required)
              </label>
              <input
                id="hr-reviewed-by"
                type="text"
                className="text-input"
                placeholder="e.g. operator-alice"
                maxLength={128}
                value={reviewedBy}
                onChange={(e) => setReviewedBy(e.target.value)}
                disabled={isSubmitting}
              />
            </div>

            <div className="form-field">
              <label htmlFor="hr-notes" className="field-label">
                Reviewer Notes (optional)
              </label>
              <input
                id="hr-notes"
                type="text"
                className="text-input"
                placeholder="e.g. Approved for field manhole inspection only."
                value={reviewerNotes}
                onChange={(e) => setReviewerNotes(e.target.value)}
                disabled={isSubmitting}
              />
            </div>
          </div>

          {validationError && (
            <div className="state-box state-box--error" role="alert">
              {validationError}
            </div>
          )}

          <div className="form-actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={isSubmitting}
              onClick={() => handleDecision("approved")}
            >
              {isSubmitting ? "Submitting…" : "Approve Investigation"}
            </button>
            <button
              type="button"
              className="btn btn--danger"
              disabled={isSubmitting}
              onClick={() => handleDecision("rejected")}
            >
              {isSubmitting ? "Submitting…" : "Reject"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
