import { useState, type FormEvent } from "react";

interface DiagnosisLookupBarProps {
  isLoading: boolean;
  onLookup: (diagnosisId: string) => void;
}

export function DiagnosisLookupBar({
  isLoading,
  onLookup,
}: DiagnosisLookupBarProps) {
  const [lookupId, setLookupId] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);
    const trimmed = lookupId.trim();
    if (!trimmed) {
      setValidationError("Enter a diagnosis_id to look up.");
      return;
    }
    onLookup(trimmed);
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Retrieve Existing Diagnosis by ID</h2>
          <p className="card__subtitle">
            Query a persisted diagnosis via{" "}
            <code>GET /api/v1/assessments/diagnoses/&#123;diagnosis_id&#125;</code>.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="lookup-row">
        <input
          type="text"
          className="text-input lookup-row__input"
          placeholder="Enter exact diagnosis_id (e.g. diag-sewer-001)"
          value={lookupId}
          onChange={(e) => setLookupId(e.target.value)}
          aria-label="Diagnosis ID to retrieve"
        />
        <button
          type="submit"
          className="btn btn--secondary"
          disabled={isLoading}
        >
          {isLoading ? "Loading…" : "Fetch Diagnosis"}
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
