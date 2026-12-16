import React, { useEffect, useMemo, useRef, useState } from "react";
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
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogHeader,
  DialogTitle,
  UnstyledAction,
} from "@/components/odk-ui";
import { renderSafeMarkdownHtml } from "./PrecisionChatPane.web";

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

function ArtboardFrame({
  board,
  index,
  scale,
  interactive = false,
}: {
  board: CloudCanvasBoard;
  index: number;
  scale: number;
  interactive?: boolean;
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
        <iframe
          title={label}
          {...(board.html?.trim()
            ? { srcDoc: board.html }
            : { src: board.url ?? undefined })}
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
            pointerEvents: interactive ? "auto" : "none",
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

function CloudCanvasViewerDialog({
  canvas,
  open,
  initialBoardIndex,
  isZh,
  onClose,
}: {
  canvas: CloudFullCanvas;
  open: boolean;
  initialBoardIndex: number;
  isZh: boolean;
  onClose: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(initialBoardIndex);
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageWidth, setStageWidth] = useState(960);

  useEffect(() => {
    if (open) {
      setActiveIndex(
        Math.max(0, Math.min(initialBoardIndex, Math.max(0, canvas.boards.length - 1))),
      );
      setZoomMode("fit");
    }
  }, [canvas.boards.length, initialBoardIndex, open]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const activeBoard = canvas.boards[activeIndex] ?? canvas.boards[0];
  const dims = activeBoard ? resolveBoardDims(activeBoard) : { w: 1440, h: 900 };
  const fitScale = Math.min(1, Math.max(0.18, (stageWidth - 32) / dims.w));
  const effectiveScale = zoomMode === "fit" ? fitScale : zoomMode;

  const stepZoom = (delta: number) => {
    const base = zoomMode === "fit" ? fitScale : zoomMode;
    const next = Math.min(1.5, Math.max(0.2, Math.round((base + delta) * 10) / 10));
    setZoomMode(next);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      maxWidth="lg"
      className="max-w-[96vw] sm:max-w-[92vw]"
    >
      <DialogHeader className="flex flex-row items-center justify-between gap-2 border-b border-border-outline/80 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <LayoutGrid size={15} className="shrink-0 text-brand" />
          <DialogTitle className="truncate text-sm">
            {canvas.title}
          </DialogTitle>
          <Badge variant="secondary" size="sm" className="shrink-0 font-mono text-[10.5px]">
            {activeIndex + 1}/{canvas.boards.length}
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => stepZoom(-0.15)}
            aria-label={isZh ? "缩小" : "Zoom out"}
          >
            <Minus size={13} />
          </Button>
          <Button
            type="button"
            variant={zoomMode === "fit" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setZoomMode("fit")}
            className="px-2 font-mono text-[11px]"
          >
            {zoomMode === "fit"
              ? isZh
                ? "适配"
                : "Fit"
              : `${Math.round(effectiveScale * 100)}%`}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => stepZoom(0.15)}
            aria-label={isZh ? "放大" : "Zoom in"}
          >
            <Plus size={13} />
          </Button>

          {canvas.boards.length > 1 ? (
            <>
              <span className="mx-0.5 h-3.5 w-px bg-border-outline/80" />
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={activeIndex <= 0}
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                aria-label={isZh ? "上一画板" : "Previous board"}
              >
                <ChevronLeft size={14} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={activeIndex >= canvas.boards.length - 1}
                onClick={() =>
                  setActiveIndex((i) => Math.min(canvas.boards.length - 1, i + 1))
                }
                aria-label={isZh ? "下一画板" : "Next board"}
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
              aria-label={isZh ? "在浏览器中打开" : "Open in browser"}
              title={isZh ? "在浏览器中打开" : "Open in browser"}
            >
              <ExternalLink size={13} />
            </Button>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
          >
            <X size={14} />
          </Button>
        </div>
      </DialogHeader>

      {canvas.boards.length > 1 ? (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 bg-background-secondary/50 px-4 py-2">
          {canvas.boards.map((b, idx) => (
            <ActionChip
              key={b.name}
              active={idx === activeIndex}
              onClick={() => setActiveIndex(idx)}
              className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
            >
              <span className="max-w-[220px] truncate">
                {boardDisplayName(b, idx)}
              </span>
            </ActionChip>
          ))}
        </div>
      ) : null}

      <DialogBody className="p-0">
        <div
          ref={stageRef}
          className="flex max-h-[75vh] min-h-[360px] w-full items-start justify-center overflow-auto bg-background-secondary/60 p-4"
        >
          {activeBoard ? (
            <ArtboardFrame
              board={activeBoard}
              index={activeIndex}
              scale={effectiveScale}
            />
          ) : null}
        </div>
      </DialogBody>
    </Dialog>
  );
}

/**
 * Offdesk Cloud-parity inline wireframe canvas strip card.
 * Shows all artboards side-by-side at a crisp 220px strip height with horizontal
 * scroll, plus 1-tap fullscreen viewer with board switching and zoom controls.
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
  const [viewerBoardIdx, setViewerBoardIdx] = useState<number | null>(null);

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
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={!canvas || canvas.boards.length === 0}
          onClick={() => setViewerBoardIdx(0)}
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
                <ArtboardFrame board={board} index={idx} scale={scale} />
                <span
                  className="truncate text-[11px] text-foreground-muted"
                  style={{ maxWidth: `${scaledW}px` }}
                >
                  {label}
                </span>
                <UnstyledAction
                  onClick={() => setViewerBoardIdx(idx)}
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

      {canvas && viewerBoardIdx !== null ? (
        <CloudCanvasViewerDialog
          canvas={canvas}
          open
          initialBoardIndex={viewerBoardIdx}
          isZh={isZh}
          onClose={() => setViewerBoardIdx(null)}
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
}: {
  markdown: string;
  cloudWorkspace?: CloudWorkspaceState;
  isZh: boolean;
  className?: string;
}) {
  const segments = useMemo(
    () => splitMarkdownWithCloudCanvases(markdown),
    [markdown],
  );

  const hasCanvases = segments.some((s) => s.kind === "canvas");
  if (!hasCanvases) {
    return (
      <div
        className={cn(
          "prose prose-xs dark:prose-invert max-w-none text-xs leading-relaxed",
          className,
        )}
        dangerouslySetInnerHTML={{
          __html: renderSafeMarkdownHtml(markdown),
        }}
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
          <div
            key={`md-${idx}`}
            className="prose prose-xs dark:prose-invert max-w-none text-xs leading-relaxed"
            dangerouslySetInnerHTML={{
              __html: renderSafeMarkdownHtml(seg.content),
            }}
          />
        ),
      )}
    </div>
  );
}
