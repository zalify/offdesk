import React, { useEffect, useMemo, useRef, useState } from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  GripVertical,
  Maximize2,
  PanelRight,
  Pin,
  PinOff,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import { COMMAND_GRID_DRAG_MIME } from "@/lib/commandGrid";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  Badge,
  IconButton,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";

/** Width in px of each stacked vertical spine when 3+ panes overlap horizontally. */
const SPINE_WIDTH_PX = 40;
const PANE_INDEX_DRAG_MIME = "text/x-offdesk-stack-pane-index";

export interface PrecisionStackedPanesProps {
  slotIds: readonly string[];
  focusedSlot: number;
  threads: readonly LocalAgentTaskRecord[];
  pinnedThreadIds: readonly string[];
  agentByTerminalId: ReadonlyMap<string, PrecisionAgentMember>;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeStageTab: PrecisionStageTab;
  stageOpen: boolean;
  isZh: boolean;
  onFocusPane: (paneIndex: number, thread: LocalAgentTaskRecord) => void;
  onOpenDroppedThread: (threadId: string, afterIndex?: number) => void;
  onReorderPanes: (fromIndex: number, toIndex: number) => void;
  onClosePane: (paneIndex: number) => void;
  onMaximizePane: (thread: LocalAgentTaskRecord) => void;
  onTogglePinThread: (threadId: string) => void;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
  onToggleStageForThread: (thread: LocalAgentTaskRecord) => void;
  renderChat: (ctx: {
    activeThread: LocalAgentTaskRecord | null;
    activeStageTab: PrecisionStageTab;
    onSelectStageTab: (tab: PrecisionStageTab) => void;
    stageOpen: boolean;
    onToggleStage: () => void;
    hideHeader?: boolean;
    leadingControl?: React.ReactNode;
  }) => React.ReactNode;
}

function resolveStatusTone(
  live: ThreadLiveActivity | undefined,
): "wa" | "run" | "err" | "idle" {
  if (live?.state === "waiting") return "wa";
  if (live?.state === "working") return "run";
  if (live?.state === "error") return "err";
  return "idle";
}

function formatPaneLabel(
  thread: LocalAgentTaskRecord,
  owner: PrecisionAgentMember | undefined,
): { primary: string; secondary: string | null } {
  const clean = cleanConversationTitle(thread.title) || thread.ref;
  if (owner) {
    if (!clean || clean === owner.name) {
      return { primary: owner.name, secondary: null };
    }
    const stripped = clean.startsWith(`${owner.name} · `)
      ? clean.slice(`${owner.name} · `.length)
      : clean;
    return { primary: owner.name, secondary: stripped };
  }
  return { primary: clean, secondary: null };
}

/**
 * Andy Matuschak / Obsidian-inspired Horizontal Stacked Panes for wide monitors:
 * - Every open Agent conversation ALWAYS keeps 100% full screen height and a
 *   comfortable reading width (never crushed into short 2×2 boxes).
 * - With 2 panes open, both share the viewport evenly (50% / 50% full height).
 * - With 3–6 panes open, panes scroll horizontally and stick into crisp 40px
 *   layered vertical spines (`position: sticky; left: index * 40px`) on the
 *   left edge showing each tucked Agent's avatar, live status dot, and title.
 *   Clicking any spine smoothly glides that pane back into full view.
 */
