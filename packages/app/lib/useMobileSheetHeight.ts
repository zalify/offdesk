import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

export type MobileSheetSnap = "half" | "default" | "full";

export const MOBILE_SHEET_SNAP_HEIGHTS: Record<MobileSheetSnap, number> = {
  half: 52,
  default: 86,
  full: 100,
};

export const MOBILE_SHEET_MIN_PCT = 20;
export const MOBILE_SHEET_MAX_PCT = 100;
export const MOBILE_SHEET_DISMISS_PCT = 30;
/** Downward flick speed (px/ms) combined with delta > 40px dismisses the sheet. */
export const MOBILE_SHEET_DISMISS_VELOCITY = 0.65;
export const MOBILE_SHEET_DISMISS_DELTA_PX = 40;
/** Moderate flick speed (px/ms) steps one snap preset up or down. */
export const MOBILE_SHEET_STEP_VELOCITY = 0.35;
export const MOBILE_SHEET_STEP_DELTA_PX = 16;
export const MOBILE_SHEET_TAP_MAX_DELTA_PX = 6;

const SNAP_ORDER: readonly MobileSheetSnap[] = ["half", "default", "full"];

export function isMobileSheetSnap(value: unknown): value is MobileSheetSnap {
  return value === "half" || value === "default" || value === "full";
}

export function readStoredSheetSnap(storageKey: string): MobileSheetSnap {
  try {
    const raw = localStorage.getItem(storageKey);
    return isMobileSheetSnap(raw) ? raw : "default";
  } catch {
    return "default";
  }
}

