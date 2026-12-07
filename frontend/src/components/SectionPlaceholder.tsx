interface SectionPlaceholderProps {
  title: string;
  description: string;
  plannedEndpoints: string[];
  awaitingNotice?: string;
}

/**
 * Modular Stage 1 placeholder for dashboard sections awaiting Stage 2 API wiring.
 */
export function SectionPlaceholder({
  title,
  description,
  plannedEndpoints,
  awaitingNotice,
}: SectionPlaceholderProps) {
  return (
    <div className="section-stack">
      <section className="card placeholder-card">
        <div className="card__header">
          <div>
            <h2 className="card__title">{title}</h2>
            <p className="card__subtitle">{description}</p>
          </div>
          <span className="pill pill--info">Stage 1 Placeholder</span>
        </div>

        {awaitingNotice && (
          <div className="notice-banner" role="note">
            <strong>Upstream Integration Notice:</strong> {awaitingNotice}
          </div>
        )}

        <div className="placeholder-box">
          <p className="placeholder-box__lead">
            No fabricated sensor readings or synthetic charts are rendered in Stage 1.
            This panel is reserved for live FastAPI data binding in the next stage.
          </p>
          <div className="endpoint-list">
            <span className="endpoint-list__label">Target Backend Endpoints:</span>
            <ul>
              {plannedEndpoints.map((endpoint) => (
                <li key={endpoint}>
                  <code>{endpoint}</code>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
