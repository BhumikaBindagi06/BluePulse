import type { EvidenceRecordResponse } from "../../types/evidence";

interface EvidenceResultsTableProps {
  items: EvidenceRecordResponse[];
}

function getDomainPillClass(domain: string): string {
  switch (domain) {
    case "sewer":
      return "pill--info";
    case "water_distribution":
    case "water_quality":
      return "pill--warning";
    default:
      return "pill--success";
  }
}

export function EvidenceResultsTable({ items }: EvidenceResultsTableProps) {
  return (
    <section className="card">
      <div className="card__header">
        <div>
          <h2 className="card__title">Evidence Collection Response</h2>
          <p className="card__subtitle">
            Returned {items.length} persisted evidence record
            {items.length === 1 ? "" : "s"} from{" "}
            <code>POST /api/v1/assessments/evidence/collect</code> (idempotent; the
            backend does not indicate whether a row was newly inserted or replayed).
          </p>
        </div>
        <div className="inline-badges">
          <span className="pill pill--info">Persisted Evidence: {items.length}</span>
        </div>
      </div>

      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Status</th>
              <th>Domain</th>
              <th>Type / Asset</th>
              <th>Summary</th>
              <th>Source &amp; Quality</th>
              <th>Observed At</th>
              <th>Persisted At</th>
              <th>Metadata</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const recordType =
                typeof item.metadata_json.record_type === "string"
                  ? item.metadata_json.record_type
                  : null;
              const metaAssetId =
                typeof item.metadata_json.asset_id === "string"
                  ? item.metadata_json.asset_id
                  : null;

              return (
                <tr key={item.id}>
                  <td>
                    <div>
                      <code>{item.external_id}</code>
                    </div>
                    <div className="cell-sub">DB #{item.id}</div>
                  </td>
                  <td>
                    <span className="pill pill--info">Persisted Evidence</span>
                  </td>
                  <td>
                    <span className={`pill ${getDomainPillClass(item.domain)}`}>
                      {item.domain}
                    </span>
                  </td>
                  <td>
                    <div>{recordType ?? "evidence"}</div>
                    {metaAssetId && <div className="cell-sub">Asset: {metaAssetId}</div>}
                  </td>
                  <td className="cell-wrap">{item.summary}</td>
                  <td>
                    <div>{item.source_module}</div>
                    <div className="cell-sub">
                      {item.quality_status}
                      {item.model_version ? ` · v${item.model_version}` : ""}
                    </div>
                  </td>
                  <td>
                    <code>{item.observed_at ?? "—"}</code>
                  </td>
                  <td>
                    <code>{item.created_at}</code>
                  </td>
                  <td>
                    <details className="meta-details">
                      <summary>Inspect JSON</summary>
                      <pre className="meta-pre">
                        {JSON.stringify(item.metadata_json, null, 2)}
                      </pre>
                    </details>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
