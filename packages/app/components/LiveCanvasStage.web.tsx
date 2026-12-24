import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  ChevronLeft,
  ChevronRight,
  Hand,
  Layers,
  Maximize2,
  Minus,
  MousePointerClick,
  Plus,
  Scan,
  Send,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  ActionChip,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  StatusDot,
} from "@/components/odk-ui";
import { ArtifactFrame } from "./ArtifactFrame.web";
import { RunArtifactButton } from "./RunArtifactButton.web";

export type CanvasZoomLevel = 75 | 100 | 125;

export interface CanvasArtboard {
  id: string;
  label: string;
  dimensions?: string;
  width?: number;
  height?: number;
  viewport?: "desktop" | "mobile";
  srcDoc?: string;
  /** Served HTML page, used when the board has no inline `srcDoc` (Cloud boards pushed as files). */
  src?: string;
}

export interface LiveCanvasStageProps {
  title?: string;
  taskRef?: string;
  version?: string;
  artboards?: CanvasArtboard[];
  activeArtboardId?: string;
  onSelectArtboard?: (id: string) => void;
  srcDoc?: string;
  zoom?: CanvasZoomLevel;
  defaultZoom?: CanvasZoomLevel;
  onZoomChange?: (zoom: CanvasZoomLevel) => void;
  note?: string;
  syncState?: "synced" | "updating" | "idle";
  onSendInstruction?: (instruction: string, artboardLabel: string) => void;
  /** Suppresses the internal fullscreen trigger when already hosted inside a fullscreen Dialog. */
  hideFullscreenButton?: boolean;
  className?: string;
}

const ZOOM_LEVELS: readonly CanvasZoomLevel[] = [75, 100, 125];
const MIN_Z = 0.08;
const MAX_Z = 3.5;
const BOARD_GAP = 80;
const LABEL_HEIGHT = 36;

interface CanvasView {
  x: number;
  y: number;
  z: number;
}

interface PlacedBoard {
  board: CanvasArtboard;
  x: number;
  y: number;
  w: number;
  h: number;
}

function resolveBoardSize(board: CanvasArtboard): { w: number; h: number } {
  const isMobile = board.viewport === "mobile";
  return {
    w: board.width ?? (isMobile ? 390 : 1280),
    h: board.height ?? (isMobile ? 844 : 800),
  };
}

function layoutArtboards(
  artboards: readonly CanvasArtboard[],
  fallbackSrcDoc?: string,
  fallbackTitle = "Wireframe",
): PlacedBoard[] {
  const list: CanvasArtboard[] =
    artboards.length > 0
      ? [...artboards]
      : fallbackSrcDoc
        ? [
            {
              id: "default-board",
              label: fallbackTitle,
              width: 1280,
              height: 800,
              viewport: "desktop",
              srcDoc: fallbackSrcDoc,
            },
          ]
        : [];

  let cursorX = 0;
  return list.map((board) => {
    const { w, h } = resolveBoardSize(board);
    const placed: PlacedBoard = {
      board: {
        ...board,
        srcDoc: board.srcDoc ?? fallbackSrcDoc,
      },
      x: cursorX,
      y: 0,
      w,
      h,
    };
    cursorX += w + BOARD_GAP;
    return placed;
  });
}

function fitRect(
  rect: { x: number; y: number; w: number; h: number },
  stage: { w: number; h: number },
  pad = 28,
): CanvasView {
  if (stage.w <= 0 || stage.h <= 0 || rect.w <= 0 || rect.h <= 0) {
    return { x: pad, y: pad, z: 0.5 };
  }
  const availW = Math.max(stage.w - pad * 2, 40);
  const availH = Math.max(stage.h - pad * 2, 40);
  const z = Math.min(Math.max(Math.min(availW / rect.w, availH / rect.h), MIN_Z), 1.5);
  return {
    z,
    x: (stage.w - rect.w * z) / 2 - rect.x * z,
    y: (stage.h - rect.h * z) / 2 - rect.y * z,
  };
}

