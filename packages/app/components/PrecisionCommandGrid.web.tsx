import React, { useMemo, useState } from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  Check,
  ChevronDown,
  GripVertical,
  LayoutGrid,
  Maximize2,
  PanelRight,
  Pin,
  PinOff,
  Plus,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import {
  COMMAND_GRID_DRAG_MIME,
  type CommandGridMode,
  slotCountForMode,
} from "@/lib/commandGrid";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  Badge,
  Button,
  IconButton,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import type {
  PrecisionAgentMember,
  PrecisionStageTab,
} from "./PrecisionDesktopShell.web";

export interface PrecisionCommandGridProps {
  mode: Exclude<CommandGridMode, "single">;
  slotIds: readonly (string | null)[];
  focusedSlot: number;
  threads: readonly LocalAgentTaskRecord[];
  pinnedThreadIds: readonly string[];
  agentByTerminalId: ReadonlyMap<string, PrecisionAgentMember>;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeStageTab: PrecisionStageTab;
  stageOpen: boolean;
  isZh: boolean;
  onFocusSlot: (slotIndex: number, thread: LocalAgentTaskRecord | null) => void;
  onAssignSlot: (slotIndex: number, threadId: string | null) => void;
  onSwapSlots: (fromIndex: number, toIndex: number) => void;
  onMaximizeSlot: (thread: LocalAgentTaskRecord) => void;
  onTogglePinThread: (threadId: string) => void;
  onSelectStageTab: (tab: PrecisionStageTab) => void;
  onToggleStageForThread: (thread: LocalAgentTaskRecord) => void;
  onNewChat?: () => void;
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

const SLOT_INDEX_DRAG_MIME = "text/x-offdesk-grid-slot-index";

function resolveStatusTone(
  live: ThreadLiveActivity | undefined,
): "wa" | "run" | "err" | "idle" {
  if (live?.state === "waiting") return "wa";
  if (live?.state === "working") return "run";
  if (live?.state === "error") return "err";
  return "idle";
}

function formatThreadLabel(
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

export function PrecisionCommandGrid({
  mode,
  slotIds,
  focusedSlot,
  threads,
  pinnedThreadIds,
  agentByTerminalId,
  threadLiveActivityById,
  activeStageTab,
  stageOpen,
  isZh,
  onFocusSlot,
  onAssignSlot,
  onSwapSlots,
  onMaximizeSlot,
  onTogglePinThread,
  onSelectStageTab,
  onToggleStageForThread,
  onNewChat,
  renderChat,
}: PrecisionCommandGridProps): React.ReactElement {
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);
  const slotCount = slotCountForMode(mode);

  const threadById = useMemo(
    () => new Map(threads.map((t) => [t.id, t] as const)),
    [threads],
  );
  const pinnedSet = useMemo(() => new Set(pinnedThreadIds), [pinnedThreadIds]);
  const assignedSet = useMemo(() => {
    const s = new Set<string>();
    for (let i = 0; i < slotCount; i += 1) {
      const id = slotIds[i];
      if (id) s.add(id);
    }
    return s;
  }, [slotCount, slotIds]);

  const pinnedList = useMemo(() => {
    const out: LocalAgentTaskRecord[] = [];
    for (const pid of pinnedThreadIds) {
      const rec = threadById.get(pid);
      if (rec) out.push(rec);
    }
    return out;
  }, [pinnedThreadIds, threadById]);

  const quickPickThreads = useMemo(() => {
    const unassigned = threads.filter((t) => !assignedSet.has(t.id));
    const pinnedFirst = unassigned.filter((t) => pinnedSet.has(t.id));
    const runningNext = unassigned.filter(
      (t) =>
        !pinnedSet.has(t.id) &&
        (threadLiveActivityById?.get(t.id)?.state === "waiting" ||
          threadLiveActivityById?.get(t.id)?.state === "working" ||
          t.status === "in-progress" ||
          t.status === "in-review"),
    );
    const rest = unassigned.filter(
      (t) => !pinnedSet.has(t.id) && !runningNext.includes(t),
    );
    return [...pinnedFirst, ...runningNext, ...rest].slice(0, 6);
  }, [assignedSet, pinnedSet, threadLiveActivityById, threads]);

  const gridLayoutClass =
    mode === "cols-2"
      ? "grid-cols-2 grid-rows-1"
      : mode === "cols-3"
        ? "grid-cols-3 grid-rows-1"
        : "grid-cols-2 grid-rows-2";

  const handleCellDragOver = (
    slotIndex: number,
    e: React.DragEvent<HTMLDivElement>,
  ) => {
    const types = e.dataTransfer?.types;
    if (
      types &&
      (types.includes(COMMAND_GRID_DRAG_MIME) ||
        types.includes(SLOT_INDEX_DRAG_MIME))
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dragOverSlot !== slotIndex) {
        setDragOverSlot(slotIndex);
      }
    }
  };

