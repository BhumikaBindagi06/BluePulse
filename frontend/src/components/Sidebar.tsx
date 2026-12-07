import type { DashboardSectionId, NavigationItem } from "../types/api";
import {
  AlertsIcon,
  DiagnosisIcon,
  DistributionIcon,
  EvidenceIcon,
  ImpactIcon,
  OverviewIcon,
  ReviewIcon,
  SewerIcon,
  WaterPulseLogo,
} from "./Icons";

interface SidebarProps {
  items: NavigationItem[];
  activeSection: DashboardSectionId;
  onSelectSection: (id: DashboardSectionId) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

function getSectionIcon(id: DashboardSectionId) {
  switch (id) {
    case "overview":
      return <OverviewIcon className="nav-icon" />;
    case "sewer":
      return <SewerIcon className="nav-icon" />;
    case "water-distribution":
      return <DistributionIcon className="nav-icon" />;
    case "evidence":
      return <EvidenceIcon className="nav-icon" />;
    case "diagnosis":
      return <DiagnosisIcon className="nav-icon" />;
    case "impact":
      return <ImpactIcon className="nav-icon" />;
    case "human-review":
      return <ReviewIcon className="nav-icon" />;
    case "alerts":
      return <AlertsIcon className="nav-icon" />;
  }
}
export function Sidebar({
  items,
  activeSection,
  onSelectSection,
  isOpenMobile,
  onCloseMobile,
  isCollapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  return (
    <>
      {isOpenMobile && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${isOpenMobile ? "sidebar--open" : ""} ${isCollapsed ? "sidebar--collapsed" : ""}`}
        aria-label="Primary navigation"
      >
        <div className="sidebar__brand">
          <div className="sidebar__logo-box">
            <WaterPulseLogo className="sidebar__logo-icon" />
          </div>
          {!isCollapsed && (
            <div>
              <div className="sidebar__title">BluePulse</div>
              <div className="sidebar__subtitle">WATER TWIN</div>
            </div>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              className="sidebar__collapse-btn"
              onClick={onToggleCollapse}
              aria-label={isCollapsed ? "Expand navigation sidebar" : "Collapse navigation sidebar"}
              title={isCollapsed ? "Expand navigation" : "Collapse navigation"}
            >
              {isCollapsed ? "»" : "«"}
            </button>
          )}
        </div>

        <nav className="sidebar__nav">
          {!isCollapsed && <div className="sidebar__group-label">OPERATIONS CONSOLE</div>}
          {items.map((item, idx) => {
            const isActive = item.id === activeSection;
            const num = String(idx + 1).padStart(2, "0");
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                className={`sidebar__item ${isActive ? "sidebar__item--active" : ""}`}
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
              >
                {isCollapsed ? (
                  getSectionIcon(item.id)
                ) : (
                  <>
                    <span className="sidebar__item-num">{num}</span>
                    <span className="sidebar__item-label">{item.label}</span>
                  </>
                )}
              </button>
            );
          })}
        </nav>

        {!isCollapsed && (
          <div className="sidebar__footer">
            <div className="sidebar__group-label">DOMAIN MODULES</div>
            <div className="module-pill module-pill--ready">
              <span className="status-dot status-dot--ready" />
              <span>Member 3: Sewer</span>
            </div>
            <div className="module-pill module-pill--ready">
              <span className="status-dot status-dot--ready" />
              <span>Member 1: Water Distribution</span>
            </div>
            <div className="module-pill module-pill--ready">
              <span className="status-dot status-dot--ready" />
              <span>Member 2: Quality</span>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
