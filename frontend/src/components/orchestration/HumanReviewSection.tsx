import { useState } from "react";

import {
  fetchWorkflow,
  startWorkflow,
  submitWorkflowReview,
} from "../../services/orchestrationApi";
import type {
  WorkflowReviewRequest,
  WorkflowRunRequest,
  WorkflowStateResponse,
} from "../../types/orchestration";
import { HumanReviewDecisionPanel } from "./HumanReviewDecisionPanel";
import { WorkflowDetailCard } from "./WorkflowDetailCard";
import { WorkflowLookupBar } from "./WorkflowLookupBar";
import { WorkflowStartForm } from "./WorkflowStartForm";

export function HumanReviewSection() {
  const [isLoading, setIsLoading] = useState(false);
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowStateResponse | null>(null);

  const handleStart = async (payload: WorkflowRunRequest) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await startWorkflow(payload);
      setWorkflow(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to start workflow.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleLookup = async (workflowId: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchWorkflow(workflowId);
      setWorkflow(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to retrieve workflow.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleReview = async (payload: WorkflowReviewRequest) => {
    if (!workflow || isReviewSubmitting) return;
    setIsReviewSubmitting(true);
    setError(null);
    try {
      const updated = await submitWorkflowReview(workflow.workflow_id, payload);
      setWorkflow(updated);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit human review.",
      );
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  return (
    <div className="section-stack">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">HUMAN-IN-THE-LOOP</div>
          <h1 className="hero-title">
            Workflow review &amp;
            <br />
            operator sign-off.
          </h1>
          <p className="hero-subtitle">
            Start LangGraph assessment workflows, inspect paused checkpoints,
            and record operator approval or rejection without executing physical
            network controls.
          </p>
        </div>

        <div className="endpoint-badge">
          POST /api/v1/orchestration/workflows/run
        </div>
      </header>

      <div className="notice-banner" role="note">
        <strong>Backend API Scope &amp; Limitations:</strong> Workflows are started
        via <code>POST /api/v1/orchestration/workflows/run</code>, retrieved by exact{" "}
        <code>workflow_id</code> via{" "}
        <code>GET /api/v1/orchestration/workflows/&#123;workflow_id&#125;</code>, and
        resumed via <code>POST .../review</code>. The backend does not expose a list
        endpoint for all workflows, and <code>reviewed_by</code> is caller-supplied
        (unauthenticated prototype).
      </div>

      <WorkflowStartForm isLoading={isLoading} onStart={handleStart} />
      <WorkflowLookupBar isLoading={isLoading} onLookup={handleLookup} />

      {isLoading && (
        <section className="card">
          <div className="state-box">Running or loading LangGraph workflow…</div>
        </section>
      )}

      {error && (
        <section className="card">
          <div className="state-box state-box--error" role="alert">
            <strong>Orchestration Error:</strong> {error}
          </div>
        </section>
      )}

      {!isLoading && !error && workflow === null && (
        <section className="card">
          <div className="state-box">
            Start a new LangGraph assessment workflow or retrieve an existing one by{" "}
            <code>workflow_id</code>. No fabricated workflow results are shown.
          </div>
        </section>
      )}

      {!isLoading && workflow !== null && (
        <>
          <WorkflowDetailCard workflow={workflow} />
          <HumanReviewDecisionPanel
            workflow={workflow}
            isSubmitting={isReviewSubmitting}
            onSubmitReview={handleReview}
          />
        </>
      )}
    </div>
  );
}