  const handleCellDrop = (
    slotIndex: number,
    e: React.DragEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    setDragOverSlot(null);
    const fromSlotRaw = e.dataTransfer.getData(SLOT_INDEX_DRAG_MIME);
    if (fromSlotRaw !== "") {
      const fromIndex = Number(fromSlotRaw);
      if (Number.isInteger(fromIndex) && fromIndex !== slotIndex) {
        onSwapSlots(fromIndex, slotIndex);
        return;
      }
    }
    const droppedThreadId = e.dataTransfer
      .getData(COMMAND_GRID_DRAG_MIME)
      .trim();
    if (droppedThreadId && threadById.has(droppedThreadId)) {
      onAssignSlot(slotIndex, droppedThreadId);
      const rec = threadById.get(droppedThreadId) ?? null;
      onFocusSlot(slotIndex, rec);
    }
  };

  return (
    <div
      data-testid="precision-command-grid"
      data-grid-mode={mode}
      className={cn(
        "grid min-h-0 min-w-0 flex-1 gap-2 overflow-hidden bg-background-secondary p-2",
        gridLayoutClass,
      )}
    >
      {Array.from({ length: slotCount }, (_, slotIndex) => {
        const slotThreadId = slotIds[slotIndex] ?? null;
        const slotThread = slotThreadId
          ? (threadById.get(slotThreadId) ?? null)
          : null;
        const isFocused = focusedSlot === slotIndex;
        const isDragOver = dragOverSlot === slotIndex;
        const owner = slotThread
          ? agentByTerminalId.get(slotThread.id)
          : undefined;
        const live = slotThread
          ? threadLiveActivityById?.get(slotThread.id)
          : undefined;
        const dotTone = resolveStatusTone(live);
        const label = slotThread ? formatThreadLabel(slotThread, owner) : null;
        const isPinned = Boolean(slotThread && pinnedSet.has(slotThread.id));

        return (
          <div
            key={`grid-slot-${slotIndex}`}
            data-testid={`command-grid-cell-${slotIndex}`}
            data-focused={isFocused ? "true" : "false"}
            data-thread-id={slotThread?.id ?? ""}
            onMouseDownCapture={() => {
              if (!isFocused) {
                onFocusSlot(slotIndex, slotThread);
              }
            }}
            onDragOver={(e) => handleCellDragOver(slotIndex, e)}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOverSlot((cur) => (cur === slotIndex ? null : cur));
              }
            }}
            onDrop={(e) => handleCellDrop(slotIndex, e)}
            className={cn(
              "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-surface transition-shadow",
              isDragOver
                ? "border-brand bg-brand/5 ring-2 ring-brand/35"
                : isFocused
                  ? "border-brand/55 shadow-sm ring-1 ring-brand/20"
                  : "border-border-outline/90 hover:border-border",
            )}
          >
            {/* Compact Command Cell Header */}
            <div
              className={cn(
                "flex h-9 shrink-0 items-center justify-between gap-1.5 border-b px-2",
                isFocused
                  ? "border-brand/25 bg-brand/[0.04]"
                  : "border-border-outline/75 bg-background/60",
              )}
            >
              <div
                draggable={Boolean(slotThread)}
                onDragStart={(e) => {
                  if (!slotThread) return;
                  e.dataTransfer.setData(
                    COMMAND_GRID_DRAG_MIME,
                    slotThread.id,
                  );
                  e.dataTransfer.setData(
                    SLOT_INDEX_DRAG_MIME,
                    String(slotIndex),
                  );
                  e.dataTransfer.effectAllowed = "move";
                }}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1.5",
                  slotThread && "cursor-grab active:cursor-grabbing",
                )}
              >
                <GripVertical
                  size={12}
                  className="shrink-0 text-foreground-muted/60"
                  aria-hidden="true"
                />
                {owner ? (
                  <AgentAvatarBadge
                    agent={owner}
                    size="xs"
                    active={isFocused}
                  />
                ) : null}
                <Menu>
                  <MenuTrigger
                    render={
                      <UnstyledAction
                        data-testid={`command-grid-cell-picker-${slotIndex}`}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-surface-hover"
                        title={
                          slotThread && label
                            ? label.secondary
                              ? `${label.primary} · ${label.secondary}`
                              : label.primary
                            : isZh
                              ? "选择会话"
                              : "Pick conversation"
                        }
                      />
                    }
                  >
                    <StatusDot tone={dotTone} size="xs" />
                    <span className="truncate text-xs font-semibold text-foreground">
                      {label
                        ? label.primary
                        : isZh
                          ? `窗格 ${slotIndex + 1} · 选择会话`
                          : `Pane ${slotIndex + 1} · Pick chat`}
                    </span>
                    {label?.secondary ? (
                      <span className="hidden truncate text-[11px] text-foreground-muted @min-[260px]/main:inline">
                        · {label.secondary}
                      </span>
                    ) : null}
                    <ChevronDown
                      size={11}
                      className="shrink-0 text-foreground-muted"
                    />
                  </MenuTrigger>
                  <MenuPopup
                    align="start"
                    className="max-h-[340px] w-[280px] overflow-y-auto"
                  >
                    {pinnedList.length > 0 ? (
                      <>
                        <MenuGroup>
                          <MenuGroupLabel>
                            {isZh ? "已固定" : "Pinned"}
                          </MenuGroupLabel>
                          {pinnedList.map((rec) => {
                            const recOwner = agentByTerminalId.get(rec.id);
                            const recLive = threadLiveActivityById?.get(rec.id);
                            const recLabel = formatThreadLabel(rec, recOwner);
                            const selectedHere = slotThread?.id === rec.id;
                            return (
                              <MenuItem
                                key={`pin-${rec.id}`}
                                onClick={() => {
                                  onAssignSlot(slotIndex, rec.id);
                                  onFocusSlot(slotIndex, rec);
                                }}
                                className="flex items-center gap-2"
                              >
                                <StatusDot
                                  tone={resolveStatusTone(recLive)}
                                  size="xs"
                                />
                                <span className="min-w-0 flex-1 truncate text-xs">
                                  {recLabel.secondary
                                    ? `${recLabel.primary} · ${recLabel.secondary}`
                                    : recLabel.primary}
                                </span>
                                {selectedHere ? (
                                  <Check
                                    size={12}
                                    className="shrink-0 text-brand"
                                  />
                                ) : null}
                              </MenuItem>
                            );
                          })}
                        </MenuGroup>
                        <MenuSeparator />
                      </>
                    ) : null}
                    <MenuGroup>
                      <MenuGroupLabel>
                        {isZh ? "全部会话" : "All conversations"}
                      </MenuGroupLabel>
                      {threads.slice(0, 40).map((rec) => {
                        const recOwner = agentByTerminalId.get(rec.id);
                        const recLive = threadLiveActivityById?.get(rec.id);
                        const recLabel = formatThreadLabel(rec, recOwner);
                        const selectedHere = slotThread?.id === rec.id;
                        const inOtherSlot =
                          !selectedHere && assignedSet.has(rec.id);
                        return (
                          <MenuItem
                            key={rec.id}
                            onClick={() => {
                              onAssignSlot(slotIndex, rec.id);
                              onFocusSlot(slotIndex, rec);
                            }}
                            className="flex items-center gap-2"
                          >
                            <StatusDot
                              tone={resolveStatusTone(recLive)}
                              size="xs"
                            />
                            <span className="min-w-0 flex-1 truncate text-xs">
                              {recLabel.secondary
                                ? `${recLabel.primary} · ${recLabel.secondary}`
                                : recLabel.primary}
                            </span>
                            {selectedHere ? (
                              <Check
                                size={12}
                                className="shrink-0 text-brand"
                              />
                            ) : inOtherSlot ? (
                              <span className="shrink-0 text-[10px] text-foreground-muted">
                                {isZh ? "交换" : "Swap"}
                              </span>
                            ) : null}
                          </MenuItem>
                        );
                      })}
                    </MenuGroup>
                  </MenuPopup>
                </Menu>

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

