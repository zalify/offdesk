// Touch + mouse left-edge horizontal resize handle for right-side drawers
// (Files, Notes, Todos, Artifact Stage). Uses Pointer Events with pointer
// capture and `touchAction: "none"` so dragging works smoothly with a finger
// on Android foldables / iPads as well as with a desktop mouse.

import { useCallback, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

import { colors, colorAlpha } from "@/lib/colors";
import {
  computeResizedDrawerWidth,
  readStoredDrawerWidth,
  writeStoredDrawerWidth,
} from "@/lib/drawerResize";

export interface UseDrawerWidthOptions {
  storageKey: string;
  panelRef: RefObject<HTMLElement | null>;
  minWidth?: number;
  maxFraction?: number;
  maxWidthCap?: number;
  minClearance?: number;
  /** Optional container width provider (defaults to window.innerWidth). */
  getMaxContainerWidth?: () => number;
  /** Called when a drag begins (e.g. to exit a fullscreen/expanded toggle). */
  onDragStart?: () => void;
}

export function useDrawerWidth({
  storageKey,
  panelRef,
  minWidth = 320,
  maxFraction = 0.96,
  maxWidthCap,
  minClearance,
  getMaxContainerWidth,
  onDragStart,
}: UseDrawerWidthOptions) {
  const [customWidth, setCustomWidth] = useState<number | null>(() =>
    typeof window !== "undefined" ? readStoredDrawerWidth(storageKey, minWidth) : null,
  );
  const [resizing, setResizing] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    latestWidth: number;
  } | null>(null);

  const containerWidth = useCallback(() => {
    const measured = getMaxContainerWidth?.();
    if (measured && measured > 0) return measured;
    return typeof window !== "undefined" ? window.innerWidth : 1024;
  }, [getMaxContainerWidth]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startWidth =
        panelRef.current?.getBoundingClientRect().width ?? customWidth ?? 440;
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startWidth,
        latestWidth: startWidth,
      };
      onDragStart?.();
      setResizing(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in tests may not support capture.
      }
    },
    [panelRef, customWidth, onDragStart],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.preventDefault();
      const next = computeResizedDrawerWidth(
        drag.startWidth,
        drag.startX,
        e.clientX,
        {
          viewportWidth: containerWidth(),
          minWidth,
          maxFraction,
          maxWidthCap,
          minClearance,
        },
      );
      drag.latestWidth = next;
      setCustomWidth(next);
    },
    [containerWidth, minWidth, maxFraction, maxWidthCap, minClearance],
  );

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      dragRef.current = null;
      setResizing(false);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      if (commit) {
        const finalW = computeResizedDrawerWidth(
          drag.startWidth,
          drag.startX,
          e.clientX,
          {
            viewportWidth: containerWidth(),
            minWidth,
            maxFraction,
            maxWidthCap,
            minClearance,
          },
        );
        setCustomWidth(finalW);
        writeStoredDrawerWidth(storageKey, finalW);
      }
    },
    [containerWidth, minWidth, maxFraction, maxWidthCap, minClearance, storageKey],
  );

  const onPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => finishDrag(e, true),
    [finishDrag],
  );

  const onPointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => finishDrag(e, false),
    [finishDrag],
  );

  const resetWidth = useCallback(() => {
    setCustomWidth(null);
    writeStoredDrawerWidth(storageKey, null);
  }, [storageKey]);

  return {
    customWidth,
    resizing,
    resetWidth,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onDoubleClick: resetWidth,
    },
  };
}

export function DrawerResizeHandle({
  testId,
  ariaLabel,
  resizing,
  handleProps,
}: {
  testId?: string;
  ariaLabel: string;
  resizing: boolean;
  handleProps: {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => void;
    onDoubleClick: () => void;
  };
}) {
  const [hovered, setHovered] = useState(false);
  const active = resizing || hovered;

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      title="Drag to resize width · Double-click to reset"
      data-testid={testId}
      {...handleProps}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        bottom: 0,
        width: 16,
        cursor: "col-resize",
        touchAction: "none",
        zIndex: 14,
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-start",
      }}
    >
      {/* Full-height edge highlight when hovered/dragging */}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: active ? 3 : 0,
          background: resizing ? colors.accent : colorAlpha.accentLine,
          transition: "width 120ms ease, background 120ms ease",
          pointerEvents: "none",
        }}
      />
      {/* Subtle visible vertical grab indicator pill for touch discovery */}
      <div
        aria-hidden="true"
        style={{
          marginLeft: 3,
          width: 3,
          height: 36,
          borderRadius: 999,
          background: active ? colors.accent : colors.line,
          opacity: active ? 1 : 0.72,
          transition: "background 120ms ease, opacity 120ms ease",
          pointerEvents: "none",
        }}
      />
    </div>
  );
}
