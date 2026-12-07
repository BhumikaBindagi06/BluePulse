import { useCallback, useEffect, useState } from "react";

import { fetchIngestedEvents } from "../../services/ingestionApi";
import type { DomainType } from "../../types/evidence";
import type { EventListResponse, EventStatusType } from "../../types/ingestion";

function getSeverityPillClass(severity: string): string {
  const upper = severity.toUpperCase();
  if (upper === "CRITICAL" || upper === "HIGH") return "pill--danger";
  if (upper === "MEDIUM" || upper === "MODERATE") return "pill--warning";
  return "pill--info";
}

function getStatusPillClass(status: string): string {
  if (status === "resolved") return "pill--success";
  if (status === "acknowledged") return "pill--info";
  return "pill--warning";
}

export function DetectedEventsPanel() {
  const [domain, setDomain] = useState<"" | DomainType>("");
  const [status, setStatus] = useState<"" | EventStatusType>("");
  const [severity, setSeverity] = useState("");
  const [assetId, setAssetId] = useState("");
  const [scenarioName, setScenarioName] = useState("");
  const [limit, setLimit] = useState(10);
  const [offset, setOffset] = useState(0);

  const [data, setData] = useState<EventListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const loadEvents = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetchIngestedEvents(
          {
            domain,
            status,
            severity: severity.trim() || undefined,
            asset_id: assetId.trim() || undefined,
            scenario_name: scenarioName.trim() || undefined,
            limit,
            offset,
          },
          signal,
        );
        setData(res);
      } catch (err) {
        if (!signal?.aborted) {
          setError(
            err instanceof Error ? err.message : "Failed to fetch detected events.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [domain, status, severity, assetId, scenarioName, limit, offset],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadEvents(controller.signal);
    return () => controller.abort();
  }, [loadEvents, refreshTick]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const hasPrev = offset > 0;
  const hasNext = offset + items.length < total;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Persisted Detected Events (Database)</h2>
          <p className="card__subtitle">
            Retrieved via <code>GET /api/v1/ingestion/events</code> ({total} matching
            events).
          </p>
        </div>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => setRefreshTick((t) => t + 1)}
          disabled={isLoading}
        >
          {isLoading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div className="form-grid" style={{ marginBottom: "1rem" }}>
        <div className="form-field">
          <label htmlFor="ev-filter-domain" className="field-label">
            Domain
          </label>
          <select
            id="ev-filter-domain"
            className="select-input select-input--sm"
            value={domain}
            onChange={(e) => {
              setDomain(e.target.value as "" | DomainType);
              setOffset(0);
            }}
          >
            <option value="">All Domains</option>
            <option value="sewer">sewer</option>
            <option value="water_distribution">water_distribution</option>
            <option value="water_quality">water_quality</option>
            <option value="integrated">integrated</option>
          </select>
        </div>

        <div className="form-field">
          <label htmlFor="ev-filter-status" className="field-label">
            Status
          </label>
          <select
            id="ev-filter-status"
            className="select-input select-input--sm"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as "" | EventStatusType);
              setOffset(0);
            }}
          >
            <option value="">All Statuses</option>
            <option value="open">open</option>
            <option value="acknowledged">acknowledged</option>
            <option value="resolved">resolved</option>
          </select>
        </div>

        <div className="form-field">
          <label htmlFor="ev-filter-severity" className="field-label">
            Severity (exact match)
          </label>
          <input
            id="ev-filter-severity"
            type="text"
            className="text-input select-input--sm"
            placeholder="e.g. HIGH, CRITICAL"
            value={severity}
            onChange={(e) => {
              setSeverity(e.target.value);
              setOffset(0);
            }}
          />
        </div>

        <div className="form-field">
          <label htmlFor="ev-filter-asset" className="field-label">
            Asset ID
          </label>
          <input
            id="ev-filter-asset"
            type="text"
            className="text-input select-input--sm"
            placeholder="e.g. J2"
            value={assetId}
            onChange={(e) => {
              setAssetId(e.target.value);
              setOffset(0);
            }}
          />
        </div>

        <div className="form-field">
          <label htmlFor="ev-filter-scenario" className="field-label">
            Scenario Name
          </label>
          <input
            id="ev-filter-scenario"
            type="text"
            className="text-input select-input--sm"
            placeholder="e.g. heavy_rainfall"
            value={scenarioName}
            onChange={(e) => {
              setScenarioName(e.target.value);
              setOffset(0);
            }}
          />
        </div>

        <div className="form-field">
          <label htmlFor="ev-filter-limit" className="field-label">
            Rows per Page
          </label>
          <select
            id="ev-filter-limit"
            className="select-input select-input--sm"
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setOffset(0);
            }}
          >
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
          </select>
        </div>
      </div>

      {isLoading ? (
        <div className="state-box">Loading persisted detected events…</div>
      ) : error ? (
        <div className="state-box state-box--error" role="alert">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="state-box">
          No persisted detected events found in the database for the selected filters.
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Domain</th>
                  <th>Asset</th>
                  <th>Type</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th>Summary</th>
                  <th>Source</th>
                  <th>Detected At</th>
                </tr>
              </thead>
              <tbody>
                {items.map((evt) => (
                  <tr key={evt.id}>
                    <td>#{evt.id}</td>
                    <td>
                      <span className="pill pill--info">{evt.domain}</span>
                    </td>
                    <td>
                      <strong>{evt.asset_id}</strong>
                    </td>
                    <td>
                      <code>{evt.event_type}</code>
                    </td>
                    <td>
                      <span className={`pill ${getSeverityPillClass(evt.severity)}`}>
                        {evt.severity}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${getStatusPillClass(evt.status)}`}>
                        {evt.status}
                      </span>
                    </td>
                    <td className="cell-wrap">
                      <div>{evt.summary}</div>
                      {evt.disclaimer && (
                        <div className="cell-sub">{evt.disclaimer}</div>
                      )}
                    </td>
                    <td>
                      <div>{evt.source_module}</div>
                      {evt.scenario_id !== null && (
                        <div className="cell-sub">Scenario #{evt.scenario_id}</div>
                      )}
                    </td>
                    <td>
                      <code>{evt.detected_at}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span className="pagination-bar__info">
              Showing {offset + 1}–{offset + items.length} of {total} detected events
            </span>
            <div className="pagination-bar__actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={!hasPrev}
                onClick={() => setOffset(Math.max(0, offset - limit))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={!hasNext}
                onClick={() => setOffset(offset + limit)}
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
