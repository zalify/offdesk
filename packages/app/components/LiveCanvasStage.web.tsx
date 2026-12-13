import React, { useMemo, useState } from "react";
import {
  Check,
  Layers,
  Maximize2,
  Monitor,
  Send,
  Smartphone,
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
} from "@/components/odk-ui";

export type CanvasZoomLevel = 75 | 100 | 125;

export interface CanvasPreviewBlock {
  id: string;
  label: string;
  meta?: string;
  height?: number;
  columns?: number;
}

export interface CanvasArtboard {
  id: string;
  label: string;
  /** Optional viewport dimensions shown in the footer note strip (e.g. "1440 × 900"). */
  dimensions?: string;
  /** Optional device form factor hint for the structured preview. */
  viewport?: "desktop" | "mobile";
  /** Optional HTML document rendered inside a sandboxed iframe. */
  srcDoc?: string;
  /** Optional summary text when rendering the structured preview. */
  summary?: string;
  /** Optional structured layout blocks rendered when `srcDoc` is omitted. */
  blocks?: CanvasPreviewBlock[];
}

export interface LiveCanvasStageProps {
  /** Canvas title displayed in the stage header. */
  title?: string;
  /** Linked task ref (e.g. `OFF-159` or `ODK-18`). */
  taskRef?: string;
  /** Version badge label (defaults to `v9`). */
  version?: string;
  /** Available artboards for the switcher strip. */
  artboards?: CanvasArtboard[];
  /** Controlled active artboard id. */
  activeArtboardId?: string;
  /** Callback fired when the user switches artboards. */
  onSelectArtboard?: (artboardId: string) => void;
  /** Optional top-level HTML srcDoc override (takes precedence if artboard has none). */
  srcDoc?: string;
  /** Controlled zoom level (75 | 100 | 125). */
  zoom?: CanvasZoomLevel;
  /** Default zoom level when uncontrolled. */
  defaultZoom?: CanvasZoomLevel;
  /** Callback fired when zoom changes. */
  onZoomChange?: (zoom: CanvasZoomLevel) => void;
  /** Bottom status/note strip text. */
  note?: string;
  /** Live sync indicator state for the bottom note strip. */
  syncState?: "synced" | "updating" | "idle";
  /** Optional callback to send a canvas annotation/instruction directly to the active Bot chat. */
  onSendInstruction?: (instruction: string, artboardLabel: string) => void;
  className?: string;
}

const ZOOM_LEVELS: readonly CanvasZoomLevel[] = [75, 100, 125];

const DEFAULT_ARTBOARDS: CanvasArtboard[] = [
  {
    id: "desktop-shell",
    label: "Desktop Shell",
    dimensions: "1440 × 900",
    viewport: "desktop",
    summary: "Three-pane workspace: task rail, agent chat stream, and live stage.",
    blocks: [
      { id: "b1", label: "Header · Task Ref & Stage Switcher", meta: "40px", height: 36 },
      { id: "b2", label: "Agent Stream + Stage Canvas Split", meta: "1fr / 1.15fr", height: 156, columns: 2 },
      { id: "b3", label: "Composer · Context Ref & Approval Sheet", meta: "84px", height: 48 },
    ],
  },
  {
    id: "multi-list",
    label: "Cloud Multi-List",
    dimensions: "1280 × 820",
    viewport: "desktop",
    summary: "Unified list rail spanning Personal ODK-* and Cloud team lists.",
    blocks: [
      { id: "m1", label: "List Switcher · All / ODK / OFF / ZAL / MKT", meta: "Sidebar", height: 38 },
      { id: "m2", label: "Status Tabs · All | Mine | In Progress | In Review", meta: "34px", height: 32 },
      { id: "m3", label: "Task Rows · Ref, Agent Dot, Promote & Chat", meta: "Dense list", height: 140 },
    ],
  },
  {
    id: "mobile-fold",
    label: "Mobile Compact",
    dimensions: "390 × 844",
    viewport: "mobile",
    summary: "Compact chat-first surface with slide-over stage drawer.",
    blocks: [
      { id: "p1", label: "Top Bar · Ref & Relay Dot", meta: "44px", height: 34 },
      { id: "p2", label: "Conversation & Inline Confirm Card", meta: "flex: 1", height: 148 },
      { id: "p3", label: "Bottom Action Strip", meta: "52px", height: 40 },
    ],
  },
];