export function writeStoredSheetSnap(storageKey: string, snap: MobileSheetSnap): void {
  try {
    localStorage.setItem(storageKey, snap);
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clampSheetHeightPct(pct: number): number {
  if (!Number.isFinite(pct)) return MOBILE_SHEET_SNAP_HEIGHTS.default;
  return Math.max(MOBILE_SHEET_MIN_PCT, Math.min(MOBILE_SHEET_MAX_PCT, pct));
}

export function computeDraggedHeightPct(
  startPct: number,
  deltaY: number,
  viewportHeight: number,
): number {
  const vh = Math.max(1, viewportHeight);
  return clampSheetHeightPct(startPct - (deltaY / vh) * 100);
}

export function toggleFullscreenSnap(snap: MobileSheetSnap): MobileSheetSnap {
  return snap === "full" ? "default" : "full";
}

export function cycleSheetSnap(snap: MobileSheetSnap): MobileSheetSnap {
  if (snap === "default") return "full";
  if (snap === "full") return "half";
  return "default";
}

export interface SheetReleaseInput {
  startSnap: MobileSheetSnap;
  currentPct: number;
  deltaY: number;
  /** Positive = downward (px/ms), negative = upward (px/ms). */
  velocityPxPerMs: number;
}

export function resolveSheetRelease({
  startSnap,
  currentPct,
  deltaY,
  velocityPxPerMs,
}: SheetReleaseInput): MobileSheetSnap | "dismiss" {
  // Dragged below 30% height OR fast downward flick -> dismiss.
  if (
    currentPct < MOBILE_SHEET_DISMISS_PCT ||
    (velocityPxPerMs > MOBILE_SHEET_DISMISS_VELOCITY && deltaY > MOBILE_SHEET_DISMISS_DELTA_PX)
  ) {
    return "dismiss";
  }

  const startIdx = SNAP_ORDER.indexOf(startSnap);

  // Fast upward flick steps up one snap preset.
  if (velocityPxPerMs < -MOBILE_SHEET_STEP_VELOCITY && deltaY < -MOBILE_SHEET_STEP_DELTA_PX) {
    return SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, startIdx + 1)];
  }

  // Moderate downward flick steps down one snap preset.
  if (velocityPxPerMs > MOBILE_SHEET_STEP_VELOCITY && deltaY > MOBILE_SHEET_STEP_DELTA_PX) {
    return SNAP_ORDER[Math.max(0, startIdx - 1)];
  }

  // Otherwise snap to nearest preset.
  let best: MobileSheetSnap = "default";
  let bestDist = Infinity;
  for (const candidate of SNAP_ORDER) {
    const dist = Math.abs(currentPct - MOBILE_SHEET_SNAP_HEIGHTS[candidate]);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

interface DragState {
  pointerId: number;
  startY: number;
  startPct: number;
  startSnap: MobileSheetSnap;
  lastY: number;
  lastTime: number;
  velocity: number;
  currentPct: number;
  moved: boolean;
}

export function useMobileSheetHeight({
  storageKey,
  open,
  onClose,
}: {
  storageKey: string;
  open: boolean;
  onClose: () => void;
}) {
  const [snap, setSnap] = useState<MobileSheetSnap>(() => readStoredSheetSnap(storageKey));
  const [dragPct, setDragPct] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<DragState | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      dragRef.current = null;
      setDragPct(null);
      setDragging(false);
    }
  }, [open]);

  const commitSnap = useCallback(
    (next: MobileSheetSnap) => {
      setSnap(next);
      writeStoredSheetSnap(storageKey, next);
    },
    [storageKey],
  );

  const toggleFullscreen = useCallback(() => {
    setSnap((cur) => {
      const next = toggleFullscreenSnap(cur);
      writeStoredSheetSnap(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const cycleSnap = useCallback(() => {
    setSnap((cur) => {
      const next = cycleSheetSnap(cur);
      writeStoredSheetSnap(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events without active pointer capture
      }
      const startPct = MOBILE_SHEET_SNAP_HEIGHTS[snap];
      const now = e.timeStamp || performance.now();
      dragRef.current = {
        pointerId: e.pointerId,
        startY: e.clientY,
        startPct,
        startSnap: snap,
        lastY: e.clientY,
        lastTime: now,
        velocity: 0,
        currentPct: startPct,
        moved: false,
      };
    },
    [snap],
  );

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dy = e.clientY - state.startY;
    if (!state.moved && Math.abs(dy) > MOBILE_SHEET_TAP_MAX_DELTA_PX) {
      state.moved = true;
      setDragging(true);
    }
    if (!state.moved) return;

    const now = e.timeStamp || performance.now();
    const dt = now - state.lastTime;
    if (dt > 0) {
      const instant = (e.clientY - state.lastY) / dt;
      state.velocity = state.velocity === 0 ? instant : state.velocity * 0.4 + instant * 0.6;
      state.lastY = e.clientY;
      state.lastTime = now;
    }

    const vh = typeof window !== "undefined" ? window.innerHeight : 844;
    const nextPct = computeDraggedHeightPct(state.startPct, dy, vh);
    state.currentPct = nextPct;
    setDragPct(nextPct);
  }, []);

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = dragRef.current;
      if (!state || state.pointerId !== e.pointerId) return;
      dragRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      setDragPct(null);
      setDragging(false);

      if (cancelled) return;
      if (!state.moved) {
        cycleSnap();
        return;
      }

      const deltaY = e.clientY - state.startY;
      const now = e.timeStamp || performance.now();
      const dt = now - state.lastTime;
      const velocity = dt > 120 ? 0 : state.velocity;
      const outcome = resolveSheetRelease({
        startSnap: state.startSnap,
        currentPct: state.currentPct,
        deltaY,
        velocityPxPerMs: velocity,
      });
      if (outcome === "dismiss") {
        onCloseRef.current();
      } else {
        commitSnap(outcome);
      }
    },
    [cycleSnap, commitSnap],
  );

  const onPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishDrag(e, false),
    [finishDrag],
  );

  const onPointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => finishDrag(e, true),
    [finishDrag],
  );

  const heightPct = dragPct ?? MOBILE_SHEET_SNAP_HEIGHTS[snap];
  const isFull = heightPct >= 99.5;

  return {
    snap,
    heightPct,
    isFull,
    dragging,
    toggleFullscreen,
    cycleSnap,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}
