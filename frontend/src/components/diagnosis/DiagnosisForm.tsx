import { useState, type FormEvent } from "react";

import type { DiagnoseRequest } from "../../types/diagnosis";
import type { DomainType } from "../../types/evidence";

interface DiagnosisFormProps {
  isLoading: boolean;
  onSubmit: (payload: DiagnoseRequest) => void;
}

function parseEvidenceIdList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function DiagnosisForm({ isLoading, onSubmit }: DiagnosisFormProps) {
  const [diagnosisId, setDiagnosisId] = useState("");
  const [evidenceIdsRaw, setEvidenceIdsRaw] = useState("");
  const [scenarioName, setScenarioName] = useState("");
  const [scenarioDomain, setScenarioDomain] = useState<"" | DomainType>("");
  const [modelVersion, setModelVersion] = useState("1.0.0");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleGenerateId = () => {
    setDiagnosisId(`diag-${Date.now()}`);
    setValidationError(null);
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);

    const trimmedId = diagnosisId.trim();
    if (!trimmedId) {
      setValidationError("Diagnosis ID is required (1–128 characters).");
      return;
    }

    const trimmedModelVersion = modelVersion.trim();
    if (!trimmedModelVersion) {
      setValidationError("Model version is required.");
      return;
    }

    const payload: DiagnoseRequest = {
      diagnosis_id: trimmedId,
      evidence_ids: parseEvidenceIdList(evidenceIdsRaw),
      model_version: trimmedModelVersion,
    };

    if (scenarioName.trim()) {
      payload.scenario_name = scenarioName.trim();
    }
    if (scenarioDomain) {
      payload.scenario_domain = scenarioDomain;
    }

    onSubmit(payload);
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Run Integrated Diagnosis</h2>
          <p className="card__subtitle">
            Synthesize persisted evidence records into an uncertainty-aware diagnosis
            via <code>POST /api/v1/assessments/diagnose</code>.
          </p>
        </div>
        <span className="pill pill--info">Idempotent by diagnosis_id</span>
      </div>

      <form onSubmit={handleSubmit} className="evidence-form">
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="diag-id" className="field-label">
              Diagnosis ID (required)
            </label>
            <div className="input-with-btn">
              <input
                id="diag-id"
                type="text"
                className="text-input"
                placeholder="e.g. diag-sewer-001"
                maxLength={128}
                value={diagnosisId}
                onChange={(e) => setDiagnosisId(e.target.value)}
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
            <label htmlFor="diag-evidence-ids" className="field-label">
              Evidence IDs (comma-separated, optional)
            </label>
            <input
              id="diag-evidence-ids"
              type="text"
              className="text-input"
              placeholder="e.g. event-1, reading-2"
              value={evidenceIdsRaw}
              onChange={(e) => setEvidenceIdsRaw(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="diag-model-version" className="field-label">
              Model Version
            </label>
            <input
              id="diag-model-version"
              type="text"
              className="text-input"
              maxLength={64}
              value={modelVersion}
              onChange={(e) => setModelVersion(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="diag-scenario-name" className="field-label">
              Scenario Name (optional)
            </label>
            <input
              id="diag-scenario-name"
              type="text"
              className="text-input"
              placeholder="e.g. heavy_rainfall"
              maxLength={100}
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="diag-scenario-domain" className="field-label">
              Scenario Domain (optional)
            </label>
            <select
              id="diag-scenario-domain"
              className="select-input"
              value={scenarioDomain}
              onChange={(e) => setScenarioDomain(e.target.value as "" | DomainType)}
            >
              <option value="">Auto-resolve (if unique)</option>
              <option value="sewer">sewer</option>
              <option value="water_distribution">water_distribution</option>
              <option value="water_quality">water_quality</option>
              <option value="integrated">integrated</option>
            </select>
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
            disabled={isLoading}
          >
            {isLoading ? "Running Diagnosis…" : "Run Diagnosis"}
          </button>
        </div>
      </form>
    </section>
  );
}
