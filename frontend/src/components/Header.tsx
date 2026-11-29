import { API_BASE_URL } from "../services/api";
import type { BackendHealthStatus, NavigationItem } from "../types/api";
import { MenuIcon, RefreshIcon } from "./Icons";

interface HeaderProps {
  currentSection: NavigationItem;
  health: BackendHealthStatus & { refresh: () => void };
  onOpenMobileMenu: () => void;
}

function getStatusBadgeMeta(health: BackendHealthStatus) {
  switch (health.state) {
    case "connected":
      return {
        label: "Backend Connected",
        className: "health-badge--connected",
        detail: health.data
          ? `${health.data.environment} · DB ${health.data.database}`
          : "OK",
      };
    case "degraded":
      return {
        label: "Backend Degraded",
        className: "health-badge--degraded",
        detail: health.data
          ? `${health.data.environment} · DB ${health.data.database}`
          : "Degraded",
      };
    case "offline":
      return {
        label: "Backend Offline",
        className: "health-badge--offline",
        detail: health.error ?? "Connection failed",
      };
    case "checking":
    default:
      return {
        label: "Checking Backend…",
        className: "health-badge--checking",
        detail: "Polling /api/v1/health",
      };
  }
}

export function Header({
  currentSection,
  health,
  onOpenMobileMenu,
}: HeaderProps) {
  const badge = getStatusBadgeMeta(health);

  return (
    <header className="topbar">
      <div className="topbar__left">
        <button
          type="button"
          className="topbar__menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <MenuIcon className="icon-sm" />
        </button>
        <div>
          <div className="topbar__title-row">
            <h1 className="topbar__title">{currentSection.label}</h1>
            <span className="stage-chip">{currentSection.stageLabel}</span>
          </div>
          <p className="topbar__subtitle">{currentSection.subtitle}</p>
        </div>
      </div>

      <div className="topbar__right">
        <div className="api-target" title="Configured via VITE_API_BASE_URL">
          <span className="api-target__label">API</span>
          <code className="api-target__url">{API_BASE_URL}</code>
        </div>

        <div className={`health-badge ${badge.className}`} role="status" aria-live="polite">
          <span className="health-badge__dot" />
          <div className="health-badge__text">
            <span className="health-badge__label">{badge.label}</span>
            <span className="health-badge__detail">{badge.detail}</span>
          </div>
          <button
            type="button"
            className="health-badge__refresh"
            onClick={health.refresh}
            title={
              health.lastCheckedAt
                ? `Last checked at ${health.lastCheckedAt}. Click to re-check.`
                : "Re-check backend health"
            }
            aria-label="Refresh backend connection status"
          >
            <RefreshIcon className="icon-xs" />
          </button>
        </div>
      </div>
    </header>
  );
}
