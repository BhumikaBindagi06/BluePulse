import type { ImpactListResponse, ImpactResponse, ImpactSeverity } from "../../types/impact";
import { getImpactSeverityPillClass } from "./ImpactResultCard";

interface ImpactListPanelProps {
  listData: ImpactListResponse | null;
  severityFilter: "" | ImpactSeverity;
  limit: number;
  offset: number;
  selectedImpactId: string | null;
  isLoading: boolean;
  error: string | null;
  onChangeSeverity: (severity: "" | ImpactSeverity) => void;
  onChangeLimit: (limit: number) => void;
  onChangeOffset: (offset: number) => void;
  onRefresh: () => void;
  onSelectImpact: (impact: ImpactResponse) => void;
}

export function ImpactListPanel({
  listData,
  severityFilter,
  limit,
  offset,
  selectedImpactId,
  isLoading,
  error,
  onChangeSeverity,
  onChangeLimit,
  onChangeOffset,
  onRefresh,
  onSelectImpact,
}: ImpactListPanelProps) {
  const items = listData?.items ?? [];
  const total = listData?.total ?? 0;
  const hasPrev = offset > 0;
  const hasNext = offset + items.length < total;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Prioritised Impact Assessments</h2>
          <p className="card__subtitle">
            Retrieved via <code>GET /api/v1/assessments/impacts</code>, ordered by{" "}
            <code>priority_score DESC</code> ({total} total).
          </p>
        </div>

        <div className="table-toolbar">
          <label className="toolbar-item">
            <span>Severity</span>
            <select
              className="select-input select-input--sm"
              value={severityFilter}
              onChange={(e) => onChangeSeverity(e.target.value as "" | ImpactSeverity)}
            >
              <option value="">All</option>
              <option value="critical">critical</option>
              <option value="high">high</option>
              <option value="medium">medium</option>
              <option value="low">low</option>
            </select>
          </label>

          <label className="toolbar-item">
            <span>Rows</span>
            <select
              className="select-input select-input--sm"
              value={limit}
              onChange={(e) => onChangeLimit(Number(e.target.value))}
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>

          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onRefresh}
            disabled={isLoading}
          >
            {isLoading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="state-box">Loading impact assessments…</div>
      ) : error ? (
        <div className="state-box state-box--error" role="alert">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="state-box">
          No persisted impact assessments found for the current filter.
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Impact ID</th>
                  <th>Diagnosis ID</th>
                  <th>Severity</th>
                  <th className="num">Priority Score</th>
                  <th>Affected Assets</th>
                  <th>Population Status</th>
                  <th>Created</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const score = item.details.priority_score;
                  const popStatus =
                    item.details.population_impact_status ??
                    "UNAVAILABLE_AWAITING_SERVICE_AREA_DATA";
                  const isSelected = item.impact_id === selectedImpactId;

                  return (
                    <tr
                      key={item.id}
                      className={isSelected ? "table-row--selected" : undefined}
                    >
                      <td>
                        <code>{item.impact_id}</code>
                      </td>
                      <td>
                        <code>{item.diagnosis_id}</code>
                      </td>
                      <td>
                        <span
                          className={`pill ${getImpactSeverityPillClass(item.severity)}`}
                        >
                          {item.severity}
                        </span>
                      </td>
                      <td className="num">
                        {typeof score === "number" ? score.toFixed(2) : "—"}
                      </td>
                      <td>
                        {item.affected_components.length > 0
                          ? item.affected_components.join(", ")
                          : "None"}
                      </td>
                      <td>
                        <code>{popStatus}</code>
                      </td>
                      <td>
                        <code>{item.created_at}</code>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => onSelectImpact(item)}
                        >
                          {isSelected ? "Selected" : "Inspect"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span className="pagination-bar__info">
              Showing {offset + 1}–{offset + items.length} of {total} impact
              assessments
            </span>
            <div className="pagination-bar__actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={!hasPrev}
                onClick={() => onChangeOffset(Math.max(0, offset - limit))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={!hasNext}
                onClick={() => onChangeOffset(offset + limit)}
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
