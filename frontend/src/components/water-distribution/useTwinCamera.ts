import { useCallback, useEffect, useRef, useState } from "react";

import type { CameraBox } from "./cityLayoutConfig";

function boxesEqual(a: CameraBox, b: CameraBox): boolean {
  return (
    Math.abs(a.x - b.x) < 0.1 &&
    Math.abs(a.y - b.y) < 0.1 &&
    Math.abs(a.width - b.width) < 0.1 &&
    Math.abs(a.height - b.height) < 0.1
  );
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useTwinCamera(homeBox: CameraBox) {
  const [camera, setCamera] = useState<CameraBox>(homeBox);
  const cameraRef = useRef<CameraBox>(homeBox);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    cameraRef.current = homeBox;
    setCamera(homeBox);
  }, [homeBox.x, homeBox.y, homeBox.width, homeBox.height]);

  const cancelAnimation = useCallback(() => {
    if (rafRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => cancelAnimation, [cancelAnimation]);

  const clampBox = useCallback(
    (box: CameraBox): CameraBox => {
      const minWidth = homeBox.width * 0.24;
      const maxWidth = homeBox.width * 1.25;
      const width = Math.max(minWidth, Math.min(maxWidth, box.width));
      const height = (width / homeBox.width) * homeBox.height;
      const marginX = homeBox.width * 0.25;
      const marginY = homeBox.height * 0.25;
      const x = Math.max(
        homeBox.x - marginX,
        Math.min(homeBox.x + homeBox.width + marginX - width, box.x),
      );
      const y = Math.max(
        homeBox.y - marginY,
        Math.min(homeBox.y + homeBox.height + marginY - height, box.y),
      );
      return { x, y, width, height };
    },
    [homeBox],
  );

  const animateTo = useCallback(
    (targetRaw: CameraBox, durationMs = 420) => {
      const target = clampBox(targetRaw);
      cancelAnimation();
      if (
        prefersReducedMotion() ||
        typeof window === "undefined" ||
        typeof window.requestAnimationFrame !== "function" ||
        boxesEqual(cameraRef.current, target)
      ) {
        cameraRef.current = target;
        setCamera(target);
        return;
      }

      const start = cameraRef.current;
      const startedAt = performance.now();

      const step = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / durationMs);
        const eased = easeInOutCubic(progress);
        const next: CameraBox = {
          x: start.x + (target.x - start.x) * eased,
          y: start.y + (target.y - start.y) * eased,
          width: start.width + (target.width - start.width) * eased,
          height: start.height + (target.height - start.height) * eased,
        };
        cameraRef.current = next;
        setCamera(next);
        if (progress < 1) {
          rafRef.current = window.requestAnimationFrame(step);
        } else {
          rafRef.current = null;
        }
      };

      rafRef.current = window.requestAnimationFrame(step);
    },
    [cancelAnimation, clampBox],
  );

  const zoomBy = useCallback(
    (factor: number, focalSvg?: { x: number; y: number }) => {
      cancelAnimation();
      const current = cameraRef.current;
      const nextWidth = Math.max(
        homeBox.width * 0.24,
        Math.min(homeBox.width * 1.25, current.width / factor),
      );
      const nextHeight = (nextWidth / homeBox.width) * homeBox.height;
      const cx = focalSvg ? focalSvg.x : current.x + current.width / 2;
      const cy = focalSvg ? focalSvg.y : current.y + current.height / 2;
      const ratioX = (cx - current.x) / current.width;
      const ratioY = (cy - current.y) / current.height;
      const next = clampBox({
        x: cx - ratioX * nextWidth,
        y: cy - ratioY * nextHeight,
        width: nextWidth,
        height: nextHeight,
      });
      cameraRef.current = next;
      setCamera(next);
    },
    [cancelAnimation, clampBox, homeBox],
  );

  const panBy = useCallback(
    (deltaX: number, deltaY: number) => {
      cancelAnimation();
      const current = cameraRef.current;
      const next = clampBox({
        ...current,
        x: current.x - deltaX,
        y: current.y - deltaY,
      });
      cameraRef.current = next;
      setCamera(next);
    },
    [cancelAnimation, clampBox],
  );

  const focusBox = useCallback(
    (bounds: CameraBox) => {
      // Preserve home aspect ratio centered around target bounds
      const targetAspect = homeBox.width / homeBox.height;
      let width = bounds.width;
      let height = bounds.height;
      if (width / height < targetAspect) {
        width = height * targetAspect;
      } else {
        height = width / targetAspect;
      }
      const x = bounds.x + bounds.width / 2 - width / 2;
      const y = bounds.y + bounds.height / 2 - height / 2;
      animateTo({ x, y, width, height });
    },
    [animateTo, homeBox.height, homeBox.width],
  );

  const resetToHome = useCallback(() => {
    animateTo(homeBox);
  }, [animateTo, homeBox]);

  const zoomFactor = homeBox.width / Math.max(1, camera.width);

  return {
    camera,
    zoomFactor,
    zoomBy,
    panBy,
    focusBox,
    resetToHome,
  };
}
