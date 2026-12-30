import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import type {
  CloudCanvasBoard,
  CloudFullCanvas,
  CloudWorkspaceState,
} from "@/lib/cloudClient";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { cn } from "@/lib/cn";
import {
  ActionChip,
  Button,
  Sheet,
  SheetPopup,
  UnstyledAction,
} from "@/components/odk-ui";
import { ArtifactFrame } from "./ArtifactFrame.web";
import { CanvasShareButton } from "./share/CanvasShareButton.web";
import { CloudHtmlContent } from "./CloudHtmlContent.web";
import { renderSafeMarkdownHtml } from "./PrecisionChatPane.web";
import {
  isExternalNavigableUrl,
  openExternalUrl,
} from "@/lib/openExternalUrl";
import { tryOpenInAppCloudLink } from "@/lib/cloudDeepLinks";
import { highlightMentionsInHtml } from "@/lib/commentMentions";
import "./PrecisionChatPane.css";

const TASK_PROSE_CLASS = "coss-chat-prose coss-task-prose";

/** Intercept Offdesk Cloud links in-app; open other http(s) links in the system browser. */
function handleTaskProseClick(e: React.MouseEvent<HTMLDivElement>) {
  const target = e.target as HTMLElement | null;
  const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
  if (!anchor) return;
  const href = anchor.getAttribute("href")?.trim() ?? "";
  if (!href) return;
  if (tryOpenInAppCloudLink(href)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (!isExternalNavigableUrl(href)) return;
  e.preventDefault();
  e.stopPropagation();
  openExternalUrl(href);
}

const CANVAS_IMAGE_RE =
  /!\[([^\]]*)\]\((?:https?:\/\/[^/\s)]+)?\/api\/(?:v1\/)?(?:public\/docs\/[A-Za-z0-9_-]+\/)?canvases\/([0-9a-f-]{36})(?:[?#][^)\s]*)?\)/gi;

export type MarkdownCanvasSegment =
  | { kind: "markdown"; content: string }
  | { kind: "canvas"; id: string; title: string };

/**
 * Split a Markdown document into ordered text and embedded Offdesk Cloud canvas
 * segments (`![title](/api/canvases/<uuid>)`) so wireframes render inline right
 * where they appear in the description instead of as broken `<img>` tags.
 */
export function splitMarkdownWithCloudCanvases(
  markdown: string,
): MarkdownCanvasSegment[] {
  if (!markdown) return [];
  const segments: MarkdownCanvasSegment[] = [];
  let cursor = 0;
  CANVAS_IMAGE_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CANVAS_IMAGE_RE.exec(markdown)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (start > cursor) {
      const before = markdown.slice(cursor, start).trim();
      if (before) {
        segments.push({ kind: "markdown", content: before });
      }
    }
    const title = (match[1] ?? "").trim() || "Wireframe";
    const id = (match[2] ?? "").trim();
    if (id) {
      segments.push({ kind: "canvas", id, title });
    }
    cursor = end;
  }

  if (cursor < markdown.length) {
    const tail = markdown.slice(cursor).trim();
    if (tail) {
      segments.push({ kind: "markdown", content: tail });
    }
  }
  return segments;
}

const STRIP_HEIGHT = 220;
const MIN_Z = 0.08;
const MAX_Z = 3;

interface PositionedBoard extends CloudCanvasBoard {
  rx: number;
  ry: number;
  rw: number;
  rh: number;
}

interface CanvasViewState {
  x: number;
  y: number;
  z: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boardDisplayName(board: CloudCanvasBoard, index: number): string {
  return (
    board.title?.trim() ||
    board.name.replace(/(\.dc)?\.html?$/i, "") ||
    `Artboard ${index + 1}`
  );
}

function resolveBoardDims(board: CloudCanvasBoard): { w: number; h: number } {
  const w = typeof board.w === "number" && board.w > 0 ? board.w : 1440;
  const h = typeof board.h === "number" && board.h > 0 ? board.h : 900;
  return { w, h };
}

function layoutCanvasBoards(boards: readonly CloudCanvasBoard[]): PositionedBoard[] {
  let cursorX = 0;
  return boards.map((board) => {
    const { w, h } = resolveBoardDims(board);
    const hasCoords =
      typeof board.x === "number" &&
      Number.isFinite(board.x) &&
      typeof board.y === "number" &&
      Number.isFinite(board.y);
    const rx = hasCoords ? board.x! : cursorX;
    const ry = hasCoords ? board.y! : 0;
    cursorX = Math.max(cursorX + w + 80, rx + w + 80);
    return { ...board, rx, ry, rw: w, rh: h };
  });
}

function computeBounds(rects: readonly Rect[]): Rect {
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.w));
  const maxY = Math.max(...rects.map((r) => r.y + r.h));
  return {
    x: minX,
    y: minY,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY),
  };
}

