import { useState, type FormEvent } from "react";

import type { DomainType, EvidenceCollectRequest } from "../../types/evidence";

interface EvidenceCollectFormProps {
  isLoading: boolean;
  onSubmit: (payload: EvidenceCollectRequest) => void;
}

function parseOptionalIdList(raw: string, fieldLabel: string): number[] | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split(",").map((part) => part.trim()).filter(Boolean);
  const parsed: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      throw new Error(`${fieldLabel} must be a comma-separated list of integers.`);
    }
    const num = Number(part);
    if (!Number.isSafeInteger(num) || num <= 0) {
      throw new Error(`${fieldLabel} values must be positive integers.`);
    }
    parsed.push(num);
  }
  return parsed.length > 0 ? parsed : null;
}

export function EvidenceCollectForm({
  isLoading,
  onSubmit,
}: EvidenceCollectFormProps) {
  const [domain, setDomain] = useState<"" | DomainType>("");
  const [scenarioName, setScenarioName] = useState("");
  const [assetId, setAssetId] = useState("");
  const [eventIdsRaw, setEventIdsRaw] = useState("");
  const [readingIdsRaw, setReadingIdsRaw] = useState("");
  const [limitRaw, setLimitRaw] = useState("100");
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setValidationError(null);

    const parsedLimit = Number(limitRaw);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
      setValidationError("Limit must be an integer between 1 and 500.");
      return;
    }

    try {
      const eventIds = parseOptionalIdList(eventIdsRaw, "Event IDs");
      const readingIds = parseOptionalIdList(readingIdsRaw, "Reading IDs");

      const payload: EvidenceCollectRequest = {
        limit: parsedLimit,
      };
      if (domain) payload.domain = domain;
      if (scenarioName.trim()) payload.scenario_name = scenarioName.trim();
      if (assetId.trim()) payload.asset_id = assetId.trim();
      if (eventIds) payload.event_ids = eventIds;
      if (readingIds) payload.reading_ids = readingIds;

      onSubmit(payload);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : "Invalid form input.",
      );
    }
  };

  const handleReset = () => {
    setDomain("");
    setScenarioName("");
    setAssetId("");
    setEventIdsRaw("");
    setReadingIdsRaw("");
    setLimitRaw("100");
    setValidationError(null);
  };

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Collect Evidence from Database</h2>
          <p className="card__subtitle">
            Normalize persisted monitoring readings and detected events into idempotent{" "}
            <code>EvidenceRecord</code> rows via{" "}
            <code>POST /api/v1/assessments/evidence/collect</code>.
          </p>
        </div>
        <span className="pill pill--info">Idempotent Collection</span>
      </div>

      <form onSubmit={handleSubmit} className="evidence-form">
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="ev-domain" className="field-label">
              Domain
            </label>
            <select
              id="ev-domain"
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
            <label htmlFor="ev-scenario" className="field-label">
              Scenario Name (optional)
            </label>
            <input
              id="ev-scenario"
              type="text"
              className="text-input"
              placeholder="e.g. heavy_rainfall"
              maxLength={100}
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="ev-asset" className="field-label">
              Asset ID (optional)
            </label>
            <input
              id="ev-asset"
              type="text"
              className="text-input"
              placeholder="e.g. J2"
              maxLength={64}
              value={assetId}
              onChange={(e) => setAssetId(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="ev-event-ids" className="field-label">
              Event IDs (comma-separated)
            </label>
            <input
              id="ev-event-ids"
              type="text"
              className="text-input"
              placeholder="e.g. 1, 2"
              value={eventIdsRaw}
              onChange={(e) => setEventIdsRaw(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="ev-reading-ids" className="field-label">
              Reading IDs (comma-separated)
            </label>
            <input
              id="ev-reading-ids"
              type="text"
              className="text-input"
              placeholder="e.g. 10, 11"
              value={readingIdsRaw}
              onChange={(e) => setReadingIdsRaw(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="ev-limit" className="field-label">
              Combined Limit (1–500)
            </label>
            <input
              id="ev-limit"
              type="number"
              min={1}
              max={500}
              className="text-input"
              value={limitRaw}
              onChange={(e) => setLimitRaw(e.target.value)}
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
            {isLoading ? "Collecting Evidence…" : "Collect Evidence"}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={handleReset}
            disabled={isLoading}
          >
            Reset Filters
          </button>
        </div>
      </form>
    </section>
  );
}
