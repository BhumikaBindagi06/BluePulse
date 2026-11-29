import { useState, type FormEvent } from "react";

interface WorkflowLookupBarProps {
  isLoading: boolean;
  onLookup: (workflowId: string) => void;
}

export function WorkflowLookupBar({
  isLoading,
  onLookup,
}: WorkflowLookupBarProps) {
  const [workflowId, setWorkflowId] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);
    const trimmed = workflowId.trim();
    if (!trimmed) {
      setValidationError("Enter a workflow_id to retrieve.");
      return;
    }
    onLookup(trimmed);
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Retrieve Workflow by ID</h2>
          <p className="card__subtitle">
            Load checkpointed LangGraph state via{" "}
            <code>GET /api/v1/orchestration/workflows/&#123;workflow_id&#125;</code>.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="lookup-row">
        <input
          type="text"
          className="text-input lookup-row__input"
          placeholder="Enter exact workflow_id (e.g. wf-a1b2c3d4e5f6)"
          value={workflowId}
          onChange={(e) => setWorkflowId(e.target.value)}
          aria-label="Workflow ID to retrieve"
        />
        <button
          type="submit"
          className="btn btn--secondary"
          disabled={isLoading}
        >
          {isLoading ? "Loading…" : "Fetch Workflow"}
        </button>
      </form>

      {validationError && (
        <div className="state-box state-box--error" role="alert">
          {validationError}
        </div>
      )}
    </section>
  );
}
