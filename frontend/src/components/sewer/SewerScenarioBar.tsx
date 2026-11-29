import type { ScenarioInfo } from "../../types/sewer";

interface SewerScenarioBarProps {
  scenarios: ScenarioInfo[];
  readyScenarios: string[];
  selectedScenario: string;
  onSelectScenario: (name: string) => void;
  onRefresh: () => void;
  isLoading: boolean;
}

export function SewerScenarioBar({
  scenarios,
  readyScenarios,
  selectedScenario,
  onSelectScenario,
  onRefresh,
  isLoading,
}: SewerScenarioBarProps) {
  const active = scenarios.find((s) => s.name === selectedScenario);
  const isReady = readyScenarios.includes(selectedScenario);

  return (
    <section className="card">
      <div className="simulation-banner" role="note">
        <span className="pill pill--info">Simulated SWMM Model Output</span>
        <span>
          Data in this section comes from Member 3&apos;s precomputed SWMM hydraulic
          simulations, not live physical sewer sensors.
        </span>
      </div>

      <div className="scenario-controls">
        <div className="scenario-controls__field">
          <label htmlFor="sewer-scenario-select" className="field-label">
            Hydraulic Scenario
          </label>
          <select
            id="sewer-scenario-select"
            className="select-input"
            value={selectedScenario}
            onChange={(e) => onSelectScenario(e.target.value)}
            disabled={scenarios.length === 0}
          >
            {scenarios.map((scenario) => {
              const readyTag = readyScenarios.includes(scenario.name)
                ? ""
                : " (not generated)";
              return (
                <option key={scenario.name} value={scenario.name}>
                  {scenario.title} ({scenario.name}){readyTag}
                </option>
              );
            })}
          </select>
        </div>

        <button
          type="button"
          className="btn btn--secondary"
          onClick={onRefresh}
          disabled={isLoading}
        >
          {isLoading ? "Refreshing…" : "Refresh Scenario Data"}
        </button>
      </div>

      {active && (
        <div className="scenario-meta">
          <div className="scenario-meta__badges">
            <span className={`pill ${active.is_baseline ? "pill--info" : "pill--warning"}`}>
              {active.is_baseline ? "Baseline Scenario" : "Fault Scenario"}
            </span>
            <span className={`pill ${isReady ? "pill--success" : "pill--danger"}`}>
              {isReady ? "Simulation Outputs Ready" : "Outputs Not Generated"}
            </span>
          </div>
          <p className="card__meta">{active.description}</p>
          {active.modifications.length > 0 && (
            <p className="card__meta">
              <strong>Modifications:</strong> {active.modifications.join(" · ")}
            </p>
          )}
          {active.assumptions.length > 0 && (
            <p className="card__meta">
              <strong>Assumptions:</strong> {active.assumptions.join(" · ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