export function PrecisionStackedPanes({
  slotIds,
  focusedSlot,
  threads,
  pinnedThreadIds,
  agentByTerminalId,
  threadLiveActivityById,
  activeStageTab,
  stageOpen,
  isZh,
  onFocusPane,
  onOpenDroppedThread,
  onReorderPanes,
  onClosePane,
  onMaximizePane,
  onTogglePinThread,
  onSelectStageTab,
  onToggleStageForThread,
  renderChat,
}: PrecisionStackedPanesProps): React.ReactElement {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const paneRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [dragOverPane, setDragOverPane] = useState<number | null>(null);

  const threadById = useMemo(
    () => new Map(threads.map((t) => [t.id, t] as const)),
    [threads],
  );
  const pinnedSet = useMemo(() => new Set(pinnedThreadIds), [pinnedThreadIds]);

  const panes = useMemo(() => {
    const out: LocalAgentTaskRecord[] = [];
    for (const id of slotIds) {
      const rec = threadById.get(id);
      if (rec) out.push(rec);
    }
    return out;
  }, [slotIds, threadById]);

  const showSpines = panes.length >= 3;

  // Smoothly glide the focused pane into unobstructed view whenever focus or count changes.
  useEffect(() => {
    if (!showSpines) return;
    const container = scrollContainerRef.current;
    const paneEl = paneRefs.current[focusedSlot];
    if (!container || !paneEl) return;
    const targetLeft = Math.max(0, paneEl.offsetLeft - focusedSlot * SPINE_WIDTH_PX);
    if (typeof container.scrollTo === "function") {
      container.scrollTo({ left: targetLeft, behavior: "smooth" });
    }
  }, [focusedSlot, panes.length, showSpines]);

  const handlePaneDragOver = (
    paneIndex: number,
    e: React.DragEvent<HTMLDivElement>,
  ) => {
    const types = e.dataTransfer?.types;
    if (
      types &&
      (types.includes(COMMAND_GRID_DRAG_MIME) ||
        types.includes(PANE_INDEX_DRAG_MIME))
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dragOverPane !== paneIndex) {
        setDragOverPane(paneIndex);
      }
    }
  };

  const handlePaneDrop = (
    paneIndex: number,
    e: React.DragEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    setDragOverPane(null);
    const fromPaneRaw = e.dataTransfer.getData(PANE_INDEX_DRAG_MIME);
    if (fromPaneRaw !== "") {
      const fromIndex = Number(fromPaneRaw);
      if (Number.isInteger(fromIndex) && fromIndex !== paneIndex) {
        onReorderPanes(fromIndex, paneIndex);
        return;
      }
    }
    const droppedThreadId = e.dataTransfer
      .getData(COMMAND_GRID_DRAG_MIME)
      .trim();
    if (droppedThreadId && threadById.has(droppedThreadId)) {
      onOpenDroppedThread(droppedThreadId, paneIndex);
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      data-testid="precision-stacked-panes"
      data-pane-count={panes.length}
      className="flex min-h-0 min-w-0 flex-1 flex-row overflow-x-auto overflow-y-hidden bg-background-secondary [scrollbar-width:thin]"
    >
      {panes.map((paneThread, paneIndex) => {
        const isFocused = focusedSlot === paneIndex;
        const isDragOver = dragOverPane === paneIndex;
        const owner = agentByTerminalId.get(paneThread.id);
        const live = threadLiveActivityById?.get(paneThread.id);
        const dotTone = resolveStatusTone(live);
        const label = formatPaneLabel(paneThread, owner);
        const isPinned = pinnedSet.has(paneThread.id);

        const scrollThisPaneIntoView = () => {
          onFocusPane(paneIndex, paneThread);
          if (showSpines) {
            const container = scrollContainerRef.current;
            const el = paneRefs.current[paneIndex];
            if (container && el && typeof container.scrollTo === "function") {
              container.scrollTo({
                left: Math.max(0, el.offsetLeft - paneIndex * SPINE_WIDTH_PX),
                behavior: "smooth",
              });
            }
          }
        };

        return (
          <div
            key={paneThread.id}
            ref={(el) => {
              paneRefs.current[paneIndex] = el;
            }}
            data-testid={`stacked-pane-${paneIndex}`}
            data-focused={isFocused ? "true" : "false"}
            data-thread-id={paneThread.id}
            style={
              showSpines
                ? {
                    position: "sticky",
                    left: `${paneIndex * SPINE_WIDTH_PX}px`,
                    zIndex: paneIndex + 1,
                  }
                : undefined
            }
            onMouseDownCapture={() => {
              if (!isFocused) {
                onFocusPane(paneIndex, paneThread);
              }
            }}
            onDragOver={(e) => handlePaneDragOver(paneIndex, e)}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOverPane((cur) => (cur === paneIndex ? null : cur));
              }
            }}
            onDrop={(e) => handlePaneDrop(paneIndex, e)}
            className={cn(
              "flex h-full min-h-0 flex-row overflow-hidden bg-surface transition-colors",
              showSpines
                ? "w-[min(620px,calc(100%-80px))] min-w-[480px] shrink-0 border-l border-border-outline shadow-[-10px_0_24px_-14px_rgba(0,0,0,0.22)] first:border-l-0 first:shadow-none"
                : "min-w-[480px] flex-1 border-l border-border-outline first:border-l-0",
              isDragOver && "ring-2 ring-inset ring-brand/45",
            )}
          >
            {/* Layered 40px Vertical Spine (visible when 3+ panes stack horizontally) */}
            {showSpines ? (
              <div
                data-testid={`stacked-pane-spine-${paneIndex}`}
                className={cn(
                  "group/spine flex w-10 shrink-0 flex-col items-center justify-between border-r py-2.5 select-none transition-colors",
                  isFocused
                    ? "border-brand/30 bg-brand/[0.05]"
                    : "border-border-outline/75 bg-background/85 hover:bg-surface-hover/70",
                )}
              >
                <UnstyledAction
                  onClick={scrollThisPaneIntoView}
                  aria-label={
                    isZh
                      ? `展开并聚焦 ${label.primary}`
                      : `Focus ${label.primary}`
                  }
                  title={
                    label.secondary
                      ? `${label.primary} · ${label.secondary}`
                      : label.primary
                  }
                  className="flex min-h-0 flex-1 flex-col items-center gap-2.5 overflow-hidden px-1"
                >
                  <div className="relative flex shrink-0 flex-col items-center gap-1.5">
                    {owner ? (
                      <AgentAvatarBadge
                        agent={owner}
                        size="xs"
                        active={isFocused}
                      />
                    ) : null}
                    <StatusDot tone={dotTone} size="xs" />
                  </div>
                  <span
                    className={cn(
                      "min-h-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px] tracking-wide [writing-mode:vertical-rl]",
                      isFocused
                        ? "font-semibold text-foreground"
                        : "font-medium text-foreground-secondary",
                    )}
                  >
                    {label.primary}
                  </span>
                </UnstyledAction>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => onClosePane(paneIndex)}
                  aria-label={isZh ? `关闭 ${label.primary}` : `Close ${label.primary}`}
                  title={isZh ? "关闭此列" : "Close pane"}
                  className="size-6 shrink-0 text-foreground-muted opacity-50 transition-opacity hover:text-foreground group-hover/spine:opacity-100"
                >
                  <X size={11} />
                </IconButton>
              </div>
            ) : null}

            {/* Full-Height Conversation Column */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {/* Minimal Pane Header */}
              <div
                className={cn(
                  "flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3",
                  isFocused
                    ? "border-brand/30 bg-brand/[0.04]"
                    : "border-border-outline/80 bg-background/50",
                )}
              >
                <div
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      COMMAND_GRID_DRAG_MIME,
                      paneThread.id,
                    );
                    e.dataTransfer.setData(
                      PANE_INDEX_DRAG_MIME,
                      String(paneIndex),
                    );
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={scrollThisPaneIntoView}
                  className="flex min-w-0 flex-1 cursor-grab items-center gap-2 active:cursor-grabbing"
                >
                  <GripVertical
                    size={12}
                    className="shrink-0 text-foreground-muted/55"
                    aria-hidden="true"
                  />
                  {owner && !showSpines ? (
                    <AgentAvatarBadge
                      agent={owner}
                      size="xs"
                      active={isFocused}
                    />
                  ) : null}
                  {!showSpines ? <StatusDot tone={dotTone} size="xs" /> : null}
                  <span className="truncate text-[13px] font-semibold text-foreground">
                    {label.primary}
                  </span>
                  {label.secondary ? (
                    <span className="truncate text-xs text-foreground-muted">
                      · {label.secondary}
                    </span>
                  ) : null}
                  {live?.state === "waiting" ? (
                    <Badge
                      variant="warning"
                      size="sm"
                      className="shrink-0 px-1.5 py-0 text-[10px]"
                    >
                      {isZh ? "等你" : "Waiting"}
                    </Badge>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => onTogglePinThread(paneThread.id)}
                    aria-label={
                      isPinned
                        ? isZh
                          ? "取消固定"
                          : "Unpin"
                        : isZh
                          ? "固定到顶部栏"
                          : "Pin to top bar"
                    }
                    title={
                      isPinned
                        ? isZh
                          ? "取消固定"
                          : "Unpin"
                        : isZh
                          ? "固定到顶部栏"
                          : "Pin to top bar"
                    }
                    className={cn(
                      "size-6",
                      isPinned
                        ? "text-brand"
                        : "text-foreground-muted hover:text-foreground",
                    )}
                  >
                    {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
                  </IconButton>
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => {
                      onFocusPane(paneIndex, paneThread);
                      onToggleStageForThread(paneThread);
                    }}
                    aria-label={isZh ? "打开/收起工作台" : "Toggle inspector"}
                    title={isZh ? "打开/收起工作台" : "Toggle inspector"}
                    className={cn(
                      "size-6",
                      stageOpen && isFocused
                        ? "text-brand"
                        : "text-foreground-muted hover:text-foreground",
                    )}
                  >
                    <PanelRight size={12} />
                  </IconButton>
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    data-testid={`stacked-pane-maximize-${paneIndex}`}
                    onClick={() => onMaximizePane(paneThread)}
                    aria-label={isZh ? "单窗全屏聚焦" : "Focus full width"}
                    title={isZh ? "单窗全屏聚焦" : "Focus full width"}
                    className="size-6 text-foreground-muted hover:text-foreground"
                  >
                    <Maximize2 size={12} />
                  </IconButton>
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    data-testid={`stacked-pane-close-${paneIndex}`}
                    onClick={() => onClosePane(paneIndex)}
                    aria-label={isZh ? "关闭此列" : "Close pane"}
                    title={isZh ? "关闭此列" : "Close pane"}
                    className="size-6 text-foreground-muted hover:text-foreground"
                  >
                    <X size={12} />
                  </IconButton>
                </div>
              </div>

              {/* Full-Height Live Chat Body */}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {renderChat({
                  activeThread: paneThread,
                  activeStageTab,
                  onSelectStageTab,
                  stageOpen: false,
                  onToggleStage: () => {
                    onFocusPane(paneIndex, paneThread);
                    onToggleStageForThread(paneThread);
                  },
                  hideHeader: true,
                })}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default PrecisionStackedPanes;
