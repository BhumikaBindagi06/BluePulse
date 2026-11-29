import { useCallback, useEffect, useState } from "react";

import { fetchBackendHealth } from "../services/api";
import type { BackendHealthStatus } from "../types/api";

const POLL_INTERVAL_MS = 30_000;

/**
 * Polls `GET /api/v1/health` on mount and every 30s to drive the header status indicator.
 */
export function useBackendHealth(): BackendHealthStatus & { refresh: () => void } {
  const [status, setStatus] = useState<BackendHealthStatus>({
    state: "checking",
    data: null,
    error: null,
    lastCheckedAt: null,
  });

  const checkHealth = useCallback(async (signal?: AbortSignal) => {
    setStatus((prev) => ({
      ...prev,
      state: prev.data ? prev.state : "checking",
    }));

    try {
      const data = await fetchBackendHealth(signal);
      setStatus({
        state: data.status === "ok" && data.database === "ok" ? "connected" : "degraded",
        data,
        error: null,
        lastCheckedAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      if (signal?.aborted) {
        return;
      }
      const message =
        err instanceof Error ? err.message : "Unable to reach BluePulse backend";
      setStatus({
        state: "offline",
        data: null,
        error: message,
        lastCheckedAt: new Date().toLocaleTimeString(),
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkHealth(controller.signal);

    const intervalId = window.setInterval(() => {
      void checkHealth();
    }, POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [checkHealth]);

  const refresh = useCallback(() => {
    void checkHealth();
  }, [checkHealth]);

  return { ...status, refresh };
}