/**
 * Fit a rect inside `size` with padding.
 * When `preferWidth` is true (single tall artboard focus), fit width cleanly and
 * align near the top so tall web pages are immediately readable without clipping.
 */
function computeFitView(
  rect: Rect,
  size: { w: number; h: number },
  options?: { pad?: number; preferWidth?: boolean },
): CanvasViewState {
  const pad = options?.pad ?? 24;
  const availW = Math.max(80, size.w - pad * 2);
  const availH = Math.max(80, size.h - pad * 2);
  const zW = availW / rect.w;
  const zH = availH / rect.h;
  const z = options?.preferWidth
    ? Math.min(Math.max(zW, MIN_Z), 1.25)
    : Math.min(Math.max(Math.min(zW, zH), MIN_Z), 1.5);
  const x = (size.w - rect.w * z) / 2 - rect.x * z;
  const y =
    options?.preferWidth && rect.h * z > availH
      ? pad + 24 - rect.y * z
      : (size.h - rect.h * z) / 2 - rect.y * z;
  return { x, y, z };
}

function StripArtboardFrame({
  board,
  index,
  scale,
}: {
  board: CloudCanvasBoard;
  index: number;
  scale: number;
}) {
  const { w, h } = resolveBoardDims(board);
  const label = boardDisplayName(board, index);
  const boxW = Math.max(40, Math.round(w * scale));
  const boxH = Math.max(40, Math.round(h * scale));
  const hasContent = Boolean(board.url || board.html?.trim());

  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-[4px] bg-white"
      style={{
        width: `${boxW}px`,
        height: `${boxH}px`,
        boxShadow:
          "0 0 0 1px rgba(17, 17, 17, 0.08), 0 4px 16px rgba(17, 17, 17, 0.06)",
      }}
    >
      {hasContent ? (
        <ArtifactFrame
          title={label}
          html={board.html?.trim() ? board.html : undefined}
          src={board.url}
          sandbox=""
          referrerPolicy="no-referrer"
          loading="lazy"
          tabIndex={-1}
          width={w}
          height={h}
          className="block origin-top-left border-0 bg-white"
          style={{
            width: `${w}px`,
            height: `${h}px`,
            transform: `scale(${scale})`,
            pointerEvents: "none",
          }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs text-foreground-muted">
          {label}
        </div>
      )}
    </div>
  );
}

/**
 * Full-viewport interactive pan & zoom wireframe viewer modeled after
 * `offdesk-cloud/web/src/components/canvas/canvas.tsx`:
 * - True full-screen overlay (zero duplicate close buttons, zero boxed clipping)
 * - Callback-ref ResizeObserver so initial Fit always matches actual screen width
 * - Infinite 2D canvas with all artboards at 1:1 inside a GPU-scaled layer
 * - Drag to pan, 2-finger pinch to zoom, wheel pan/zoom, board focus & Fit All
 */
