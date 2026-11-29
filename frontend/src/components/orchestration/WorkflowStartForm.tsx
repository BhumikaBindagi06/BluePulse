import { useState, type FormEvent } from "react";

import type { DomainType } from "../../types/evidence";
import type { WorkflowRunRequest } from "../../types/orchestration";

interface WorkflowStartFormProps {
  isLoading: boolean;
  onStart: (payload: WorkflowRunRequest) => void;
}

function parseOptionalIntList(raw: string, label: string): number[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  const parsed: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      throw new Error(`${label} must be comma-separated positive integers.`);
    }
    const num = Number(part);
    if (!Number.isSafeInteger(num) || num <= 0) {
      throw new Error(`${label} values must be positive integers.`);
    }
    parsed.push(num);
  }
  return parsed.length > 0 ? parsed : null;
}

export function WorkflowStartForm({ isLoading, onStart }: WorkflowStartFormProps) {
  const [domain, setDomain] = useState<"" | DomainType>("");
  const [scenarioName, setScenarioName] = useState("");
  const [scenarioDomain, setScenarioDomain] = useState<"" | DomainType>("");
  const [assetId, setAssetId] = useState("");
  const [eventIdsRaw, setEventIdsRaw] = useState("");
  const [readingIdsRaw, setReadingIdsRaw] = useState("");
  const [limitRaw, setLimitRaw] = useState("100");
  const [modelVersion, setModelVersion] = useState("1.0.0");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);

    const parsedLimit = Number(limitRaw);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
      setValidationError("Limit must be an integer between 1 and 500.");
      return;
    }

    const trimmedVersion = modelVersion.trim();
    if (!trimmedVersion) {
      setValidationError("Model version is required.");
      return;
    }

    try {
      const eventIds = parseOptionalIntList(eventIdsRaw, "Event IDs");
      const readingIds = parseOptionalIntList(readingIdsRaw, "Reading IDs");

      const payload: WorkflowRunRequest = {
        limit: parsedLimit,
        model_version: trimmedVersion,
      };
      if (domain) payload.domain = domain;
      if (scenarioName.trim()) payload.scenario_name = scenarioName.trim();
      if (scenarioDomain) payload.scenario_domain = scenarioDomain;
      if (assetId.trim()) payload.asset_id = assetId.trim();
      if (eventIds) payload.event_ids = eventIds;
      if (readingIds) payload.reading_ids = readingIds;

      onStart(payload);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : "Invalid workflow input.",
      );
    }
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Start Assessment Workflow</h2>
          <p className="card__subtitle">
            Run evidence collection → diagnosis → impact assessment and pause at the
            LangGraph human-review gate via{" "}
            <code>POST /api/v1/orchestration/workflows/run</code>.
          </p>
        </div>
        <span className="pill pill--info">Server-Assigned workflow_id</span>
      </div>

      <form onSubmit={handleSubmit} className="evidence-form">
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="wf-domain" className="field-label">
              Domain (optional)
            </label>
            <select
              id="wf-domain"
              className="select-input"
              value={domain}
              onChange={(e) => setDomain(e.target.value as "" | DomainType)}
            >
              <option value="">All Domains</option>
              <option value="sewer">sewer</option>
              <option value="water_distribution">water_distribution</option>
              <option value="water_quality">water_quality</option>
              <option value="integrated">integrated</option>
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="wf-scenario" className="field-label">
              Scenario Name (optional)
            </label>
            <input
              id="wf-scenario"
              type="text"
              className="text-input"
              placeholder="e.g. heavy_rainfall"
              maxLength={100}
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="wf-scenario-domain" className="field-label">
              Scenario Domain (optional)
            </label>
            <select
              id="wf-scenario-domain"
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

          <div className="form-field">
            <label htmlFor="wf-asset" className="field-label">
              Asset ID (optional)
            </label>
            <input
              id="wf-asset"
              type="text"
              className="text-input"
              placeholder="e.g. J2"
              maxLength={64}
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="wf-event-ids" className="field-label">
              Event IDs (comma-separated)
            </label>
            <input
              id="wf-event-ids"
              type="text"
              className="text-input"
              placeholder="e.g. 1, 2"
              value={eventIdsRaw}
              onChange={(e) => setEventIdsRaw(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="wf-reading-ids" className="field-label">
              Reading IDs (comma-separated)
            </label>
            <input
              id="wf-reading-ids"
              type="text"
              className="text-input"
              placeholder="e.g. 10, 11"
              value={readingIdsRaw}
              onChange={(e) => setReadingIdsRaw(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="wf-limit" className="field-label">
              Evidence Limit (1–500)
            </label>
            <input
              id="wf-limit"
              type="number"
              min={1}
              max={500}
              className="text-input"
              value={limitRaw}
              onChange={(e) => setLimitRaw(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="wf-model-version" className="field-label">
              Model Version
            </label>
            <input
              id="wf-model-version"
              type="text"
              className="text-input"
              maxLength={64}
              value={modelVersion}
              onChange={(e) => setModelVersion(e.target.value)}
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
            disabled={isLoading}
          >
            {isLoading ? "Starting Workflow…" : "Start Workflow"}
          </button>
        </div>
      </form>
    </section>
  );
}
