import type { BackendHealthStatus, DashboardSectionId } from "../types/api";
import { AlertsSection } from "./alerts/AlertsSection";
import { DiagnosisSection } from "./diagnosis/DiagnosisSection";
import { EvidenceSection } from "./evidence/EvidenceSection";
import { ImpactSection } from "./impact/ImpactSection";
import { HumanReviewSection } from "./orchestration/HumanReviewSection";
import { OverviewSection } from "./OverviewSection";
import { SewerNetworkSection } from "./sewer/SewerNetworkSection";

interface SectionContentProps {
  activeSection: DashboardSectionId;
  health: BackendHealthStatus;
  onSelectSection: (id: DashboardSectionId) => void;
}

export function SectionContent({
  activeSection,
  health,
  onSelectSection,
}: SectionContentProps) {
  switch (activeSection) {
    case "overview":
      return <OverviewSection health={health} onSelectSection={onSelectSection} />;

    case "sewer":
      return <SewerNetworkSection />;

    case "evidence":
      return <EvidenceSection />;

    case "diagnosis":
      return <DiagnosisSection />;

    case "impact":
      return <ImpactSection />;

    case "human-review":
      return <HumanReviewSection />;

    case "alerts":
      return <AlertsSection />;
  }
}