export function CanvasBoardsView({
  boards: placed,
  title,
  initialBoardIndex,
  isZh,
  actions,
  onClose,
}: {
  boards: readonly CloudCanvasBoard[];
  /** Named in the bar; left out where the page around it already names the canvas. */
  title?: string;
  initialBoardIndex: number | null;
  isZh: boolean;
  /** More buttons for the bar, before the close button. */
  actions?: React.ReactNode;
  /** Set where the canvas covers the screen: it gets a close button and the keys. */
  onClose?: () => void;
}) {
  const boards = useMemo(() => layoutCanvasBoards(placed), [placed]);
  const [focusIdx, setFocusIdx] = useState<number | null>(initialBoardIndex);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const stageSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const [view, setView] = useState<CanvasViewState>({ x: 0, y: 0, z: 0.4 });
  const viewRef = useRef<CanvasViewState>(view);
  viewRef.current = view;
  const didInitialFitRef = useRef(false);
  /** Set once the person pans or zooms: from then on a resize leaves their view alone. */
  const movedRef = useRef(false);
  /** The focused artboard by name: its place in the list changes when an agent edits the canvas. */
  const focusNameRef = useRef<string | null>(
    initialBoardIndex !== null ? (boards[initialBoardIndex]?.name ?? null) : null,
  );

  // Active pointer tracking for 1-finger pan + 2-finger pinch zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(
    null,
  );

  const fitTarget = useCallback(
    (targetIdx: number | null, size?: { w: number; h: number }) => {
      const s = size ?? stageSizeRef.current;
      if (s.w <= 0 || s.h <= 0 || boards.length === 0) return;
      movedRef.current = false;
      if (targetIdx !== null && boards[targetIdx]) {
        const b = boards[targetIdx];
        setView(
          computeFitView(
            { x: b.rx, y: b.ry, w: b.rw, h: b.rh },
            s,
            { pad: s.w < 540 ? 12 : 28, preferWidth: true },
          ),
        );
      } else {
        const allRect = computeBounds(
          boards.map((b) => ({ x: b.rx, y: b.ry - 28, w: b.rw, h: b.rh + 28 })),
        );
        setView(computeFitView(allRect, s, { pad: s.w < 540 ? 16 : 36 }));
      }
    },
    [boards],
  );

  const selectBoard = useCallback(
    (nextIdx: number | null) => {
      focusNameRef.current = nextIdx !== null ? (boards[nextIdx]?.name ?? null) : null;
      setFocusIdx(nextIdx);
      fitTarget(nextIdx);
    },
    [boards, fitTarget],
  );

  // The canvas changed under the view (an agent added, removed, moved or resized an artboard):
  // the focus follows its artboard, or goes back to all of them, and the view fits again
  const layoutKey = boards.map((b) => `${b.name}:${b.rx}:${b.ry}:${b.rw}:${b.rh}`).join("|");
  const layoutKeyRef = useRef(layoutKey);
  useEffect(() => {
    if (layoutKeyRef.current === layoutKey) return;
    layoutKeyRef.current = layoutKey;
    const at = focusNameRef.current ? boards.findIndex((b) => b.name === focusNameRef.current) : -1;
    const next = at >= 0 ? at : null;
    if (next === null) focusNameRef.current = null;
    setFocusIdx(next);
    fitTarget(next);
  }, [boards, fitTarget, layoutKey]);

  const zoomAtCenter = useCallback((factor: number) => {
    const s = stageSizeRef.current;
    if (s.w <= 0 || s.h <= 0) return;
    const cx = s.w / 2;
    const cy = s.h / 2;
    movedRef.current = true;
    setView((prev) => {
      const nextZ = Math.min(MAX_Z, Math.max(MIN_Z, prev.z * factor));
      const ratio = nextZ / prev.z;
      return {
        z: nextZ,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }, []);

  // Measure actual mounted stage via callback-ref state + ResizeObserver
  useEffect(() => {
    if (!stageEl) return;
    const measure = () => {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const next = { w: rect.width, h: rect.height };
      const resized =
        Math.abs(next.w - stageSizeRef.current.w) > 1 || Math.abs(next.h - stageSizeRef.current.h) > 1;
      stageSizeRef.current = next;
      // The first time, and whenever the pane changes size while the view is still a fit
      if (!didInitialFitRef.current || (resized && !movedRef.current)) {
        didInitialFitRef.current = true;
        fitTarget(focusIdx, next);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [fitTarget, focusIdx, stageEl]);

  // Wheel pan & pinch/ctrl-wheel zoom on stage
  useEffect(() => {
    if (!stageEl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      movedRef.current = true;
      const rect = stageEl.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * 0.005);
        setView((prev) => {
          const nextZ = Math.min(MAX_Z, Math.max(MIN_Z, prev.z * factor));
          const ratio = nextZ / prev.z;
          return {
            z: nextZ,
            x: px - (px - prev.x) * ratio,
            y: py - (py - prev.y) * ratio,
          };
        });
      } else {
        setView((prev) => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));
      }
    };
    stageEl.addEventListener("wheel", onWheel, { passive: false });
    return () => stageEl.removeEventListener("wheel", onWheel);
  }, [stageEl]);

  // Keyboard shortcuts, only where the canvas has the whole screen
  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomAtCenter(1.2);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomAtCenter(0.82);
      } else if (e.key === "0") {
        e.preventDefault();
        selectBoard(null);
      } else if (e.key === "ArrowLeft" && boards.length > 1) {
        e.preventDefault();
        const cur = focusIdx ?? 0;
        selectBoard(Math.max(0, cur - 1));
      } else if (e.key === "ArrowRight" && boards.length > 1) {
        e.preventDefault();
        const cur = focusIdx ?? -1;
        selectBoard(Math.min(boards.length - 1, cur + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [boards.length, focusIdx, onClose, selectBoard, zoomAtCenter]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      pinchRef.current = {
        dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prevPt = pointersRef.current.get(e.pointerId);
    if (!prevPt) return;
    movedRef.current = true;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      const dx = e.clientX - prevPt.x;
      const dy = e.clientY - prevPt.y;
      setView((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
    } else if (pointersRef.current.size === 2 && stageEl) {
      const [a, b] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const last = pinchRef.current;
      if (last) {
        const rect = stageEl.getBoundingClientRect();
        const px = midX - rect.left;
        const py = midY - rect.top;
        const factor = dist / last.dist;
        const panX = midX - last.midX;
        const panY = midY - last.midY;
        setView((prev) => {
          const nextZ = Math.min(MAX_Z, Math.max(MIN_Z, prev.z * factor));
          const ratio = nextZ / prev.z;
          return {
            z: nextZ,
            x: px - (px - prev.x) * ratio + panX,
            y: py - (py - prev.y) * ratio + panY,
          };
        });
      }
      pinchRef.current = { dist, midX, midY };
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
  };

  const activeBoard =
    focusIdx !== null ? (boards[focusIdx] ?? boards[0]) : boards[0];

  return (
    <>
      {/* Clean single-row top bar with safe-area padding & ONE close button */}
      <header
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface px-3 py-2",
          // Over the whole screen it sits under the phone's status bar
          onClose && "pt-[max(0.5rem,env(safe-area-inset-top))]",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {title ? <LayoutGrid size={15} className="shrink-0 text-brand" /> : null}
          <div className="flex min-w-0 flex-col">
            {title ? (
              <span className="truncate text-xs font-semibold text-foreground sm:text-sm">
                {title}
              </span>
            ) : null}
            <span className="truncate text-[11px] text-foreground-muted">
              {focusIdx !== null && boards[focusIdx]
                ? `${boardDisplayName(boards[focusIdx], focusIdx)} · ${focusIdx + 1}/${boards.length}`
                : isZh
                  ? `全部 ${boards.length} 个画板 · 拖拽平移，双指缩放`
                  : `${boards.length} boards · Drag to pan, pinch to zoom`}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => zoomAtCenter(0.82)}
            aria-label={isZh ? "缩小" : "Zoom out"}
            className="hidden sm:inline-flex"
          >
            <Minus size={13} />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => fitTarget(focusIdx)}
            className="min-w-[46px] px-1.5 font-mono text-[11px]"
            title={isZh ? "适配窗口" : "Fit to screen"}
          >
            {Math.round(view.z * 100)}%
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => zoomAtCenter(1.22)}
            aria-label={isZh ? "放大" : "Zoom in"}
            className="hidden sm:inline-flex"
          >
            <Plus size={13} />
          </Button>

          {boards.length > 1 ? (
            <>
              <span className="mx-0.5 hidden h-3.5 w-px bg-border-outline/80 sm:inline-block" />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={focusIdx !== null && focusIdx <= 0}
                onClick={() => selectBoard(Math.max(0, (focusIdx ?? 1) - 1))}
                aria-label={isZh ? "上一画板" : "Previous board"}
                className="hidden sm:inline-flex"
              >
                <ChevronLeft size={14} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={focusIdx !== null && focusIdx >= boards.length - 1}
                onClick={() =>
                  selectBoard(
                    Math.min(boards.length - 1, (focusIdx ?? -1) + 1),
                  )
                }
                aria-label={isZh ? "下一画板" : "Next board"}
                className="hidden sm:inline-flex"
              >
                <ChevronRight size={14} />
              </Button>
            </>
          ) : null}

          {activeBoard?.url ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() =>
                window.open(activeBoard.url!, "_blank", "noopener,noreferrer")
              }
              aria-label={isZh ? "在浏览器打开" : "Open in browser"}
              title={isZh ? "在浏览器打开" : "Open in browser"}
            >
              <ExternalLink size={13} />
            </Button>
          ) : null}

          {actions}

          {onClose ? (
            <>
              <span className="mx-0.5 h-3.5 w-px bg-border-outline/80" />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={onClose}
                aria-label={isZh ? "关闭画布" : "Close canvas"}
              >
                <X size={15} />
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {/* Artboard switcher bar (All + each individual board) */}
      {boards.length > 1 ? (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 bg-surface/80 px-3 py-1.5">
          <ActionChip
            active={focusIdx === null}
            onClick={() => selectBoard(null)}
            className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
          >
            <span>{isZh ? "全部画板" : "All"}</span>
          </ActionChip>
          {boards.map((b, idx) => (
            <ActionChip
              key={b.name}
              active={focusIdx === idx}
              onClick={() => selectBoard(idx)}
              className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
            >
              <span className="max-w-[200px] truncate">
                {boardDisplayName(b, idx)}
              </span>
            </ActionChip>
          ))}
        </div>
      ) : null}

      {/* Infinite pan & zoom canvas plane (exact offdesk-cloud architecture) */}
      <div
        ref={setStageEl}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative min-h-0 flex-1 cursor-grab touch-none select-none overflow-hidden bg-background-secondary active:cursor-grabbing"
      >
        <div
          className="absolute top-0 left-0 origin-top-left will-change-transform"
          style={
            {
              transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.z})`,
              "--z": view.z,
            } as React.CSSProperties
          }
        >
          {boards.map((board, idx) => {
            const label = boardDisplayName(board, idx);
            const hasContent = Boolean(board.url || board.html?.trim());
            return (
              <div
                key={board.name}
                className="absolute"
                style={{ left: `${board.rx}px`, top: `${board.ry}px` }}
              >
                <div
                  className="pointer-events-none absolute bottom-full left-0 whitespace-nowrap font-medium text-foreground-muted"
                  style={{
                    fontSize: `calc(13px / var(--z))`,
                    paddingBottom: `calc(6px / var(--z))`,
                    lineHeight: 1.2,
                  }}
                >
                  {label}
                </div>
                <div
                  className="relative overflow-hidden bg-white"
                  style={{
                    width: `${board.rw}px`,
                    height: `${board.rh}px`,
                    boxShadow:
                      "0 0 0 1px rgba(17, 17, 17, 0.08), 0 8px 30px rgba(17, 17, 17, 0.08)",
                  }}
                >
                  {hasContent ? (
                    <ArtifactFrame
                      title={label}
                      html={board.html?.trim() ? board.html : undefined}
                      src={board.url}
                      sandbox=""
                      referrerPolicy="no-referrer"
                      tabIndex={-1}
                      width={board.rw}
                      height={board.rh}
                      className="pointer-events-none block border-0 bg-white"
                      style={{
                        width: `${board.rw}px`,
                        height: `${board.rh}px`,
                      }}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-lg text-foreground-muted">
                      {label}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** The canvas over the whole screen, opened from its strip in a task or a doc. */
function CloudCanvasViewerOverlay({
  canvas,
  initialBoardIndex,
  cloudWorkspace,
  isZh,
  onClose,
}: {
  canvas: CloudFullCanvas;
  initialBoardIndex: number | null;
  cloudWorkspace?: CloudWorkspaceState;
  isZh: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetPopup
        side="bottom"
        showCloseButton={false}
        initialFocus={false}
        data-testid={`cloud-canvas-viewer-${canvas.id}`}
        className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col overflow-hidden rounded-none border-0 bg-background-secondary p-0 text-foreground"
        onClick={(e) => e.stopPropagation()}
      >
        <CanvasBoardsView
          boards={canvas.boards}
          title={canvas.title}
          initialBoardIndex={initialBoardIndex}
          isZh={isZh}
          onClose={onClose}
          actions={
            cloudWorkspace ? (
              <CanvasShareButton canvas={canvas} cloudWorkspace={cloudWorkspace} isZh={isZh} />
            ) : null
          }
        />
      </SheetPopup>
    </Sheet>
  );
}

/**
 * Offdesk Cloud-parity inline wireframe canvas strip card.
 * Shows all artboards side-by-side at a crisp 220px strip height with horizontal
 * scroll, plus 1-tap full-viewport pan/zoom viewer.
 */
export function CloudCanvasEmbedCard({
  canvasId,
  title,
  cloudWorkspace,
  isZh,
}: {
  canvasId: string;
  title: string;
  cloudWorkspace?: CloudWorkspaceState;
  isZh: boolean;
}) {
  const [viewerOpen, setViewerOpen] = useState<{ board: number | null } | null>(
    null,
  );

  const canvasQuery = useQuery<CloudFullCanvas, Error>(
    {
      queryKey: odkQueryKeys.cloudCanvas(
        cloudWorkspace?.baseUrl ?? "",
        canvasId,
      ),
      queryFn: () => cloudWorkspace!.fetchCanvas(canvasId),
      enabled: Boolean(
        canvasId &&
          cloudWorkspace &&
          cloudWorkspace.status === "connected" &&
          typeof cloudWorkspace.fetchCanvas === "function",
      ),
      staleTime: 5 * 60_000,
      gcTime: 30 * 60_000,
      retry: 1,
    },
    odkQueryClient,
  );

  const canvas = canvasQuery.data;

  if (canvasQuery.isError && !canvas) {
    return (
      <div
        data-testid={`cloud-canvas-embed-error-${canvasId}`}
        className="my-2.5 flex items-center justify-between gap-2 rounded-xl border border-border-outline bg-background-secondary/50 px-3 py-2.5 text-xs text-foreground-muted"
      >
        <span className="min-w-0 truncate">
          {isZh
            ? `加载 Wireframe 失败：${title}`
            : `Failed to load wireframe: ${title}`}
        </span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => void canvasQuery.refetch()}
          className="shrink-0 gap-1"
        >
          <RefreshCw size={11} />
          <span>{isZh ? "重试" : "Retry"}</span>
        </Button>
      </div>
    );
  }

  return (
    <div
      data-testid={`cloud-canvas-embed-${canvasId}`}
      className="my-2.5 overflow-hidden rounded-xl border border-border-outline bg-surface"
    >
      {/* Offdesk Cloud strip header */}
      <div className="flex items-center gap-2 border-b border-border-outline/80 px-3 py-2">
        <LayoutGrid size={14} strokeWidth={1.9} className="shrink-0 text-brand" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {canvas?.title || title}
        </span>
        {canvas ? (
          <span className="shrink-0 text-[11px] text-foreground-muted">
            {isZh
              ? `${canvas.boards.length} 个画板`
              : `${canvas.boards.length} ${canvas.boards.length === 1 ? "board" : "boards"}`}
          </span>
        ) : null}
        {canvas && canvas.boards.length > 0 && cloudWorkspace ? (
          <CanvasShareButton canvas={canvas} cloudWorkspace={cloudWorkspace} isZh={isZh} />
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={!canvas || canvas.boards.length === 0}
          onClick={() => setViewerOpen({ board: null })}
          aria-label={isZh ? "全屏查看画布" : "Open canvas"}
          title={isZh ? "全屏查看画布" : "Open canvas"}
        >
          <Maximize2 size={13} strokeWidth={1.8} />
        </Button>
      </div>

      {/* Horizontal scrolling artboard strip (matching offdesk-cloud STRIP_HEIGHT=220) */}
      {!canvas ? (
        <div
          className="flex items-center justify-center gap-2 bg-background-secondary/60 text-xs text-foreground-muted"
          style={{ height: `${STRIP_HEIGHT + 40}px` }}
        >
          {cloudWorkspace?.status === "connected" ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              <span>{isZh ? "正在加载 Wireframe…" : "Loading wireframe…"}</span>
            </>
          ) : (
            <span>
              {isZh
                ? "连接 Offdesk Cloud 后即可预览 Wireframe"
                : "Connect Offdesk Cloud to preview wireframe"}
            </span>
          )}
        </div>
      ) : canvas.boards.length === 0 ? (
        <div className="flex h-28 items-center justify-center bg-background-secondary/60 text-xs text-foreground-muted">
          {isZh ? "该画布暂无画板" : "No artboards in this canvas"}
        </div>
      ) : (
        <div className="flex gap-3.5 overflow-x-auto bg-background-secondary/60 p-3.5">
          {canvas.boards.map((board, idx) => {
            const { w, h } = resolveBoardDims(board);
            const scale = Math.min(STRIP_HEIGHT / h, 1);
            const scaledW = Math.max(40, Math.round(w * scale));
            const label = boardDisplayName(board, idx);
            return (
              <div
                key={board.name}
                className="relative flex shrink-0 flex-col gap-1.5"
              >
                <StripArtboardFrame board={board} index={idx} scale={scale} />
                <span
                  className="truncate text-[11px] text-foreground-muted"
                  style={{ maxWidth: `${scaledW}px` }}
                >
                  {label}
                </span>
                <UnstyledAction
                  onClick={() => setViewerOpen({ board: idx })}
                  aria-label={
                    isZh ? `查看画板 ${label}` : `Open artboard ${label}`
                  }
                  className="absolute inset-0 cursor-zoom-in rounded-[4px] transition-colors hover:bg-brand/5 focus-visible:ring-2 focus-visible:ring-brand/60"
                />
              </div>
            );
          })}
        </div>
      )}

      {canvas && viewerOpen !== null ? (
        <CloudCanvasViewerOverlay
          canvas={canvas}
          initialBoardIndex={viewerOpen.board}
          cloudWorkspace={cloudWorkspace}
          isZh={isZh}
          onClose={() => setViewerOpen(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * Renders Markdown prose interspersed with inline Offdesk Cloud wireframe
 * canvas strips wherever `![title](/api/canvases/<id>)` appears.
 */
export function CloudMarkdownWithCanvases({
  markdown,
  cloudWorkspace,
  isZh,
  className,
  mentionHandles,
  onOpenImage,
}: {
  markdown: string;
  cloudWorkspace?: CloudWorkspaceState;
  isZh: boolean;
  className?: string;
  /** `@handle`s shown as mentions (task comments, OFF-198). */
  mentionHandles?: ReadonlySet<string>;
  /** Clicking an image uploaded to Cloud, with its attachment id. */
  onOpenImage?: (attachmentId: string) => void;
}) {
  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const imageId = target?.closest("a[href]") ? null : target?.getAttribute("data-cloud-image");
    if (imageId && onOpenImage) {
      onOpenImage(imageId);
      return;
    }
    handleTaskProseClick(e);
  };
  const render = (md: string) => {
    const html = renderSafeMarkdownHtml(md, { simplifyLinks: true });
    return mentionHandles?.size ? highlightMentionsInHtml(html, mentionHandles) : html;
  };
  const segments = useMemo(
    () => splitMarkdownWithCloudCanvases(markdown),
    [markdown],
  );

  const hasCanvases = segments.some((s) => s.kind === "canvas");
  if (!hasCanvases) {
    return (
      <CloudHtmlContent
        className={cn(TASK_PROSE_CLASS, className)}
        cloudWorkspace={cloudWorkspace}
        isZh={isZh}
        onClick={handleClick}
        html={render(markdown)}
      />
    );
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {segments.map((seg, idx) =>
        seg.kind === "canvas" ? (
          <CloudCanvasEmbedCard
            key={`canvas-${seg.id}-${idx}`}
            canvasId={seg.id}
            title={seg.title}
            cloudWorkspace={cloudWorkspace}
            isZh={isZh}
          />
        ) : (
          <CloudHtmlContent
            key={`md-${idx}`}
            className={TASK_PROSE_CLASS}
            cloudWorkspace={cloudWorkspace}
            isZh={isZh}
            onClick={handleClick}
            html={render(seg.content)}
          />
        ),
      )}
    </div>
  );
}
