import type { SewerReadingsResponse } from "../../types/sewer";

interface SewerReadingsTableProps {
  readings: SewerReadingsResponse | null;
  resolution: "step" | "report";
  limit: number;
  offset: number;
  isLoading: boolean;
  error: string | null;
  onChangeResolution: (res: "step" | "report") => void;
  onChangeLimit: (limit: number) => void;
  onChangeOffset: (offset: number) => void;
}

export function SewerReadingsTable({
  readings,
  resolution,
  limit,
  offset,
  isLoading,
  error,
  onChangeResolution,
  onChangeLimit,
  onChangeOffset,
}: SewerReadingsTableProps) {
  const records = readings?.records ?? [];
  const total = readings?.total_records ?? 0;
  const hasPrev = offset > 0;
  const hasNext = offset + records.length < total;

  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Simulated Sewer Readings</h2>
          <p className="card__subtitle">
            Junction depths (m), conduit flows (m³/s), and velocities (m/s) from SWMM
            model runs.
          </p>
        </div>

        <div className="table-toolbar">
          <label className="toolbar-item">
            <span>Resolution</span>
            <select
              className="select-input select-input--sm"
              value={resolution}
              onChange={(e) =>
                onChangeResolution(e.target.value as "step" | "report")
              }
            >
              <option value="step">Step</option>
              <option value="report">Report</option>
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
        </div>
      </div>

      {isLoading ? (
        <div className="state-box">Loading simulated sewer readings…</div>
      ) : error ? (
        <div className="state-box state-box--error">{error}</div>
      ) : records.length === 0 ? (
        <div className="state-box">No sewer readings found for this scenario.</div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Timestamp (Sim)</th>
                  <th className="num">J1 Depth (m)</th>
                  <th className="num">J2 Depth (m)</th>
                  <th className="num">J3 Depth (m)</th>
                  <th className="num">O1 Depth (m)</th>
                  <th className="num">C1 Flow (cms)</th>
                  <th className="num">C2 Flow (cms)</th>
                  <th className="num">C3 Flow (cms)</th>
                  <th className="num">C2 Vel (m/s)</th>
                </tr>
              </thead>
              <tbody>
                {records.map((row) => (
                  <tr key={row.timestamp}>
                    <td>
                      <code>{row.timestamp}</code>
                    </td>
                    <td className="num">{row.J1_depth_m.toFixed(4)}</td>
                    <td className="num">{row.J2_depth_m.toFixed(4)}</td>
                    <td className="num">{row.J3_depth_m.toFixed(4)}</td>
                    <td className="num">{row.O1_depth_m.toFixed(4)}</td>
                    <td className="num">{row.C1_flow_cms.toFixed(4)}</td>
                    <td className="num">{row.C2_flow_cms.toFixed(4)}</td>
                    <td className="num">{row.C3_flow_cms.toFixed(4)}</td>
                    <td className="num">{row.C2_velocity_mps.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span className="pagination-bar__info">
              Showing {offset + 1}–{offset + records.length} of {total} simulated
              records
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