export function LiveCanvasStage({
  title,
  taskRef = "OFF-159",
  version = "v9",
  artboards = DEFAULT_ARTBOARDS,
  activeArtboardId,
  onSelectArtboard,
  srcDoc,
  zoom,
  defaultZoom = 100,
  onZoomChange,
  note,
  syncState = "synced",
  onSendInstruction,
  className,
}: LiveCanvasStageProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [internalZoom, setInternalZoom] = useState<CanvasZoomLevel>(defaultZoom);
  const [internalArtboardId, setInternalArtboardId] = useState<string>(
    () => artboards[0]?.id ?? "",
  );
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [instructionDraft, setInstructionDraft] = useState("");
  const [justSent, setJustSent] = useState(false);
  const [viewportOverride, setViewportOverride] = useState<
    "auto" | "desktop" | "mobile"
  >("auto");

  const currentZoom = zoom ?? internalZoom;
  const resolvedArtboard = useMemo(() => {
    const targetId = activeArtboardId ?? internalArtboardId;
    return artboards.find((a) => a.id === targetId) ?? artboards[0] ?? null;
  }, [activeArtboardId, internalArtboardId, artboards]);

  const effectiveSrcDoc = resolvedArtboard?.srcDoc ?? srcDoc;

  const handleZoom = (next: CanvasZoomLevel) => {
    if (zoom === undefined) {
      setInternalZoom(next);
    }
    onZoomChange?.(next);
  };

  const handleSelectArtboard = (id: string) => {
    if (activeArtboardId === undefined) {
      setInternalArtboardId(id);
    }
    onSelectArtboard?.(id);
  };

  const handleSubmitInstruction = () => {
    const trimmed = instructionDraft.trim();
    if (!trimmed || !onSendInstruction) return;
    onSendInstruction(trimmed, resolvedArtboard?.label ?? resolvedTitle);
    setInstructionDraft("");
    setJustSent(true);
    window.setTimeout(() => setJustSent(false), 1800);
  };

  const effectiveViewport =
    viewportOverride === "auto"
      ? (resolvedArtboard?.viewport ?? "desktop")
      : viewportOverride;

  const scale = currentZoom / 100;
  const resolvedTitle = title ?? (isZh ? "线稿画布" : "Wireframe Canvas");
  const resolvedNote =
    note ??
    (isZh
      ? "兼容 Claude Artifacts · 沙箱隔离 HTML/SVG 线稿渲染"
      : "Claude Artifacts compatible · sandboxed HTML/SVG wireframe frame");

  const dotClass =
    syncState === "updating"
      ? "odk-dot run"
      : syncState === "synced"
        ? "odk-dot ok"
        : "odk-dot";

  return (
    <section
      data-testid="live-canvas-stage"
      aria-label={t("stage.canvas")}
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-background-secondary text-foreground",
        className,
      )}
    >
      {/* Header bar: title, version chip, zoom selector (exact 40px height matching Chat context strip) */}
      <header className="box-border flex h-10 shrink-0 items-center justify-between gap-2.5 border-b border-border-outline bg-surface px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Layers size={14} strokeWidth={1.75} className="shrink-0 text-foreground-muted" />
          <span className="truncate font-sans text-[12.5px] font-semibold text-foreground">
            {resolvedTitle}
          </span>
          {taskRef ? (
            <Badge variant="mono">
              {taskRef}
            </Badge>
          ) : null}
          {version ? (
            <Badge
              variant="mono"
              data-testid="canvas-version-pill"
              className="border-brand/30 bg-brand-soft text-brand"
            >
              {version}
            </Badge>
          ) : null}
        </div>

        {/* Viewport toggle + Zoom selector + Fullscreen review trigger */}
        <div className="inline-flex shrink-0 items-center gap-1.5">
          {effectiveSrcDoc || resolvedArtboard ? (
            <div
              role="group"
              aria-label={isZh ? "视口宽度" : "Viewport width"}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border-outline bg-background-secondary p-0.5"
            >
              <IconButton
                variant={effectiveViewport === "desktop" ? "outline" : "ghost"}
                size="icon-xs"
                onClick={() => setViewportOverride("desktop")}
                aria-label={isZh ? "桌面视口" : "Desktop viewport"}
                title={isZh ? "桌面视口" : "Desktop viewport"}
                className="h-5 w-6"
              >
                <Monitor size={12} strokeWidth={1.8} />
              </IconButton>
              <IconButton
                variant={effectiveViewport === "mobile" ? "outline" : "ghost"}
                size="icon-xs"
                onClick={() => setViewportOverride("mobile")}
                aria-label={isZh ? "手机视口 (390px)" : "Mobile viewport (390px)"}
                title={isZh ? "手机视口 (390px)" : "Mobile viewport (390px)"}
                className="h-5 w-6"
              >
                <Smartphone size={12} strokeWidth={1.8} />
              </IconButton>
            </div>
          ) : null}
          <div
            role="group"
            aria-label={isZh ? "缩放比例" : "Canvas zoom"}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border-outline bg-background-secondary p-0.5"
          >
            {ZOOM_LEVELS.map((level) => {
              const active = currentZoom === level;
              return (
                <ActionChip
                  key={level}
                  active={active}
                  data-testid={`canvas-zoom-${level}`}
                  aria-pressed={active}
                  onClick={() => handleZoom(level)}
                  className={cn(
                    "rounded border-0 px-2 py-0.5 font-mono text-[11px]",
                    active
                      ? "bg-surface font-semibold text-foreground shadow-sm ring-1 ring-inset ring-border"
                      : "bg-transparent font-normal text-foreground-muted hover:bg-transparent hover:text-foreground",
                  )}
                >
                  {level}%
                </ActionChip>
              );
            })}
          </div>
          {effectiveSrcDoc || resolvedArtboard ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              data-testid="canvas-fullscreen-btn"
              onClick={() => setFullscreenOpen(true)}
              aria-label={isZh ? "全屏审阅画布" : "Fullscreen canvas review"}
              title={isZh ? "全屏审阅" : "Fullscreen review"}
            >
              <Maximize2 size={13} strokeWidth={1.8} />
            </IconButton>
          ) : null}
        </div>
      </header>

      {/* Artboard switcher strip */}
      {artboards.length > 0 ? (
        <div
          role="tablist"
          aria-label={isZh ? "画板切换" : "Artboards"}
          className="flex items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background-secondary px-3 py-1.5"
        >
          {artboards.map((board) => {
            const selected = resolvedArtboard?.id === board.id;
            const Icon = board.viewport === "mobile" ? Smartphone : Monitor;
            return (
              <Button
                key={board.id}
                variant={selected ? "outline" : "ghost"}
                size="xs"
                role="tab"
                aria-selected={selected}
                data-testid={`canvas-artboard-${board.id}`}
                onClick={() => handleSelectArtboard(board.id)}
                className={cn(
                  "h-6 px-2.5 text-xs",
                  selected
                    ? "border-brand font-semibold text-foreground"
                    : "font-normal text-foreground-muted",
                )}
              >
                <Icon size={11} strokeWidth={1.75} />
                <span>{board.label}</span>
              </Button>
            );
          })}
        </div>
      ) : null}

      {/* Main preview viewport */}
      <div
        className={cn(
          "flex min-h-[260px] flex-1 justify-center overflow-auto bg-background p-4",
          !effectiveSrcDoc && !resolvedArtboard ? "items-center" : "items-start",
        )}
      >
        {!effectiveSrcDoc && !resolvedArtboard ? (
          <div
            data-testid="canvas-empty-state"
            className="flex max-w-[380px] flex-col items-center gap-2.5 text-center text-foreground-muted"
          >
            <Layers size={20} strokeWidth={1.6} className="text-foreground-muted" />
            <div className="text-[13px] font-medium text-foreground">
              {isZh ? "当前产出暂无 HTML / SVG 线稿" : "No HTML / SVG wireframe yet"}
            </div>
            <div className="text-xs leading-relaxed text-foreground-muted">
              {isZh
                ? "在文档中放入 ```html / ```svg 代码块（兼容 Claude Artifacts 单文件线稿），即可在此实时渲染多画板交互预览。"
                : "Include a ```html or ```svg block (Claude Artifacts compatible) to render live interactive wireframes here."}
            </div>
            {onSendInstruction ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-1"
                onClick={() =>
                  onSendInstruction(
                    isZh
                      ? "请用单文件 HTML+CSS（```html 代码块）为当前需求生成一套简洁的线框稿。"
                      : "Please generate a clean single-file HTML+CSS wireframe (in a ```html code block) for the current task.",
                    resolvedTitle,
                  )
                }
              >
                <Sparkles size={13} strokeWidth={1.8} />
                <span>{isZh ? "让 Bot 生成 HTML 线稿" : "Ask Bot for HTML wireframe"}</span>
              </Button>
            ) : null}
          </div>
        ) : (
          <div
            data-testid="canvas-preview-frame"
            data-zoom={currentZoom}
            className={cn(
              "origin-top overflow-hidden rounded-xl border border-border bg-surface shadow-lg transition-transform duration-150",
              effectiveViewport === "mobile"
                ? "w-[390px] max-w-[390px]"
                : "w-full max-w-[1040px]",
            )}
            style={scale === 1 ? undefined : { transform: `scale(${scale})` }}
          >
            {effectiveSrcDoc ? (
              <iframe
                title={resolvedArtboard?.label ?? resolvedTitle}
                srcDoc={effectiveSrcDoc}
                sandbox="allow-scripts"
                className="block min-h-[520px] w-full border-0 bg-white"
              />
            ) : (
              <div className="flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between gap-2 border-b border-border-outline pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className={dotClass} aria-hidden="true" />
                    <span className="font-sans text-xs font-semibold text-foreground">
                      {resolvedArtboard?.label ?? resolvedTitle}
                    </span>
                  </div>
                  {resolvedArtboard?.dimensions ? (
                    <span className="font-mono text-[11px] text-foreground-muted">
                      {resolvedArtboard.dimensions}
                    </span>
                  ) : null}
                </div>

                {resolvedArtboard?.summary ? (
                  <p className="m-0 font-sans text-[12.5px] leading-normal text-foreground-muted">
                    {resolvedArtboard.summary}
                  </p>
                ) : null}

                <div className="flex flex-col gap-2">
                  {(resolvedArtboard?.blocks ?? []).map((block) => (
                    <div
                      key={block.id}
                      className="flex flex-col gap-2 rounded-lg bg-background-secondary p-2.5"
                      style={{ minHeight: block.height ?? 56 }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-sans text-[11.5px] font-medium text-foreground-secondary">
                          {block.label}
                        </span>
                        {block.meta ? (
                          <span className="font-mono text-[10.5px] text-foreground-muted">
                            {block.meta}
                          </span>
                        ) : null}
                      </div>

                      {block.columns && block.columns > 1 ? (
                        <div
                          className="grid flex-1 gap-2"
                          style={{
                            gridTemplateColumns: `repeat(${block.columns}, minmax(0, 1fr))`,
                          }}
                        >
                          {Array.from({ length: block.columns }).map((_, idx) => (
                            <div
                              key={idx}
                              className="min-h-[72px] rounded-md border border-dashed border-border bg-surface"
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Direct Bot instruction bar against the active artboard */}
      {onSendInstruction && (effectiveSrcDoc || resolvedArtboard) ? (
        <div
          data-testid="canvas-instruction-bar"
          className="flex shrink-0 items-center gap-2 border-t border-border-outline bg-surface px-3 py-2"
        >
          <Input
            size="sm"
            data-testid="canvas-instruction-input"
            value={instructionDraft}
            onChange={(e) => setInstructionDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSubmitInstruction();
              }
            }}
            placeholder={
              isZh
                ? `针对「${resolvedArtboard?.label ?? resolvedTitle}」发修改指令给 Bot…`
                : `Send change request for "${resolvedArtboard?.label ?? resolvedTitle}"…`
            }
            className="min-w-0 flex-1"
          />
          <Button
            variant="default"
            size="xs"
            data-testid="canvas-instruction-send"
            disabled={!instructionDraft.trim()}
            onClick={handleSubmitInstruction}
            className="shrink-0 gap-1"
          >
            {justSent ? (
              <>
                <Check size={12} strokeWidth={2} />
                <span>{isZh ? "已发送" : "Sent"}</span>
              </>
            ) : (
              <>
                <Send size={12} strokeWidth={1.8} />
                <span>{isZh ? "发指令" : "Send"}</span>
              </>
            )}
          </Button>
        </div>
      ) : null}

      {/* Bottom note strip */}
      <footer
        data-testid="canvas-note-strip"
        className="flex items-center justify-between gap-2.5 border-t border-border-outline bg-surface px-3 py-1.5 font-sans text-[11.5px] text-foreground-muted"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className={dotClass} aria-hidden="true" />
          <span className="truncate">{resolvedNote}</span>
        </div>
        <div className="inline-flex shrink-0 items-center gap-2 font-mono text-[11px] text-foreground-muted">
          {resolvedArtboard?.dimensions ? (
            <span>{resolvedArtboard.dimensions}</span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <Maximize2 size={11} strokeWidth={1.75} />
            {currentZoom}%
          </span>
          {effectiveSrcDoc ? (
            <span className="inline-flex items-center gap-1">
              <Sparkles size={11} strokeWidth={1.75} />
              HTML
            </span>
          ) : null}
        </div>
      </footer>

      {/* Always-mounted Fullscreen Canvas Review Dialog (native Base UI motion) */}
      <Dialog
        open={fullscreenOpen}
        onOpenChange={setFullscreenOpen}
        className="w-[96vw] max-w-[96vw]"
        data-testid="canvas-fullscreen-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers size={15} strokeWidth={1.75} className="text-foreground-muted" />
            <span>{resolvedArtboard?.label ?? resolvedTitle}</span>
            {taskRef ? <Badge variant="mono">{taskRef}</Badge> : null}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="flex h-[85vh] flex-col gap-3 overflow-hidden">
          {artboards.length > 1 ? (
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto pb-1">
              {artboards.map((board) => {
                const selected = resolvedArtboard?.id === board.id;
                return (
                  <Button
                    key={board.id}
                    variant={selected ? "outline" : "ghost"}
                    size="xs"
                    onClick={() => handleSelectArtboard(board.id)}
                    className={cn(
                      "h-7 px-2.5 text-xs",
                      selected && "border-brand font-semibold text-foreground",
                    )}
                  >
                    {board.label}
                  </Button>
                );
              })}
            </div>
          ) : null}

          <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto rounded-xl border border-border-outline bg-background p-4">
            <div
              className={cn(
                "origin-top overflow-hidden rounded-xl border border-border bg-surface shadow-lg transition-transform duration-150",
                resolvedArtboard?.viewport === "mobile"
                  ? "w-[390px] max-w-full"
                  : "w-full max-w-[1040px]",
              )}
              style={scale === 1 ? undefined : { transform: `scale(${scale})` }}
            >
              {effectiveSrcDoc ? (
                <iframe
                  title={resolvedArtboard?.label ?? resolvedTitle}
                  srcDoc={effectiveSrcDoc}
                  sandbox="allow-scripts"
                  className="block min-h-[520px] w-full border-0 bg-white"
                />
              ) : (
                <div className="flex flex-col gap-3 p-5">
                  <div className="text-sm font-semibold text-foreground">
                    {resolvedArtboard?.label ?? resolvedTitle}
                  </div>
                  {resolvedArtboard?.summary ? (
                    <p className="m-0 text-xs leading-relaxed text-foreground-muted">
                      {resolvedArtboard.summary}
                    </p>
                  ) : null}
                  <div className="flex flex-col gap-2">
                    {(resolvedArtboard?.blocks ?? []).map((block) => (
                      <div
                        key={block.id}
                        className="flex items-center justify-between rounded-lg bg-background-secondary px-3 py-2.5 text-xs text-foreground-secondary"
                        style={{ minHeight: block.height ?? 48 }}
                      >
                        <span>{block.label}</span>
                        {block.meta ? (
                          <span className="font-mono text-[11px] text-foreground-muted">
                            {block.meta}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {onSendInstruction ? (
            <div className="flex shrink-0 items-center gap-2 pt-1">
              <Input
                size="sm"
                value={instructionDraft}
                onChange={(e) => setInstructionDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSubmitInstruction();
                  }
                }}
                placeholder={
                  isZh
                    ? `针对「${resolvedArtboard?.label ?? resolvedTitle}」发修改指令给 Bot…`
                    : `Send change request for "${resolvedArtboard?.label ?? resolvedTitle}"…`
                }
                className="min-w-0 flex-1"
              />
              <Button
                variant="default"
                size="sm"
                disabled={!instructionDraft.trim()}
                onClick={handleSubmitInstruction}
                className="shrink-0 gap-1.5"
              >
                <Send size={13} strokeWidth={1.8} />
                <span>{isZh ? "发送指令" : "Send"}</span>
              </Button>
            </div>
          ) : null}
        </DialogBody>
      </Dialog>
    </section>
  );
}

export default LiveCanvasStage;