              {/* Cell quick actions */}
              <div className="flex shrink-0 items-center gap-0.5">
                {slotThread ? (
                  <>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => onTogglePinThread(slotThread.id)}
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
                        onFocusSlot(slotIndex, slotThread);
                        onToggleStageForThread(slotThread);
                      }}
                      aria-label={
                        isZh ? "打开/收起右侧工作台" : "Toggle inspector"
                      }
                      title={isZh ? "打开/收起右侧工作台" : "Toggle inspector"}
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
                      data-testid={`command-grid-cell-maximize-${slotIndex}`}
                      onClick={() => onMaximizeSlot(slotThread)}
                      aria-label={
                        isZh ? "全屏聚焦此会话" : "Maximize to single pane"
                      }
                      title={
                        isZh ? "全屏聚焦此会话" : "Maximize to single pane"
                      }
                      className="size-6 text-foreground-muted hover:text-foreground"
                    >
                      <Maximize2 size={12} />
                    </IconButton>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      data-testid={`command-grid-cell-clear-${slotIndex}`}
                      onClick={() => onAssignSlot(slotIndex, null)}
                      aria-label={isZh ? "清空此窗格" : "Clear pane"}
                      title={isZh ? "清空此窗格" : "Clear pane"}
                      className="size-6 text-foreground-muted hover:text-foreground"
                    >
                      <X size={12} />
                    </IconButton>
                  </>
                ) : null}
              </div>
            </div>

            {/* Cell Body: Live Interactive Chat OR Quick-Pick Empty Drop Zone */}
            {slotThread ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {renderChat({
                  activeThread: slotThread,
                  activeStageTab,
                  onSelectStageTab,
                  stageOpen: false,
                  onToggleStage: () => {
                    onFocusSlot(slotIndex, slotThread);
                    onToggleStageForThread(slotThread);
                  },
                  hideHeader: true,
                })}
              </div>
            ) : (
              <div
                data-testid={`command-grid-cell-empty-${slotIndex}`}
                className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto p-4 text-center"
              >
                <div className="flex size-9 items-center justify-center rounded-xl border border-dashed border-border-outline bg-background/60 text-foreground-muted">
                  <LayoutGrid size={16} />
                </div>
                <div className="max-w-[240px] space-y-1">
                  <p className="m-0 text-xs font-medium text-foreground">
                    {isZh
                      ? `窗格 ${slotIndex + 1} 空闲`
                      : `Pane ${slotIndex + 1} is empty`}
                  </p>
                  <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
                    {isZh
                      ? "可将左侧会话或顶部固定标签直接拖入此处，或点击下方快速载入"
                      : "Drag any conversation from the sidebar or pin bar here, or pick one below."}
                  </p>
                </div>

                {quickPickThreads.length > 0 ? (
                  <div className="flex w-full max-w-[260px] flex-col gap-1">
                    {quickPickThreads.map((rec) => {
                      const recOwner = agentByTerminalId.get(rec.id);
                      const recLive = threadLiveActivityById?.get(rec.id);
                      const recLabel = formatThreadLabel(rec, recOwner);
                      return (
                        <UnstyledAction
                          key={`quick-${rec.id}`}
                          onClick={() => {
                            onAssignSlot(slotIndex, rec.id);
                            onFocusSlot(slotIndex, rec);
                          }}
                          className="flex items-center gap-2 rounded-lg border border-border-outline/70 bg-background/70 px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:border-brand/40 hover:bg-surface-hover"
                        >
                          <StatusDot
                            tone={resolveStatusTone(recLive)}
                            size="xs"
                          />
                          <span className="min-w-0 flex-1 truncate font-medium">
                            {recLabel.secondary
                              ? `${recLabel.primary} · ${recLabel.secondary}`
                              : recLabel.primary}
                          </span>
                          <Plus
                            size={12}
                            className="shrink-0 text-foreground-muted"
                          />
                        </UnstyledAction>
                      );
                    })}
                  </div>
                ) : null}

                {onNewChat ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={onNewChat}
                    className="gap-1"
                  >
                    <Plus size={12} />
                    <span>{isZh ? "新建对话" : "New chat"}</span>
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default PrecisionCommandGrid;
