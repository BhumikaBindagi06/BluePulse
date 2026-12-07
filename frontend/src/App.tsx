import { useMemo, useState } from "react";

import { Header } from "./components/Header";
import { SectionContent } from "./components/SectionContent";
import { Sidebar } from "./components/Sidebar";
import { useBackendHealth } from "./hooks/useBackendHealth";
import type { DashboardSectionId, NavigationItem } from "./types/api";

const NAVIGATION_ITEMS: NavigationItem[] = [
  {
    id: "overview",
    label: "Overview",
    subtitle: "System connectivity, domain readiness, and governance status",
    stageLabel: "Stage 2F Live",
  },
  {
    id: "sewer",
    label: "Sewer Network",
    subtitle: "Member 3 hydraulic telemetry, scenarios, and overflow risk",
    stageLabel: "Stage 2A Live",
  },
  {
    id: "water-distribution",
    label: "Water Distribution",
    subtitle: "Member 1 WNTR hydraulic simulation and virtual sensors",
    stageLabel: "Phase 7 Live",
  },
  {
    id: "evidence",
    label: "Evidence",
    subtitle: "Normalized evidence items collected from readings and events",
    stageLabel: "Stage 2B Live",
  },
  {
    id: "diagnosis",
    label: "Diagnosis",
    subtitle: "Cross-domain uncertainty, confidence, and risk flags",
    stageLabel: "Stage 2C Live",
  },
  {
    id: "impact",
    label: "Impact Assessment",
    subtitle: "Priority scoring, severity ranking, and investigation steps",
    stageLabel: "Stage 2D Live",
  },
  {
    id: "human-review",
    label: "Human Review",
    subtitle: "LangGraph workflow execution and operator approval gate",
    stageLabel: "Stage 2E Live",
  },
  {
    id: "alerts",
    label: "Alerts",
    subtitle: "Anomaly alerts and detected operational events",
    stageLabel: "Stage 2F Live",
  },
];

export default function App() {
  const [activeSection, setActiveSection] = useState<DashboardSectionId>("water-distribution");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
  const health = useBackendHealth();

  const currentSection = useMemo(
    () =>
      NAVIGATION_ITEMS.find((item) => item.id === activeSection) ??
      NAVIGATION_ITEMS[0],
    [activeSection],
  );

  return (
    <div className={`app-shell ${activeSection === "water-distribution" ? "app-shell--twin" : ""}`}>
      <Sidebar
        items={NAVIGATION_ITEMS}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        isOpenMobile={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
      />

      <div className="main-shell">
        <Header
          currentSection={currentSection}
          health={health}
          onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
        />

        <main
          className={`workspace ${activeSection === "water-distribution" ? "workspace--twin" : ""}`}
        >
          <div key={activeSection} className="section-animate">
            <SectionContent
              activeSection={activeSection}
              health={health}
              onSelectSection={setActiveSection}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
