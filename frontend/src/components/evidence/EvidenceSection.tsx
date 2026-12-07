import { useState } from "react";

import { collectEvidence } from "../../services/evidenceApi";
import type {
  EvidenceCollectRequest,
  EvidenceCollectResponse,
} from "../../types/evidence";
import { EvidenceCollectForm } from "./EvidenceCollectForm";
import { EvidenceResultsTable } from "./EvidenceResultsTable";

export function EvidenceSection() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<EvidenceCollectResponse | null>(null);

  const handleCollect = async (payload: EvidenceCollectRequest) => {
    setIsLoading(true);
    setError(null);

    try {
      const result = await collectEvidence(payload);
      setResponse(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to collect evidence.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="section-stack">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">EVIDENCE COLLECTION</div>
          <h1 className="hero-title">
            Persisted evidence
            <br />
            from telemetry &amp; events.
          </h1>
          <p className="hero-subtitle">
            Collect and normalize persisted monitoring readings and detected
            events into idempotent database evidence records.
          </p>
        </div>

        <div className="endpoint-badge">
          POST /api/v1/assessments/evidence/collect
        </div>
      </header>

      <div className="notice-banner" role="note">
        <strong>Backend API Scope &amp; Limitations:</strong> Evidence collection uses{" "}
        <code>POST /api/v1/assessments/evidence/collect</code>, which normalizes
        ingested events and readings into <code>evidence_records</code> idempotently.
        The backend does not currently provide a standalone global{" "}
        <code>GET</code> endpoint to list previously stored evidence without running
        a collection request. Additionally, <code>water_distribution</code> (Member 1)
        and <code>water_quality</code> (Member 2) evidence streams are awaiting
        upstream module integration unless manually ingested.
      </div>

      <EvidenceCollectForm isLoading={isLoading} onSubmit={handleCollect} />

      {isLoading && (
        <section className="card">
          <div className="state-box">
            Collecting and normalizing evidence records from the database…
          </div>
        </section>
      )}

      {!isLoading && error && (
        <section className="card">
          <div className="state-box state-box--error" role="alert">
            <strong>Collection Failed:</strong> {error}
          </div>
        </section>
      )}

      {!isLoading && !error && response === null && (
        <section className="card">
          <div className="state-box">
            Submit the form above to collect persisted events and monitoring readings
            into normalized evidence records. No fabricated evidence is shown.
          </div>
        </section>
      )}

      {!isLoading && !error && response !== null && response.count === 0 && (
        <section className="card">
          <div className="state-box">
            Collection succeeded with <strong>0</strong> matching records. Ensure
            events or monitoring readings have been ingested into the backend database
            for the selected filters.
          </div>
        </section>
      )}

      {!isLoading && !error && response !== null && response.count > 0 && (
        <EvidenceResultsTable items={response.items} />
      )}
    </div>
  );
}
