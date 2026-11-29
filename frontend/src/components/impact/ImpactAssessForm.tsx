import { useState, type FormEvent } from "react";

import type { ImpactAssessRequest } from "../../types/impact";

interface ImpactAssessFormProps {
  isSubmitting: boolean;
  onSubmit: (payload: ImpactAssessRequest) => void;
}

export function ImpactAssessForm({
  isSubmitting,
  onSubmit,
}: ImpactAssessFormProps) {
  const [impactId, setImpactId] = useState("");
  const [diagnosisId, setDiagnosisId] = useState("");
  const [componentsRaw, setComponentsRaw] = useState("");
  const [modelVersion, setModelVersion] = useState("1.0.0");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleGenerateId = () => {
    setImpactId(`imp-${Date.now()}`);
    setValidationError(null);
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);

    const trimmedImpactId = impactId.trim();
    const trimmedDiagnosisId = diagnosisId.trim();
    const trimmedModelVersion = modelVersion.trim();

    if (!trimmedImpactId) {
      setValidationError("Impact ID is required (1–128 characters).");
      return;
    }
    if (!trimmedDiagnosisId) {
      setValidationError("Diagnosis ID is required (1–128 characters).");
      return;
    }
    if (!trimmedModelVersion) {
      setValidationError("Model version is required.");
      return;
    }

    const payload: ImpactAssessRequest = {
      impact_id: trimmedImpactId,
      diagnosis_id: trimmedDiagnosisId,
      model_version: trimmedModelVersion,
    };

    const trimmedComponents = componentsRaw.trim();
    if (trimmedComponents) {
      payload.affected_components = trimmedComponents
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
    }

    onSubmit(payload);
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Run Impact Assessment</h2>
          <p className="card__subtitle">
            Score priority and evaluate operational impact for an existing diagnosis via{" "}
            <code>POST /api/v1/assessments/impact</code>.
          </p>
        </div>
        <span className="pill pill--info">Idempotent by impact_id</span>
      </div>

      <form onSubmit={handleSubmit} className="evidence-form">
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="imp-id" className="field-label">
              Impact ID (required)
            </label>
            <div className="input-with-btn">
              <input
                id="imp-id"
                type="text"
                className="text-input"
                placeholder="e.g. imp-sewer-001"
                maxLength={128}
                value={impactId}
                onChange={(e) => setImpactId(e.target.value)}
              />
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleGenerateId}
              >
                Generate
              </button>
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="imp-diag-id" className="field-label">
              Diagnosis ID (required)
            </label>
            <input
              id="imp-diag-id"
              type="text"
              className="text-input"
              placeholder="e.g. diag-sewer-001"
              maxLength={128}
              value={diagnosisId}
              onChange={(e) => setDiagnosisId(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="imp-model-version" className="field-label">
              Model Version
            </label>
            <input
              id="imp-model-version"
              type="text"
              className="text-input"
              maxLength={64}
              value={modelVersion}
              onChange={(e) => setModelVersion(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="imp-components" className="field-label">
              Affected Components (optional, comma-separated)
            </label>
            <input
              id="imp-components"
              type="text"
              className="text-input"
              placeholder="Defaults to diagnosis affected_assets"
              value={componentsRaw}
              onChange={(e) => setComponentsRaw(e.target.value)}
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
            type="submit"
            className="btn btn--primary"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Assessing Impact…" : "Assess Impact"}
          </button>
        </div>
      </form>
    </section>
  );
}