interface InfiniteCanvasViewportProps {
  placedBoards: PlacedBoard[];
  focusIndex: number | null;
  onFocusIndexChange: (index: number | null) => void;
  onOpenFullscreen?: () => void;
  isFullscreen?: boolean;
  isZh: boolean;
  zoomPresets?: boolean;
  presetZoom?: CanvasZoomLevel;
  onPresetZoom?: (z: CanvasZoomLevel) => void;
}

function InfiniteCanvasViewport({
  placedBoards,
  focusIndex,
  onFocusIndexChange,
  onOpenFullscreen,
  isFullscreen = false,
  isZh,
  zoomPresets = false,
  presetZoom = 100,
  onPresetZoom,
}: InfiniteCanvasViewportProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<CanvasView>({ x: 24, y: 24, z: 0.35 });
  const [interactiveMode, setInteractiveMode] = useState(true);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const draggingRef = useRef(false);
  const lastTapRef = useRef<{ time: number; index: number } | null>(null);

  const computeStageSize = useCallback(() => {
    const el = stageRef.current;
    return {
      w: el?.clientWidth ?? 390,
      h: el?.clientHeight ?? 520,
    };
  }, []);

  const fitTarget = useCallback(
    (index: number | null) => {
      if (placedBoards.length === 0) return;
      const stage = computeStageSize();
      if (index !== null && placedBoards[index]) {
        const b = placedBoards[index];
        setView(
          fitRect(
            { x: b.x, y: b.y - LABEL_HEIGHT, w: b.w, h: b.h + LABEL_HEIGHT },
            stage,
            isFullscreen ? 32 : 20,
          ),
        );
        return;
      }
      const minX = Math.min(...placedBoards.map((b) => b.x));
      const minY = Math.min(...placedBoards.map((b) => b.y - LABEL_HEIGHT));
      const maxX = Math.max(...placedBoards.map((b) => b.x + b.w));
      const maxY = Math.max(...placedBoards.map((b) => b.y + b.h));
      setView(
        fitRect(
          { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
          stage,
          isFullscreen ? 40 : 24,
        ),
      );
    },
    [computeStageSize, isFullscreen, placedBoards],
  );

  // Auto-fit when stage mounts, resizes, or artboard set changes
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let lastW = 0;
    const fitInitial = () => {
      const w = el.clientWidth;
      if (w <= 0 || w === lastW) return;
      lastW = w;
      // On narrow mobile viewports, focus first artboard so it's readable right away;
      // on wider screens, show all artboards side-by-side.
      const defaultIdx =
        focusIndex !== null
          ? focusIndex
          : w < 640 && placedBoards.length > 0
            ? 0
            : null;
      fitTarget(defaultIdx);
    };
    const raf = requestAnimationFrame(fitInitial);
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(fitInitial) : null;
    observer?.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [fitTarget, focusIndex, placedBoards.length]);

  const zoomAt = useCallback((factor: number, at: { x: number; y: number }) => {
    setView((v) => {
      const z = Math.min(Math.max(v.z * factor, MIN_Z), MAX_Z);
      const k = z / v.z;
      return {
        z,
        x: at.x - (at.x - v.x) * k,
        y: at.y - (at.y - v.y) * k,
      };
    });
  }, []);

  const zoomCenter = useCallback(
    (factor: number) => {
      const { w, h } = computeStageSize();
      zoomAt(factor, { x: w / 2, y: h / 2 });
    },
    [computeStageSize, zoomAt],
  );

  // Wheel pan + Ctrl/pinch zoom (non-passive so browser page zoom doesn't hijack)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * 0.008);
        zoomAt(factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-canvas-ui]")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    draggingRef.current = true;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const map = pointersRef.current;
    const before = map.get(e.pointerId);
    if (!before) return;
    const rect = e.currentTarget.getBoundingClientRect();

    if (map.size === 2) {
      const otherEntry = [...map.entries()].find(([id]) => id !== e.pointerId);
      if (otherEntry) {
        const other = otherEntry[1];
        const prevDist = Math.hypot(before.x - other.x, before.y - other.y);
        const nextDist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        const prevMid = {
          x: (before.x + other.x) / 2 - rect.left,
          y: (before.y + other.y) / 2 - rect.top,
        };
        const nextMid = {
          x: (e.clientX + other.x) / 2 - rect.left,
          y: (e.clientY + other.y) / 2 - rect.top,
        };
        const factor = prevDist > 4 ? nextDist / prevDist : 1;
        setView((v) => {
          const z = Math.min(Math.max(v.z * factor, MIN_Z), MAX_Z);
          const k = z / v.z;
          return {
            z,
            x: nextMid.x - (prevMid.x - v.x) * k,
            y: nextMid.y - (prevMid.y - v.y) * k,
          };
        });
      }
    } else if (map.size === 1 && draggingRef.current) {
      const dx = e.clientX - before.x;
      const dy = e.clientY - before.y;
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    }

    map.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 0) {
      draggingRef.current = false;
    }
  };

  const handleBoardDoubleTap = (index: number) => {
    const now = Date.now();
    const last = lastTapRef.current;
    if (last && last.index === index && now - last.time < 320) {
      lastTapRef.current = null;
      onFocusIndexChange(index);
      fitTarget(index);
    } else {
      lastTapRef.current = { time: now, index };
    }
  };

  const stepBoard = (delta: number) => {
    if (placedBoards.length === 0) return;
    const base = focusIndex ?? (delta > 0 ? -1 : 0);
    const next = (base + delta + placedBoards.length) % placedBoards.length;
    onFocusIndexChange(next);
    fitTarget(next);
  };

  const zoomPercent = Math.round(view.z * 100);

  return (
    <div
      ref={stageRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="@container relative min-h-0 flex-1 overflow-hidden bg-background-secondary touch-none select-none cursor-grab active:cursor-grabbing"
      style={{
        backgroundImage:
          "radial-gradient(circle, color-mix(in srgb, var(--color-foreground-muted) 22%, transparent) 1px, transparent 1px)",
        backgroundSize: `${Math.max(12, Math.round(24 * Math.min(Math.max(view.z, 0.4), 2)))}px ${Math.max(12, Math.round(24 * Math.min(Math.max(view.z, 0.4), 2)))}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      {placedBoards.length === 0 ? (
        <div className="flex h-full items-center justify-center p-6 text-center text-xs text-foreground-muted">
          {isZh
            ? "在文档中添加 ```html 或 ```svg 代码块即可生成可缩放画布"
            : "Add an ```html or ```svg block in this doc to render on the infinite canvas"}
        </div>
      ) : (
        /* Render each artboard at real screen coordinates & scaled box dimensions,
           scaling the <iframe> directly (matching offdesk-cloud). Avoids Android/iOS
           WebView compositing clip bugs caused by CSS-scaling an ancestor of an iframe. */
        placedBoards.map((placed, idx) => {
          const isFocused = focusIndex === idx;
          const left = view.x + placed.x * view.z;
          const top = view.y + placed.y * view.z;
          const scaledW = placed.w * view.z;
          const scaledH = placed.h * view.z;
          return (
            <div
              key={placed.board.id}
              onDoubleClick={() => {
                onFocusIndexChange(idx);
                fitTarget(idx);
              }}
              onPointerUp={() => handleBoardDoubleTap(idx)}
              style={{
                position: "absolute",
                left,
                top,
                width: scaledW,
              }}
            >
              {/* Crisp screen-space artboard label above the frame */}
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: "100%",
                  marginBottom: 6,
                  maxWidth: Math.max(scaledW, 180),
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  fontSize: 12,
                  lineHeight: "16px",
                  fontWeight: 600,
                  color: isFocused
                    ? "var(--color-brand)"
                    : "var(--color-foreground-secondary)",
                }}
              >
                <span className="truncate">{placed.board.label}</span>
                <span
                  style={{
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    fontSize: 11,
                    opacity: 0.65,
                    fontWeight: 400,
                    flexShrink: 0,
                  }}
                >
                  {placed.w} × {placed.h}
                </span>
              </div>

              {/* Sandboxed artboard frame clipped to exact scaled screen dimensions */}
              <div
                style={{
                  position: "relative",
                  width: scaledW,
                  height: scaledH,
                  overflow: "hidden",
                  borderRadius: 10,
                  background: "#ffffff",
                  boxShadow: isFocused
                    ? "0 0 0 2px var(--color-brand), 0 8px 24px rgba(0,0,0,0.14)"
                    : "0 0 0 1px rgba(17,17,17,0.1), 0 4px 18px rgba(0,0,0,0.08)",
                }}
              >
                {placed.board.srcDoc || placed.board.src ? (
                  <ArtifactFrame
                    title={placed.board.label}
                    html={placed.board.srcDoc}
                    src={placed.board.src}
                    sandbox={
                      placed.board.srcDoc
                        ? "allow-scripts"
                        : // Same as the doc's inline canvas preview, so served boards load their own assets.
                          "allow-scripts allow-same-origin"
                    }
                    width={placed.w}
                    height={placed.h}
                    tabIndex={interactiveMode ? 0 : -1}
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      border: 0,
                      display: "block",
                      width: placed.w,
                      height: placed.h,
                      transform: `scale(${view.z})`,
                      transformOrigin: "0 0",
                      pointerEvents: interactiveMode ? "auto" : "none",
                      background: "#ffffff",
                    }}
                  />
                ) : null}
                <div
                  data-canvas-ui="true"
                  className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center"
                >
                  <RunArtifactButton
                    title={placed.board.label}
                    html={placed.board.srcDoc}
                    isZh={isZh}
                    className="pointer-events-auto shadow-lg"
                  />
                </div>
              </div>
            </div>
          );
        })
      )}

      {/* Clean floating bottom pill controls (Cloud / Figma style) */}
      {placedBoards.length > 0 ? (
        <div
          data-canvas-ui="true"
          className="pointer-events-auto absolute right-3 bottom-3 left-3 flex items-center justify-center"
        >
          <div className="inline-flex max-w-full items-center gap-1 overflow-hidden rounded-full border border-border bg-surface/95 px-2 py-1 shadow-md backdrop-blur-md [&>*]:shrink-0">
            {placedBoards.length > 1 ? (
              <>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => stepBoard(-1)}
                  aria-label={isZh ? "上一张画板" : "Previous artboard"}
                  title={isZh ? "上一张画板" : "Previous artboard"}
                >
                  <ChevronLeft size={14} />
                </IconButton>
                <span className="px-1 font-mono text-[11px] text-foreground-secondary">
                  {focusIndex !== null ? `${focusIndex + 1}/${placedBoards.length}` : `${placedBoards.length}`}
                </span>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => stepBoard(1)}
                  aria-label={isZh ? "下一张画板" : "Next artboard"}
                  title={isZh ? "下一张画板" : "Next artboard"}
                >
                  <ChevronRight size={14} />
                </IconButton>
                <span className="mx-0.5 h-3.5 w-px bg-border" />
              </>
            ) : null}

            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => zoomCenter(1 / 1.25)}
              aria-label={isZh ? "缩小" : "Zoom out"}
              title={isZh ? "缩小" : "Zoom out"}
            >
              <Minus size={13} />
            </IconButton>
            <span className="min-w-[38px] text-center font-mono text-[11px] text-foreground">
              {zoomPercent}%
            </span>
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => zoomCenter(1.25)}
              aria-label={isZh ? "放大" : "Zoom in"}
              title={isZh ? "放大" : "Zoom in"}
            >
              <Plus size={13} />
            </IconButton>

            {zoomPresets ? (
              <div className="hidden items-center gap-0.5 @2xl:inline-flex">
                <span className="mx-0.5 h-3.5 w-px bg-border" />
                {ZOOM_LEVELS.map((level) => (
                  <ActionChip
                    key={level}
                    active={presetZoom === level}
                    data-testid={`canvas-zoom-${level}`}
                    onClick={() => {
                      onPresetZoom?.(level);
                      setView((v) => ({ ...v, z: level / 100 }));
                    }}
                    className="rounded-full px-2 py-0.5 font-mono text-[11px]"
                  >
                    {level}%
                  </ActionChip>
                ))}
              </div>
            ) : null}

            <span className="mx-0.5 h-3.5 w-px bg-border" />
            <IconButton
              variant={interactiveMode ? "secondary" : "ghost"}
              size="icon-xs"
              onClick={() => setInteractiveMode(true)}
              aria-label={isZh ? "交互模式（点击画板内元素）" : "Interact mode"}
              title={isZh ? "交互模式（可点击画板内按钮）" : "Interact with artboard"}
            >
              <MousePointerClick size={13} />
            </IconButton>
            <IconButton
              variant={!interactiveMode ? "secondary" : "ghost"}
              size="icon-xs"
              onClick={() => setInteractiveMode(false)}
              aria-label={isZh ? "抓手平移模式" : "Pan mode"}
              title={isZh ? "抓手平移模式（拖动画布）" : "Pan canvas"}
            >
              <Hand size={13} />
            </IconButton>

            <span className="mx-0.5 h-3.5 w-px bg-border" />
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                onFocusIndexChange(null);
                fitTarget(null);
              }}
              aria-label={isZh ? "适配全部画板" : "Fit all artboards"}
              title={isZh ? "适配全部" : "Fit all"}
            >
              <Scan size={13} />
            </IconButton>

            {onOpenFullscreen && !isFullscreen ? (
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid="canvas-fullscreen-btn"
                onClick={onOpenFullscreen}
                aria-label={isZh ? "全屏画布" : "Fullscreen canvas"}
                title={isZh ? "全屏画布" : "Fullscreen canvas"}
              >
                <Maximize2 size={13} />
              </IconButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function LiveCanvasStage({
  title,
  taskRef,
  version,
  artboards = [],
  activeArtboardId,
  onSelectArtboard,
  srcDoc,
  zoom,
  defaultZoom = 100,
  onZoomChange,
  note,
  syncState = "synced",
  onSendInstruction,
  hideFullscreenButton = false,
  className,
}: LiveCanvasStageProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [internalZoom, setInternalZoom] = useState<CanvasZoomLevel>(defaultZoom);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [instructionDraft, setInstructionDraft] = useState("");
  const [justSent, setJustSent] = useState(false);

  const resolvedTitle = title ?? (isZh ? "线稿画布" : "Wireframe Canvas");
  const placedBoards = useMemo(
    () => layoutArtboards(artboards, srcDoc, resolvedTitle),
    [artboards, resolvedTitle, srcDoc],
  );

  useEffect(() => {
    if (!activeArtboardId) return;
    const idx = placedBoards.findIndex((p) => p.board.id === activeArtboardId);
    if (idx >= 0) setFocusIndex(idx);
  }, [activeArtboardId, placedBoards]);

  const currentZoom = zoom ?? internalZoom;
  const activeBoard =
    (focusIndex !== null ? placedBoards[focusIndex]?.board : placedBoards[0]?.board) ??
    null;

  const handleFocusIndexChange = (next: number | null) => {
    setFocusIndex(next);
    if (next !== null && placedBoards[next]) {
      onSelectArtboard?.(placedBoards[next].board.id);
    }
  };

  const handlePresetZoom = (next: CanvasZoomLevel) => {
    if (zoom === undefined) setInternalZoom(next);
    onZoomChange?.(next);
  };

  const handleSubmitInstruction = () => {
    const trimmed = instructionDraft.trim();
    if (!trimmed || !onSendInstruction) return;
    onSendInstruction(trimmed, activeBoard?.label ?? resolvedTitle);
    setInstructionDraft("");
    setJustSent(true);
    window.setTimeout(() => setJustSent(false), 1800);
  };

  const dotTone =
    syncState === "updating"
      ? "run"
      : syncState === "synced"
        ? "ok"
        : "idle";

  const resolvedNote =
    note ??
    (isZh
      ? "双指捏合缩放 · 拖动平移 · 双击聚焦单张画板"
      : "Pinch to zoom · drag to pan · double-tap to focus");

  return (
    <section
      data-testid="live-canvas-stage"
      aria-label={t("stage.canvas")}
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-background-secondary text-foreground",
        className,
      )}
    >
      {/* Infinite pan-and-zoom canvas viewport */}
      <InfiniteCanvasViewport
        placedBoards={placedBoards}
        focusIndex={focusIndex}
        onFocusIndexChange={handleFocusIndexChange}
        onOpenFullscreen={hideFullscreenButton ? undefined : () => setFullscreenOpen(true)}
        isFullscreen={hideFullscreenButton}
        isZh={isZh}
        zoomPresets
        presetZoom={currentZoom}
        onPresetZoom={handlePresetZoom}
      />

      {/* Optional compact instruction bar */}
      {onSendInstruction ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-border-outline bg-surface px-3 py-2">
          <Input
            size="sm"
            value={instructionDraft}
            onChange={(e) => setInstructionDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                handleSubmitInstruction();
              }
            }}
            placeholder={
              isZh
                ? `针对「${activeBoard?.label ?? resolvedTitle}」发修改意见…`
                : `Request changes on "${activeBoard?.label ?? resolvedTitle}"…`
            }
            className="min-w-0 flex-1 text-xs"
          />
          <Button
            size="sm"
            variant="default"
            disabled={!instructionDraft.trim()}
            onClick={handleSubmitInstruction}
            className="shrink-0 gap-1"
          >
            <Send size={12} />
            <span>{justSent ? (isZh ? "已发" : "Sent") : isZh ? "发指令" : "Send"}</span>
          </Button>
        </div>
      ) : null}

      {/* Compact single-line status footer */}
      <footer
        data-testid="canvas-note-strip"
        className="flex shrink-0 items-center justify-between gap-2 border-t border-border-outline bg-surface px-3 py-1.5 font-sans text-[11px] text-foreground-muted"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <StatusDot tone={dotTone} size="xs" />
          <span className="truncate">{resolvedNote}</span>
        </div>
        <div className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
          {version ? (
            <Badge
              variant="mono"
              data-testid="canvas-version-pill"
              className="border-brand/30 bg-brand-soft text-brand"
            >
              {version}
            </Badge>
          ) : null}
          {placedBoards.length > 0 ? (
            <span className="inline-flex items-center gap-1">
              <Sparkles size={11} strokeWidth={1.75} />
              {placedBoards.length}
            </span>
          ) : null}
        </div>
      </footer>

      {/* True edge-to-edge Fullscreen Infinite Canvas Dialog */}
      <Dialog
        open={fullscreenOpen}
        onOpenChange={setFullscreenOpen}
        className="w-[100vw] max-w-[100vw] sm:w-[96vw] sm:max-w-[96vw]"
        data-testid="canvas-fullscreen-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers size={15} strokeWidth={1.75} className="text-foreground-muted" />
            <span className="truncate">{activeBoard?.label ?? resolvedTitle}</span>
            {taskRef ? <Badge variant="mono">{taskRef}</Badge> : null}
          </DialogTitle>
        </DialogHeader>
        <DialogBody flush className="flex h-[82dvh] flex-col overflow-hidden sm:h-[86vh]">
          <InfiniteCanvasViewport
            placedBoards={placedBoards}
            focusIndex={focusIndex}
            onFocusIndexChange={handleFocusIndexChange}
            isFullscreen
            isZh={isZh}
          />
        </DialogBody>
      </Dialog>
    </section>
  );
}

export default LiveCanvasStage;
