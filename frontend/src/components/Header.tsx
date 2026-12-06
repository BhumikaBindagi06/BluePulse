import { Menu, RefreshCw } from "lucide-react";

import type { BackendHealthStatus, NavigationItem } from "../types/api";

interface HeaderProps {
  currentSection: NavigationItem;
  health: BackendHealthStatus & { refresh: () => void };
  onOpenMobileMenu: () => void;
}

function getStatusMeta(health: BackendHealthStatus) {
  switch (health.state) {
    case "connected":
      return {
        title: "Live mode",
        sub: health.data
          ? `API connected · ${health.data.database}`
          : "API connected",
        className: "mode-pill--live",
      };
    case "degraded":
      return {
        title: "Degraded mode",
        sub: "API degraded",
        className: "mode-pill--demo",
      };
    case "checking":
      return {
        title: "Connecting",
        sub: "Checking API…",
        className: "mode-pill--checking",
      };
    case "offline":
    default:
      return {
        title: "Backend Offline",
        sub: "API unreachable",
        className: "mode-pill--demo",
      };
  }
}

export function Header({
  currentSection,
  health,
  onOpenMobileMenu,
}: HeaderProps) {
  const status = getStatusMeta(health);

  return (
    <header className="topbar">
      <div className="topbar__left">
        <button
          type="button"
          className="topbar__menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <Menu className="icon-sm" />
        </button>

        <div className="topbar__breadcrumb">
          <span>CONSOLE</span>
          <span>/</span>
          <span className="topbar__breadcrumb-current">
            {currentSection.label.toUpperCase()}
          </span>
        </div>
      </div>

      <div className="topbar__right">
        <div className={`mode-pill ${status.className}`} role="status" aria-live="polite">
          <span className="mode-pill__dot" />
          <div className="mode-pill__text">
            <span className="mode-pill__title">{status.title}</span>
            <span className="mode-pill__sub">{status.sub}</span>
          </div>
        </div>

        <button
          type="button"
          className="topbar__refresh-btn"
          onClick={health.refresh}
          title={
            health.lastCheckedAt
              ? `Last checked at ${health.lastCheckedAt}. Click to refresh.`
              : "Refresh backend connection status"
          }
          aria-label="Refresh backend connection status"
        >
          <RefreshCw className="icon-xs" />
        </button>
      </div>
    </header>
  );
}
