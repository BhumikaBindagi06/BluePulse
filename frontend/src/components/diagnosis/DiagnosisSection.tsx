import { useState } from "react";

import { fetchDiagnosisById, runDiagnosis } from "../../services/diagnosisApi";
import type { DiagnoseRequest, DiagnosisResponse } from "../../types/diagnosis";
import { DiagnosisForm } from "./DiagnosisForm";
import { DiagnosisLookupBar } from "./DiagnosisLookupBar";
import { DiagnosisResultCard } from "./DiagnosisResultCard";

export function DiagnosisSection() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisResponse | null>(null);

  const handleRunDiagnosis = async (payload: DiagnoseRequest) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await runDiagnosis(payload);
      setDiagnosis(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to run diagnosis.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleLookupDiagnosis = async (diagnosisId: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await fetchDiagnosisById(diagnosisId);
      setDiagnosis(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to retrieve diagnosis.",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="section-stack">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">INTEGRATED DIAGNOSIS</div>
          <h1 className="hero-title">
            Uncertainty-aware
            <br />
            cross-domain diagnosis.
          </h1>
          <p className="hero-subtitle">
            Synthesize persisted evidence into a structured diagnosis with
            explicit missing-domain tracking and non-confirmation disclaimers.
          </p>
        </div>

        <div className="endpoint-badge">POST /api/v1/assessments/diagnose</div>
      </header>

      <div className="notice-banner" role="note">
        <strong>Backend API Scope &amp; Limitations:</strong> Diagnosis supports{" "}
        <code>POST /api/v1/assessments/diagnose</code> and exact-ID lookup via{" "}
        <code>GET /api/v1/assessments/diagnoses/&#123;diagnosis_id&#125;</code>. The
        backend does not provide a list endpoint to browse all previous diagnoses, and
        responses return <code>evidence_ids</code> only (not full evidence summaries).
        Confidence reflects evidence coverage across domains and never confirms
        contamination.
      </div>

      <DiagnosisForm isLoading={isLoading} onSubmit={handleRunDiagnosis} />
      <DiagnosisLookupBar isLoading={isLoading} onLookup={handleLookupDiagnosis} />

      {isLoading && (
        <section className="card">
          <div className="state-box">Processing diagnosis request…</div>
        </section>
      )}

      {!isLoading && error && (
        <section className="card">
          <div className="state-box state-box--error" role="alert">
            <strong>Diagnosis Request Failed:</strong> {error}
          </div>
        </section>
      )}

      {!isLoading && !error && diagnosis === null && (
        <section className="card">
          <div className="state-box">
            Run a new diagnosis or retrieve an existing one by{" "}
            <code>diagnosis_id</code>. No fabricated diagnosis results are shown.
          </div>
        </section>
      )}

      {!isLoading && !error && diagnosis !== null && (
        <DiagnosisResultCard diagnosis={diagnosis} />
      )}
    </div>
  );
}
