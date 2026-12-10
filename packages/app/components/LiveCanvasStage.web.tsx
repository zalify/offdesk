import React, { useMemo, useState } from "react";
import { Layers, Maximize2, Monitor, Smartphone, Sparkles } from "lucide-react";
import { colors } from "@/lib/colors";
import { useI18n } from "@/lib/i18n";
import { rem } from "@/lib/rem";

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
  className,
}: LiveCanvasStageProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [internalZoom, setInternalZoom] = useState<CanvasZoomLevel>(defaultZoom);
  const [internalArtboardId, setInternalArtboardId] = useState<string>(
    () => artboards[0]?.id ?? "",
  );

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

  const scale = currentZoom / 100;
  const resolvedTitle = title ?? (isZh ? "实时画布预览" : "Live Canvas Preview");
  const resolvedNote =
    note ??
    (isZh
      ? "由 Agent 实时同步 · 沙箱隔离渲染"
      : "Synced live from agent output · sandboxed preview frame");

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
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: colors.bg1,
        color: colors.fg0,
        overflow: "hidden",
      }}
    >
      {/* Header bar: title, version chip, zoom selector (exact 40px height matching Chat context strip) */}
      <header
        style={{
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          height: 40,
          padding: "0 12px",
          background: colors.bg2,
          borderBottom: `1px solid ${colors.lineSoft}`,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Layers size={14} strokeWidth={1.75} style={{ color: colors.fg2, flexShrink: 0 }} />
          <span
            style={{
              fontFamily: "var(--font-display)",
              fontSize: rem(12.5),
              fontWeight: 600,
              color: colors.fg0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {resolvedTitle}
          </span>
          {taskRef ? (
            <span
              className="odk-chip"
              style={{
                fontFamily: "var(--font-mono)",
                color: colors.fg2,
              }}
            >
              {taskRef}
            </span>
          ) : null}
          {version ? (
            <span
              data-testid="canvas-version-pill"
              className="odk-chip"
              style={{
                fontFamily: "var(--font-mono)",
                color: "var(--color-brand, #4F46E5)",
                borderColor: "rgb(var(--color-brand-rgb, 79 70 229) / 0.35)",
                background: "rgb(var(--color-brand-rgb, 79 70 229) / 0.08)",
              }}
            >
              {version}
            </span>
          ) : null}
        </div>

        {/* Zoom selector: 75% | 100% | 125% */}
        <div
          role="group"
          aria-label={isZh ? "缩放比例" : "Canvas zoom"}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 2,
            padding: 2,
            borderRadius: 4,
            background: colors.bg1,
            border: `1px solid ${colors.lineSoft}`,
          }}
        >
          {ZOOM_LEVELS.map((level) => {
            const active = currentZoom === level;
            return (
              <button
                key={level}
                type="button"
                data-testid={`canvas-zoom-${level}`}
                aria-pressed={active}
                onClick={() => handleZoom(level)}
                style={{
                  border: 0,
                  borderRadius: 3,
                  padding: "3px 8px",
                  cursor: "pointer",
                  fontFamily: "var(--font-mono)",
                  fontSize: rem(11),
                  fontWeight: active ? 600 : 400,
                  background: active ? colors.bg2 : "transparent",
                  color: active ? colors.fg0 : colors.fg3,
                  boxShadow: active ? `inset 0 0 0 1px ${colors.line}` : "none",
                }}
              >
                {level}%
              </button>
            );
          })}
        </div>
      </header>

      {/* Artboard switcher strip */}
      {artboards.length > 0 ? (
        <div
          role="tablist"
          aria-label={isZh ? "画板切换" : "Artboards"}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 12px",
            background: colors.bg1,
            borderBottom: `1px solid ${colors.lineSoft}`,
            overflowX: "auto",
          }}
        >
          {artboards.map((board) => {
            const selected = resolvedArtboard?.id === board.id;
            const Icon = board.viewport === "mobile" ? Smartphone : Monitor;
            return (
              <button
                key={board.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`canvas-artboard-${board.id}`}
                onClick={() => handleSelectArtboard(board.id)}
                className="odk-chip"
                style={{
                  cursor: "pointer",
                  height: 24,
                  padding: "0 9px",
                  background: selected ? colors.bg2 : "transparent",
                  borderColor: selected
                    ? "var(--color-brand, #4F46E5)"
                    : colors.lineSoft,
                  color: selected ? colors.fg0 : colors.fg2,
                  fontWeight: selected ? 600 : 400,
                }}
              >
                <Icon size={11} strokeWidth={1.75} />
                <span>{board.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Main preview viewport */}
      <div
        style={{
          flex: 1,
          minHeight: 260,
          overflow: "auto",
          padding: 16,
          display: "flex",
          alignItems: !effectiveSrcDoc && !resolvedArtboard ? "center" : "flex-start",
          justifyContent: "center",
          background: colors.bg0,
        }}
      >
        {!effectiveSrcDoc && !resolvedArtboard ? (
          <div
            data-testid="canvas-empty-state"
            style={{
              maxWidth: 360,
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 8,
              color: colors.fg2,
            }}
          >
            <Layers size={20} strokeWidth={1.6} style={{ color: colors.fg3 }} />
            <div style={{ fontSize: rem(13), fontWeight: 500, color: colors.fg0 }}>
              {isZh ? "当前会话暂无关联画布" : "No live canvas linked yet"}
            </div>
            <div style={{ fontSize: rem(12), lineHeight: 1.5, color: colors.fg3 }}>
              {isZh
                ? "在左侧对话中让 Agent 生成页面、线框图或关联 offdesk.so 画布后，这里会实时同步预览。"
                : "Ask the Agent to generate a UI preview or link an offdesk.so canvas to see it live here."}
            </div>
          </div>
        ) : (
        <div
          data-testid="canvas-preview-frame"
          data-zoom={currentZoom}
          style={{
            width: resolvedArtboard?.viewport === "mobile" ? 360 : "100%",
            maxWidth: resolvedArtboard?.viewport === "mobile" ? 360 : 920,
            transform: scale === 1 ? undefined : `scale(${scale})`,
            transformOrigin: "top center",
            transition: "transform 140ms ease",
            background: colors.bg2,
            border: `1px solid ${colors.line}`,
            borderRadius: 6,
            overflow: "hidden",
            boxShadow: "0 8px 24px rgb(0 0 0 / 0.08)",
          }}
        >
          {effectiveSrcDoc ? (
            <iframe
              title={resolvedArtboard?.label ?? resolvedTitle}
              srcDoc={effectiveSrcDoc}
              sandbox="allow-scripts"
              style={{
                display: "block",
                width: "100%",
                minHeight: 420,
                border: 0,
                background: "#ffffff",
              }}
            />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  paddingBottom: 10,
                  borderBottom: `1px solid ${colors.lineSoft}`,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={dotClass} aria-hidden="true" />
                  <span
                    style={{
                      fontFamily: "var(--font-display)",
                      fontSize: rem(12),
                      fontWeight: 600,
                      color: colors.fg0,
                    }}
                  >
                    {resolvedArtboard?.label ?? resolvedTitle}
                  </span>
                </div>
                {resolvedArtboard?.dimensions ? (
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: rem(11),
                      color: colors.fg3,
                    }}
                  >
                    {resolvedArtboard.dimensions}
                  </span>
                ) : null}
              </div>

              {resolvedArtboard?.summary ? (
                <p
                  style={{
                    margin: 0,
                    fontFamily: "var(--font-sans)",
                    fontSize: rem(12.5),
                    lineHeight: 1.5,
                    color: colors.fg2,
                  }}
                >
                  {resolvedArtboard.summary}
                </p>
              ) : null}

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {(resolvedArtboard?.blocks ?? []).map((block) => (
                  <div
                    key={block.id}
                    style={{
                      minHeight: block.height ?? 56,
                      padding: 10,
                      borderRadius: 4,
                      background: colors.bg1,
                      border: `1px solid ${colors.lineSoft}`,
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: "var(--font-display)",
                          fontSize: rem(11.5),
                          fontWeight: 500,
                          color: colors.fg1,
                        }}
                      >
                        {block.label}
                      </span>
                      {block.meta ? (
                        <span
                          style={{
                            fontFamily: "var(--font-mono)",
                            fontSize: rem(10.5),
                            color: colors.fg3,
                          }}
                        >
                          {block.meta}
                        </span>
                      ) : null}
                    </div>

                    {block.columns && block.columns > 1 ? (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: `repeat(${block.columns}, minmax(0, 1fr))`,
                          gap: 8,
                          flex: 1,
                        }}
                      >
                        {Array.from({ length: block.columns }).map((_, idx) => (
                          <div
                            key={idx}
                            style={{
                              minHeight: 72,
                              borderRadius: 4,
                              background: colors.bg2,
                              border: `1px dashed ${colors.line}`,
                            }}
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

      {/* Bottom note strip */}
      <footer
        data-testid="canvas-note-strip"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "7px 12px",
          background: colors.bg2,
          borderTop: `1px solid ${colors.lineSoft}`,
          fontFamily: "var(--font-sans)",
          fontSize: rem(11.5),
          color: colors.fg2,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span className={dotClass} aria-hidden="true" />
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {resolvedNote}
          </span>
        </div>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            flexShrink: 0,
            fontFamily: "var(--font-mono)",
            fontSize: rem(11),
            color: colors.fg3,
          }}
        >
          {resolvedArtboard?.dimensions ? (
            <span>{resolvedArtboard.dimensions}</span>
          ) : null}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Maximize2 size={11} strokeWidth={1.75} />
            {currentZoom}%
          </span>
          {effectiveSrcDoc ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
              <Sparkles size={11} strokeWidth={1.75} />
              HTML
            </span>
          ) : null}
        </div>
      </footer>
    </section>
  );
}

export default LiveCanvasStage;
