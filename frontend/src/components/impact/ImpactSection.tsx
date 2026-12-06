import { useCallback, useEffect, useState } from "react";

import { fetchImpacts, runImpactAssessment } from "../../services/impactApi";
import type {
  ImpactAssessRequest,
  ImpactListResponse,
  ImpactResponse,
  ImpactSeverity,
} from "../../types/impact";
import { ImpactAssessForm } from "./ImpactAssessForm";
import { ImpactListPanel } from "./ImpactListPanel";
import { ImpactResultCard } from "./ImpactResultCard";

export function ImpactSection() {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [selectedImpact, setSelectedImpact] = useState<ImpactResponse | null>(null);

  const [severityFilter, setSeverityFilter] = useState<"" | ImpactSeverity>("");
  const [limit, setLimit] = useState(10);
  const [offset, setOffset] = useState(0);
  const [listData, setListData] = useState<ImpactListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loadImpacts = useCallback(
    async (signal?: AbortSignal) => {
      setListLoading(true);
      setListError(null);
      try {
        const res = await fetchImpacts(
          { severity: severityFilter, limit, offset },
          signal,
        );
        setListData(res);
      } catch (err) {
        if (!signal?.aborted) {
          setListError(
            err instanceof Error ? err.message : "Failed to load impact assessments.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setListLoading(false);
        }
      }
    },
    [severityFilter, limit, offset],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadImpacts(controller.signal);
    return () => controller.abort();
  }, [loadImpacts, refreshTick]);

  const handleAssessImpact = async (payload: ImpactAssessRequest) => {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result = await runImpactAssessment(payload);
      setSelectedImpact(result);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Failed to run impact assessment.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="section-stack">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">IMPACT ASSESSMENT</div>
          <h1 className="hero-title">
            Priority scoring &amp;
            <br />
            operational impact.
          </h1>
          <p className="hero-subtitle">
            Rule-based 0–100 priority scoring and investigation steps. Population
            impact remains unavailable until service-area data is integrated.
          </p>
        </div>

        <div className="endpoint-badge">GET /api/v1/assessments/impacts</div>
      </header>

      <div className="notice-banner" role="note">
        <strong>Priority Scoring &amp; Population Scope:</strong> Priority scores
        (0–100) combine evidence severity (max 50), multi-domain corroboration (max
        30, 10 per core domain), and diagnosis confidence (max 20 = confidence × 20).
        Population impact remains{" "}
        <code>UNAVAILABLE_AWAITING_SERVICE_AREA_DATA</code> until upstream service-area
        data is integrated; human review is always required.
      </div>

      <ImpactAssessForm isSubmitting={isSubmitting} onSubmit={handleAssessImpact} />

      {submitError && (
        <section className="card">
          <div className="state-box state-box--error" role="alert">
            <strong>Impact Assessment Failed:</strong> {submitError}
          </div>
        </section>
      )}

      {selectedImpact && <ImpactResultCard impact={selectedImpact} />}

      <ImpactListPanel
        listData={listData}
        severityFilter={severityFilter}
        limit={limit}
        offset={offset}
        selectedImpactId={selectedImpact?.impact_id ?? null}
        isLoading={listLoading}
        error={listError}
        onChangeSeverity={(sev) => {
          setSeverityFilter(sev);
          setOffset(0);
        }}
        onChangeLimit={(newLimit) => {
          setLimit(newLimit);
          setOffset(0);
        }}
        onChangeOffset={setOffset}
        onRefresh={() => setRefreshTick((t) => t + 1)}
        onSelectImpact={setSelectedImpact}
      />
    </div>
  );
}
