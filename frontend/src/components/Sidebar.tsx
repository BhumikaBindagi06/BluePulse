import type { DashboardSectionId, NavigationItem } from "../types/api";
import { WaterPulseLogo } from "./Icons";

interface SidebarProps {
  items: NavigationItem[];
  activeSection: DashboardSectionId;
  onSelectSection: (id: DashboardSectionId) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  items,
  activeSection,
  onSelectSection,
  isOpenMobile,
  onCloseMobile,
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
        className={`sidebar ${isOpenMobile ? "sidebar--open" : ""}`}
        aria-label="Primary navigation"
      >
        <div className="sidebar__brand">
          <div className="sidebar__logo-box">
            <WaterPulseLogo className="sidebar__logo-icon" />
          </div>
          <div>
            <div className="sidebar__title">BluePulse</div>
            <div className="sidebar__subtitle">WATER TWIN</div>
          </div>
        </div>

        <nav className="sidebar__nav">
          <div className="sidebar__group-label">OPERATIONS CONSOLE</div>
          {items.map((item, idx) => {
            const isActive = item.id === activeSection;
            const num = String(idx + 1).padStart(2, "0");
            return (
              <button
                key={item.id}
                type="button"
                className={`sidebar__item ${isActive ? "sidebar__item--active" : ""}`}
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
              >
                <span className="sidebar__item-num">{num}</span>
                <span className="sidebar__item-label">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar__footer">
          <div className="sidebar__group-label">DOMAIN MODULES</div>
          <div className="module-pill module-pill--ready">
            <span className="status-dot status-dot--ready" />
            <span>Member 3: Sewer</span>
          </div>
          <div className="module-pill module-pill--pending">
            <span className="status-dot status-dot--pending" />
            <span>Member 1: Distribution (Pending)</span>
          </div>
          <div className="module-pill module-pill--pending">
            <span className="status-dot status-dot--pending" />
            <span>Member 2: Quality (Pending)</span>
          </div>
        </div>
      </aside>
    </>
  );
}
