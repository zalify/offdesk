"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  FolderTree,
  Inbox,
  List,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import {
  buildImInboxRows,
  computeImInboxCounts,
  filterImInboxRows,
  type ImInboxFilter,
  type ImInboxRow,
  type ImInboxStatusTone,
} from "@/lib/imInboxModel";
import {
  IM_INBOX_COLLAPSED_STORAGE_KEY,
  IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY,
  IM_INBOX_FOLDERS_SYNC_EVENT,
  IM_INBOX_VIEW_MODE_STORAGE_KEY,
  assignRowToImInboxFolder,
  buildImInboxSections,
  createImInboxCustomFolder,
  deleteImInboxCustomFolder,
  isImInboxSectionCollapsed,
  loadImInboxCollapsedMap,
  loadImInboxCustomFolders,
  loadImInboxViewMode,
  renameImInboxCustomFolder,
  saveImInboxCollapsedMap,
  saveImInboxCustomFolders,
  saveImInboxViewMode,
  toggleImInboxCollapsed,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type ImInboxSection,
  type ImInboxViewMode,
} from "@/lib/imInboxFolders";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FloatingMenuItem,
  FloatingMenuSurface,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  StatusDot,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import { AgentPortrait } from "./AgentPortrait.web";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionSidebarInboxProps {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups?: readonly BotGroupSummary[];
  unifiedSpaces?: readonly UnifiedSpace[];
  activeSpaceId?: string | null;
  pinnedThreadIds: readonly string[];
  onTogglePinThread?: (threadId: string) => void;
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  activeThreadId?: string | null;
  activeBotGroupId?: string | null;
  selectedAgentId?: string | null;
  onSelectThread: (record: LocalAgentTaskRecord) => void;
  onSelectAgent: (agent: PrecisionAgentMember) => void;
  onSelectAgentThread?: (
    agent: PrecisionAgentMember,
    record: LocalAgentTaskRecord,
  ) => void;
  onSelectBotGroup?: (group: BotGroupSummary) => void;
  /** Start a new conversation with an Agent (Bot). */
  onStartAgentThread?: (agent: PrecisionAgentMember) => void;
  /** Open an Agent's profile & memory workspace. */
  onOpenAgentProfile?: (agent: PrecisionAgentMember) => void;
  /** Archive / remove an Agent (always confirmed via dialog first). */
  onArchiveAgent?: (agent: PrecisionAgentMember) => Promise<void> | void;
  /** Rename a plain conversation thread. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Hand off a plain conversation to an Agent. */
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  /** Promote a plain (non-Agent) conversation into a named Agent (Bot). */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** Delete / close a conversation thread (always confirmed via dialog first). */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  onHoverRow?: (row: ImInboxRow, buttons: number) => void;
  onHoverLeave?: () => void;
  /** Optional initial filter tab (primarily for deterministic SSR tests). */
  defaultFilter?: ImInboxFilter;
  /** Optional initial search query (primarily for deterministic SSR tests). */
  defaultQuery?: string;
  /** Optional initial QQ grouping view mode (primarily for deterministic SSR tests). */
  defaultViewMode?: ImInboxViewMode;
  /** Optional initial custom folders state (primarily for deterministic SSR tests). */
  defaultCustomFolders?: ImInboxCustomFoldersState;
  /** Optional initial collapsed map (primarily for deterministic SSR tests). */
  defaultCollapsedMap?: ImInboxCollapsedMap;
  /** Optional reference clock for relative timestamps. */
  nowMs?: number;
}

type FolderDialogState =
  | { type: "create"; assignRowId: string | null }
  | { type: "rename"; folderId: string; currentName: string }
  | null;

type InboxContextMenuState = {
  x: number;
  y: number;
  row: ImInboxRow;
} | null;

function clampFloatingMenuPos(
  x: number,
  y: number,
  width = 216,
  height = 320,
): { left: number; top: number } {
  if (typeof window === "undefined") return { left: x, top: y };
  const margin = 8;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const maxTop = Math.max(margin, window.innerHeight - height - margin);
  return {
    left: Math.min(Math.max(margin, x), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}

function mapInboxStatusDotTone(tone: ImInboxStatusTone): StatusDotTone {
  switch (tone) {
    case "approval":
      return "wa";
    case "working":
    case "waking":
      return "run";
    case "idle":
      return "ok";
    case "error":
      return "err";
    case "sleep":
    default:
      return "offline";
  }
}

function resolveStatusPrefix(
  row: ImInboxRow,
  isZh: boolean,
): { text: string; className: string } | null {
  if (row.needsApproval || row.statusTone === "approval") {
    return {
      text: isZh ? "[等你拍板]" : "[Needs you]",
      className: "font-medium text-amber-600 dark:text-amber-400",
    };
  }
  if (row.statusTone === "working") {
    return {
      text: isZh ? "[思考中]" : "[Thinking]",
      className: "font-medium text-brand",
    };
  }
  if (row.statusTone === "waking") {
    return {
      text: isZh ? "[启动中]" : "[Starting]",
      className: "font-medium text-brand",
    };
  }
  if (row.statusTone === "error") {
    return {
      text: isZh ? "[需重试]" : "[Retry]",
      className: "font-medium text-rose-600 dark:text-rose-400",
    };
  }
  return null;
}

function resolveSectionTestId(section: ImInboxSection): string {
  if (section.id === "__pinned__") return "desktop-im-section-pinned";
  if (section.id === "__recent__") return "desktop-im-section-recent";
  return `desktop-im-section-${section.id}`;
}

export function PrecisionSidebarInbox({
  threads,
  agents,
  botGroups = [],
  unifiedSpaces = [],
  activeSpaceId = null,
  pinnedThreadIds,
  onTogglePinThread,
  threadLiveActivityById,
  activeThreadId,
  activeBotGroupId,
  selectedAgentId,
  onSelectThread,
  onSelectAgent,
  onSelectAgentThread,
  onSelectBotGroup,
  onStartAgentThread,
  onOpenAgentProfile,
  onArchiveAgent,
  onRenameThread,
  onHandoffThread,
  onAdoptThread,
  onDeleteThread,
  onHoverRow,
  onHoverLeave,
  defaultFilter = "all",
  defaultQuery = "",
  defaultViewMode,
  defaultCustomFolders,
  defaultCollapsedMap,
  nowMs,
}: PrecisionSidebarInboxProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [filter, setFilter] = useState<ImInboxFilter>(defaultFilter);
  const [query, setQuery] = useState(defaultQuery);
  const [viewMode, setViewMode] = useState<ImInboxViewMode>(
    () => defaultViewMode ?? loadImInboxViewMode(),
  );
  const [collapsedMap, setCollapsedMap] = useState<ImInboxCollapsedMap>(
    () => defaultCollapsedMap ?? loadImInboxCollapsedMap(),
  );
  const [customFolders, setCustomFolders] = useState<ImInboxCustomFoldersState>(
    () => defaultCustomFolders ?? loadImInboxCustomFolders(),
  );
  const [openFolderMenuRowId, setOpenFolderMenuRowId] = useState<string | null>(
    null,
  );
  const [contextMenu, setContextMenu] = useState<InboxContextMenuState>(null);
  const [renameTarget, setRenameTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteThreadTarget, setDeleteThreadTarget] =
    useState<LocalAgentTaskRecord | null>(null);
  const [archiveAgentTarget, setArchiveAgentTarget] =
    useState<PrecisionAgentMember | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);
  const [folderDialog, setFolderDialog] = useState<FolderDialogState>(null);
  const [folderNameDraft, setFolderNameDraft] = useState("");
  const effectiveNowMs = nowMs ?? Date.now();

  // Keep multiple mounted inbox/team drawers in sync via localStorage & custom sync event
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncKey = (key: string | null | undefined) => {
      if (!key || key === IM_INBOX_VIEW_MODE_STORAGE_KEY) {
        if (defaultViewMode === undefined) {
          setViewMode(loadImInboxViewMode());
        }
      }
      if (!key || key === IM_INBOX_COLLAPSED_STORAGE_KEY) {
        if (defaultCollapsedMap === undefined) {
          setCollapsedMap(loadImInboxCollapsedMap());
        }
      }
      if (!key || key === IM_INBOX_CUSTOM_FOLDERS_STORAGE_KEY) {
        if (defaultCustomFolders === undefined) {
          setCustomFolders(loadImInboxCustomFolders());
        }
      }
    };
    const onStorage = (e: StorageEvent) => syncKey(e.key);
    const onCustomSync = (e: Event) => {
      const detail = (e as CustomEvent<{ key?: string }>).detail;
      syncKey(detail?.key);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(IM_INBOX_FOLDERS_SYNC_EVENT, onCustomSync);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(IM_INBOX_FOLDERS_SYNC_EVENT, onCustomSync);
    };
  }, [defaultViewMode, defaultCollapsedMap, defaultCustomFolders]);

  const handleToggleViewMode = useCallback(() => {
    setViewMode((prev) => {
      const next: ImInboxViewMode = prev === "grouped" ? "stream" : "grouped";
      saveImInboxViewMode(next);
      return next;
    });
  }, []);

  const handleToggleSection = useCallback((sectionId: string) => {
    setCollapsedMap((prev) => {
      const next = toggleImInboxCollapsed(prev, sectionId);
      saveImInboxCollapsedMap(next);
      return next;
    });
  }, []);

  const updateCustomFolders = useCallback(
    (
      updater: (
        prev: ImInboxCustomFoldersState,
      ) => ImInboxCustomFoldersState,
    ) => {
      setCustomFolders((prev) => {
        const next = updater(prev);
        saveImInboxCustomFolders(next);
        return next;
      });
    },
    [],
  );

  const openCreateFolderDialog = useCallback((assignRowId: string | null) => {
    setOpenFolderMenuRowId(null);
    setFolderNameDraft("");
    setFolderDialog({ type: "create", assignRowId });
  }, []);

  const openRenameFolderDialog = useCallback(
    (folderId: string, currentName: string) => {
      setFolderNameDraft(currentName);
      setFolderDialog({ type: "rename", folderId, currentName });
    },
    [],
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      updateCustomFolders((prev) => deleteImInboxCustomFolder(prev, folderId));
    },
    [updateCustomFolders],
  );

  const handleAssignRowToFolder = useCallback(
    (rowId: string, folderId: string | null) => {
      setOpenFolderMenuRowId(null);
      updateCustomFolders((prev) =>
        assignRowToImInboxFolder(prev, rowId, folderId),
      );
    },
    [updateCustomFolders],
  );

  const handleSubmitFolderDialog = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!folderDialog) return;
      const trimmed = folderNameDraft.trim();
      if (!trimmed) return;
      if (folderDialog.type === "create") {
        updateCustomFolders((prev) => {
          const created = createImInboxCustomFolder(prev, trimmed);
          if (!created.folder) return prev;
          if (folderDialog.assignRowId) {
            return assignRowToImInboxFolder(
              created.state,
              folderDialog.assignRowId,
              created.folder.id,
            );
          }
          return created.state;
        });
      } else {
        updateCustomFolders((prev) =>
          renameImInboxCustomFolder(prev, folderDialog.folderId, trimmed),
        );
      }
      setFolderDialog(null);
      setFolderNameDraft("");
    },
    [folderDialog, folderNameDraft, updateCustomFolders],
  );

  const allRows = useMemo(
    () =>
      buildImInboxRows({
        threads,
        agents,
        botGroups,
        pinnedThreadIds,
        threadLiveActivityById,
        isZh,
      }),
    [threads, agents, botGroups, pinnedThreadIds, threadLiveActivityById, isZh],
  );

  const counts = useMemo(() => computeImInboxCounts(allRows), [allRows]);

  const visibleRows = useMemo(
    () =>
      filterImInboxRows({
        rows: allRows,
        filter,
        query,
      }),
    [allRows, filter, query],
  );

  const sections = useMemo(
    () =>
      buildImInboxSections({
        rows: visibleRows,
        viewMode,
        customFolders,
        unifiedSpaces,
        activeSpaceId,
        filter,
        query,
        isZh,
      }),
    [
      visibleRows,
      viewMode,
      customFolders,
      unifiedSpaces,
      activeSpaceId,
      filter,
      query,
      isZh,
    ],
  );

  const filterPills: readonly {
    id: ImInboxFilter;
    label: string;
    count: number;
    urgent?: boolean;
  }[] = [
    { id: "all", label: isZh ? "全部" : "All", count: counts.all },
    { id: "unread", label: isZh ? "未读" : "Unread", count: counts.unread },
    {
      id: "approval",
      label: isZh ? "等你拍板" : "Needs you",
      count: counts.approval,
      urgent: true,
    },
    { id: "pinned", label: isZh ? "置顶" : "Pinned", count: counts.pinned },
  ];

  const handleSelectRow = (row: ImInboxRow) => {
    if (row.kind === "group" && row.group) {
      onSelectBotGroup?.(row.group);
      return;
    }
    if (row.agent && row.thread) {
      if (onSelectAgentThread) {
        onSelectAgentThread(row.agent, row.thread);
      } else if (row.thread.id === row.agent.terminalId) {
        onSelectAgent(row.agent);
      } else {
        onSelectThread(row.thread);
      }
      return;
    }
    if (row.thread) {
      onSelectThread(row.thread);
      return;
    }
    if (row.agent) {
      onSelectAgent(row.agent);
    }
  };

  const isRowActive = (row: ImInboxRow): boolean => {
    if (row.kind === "group") {
      return Boolean(activeBotGroupId && row.group?.id === activeBotGroupId);
    }
    if (activeBotGroupId) return false;
    if (activeThreadId) {
      return row.thread?.id === activeThreadId || row.id === activeThreadId;
    }
    if (selectedAgentId && row.agent) {
      return row.agent.id === selectedAgentId;
    }
    return false;
  };

  const renderRow = (row: ImInboxRow) => {
    const active = isRowActive(row);
    const dotTone = mapInboxStatusDotTone(row.statusTone);
    const isPulse =
      row.statusTone === "working" || row.statusTone === "waking";
    const ageLabel =
      row.lastActivityMs > 0
        ? formatThreadActivityAge(row.lastActivityMs, effectiveNowMs, isZh)
        : null;
    const prefix = resolveStatusPrefix(row, isZh);
    const previewBody =
      prefix && row.preview.trim() === row.statusLabel.trim()
        ? (row.subtitle ?? "")
        : row.preview || row.statusLabel;
    const pinTargetId =
      row.kind === "thread" ? (row.thread?.id ?? row.id) : null;
    const canPin = Boolean(onTogglePinThread && pinTargetId);
    const assignedFolderId = customFolders.assignments[row.id] ?? null;
    const folderMenuOpen = openFolderMenuRowId === row.id;

    const avatarNode =
      row.kind === "group" ? (
        <span
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-lg border",
            active
              ? "border-brand/35 bg-brand/12 text-brand"
              : "border-border-outline bg-surface text-foreground-muted",
          )}
        >
          <Users size={13.5} strokeWidth={1.9} />
        </span>
      ) : row.agent ? (
        <span className="relative inline-flex size-7 shrink-0">
          <span className="size-full overflow-hidden rounded-full">
            <AgentPortrait
              agent={row.agent}
              mood={
                row.needsApproval
                  ? "approval"
                  : row.working || row.statusTone === "waking"
                    ? "thinking"
                    : "idle"
              }
            />
          </span>
          <StatusDot
            tone={dotTone}
            size="sm"
            className={cn(
              "absolute -right-0.5 -bottom-0.5 h-[8px] w-[8px] border-[1.5px] border-sidebar",
              isPulse && "animate-pulse",
            )}
          />
        </span>
      ) : (
        <span className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-border-outline bg-surface">
          <ConversationAgentLogo
            agent={resolveConversationAgent({
              agentKind: row.thread?.agentKind,
              title: row.thread?.title,
            })}
            size={14}
          />
          <StatusDot
            tone={dotTone}
            size="xs"
            className={cn(
              "absolute -right-0.5 -bottom-0.5 border border-sidebar",
              isPulse && "animate-pulse",
            )}
          />
        </span>
      );

    const tooltipParts = [row.title];
    if (row.subtitle && row.subtitle !== row.title) {
      tooltipParts.push(row.subtitle);
    }
    if (row.statusLabel) {
      tooltipParts.push(row.statusLabel);
    }

    return (
      <div
        key={row.id}
        role="listitem"
        data-testid={`desktop-im-row-${row.id}`}
        data-active={active ? "true" : "false"}
        data-pinned={row.pinned ? "true" : "false"}
        className={cn(
          "group/imrow relative flex items-center rounded-lg border transition-colors",
          active
            ? "border-border bg-card text-foreground shadow-xs/5"
            : row.needsApproval
              ? "border-amber-500/25 bg-amber-500/[0.05] text-foreground hover:bg-amber-500/[0.1]"
              : "border-transparent bg-transparent text-foreground-secondary hover:bg-accent hover:text-foreground",
        )}
        onMouseEnter={(e) => {
          if (!active && onHoverRow) {
            onHoverRow(row, e.buttons);
          }
        }}
        onMouseLeave={onHoverLeave}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onHoverLeave?.();
          setOpenFolderMenuRowId(null);
          setContextMenu({ x: e.clientX, y: e.clientY, row });
        }}
      >
        <UnstyledAction
          data-testid={
            row.thread?.ref ? `precision-thread-${row.thread.ref}` : undefined
          }
          data-active={active ? "true" : "false"}
          onClick={() => handleSelectRow(row)}
          title={tooltipParts.join(" · ")}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
        >
          {avatarNode}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {/* Top row: pin + title + mini group/due pill + relative time */}
            <span className="flex min-w-0 items-center gap-1">
              {row.pinned ? (
                <Pin
                  size={10}
                  strokeWidth={2.2}
                  className="shrink-0 text-brand/85"
                  aria-hidden="true"
                />
              ) : null}
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-[12.5px] leading-tight",
                  row.unread || row.needsApproval || active
                    ? "font-semibold text-foreground"
                    : "font-medium text-foreground/90",
                )}
              >
                {row.title}
              </span>
              {row.kind === "group" ? (
                <span
                  data-testid={`desktop-im-group-badge-${row.group?.id ?? row.id}`}
                  className="inline-flex h-[15px] shrink-0 items-center rounded bg-brand/12 px-1 font-sans text-[9.5px] font-semibold leading-none text-brand"
                >
                  {isZh ? "群" : "Grp"}
                </span>
              ) : null}
              {row.dueBadge ? (
                <span
                  className={cn(
                    "inline-flex h-[15px] shrink-0 items-center rounded px-1 font-sans text-[9.5px] font-medium leading-none",
                    row.dueBadge.tone === "overdue"
                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      : row.dueBadge.tone === "soon"
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "bg-surface-hover text-foreground-muted",
                  )}
                >
                  {row.dueBadge.text}
                </span>
              ) : null}
              {ageLabel ? (
                <span
                  className={cn(
                    "shrink-0 font-mono text-[10px] tabular-nums text-foreground-muted",
                    folderMenuOpen
                      ? "hidden"
                      : "group-hover/imrow:hidden group-focus-within/imrow:hidden",
                  )}
                >
                  {ageLabel}
                </span>
              ) : null}
            </span>

            {/* Bottom row: status prefix + 1-line preview + unread badge */}
            <span className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-[11px] leading-tight text-foreground-muted">
                {prefix ? (
                  <span className={cn("mr-1", prefix.className)}>
                    {prefix.text}
                  </span>
                ) : null}
                <span>{previewBody}</span>
              </span>
              {row.unread ? (
                <span
                  data-testid={`desktop-im-unread-${row.id}`}
                  className={cn(
                    "inline-flex shrink-0 items-center justify-center rounded-full font-mono text-[9.5px] font-semibold leading-none text-white",
                    row.needsApproval ? "bg-amber-500" : "bg-red-500",
                    row.unreadCount > 1
                      ? "h-[16px] min-w-[16px] px-1"
                      : "size-2",
                  )}
                  aria-label={isZh ? "未读" : "Unread"}
                >
                  {row.unreadCount > 1
                    ? row.unreadCount > 99
                      ? "99+"
                      : row.unreadCount
                    : null}
                </span>
              ) : null}
            </span>
          </span>
        </UnstyledAction>

        {/* Row quick hover/context actions: Move to folder + Pin/Unpin */}
        <div
          onMouseEnter={onHoverLeave}
          className={cn(
            "absolute top-1 right-1 items-center gap-0.5 rounded-[6px] bg-card/95 p-0.5 shadow-xs",
            folderMenuOpen
              ? "inline-flex"
              : "hidden group-hover/imrow:inline-flex group-focus-within/imrow:inline-flex",
          )}
        >
          <Menu
            open={folderMenuOpen}
            onOpenChange={(open) =>
              setOpenFolderMenuRowId(open ? row.id : null)
            }
          >
            <MenuTrigger
              render={
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  data-testid={`desktop-im-folder-menu-${row.id}`}
                  aria-label={isZh ? "更多操作" : "More actions"}
                  title={isZh ? "更多操作（支持右键）" : "More actions (or right-click)"}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "h-5 w-5 rounded-[5px] text-foreground-muted hover:text-foreground",
                    assignedFolderId && "text-brand",
                  )}
                />
              }
            >
              <MoreHorizontal size={12} strokeWidth={2} />
            </MenuTrigger>
            <MenuPopup
              side="bottom"
              align="end"
              sideOffset={4}
              className="w-48"
              data-testid={`desktop-im-folder-menu-popup-${row.id}`}
            >
              {row.agent && onStartAgentThread ? (
                <MenuItem
                  data-testid={`desktop-im-agent-new-chat-${row.id}`}
                  onClick={() => onStartAgentThread(row.agent!)}
                >
                  <MessageSquarePlus size={12} />
                  <span>{isZh ? "新建会话" : "New chat"}</span>
                </MenuItem>
              ) : null}
              {row.agent && onOpenAgentProfile ? (
                <MenuItem
                  data-testid={`desktop-im-agent-profile-${row.id}`}
                  onClick={() => onOpenAgentProfile(row.agent!)}
                >
                  <SlidersHorizontal size={12} />
                  <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
                </MenuItem>
              ) : null}
              {row.thread && !row.agent && onRenameThread ? (
                <MenuItem
                  data-testid={`desktop-im-rename-thread-${row.id}`}
                  onClick={() => {
                    setRenameTarget(row.thread!);
                    setRenameDraft(row.thread!.title);
                  }}
                >
                  <Pencil size={12} />
                  <span>{isZh ? "修改标题" : "Rename"}</span>
                </MenuItem>
              ) : null}
              {(row.agent && (onStartAgentThread || onOpenAgentProfile)) ||
              (row.thread && !row.agent && onRenameThread) ? (
                <MenuSeparator />
              ) : null}
              {customFolders.folders.map((folder) => {
                const isAssigned = assignedFolderId === folder.id;
                return (
                  <MenuItem
                    key={folder.id}
                    data-testid={`desktop-im-folder-assign-${row.id}-${folder.id}`}
                    onClick={() => handleAssignRowToFolder(row.id, folder.id)}
                  >
                    <Folder size={12} className="text-brand/80" />
                    <span className="min-w-0 flex-1 truncate">
                      {folder.name}
                    </span>
                    {isAssigned ? (
                      <Check size={12} className="shrink-0 text-brand" />
                    ) : null}
                  </MenuItem>
                );
              })}
              {assignedFolderId ? (
                <MenuItem
                  data-testid={`desktop-im-folder-unassign-${row.id}`}
                  onClick={() => handleAssignRowToFolder(row.id, null)}
                >
                  <FolderMinus size={12} className="text-foreground-muted" />
                  <span>{isZh ? "移出当前分组" : "Remove from folder"}</span>
                </MenuItem>
              ) : null}
              {customFolders.folders.length > 0 || assignedFolderId ? (
                <MenuSeparator />
              ) : null}
              <MenuItem
                data-testid={`desktop-im-folder-new-move-${row.id}`}
                onClick={() => openCreateFolderDialog(row.id)}
              >
                <FolderPlus size={12} />
                <span>
                  {isZh ? "新建分组并移入…" : "New folder & move…"}
                </span>
              </MenuItem>
              {row.thread && !row.agent && onAdoptThread ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    data-testid={`desktop-im-adopt-thread-${row.id}`}
                    onClick={() => onAdoptThread(row.thread!)}
                  >
                    <Sparkles size={12} className="text-brand" />
                    <span>{isZh ? "提升为智能体" : "Promote to Agent"}</span>
                  </MenuItem>
                </>
              ) : null}
              {row.thread && !row.agent && onHandoffThread ? (
                <MenuItem
                  data-testid={`desktop-im-handoff-thread-${row.id}`}
                  onClick={() => onHandoffThread(row.thread!)}
                >
                  <UserCheck size={12} />
                  <span>{isZh ? "交给 Agent 接管…" : "Hand off to Agent…"}</span>
                </MenuItem>
              ) : null}
              {row.agent && onArchiveAgent ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    data-testid={`desktop-im-archive-agent-${row.id}`}
                    onClick={() => setArchiveAgentTarget(row.agent!)}
                  >
                    <Trash2 size={12} />
                    <span>{isZh ? "移除智能体" : "Remove Agent"}</span>
                  </MenuItem>
                </>
              ) : null}
              {row.thread && !row.agent && onDeleteThread ? (
                <>
                  <MenuSeparator />
                  <MenuItem
                    variant="destructive"
                    data-testid={`desktop-im-delete-thread-${row.id}`}
                    onClick={() => setDeleteThreadTarget(row.thread!)}
                  >
                    <Trash2 size={12} />
                    <span>{isZh ? "删除会话" : "Delete chat"}</span>
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>

          {canPin && pinTargetId ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              data-testid={`desktop-im-pin-${row.id}`}
              aria-label={
                row.pinned
                  ? isZh
                    ? "取消置顶"
                    : "Unpin"
                  : isZh
                    ? "置顶主线"
                    : "Pin main line"
              }
              title={
                row.pinned
                  ? isZh
                    ? "取消置顶"
                    : "Unpin"
                  : isZh
                    ? "置顶主线"
                    : "Pin main line"
              }
              onClick={(e) => {
                e.stopPropagation();
                onTogglePinThread?.(pinTargetId);
              }}
              className="h-5 w-5 rounded-[5px] text-foreground-muted hover:text-foreground"
            >
              {row.pinned ? (
                <PinOff size={11} strokeWidth={2} />
              ) : (
                <Pin size={11} strokeWidth={2} />
              )}
            </IconButton>
          ) : null}
        </div>
      </div>
    );
  };

  const renderSection = (section: ImInboxSection, index: number) => {
    const collapsed = isImInboxSectionCollapsed({
      sectionId: section.id,
      collapsedMap,
      query,
    });
    const isCustom = section.kind === "custom" && Boolean(section.folderId);
    const counterLabel =
      section.rows.length > 0
        ? `${section.onlineCount}/${section.rows.length}`
        : "0";

    return (
      <div
        key={section.id}
        data-testid={resolveSectionTestId(section)}
        data-collapsed={collapsed ? "true" : "false"}
        className={cn(
          "flex flex-col gap-0.5",
          index > 0 && "mt-0.5 border-t border-border-outline/50 pt-1",
        )}
      >
        <div className="group/sec relative flex items-center gap-0.5 rounded-md transition-colors hover:bg-surface-hover/70">
          <UnstyledAction
            data-testid={`desktop-im-section-toggle-${section.id}`}
            aria-expanded={!collapsed}
            onClick={() => handleToggleSection(section.id)}
            className="flex min-w-0 flex-1 items-center justify-between gap-1 px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <span className="flex min-w-0 flex-1 items-center gap-1">
              {collapsed ? (
                <ChevronRight
                  size={12}
                  strokeWidth={2}
                  className="shrink-0 text-foreground-muted"
                  aria-hidden="true"
                />
              ) : (
                <ChevronDown
                  size={12}
                  strokeWidth={2}
                  className="shrink-0 text-foreground-muted"
                  aria-hidden="true"
                />
              )}
              {section.kind === "pinned" ? (
                <Pin
                  size={10}
                  strokeWidth={2}
                  className="shrink-0 text-brand/80"
                  aria-hidden="true"
                />
              ) : section.kind === "custom" ? (
                <Folder
                  size={10.5}
                  strokeWidth={2}
                  className="shrink-0 text-brand/80"
                  aria-hidden="true"
                />
              ) : section.kind === "space" ? (
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: section.color || "#2563eb" }}
                />
              ) : section.kind === "groups" ? (
                <Users
                  size={10.5}
                  strokeWidth={2}
                  className="shrink-0 text-foreground-muted"
                  aria-hidden="true"
                />
              ) : null}
              <span className="min-w-0 truncate text-[11px] font-medium text-foreground-secondary">
                {section.title}
              </span>
              <span
                className="shrink-0 font-mono text-[10px] tabular-nums text-foreground-muted/85"
                title={
                  isZh
                    ? `在线 ${section.onlineCount} / 共 ${section.rows.length}`
                    : `${section.onlineCount} online / ${section.rows.length} total`
                }
              >
                {counterLabel}
              </span>
            </span>

            {collapsed ? (
              <span className="flex shrink-0 items-center gap-1">
                {section.dueUrgentCount > 0 ? (
                  <span
                    data-testid={`desktop-im-section-due-${section.id}`}
                    title={
                      section.overdueCount > 0
                        ? isZh
                          ? `${section.overdueCount} 项已逾期`
                          : `${section.overdueCount} overdue`
                        : isZh
                          ? `${section.dueUrgentCount} 项临近截止`
                          : `${section.dueUrgentCount} due soon`
                    }
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      section.overdueCount > 0
                        ? "bg-rose-500"
                        : "bg-amber-500",
                    )}
                  />
                ) : null}
                {section.approvalCount > 0 ? (
                  <span
                    data-testid={`desktop-im-section-approval-${section.id}`}
                    title={
                      isZh
                        ? `${section.approvalCount} 项等你拍板`
                        : `${section.approvalCount} needs approval`
                    }
                    className="inline-flex h-[15px] shrink-0 items-center rounded bg-amber-500/18 px-1 font-mono text-[9.5px] font-semibold leading-none text-amber-700 dark:text-amber-300"
                  >
                    {isZh
                      ? `拍板 ${section.approvalCount}`
                      : `!${section.approvalCount}`}
                  </span>
                ) : null}
                {section.unreadCount > 0 ? (
                  <span
                    data-testid={`desktop-im-section-unread-${section.id}`}
                    title={
                      isZh
                        ? `${section.unreadCount} 条未读`
                        : `${section.unreadCount} unread`
                    }
                    className="inline-flex h-[15px] min-w-[15px] shrink-0 items-center justify-center rounded-full bg-red-500 px-1 font-mono text-[9.5px] font-semibold leading-none text-white"
                  >
                    {section.unreadCount > 99 ? "99+" : section.unreadCount}
                  </span>
                ) : null}
              </span>
            ) : null}
          </UnstyledAction>

          {isCustom && section.folderId ? (
            <div className="hidden shrink-0 items-center gap-0.5 pr-1 group-hover/sec:inline-flex group-focus-within/sec:inline-flex">
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid={`desktop-im-folder-rename-${section.folderId}`}
                aria-label={isZh ? "重命名分组" : "Rename folder"}
                title={isZh ? "重命名分组" : "Rename folder"}
                onClick={(e) => {
                  e.stopPropagation();
                  openRenameFolderDialog(section.folderId!, section.title);
                }}
                className="h-5 w-5 rounded text-foreground-muted hover:text-foreground"
              >
                <Pencil size={10.5} strokeWidth={2} />
              </IconButton>
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid={`desktop-im-folder-delete-${section.folderId}`}
                aria-label={isZh ? "删除分组" : "Delete folder"}
                title={isZh ? "删除分组（对话不会丢失）" : "Delete folder"}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteFolder(section.folderId!);
                }}
                className="h-5 w-5 rounded text-foreground-muted hover:text-rose-600 dark:hover:text-rose-400"
              >
                <Trash2 size={10.5} strokeWidth={2} />
              </IconButton>
            </div>
          ) : null}
        </div>

        {!collapsed ? (
          section.rows.length > 0 ? (
            section.rows.map(renderRow)
          ) : (
            <div className="px-5 py-1.5 text-[11px] text-foreground-muted/80">
              {isZh
                ? "暂无对话，可悬停会话点击移入"
                : "Empty — move chats here from row menu"}
            </div>
          )
        ) : null}
      </div>
    );
  };

  const emptyMessage = (() => {
    if (query.trim()) {
      return isZh ? "没有匹配的对话" : "No matching chats";
    }
    if (filter === "approval") {
      return isZh ? "暂无待拍板事项" : "Nothing waiting for you";
    }
    if (filter === "unread") {
      return isZh ? "未读已全部清空" : "All caught up";
    }
    if (filter === "pinned") {
      return isZh ? "暂无置顶主线" : "No pinned chats yet";
    }
    return isZh ? "暂无对话消息" : "No conversations yet";
  })();

  const showEmptyState = visibleRows.length === 0 && sections.length === 0;

  return (
    <>
      <div
        className="flex min-h-0 flex-1 flex-col gap-1.5"
        data-testid="desktop-im-inbox"
        data-view-mode={viewMode}
      >
        {/* Compact Search Bar */}
        <div className="relative shrink-0 px-0.5">
          <Search
            size={12}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground-muted"
            aria-hidden="true"
          />
          <Input
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isZh ? "搜索智能体、群聊或对话…" : "Search chats, bots, groups…"
            }
            aria-label={isZh ? "搜索消息流" : "Search inbox"}
            data-testid="desktop-im-inbox-search"
            className="h-7 pl-6 pr-6 text-xs"
          />
          {query ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => setQuery("")}
              aria-label={isZh ? "清空搜索" : "Clear search"}
              className="absolute top-1/2 right-1.5 h-5 w-5 -translate-y-1/2 text-foreground-muted hover:text-foreground"
            >
              <X size={11} />
            </IconButton>
          ) : null}
        </div>

        {/* Single-row Filter Pills + QQ Grouping Toggle & New Folder */}
        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          <div
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            role="tablist"
            aria-label={isZh ? "消息筛选" : "Inbox filters"}
          >
            {filterPills.map((pill) => {
              const isActive = filter === pill.id;
              return (
                <UnstyledAction
                  key={pill.id}
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`desktop-im-filter-${pill.id}`}
                  data-active={isActive ? "true" : "false"}
                  onClick={() => setFilter(pill.id)}
                  className={cn(
                    "inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-full border px-1.5 text-[10.5px] font-medium whitespace-nowrap transition-colors",
                    isActive
                      ? pill.urgent
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "border-brand/40 bg-brand/15 text-brand"
                      : "border-border-outline bg-surface/60 text-foreground-muted hover:bg-surface-hover hover:text-foreground",
                  )}
                >
                  <span>{pill.label}</span>
                  {pill.count > 0 ? (
                    <span
                      data-testid={`desktop-im-filter-count-${pill.id}`}
                      className={cn(
                        "font-mono text-[10px] tabular-nums leading-none",
                        isActive
                          ? "opacity-95"
                          : pill.urgent
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-foreground-muted",
                      )}
                    >
                      {pill.count > 99 ? "99+" : pill.count}
                    </span>
                  ) : null}
                </UnstyledAction>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 border-l border-border-outline/60 pl-1">
            <UnstyledAction
              data-testid="desktop-im-grouping-toggle"
              aria-pressed={viewMode === "grouped"}
              title={
                viewMode === "grouped"
                  ? isZh
                    ? "当前：QQ 分组（点击切回时间流）"
                    : "QQ Groups (click for Stream)"
                  : isZh
                    ? "当前：时间流（点击切换 QQ 分组）"
                    : "Stream (click for QQ Groups)"
              }
              onClick={handleToggleViewMode}
              className={cn(
                "inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium whitespace-nowrap transition-colors",
                viewMode === "grouped"
                  ? "border-brand/40 bg-brand/12 text-brand"
                  : "border-border-outline bg-surface/60 text-foreground-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              {viewMode === "grouped" ? (
                <FolderTree size={11} strokeWidth={2} />
              ) : (
                <List size={11} strokeWidth={2} />
              )}
              <span>
                {viewMode === "grouped"
                  ? isZh
                    ? "分组"
                    : "Groups"
                  : isZh
                    ? "时间流"
                    : "Stream"}
              </span>
            </UnstyledAction>

            <IconButton
              variant="ghost"
              size="icon-xs"
              data-testid="desktop-im-new-folder"
              aria-label={isZh ? "新建分组" : "New folder"}
              title={isZh ? "新建分组" : "New folder"}
              onClick={() => openCreateFolderDialog(null)}
              className="h-[22px] w-[22px] shrink-0 rounded-md border border-border-outline bg-surface/60 text-foreground-muted hover:bg-surface-hover hover:text-foreground"
            >
              <FolderPlus size={11.5} strokeWidth={2} />
            </IconButton>
          </div>
        </div>

        {/* Collapsible QQ Drawer Sections */}
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-x-hidden overflow-y-auto pr-0.5">
          {showEmptyState ? (
            <div
              data-testid="desktop-im-inbox-empty"
              className="flex flex-1 flex-col items-center justify-center gap-1.5 px-3 py-8 text-center text-foreground-muted"
            >
              <Inbox size={18} strokeWidth={1.6} className="opacity-60" />
              <span className="text-xs font-medium">{emptyMessage}</span>
            </div>
          ) : (
            sections.map(renderSection)
          )}
        </div>
      </div>

      {/* Create / Rename Custom Folder Dialog (never window.prompt) */}
      <Dialog
        open={folderDialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setFolderDialog(null);
            setFolderNameDraft("");
          }
        }}
        maxWidth="sm"
        data-testid="desktop-im-folder-dialog"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={handleSubmitFolderDialog}
        >
          <DialogHeader>
            <DialogTitle>
              {folderDialog?.type === "rename"
                ? isZh
                  ? "重命名分组"
                  : "Rename Folder"
                : folderDialog?.assignRowId
                  ? isZh
                    ? "新建分组并移入对话"
                    : "New Folder & Move Chat"
                  : isZh
                    ? "新建对话分组"
                    : "Create Chat Folder"}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              value={folderNameDraft}
              onChange={(e) => setFolderNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              placeholder={
                isZh
                  ? "例如：重点客户 / 本周发版 / 常用助手"
                  : "e.g. VIP Clients / Weekly Release"
              }
              autoFocus
              data-testid="desktop-im-folder-name-input"
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFolderDialog(null);
                setFolderNameDraft("");
              }}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!folderNameDraft.trim()}
              data-testid="desktop-im-folder-dialog-submit"
            >
              {folderDialog?.type === "rename"
                ? isZh
                  ? "保存"
                  : "Save"
                : isZh
                  ? "创建"
                  : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Right-click context menu for Bots and Conversations */}
      {contextMenu ? (() => {
        const ctxRow = contextMenu.row;
        const ctxPinTargetId =
          ctxRow.thread?.id ?? ctxRow.agent?.terminalId ?? null;
        const ctxCanPin = Boolean(ctxPinTargetId && onTogglePinThread);
        const ctxAssignedFolderId =
          customFolders.assignments[ctxRow.id] ?? null;
        const menuPos = clampFloatingMenuPos(contextMenu.x, contextMenu.y);

        return (
          <FloatingMenuSurface
            data-testid="desktop-im-context-menu"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-[1000] max-h-[calc(100vh-16px)] min-w-[196px] overflow-y-auto"
            style={menuPos}
          >
            {ctxRow.agent && onStartAgentThread ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-agent-new-chat"
                onClick={() => {
                  const target = ctxRow.agent!;
                  setContextMenu(null);
                  onStartAgentThread(target);
                }}
              >
                <MessageSquarePlus strokeWidth={1.75} />
                <span>{isZh ? "新建会话" : "New chat"}</span>
              </FloatingMenuItem>
            ) : null}

            {ctxRow.agent && onOpenAgentProfile ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-agent-profile"
                onClick={() => {
                  const target = ctxRow.agent!;
                  setContextMenu(null);
                  onOpenAgentProfile(target);
                }}
              >
                <SlidersHorizontal strokeWidth={1.75} />
                <span>{isZh ? "档案与记忆" : "Profile & Memory"}</span>
              </FloatingMenuItem>
            ) : null}

            {ctxCanPin && ctxPinTargetId ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-pin"
                onClick={() => {
                  setContextMenu(null);
                  onTogglePinThread?.(ctxPinTargetId);
                }}
              >
                {ctxRow.pinned ? (
                  <PinOff strokeWidth={1.75} />
                ) : (
                  <Pin strokeWidth={1.75} />
                )}
                <span>
                  {ctxRow.pinned
                    ? isZh
                      ? "取消置顶"
                      : "Unpin"
                    : isZh
                      ? "置顶主线"
                      : "Pin main line"}
                </span>
              </FloatingMenuItem>
            ) : null}

            {ctxRow.thread && !ctxRow.agent && onRenameThread ? (
              <FloatingMenuItem
                data-testid="desktop-im-ctx-rename"
                onClick={() => {
                  const target = ctxRow.thread!;
                  setContextMenu(null);
                  setRenameTarget(target);
                  setRenameDraft(target.title);
                }}
              >
                <Pencil strokeWidth={1.75} />
                <span>{isZh ? "修改标题" : "Rename"}</span>
              </FloatingMenuItem>
            ) : null}

            <MenuSeparator />
            <div className="px-2 py-1 text-[11px] font-medium text-foreground-muted">
              {isZh ? "移入分组" : "Move to folder"}
            </div>
            {customFolders.folders.map((folder) => {
              const isAssigned = ctxAssignedFolderId === folder.id;
              return (
                <FloatingMenuItem
                  key={folder.id}
                  onClick={() => {
                    setContextMenu(null);
                    handleAssignRowToFolder(ctxRow.id, folder.id);
                  }}
                >
                  <Check
                    size={13}
                    strokeWidth={2}
                    className={cn(
                      "shrink-0",
                      isAssigned ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="truncate">{folder.name}</span>
                </FloatingMenuItem>
              );
            })}
            <FloatingMenuItem
              onClick={() => {
                setContextMenu(null);
                openCreateFolderDialog(ctxRow.id);
              }}
            >
              <FolderPlus strokeWidth={1.75} />
              <span>{isZh ? "新建分组并移入…" : "New folder & move…"}</span>
            </FloatingMenuItem>
            {ctxAssignedFolderId ? (
              <FloatingMenuItem
                onClick={() => {
                  setContextMenu(null);
                  handleAssignRowToFolder(ctxRow.id, null);
                }}
              >
                <FolderMinus strokeWidth={1.75} />
                <span>{isZh ? "移出当前分组" : "Remove from folder"}</span>
              </FloatingMenuItem>
            ) : null}

            {ctxRow.thread && !ctxRow.agent && (onAdoptThread || onHandoffThread) ? (
              <>
                <MenuSeparator />
                {onAdoptThread ? (
                  <FloatingMenuItem
                    data-testid="desktop-im-ctx-adopt"
                    onClick={() => {
                      const target = ctxRow.thread!;
                      setContextMenu(null);
                      onAdoptThread(target);
                    }}
                  >
                    <Sparkles strokeWidth={1.75} />
                    <span>{isZh ? "提升为智能体" : "Promote to Agent"}</span>
                  </FloatingMenuItem>
                ) : null}
                {onHandoffThread ? (
                  <FloatingMenuItem
                    data-testid="desktop-im-ctx-handoff"
                    onClick={() => {
                      const target = ctxRow.thread!;
                      setContextMenu(null);
                      onHandoffThread(target);
                    }}
                  >
                    <UserCheck strokeWidth={1.75} />
                    <span>{isZh ? "交给 Agent 接管…" : "Hand off to Agent…"}</span>
                  </FloatingMenuItem>
                ) : null}
              </>
            ) : null}

            {ctxRow.agent && onArchiveAgent ? (
              <>
                <MenuSeparator />
                <FloatingMenuItem
                  variant="destructive"
                  data-testid="desktop-im-ctx-archive-agent"
                  onClick={() => {
                    const target = ctxRow.agent!;
                    setContextMenu(null);
                    setArchiveAgentTarget(target);
                  }}
                >
                  <Trash2 strokeWidth={1.75} />
                  <span>{isZh ? "移除智能体" : "Remove Agent"}</span>
                </FloatingMenuItem>
              </>
            ) : null}

            {ctxRow.thread && !ctxRow.agent && onDeleteThread ? (
              <>
                <MenuSeparator />
                <FloatingMenuItem
                  variant="destructive"
                  data-testid="desktop-im-ctx-delete-thread"
                  onClick={() => {
                    const target = ctxRow.thread!;
                    setContextMenu(null);
                    setDeleteThreadTarget(target);
                  }}
                >
                  <Trash2 strokeWidth={1.75} />
                  <span>{isZh ? "删除会话" : "Delete chat"}</span>
                </FloatingMenuItem>
              </>
            ) : null}
          </FloatingMenuSurface>
        );
      })() : null}

      {/* Rename Conversation Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        maxWidth="sm"
        data-testid="desktop-im-rename-thread-dialog"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            const next = renameDraft.trim();
            if (renameTarget && next && onRenameThread) {
              onRenameThread(renameTarget, next);
            }
            setRenameTarget(null);
          }}
        >
          <DialogHeader>
            <DialogTitle>{isZh ? "修改会话标题" : "Rename chat"}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Input
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && isImeComposingEvent(e)) {
                  e.preventDefault();
                }
              }}
              autoFocus
              data-testid="desktop-im-rename-thread-input"
            />
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenameTarget(null)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              disabled={!renameDraft.trim()}
            >
              {isZh ? "保存" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>

      {/* Confirm Delete Conversation Dialog */}
      <Dialog
        open={Boolean(deleteThreadTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteThreadTarget(null);
        }}
        maxWidth="sm"
        data-testid="desktop-im-delete-thread-dialog"
      >
        <DialogHeader>
          <DialogTitle>{isZh ? "删除会话" : "Delete conversation"}</DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要删除「${cleanConversationTitle(deleteThreadTarget?.title ?? "") || deleteThreadTarget?.ref || ""}」吗？删除后将结束并移除此会话，无法撤销。`
              : `Delete "${cleanConversationTitle(deleteThreadTarget?.title ?? "") || deleteThreadTarget?.ref || ""}"? This ends and removes the conversation and cannot be undone.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDeleteThreadTarget(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="desktop-im-delete-thread-confirm"
            onClick={() => {
              if (!deleteThreadTarget) return;
              const target = deleteThreadTarget;
              setDeleteThreadTarget(null);
              onDeleteThread?.(target);
            }}
          >
            {isZh ? "确认删除" : "Delete"}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Confirm Archive / Remove Agent Dialog */}
      <Dialog
        open={Boolean(archiveAgentTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveAgentTarget(null);
        }}
        maxWidth="sm"
        data-testid="desktop-im-archive-agent-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "移除智能体" : "Remove Agent"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? `确定要将智能体「${archiveAgentTarget?.name ?? ""}」从当前团队移除（归档）吗？`
              : `Remove (archive) agent "${archiveAgentTarget?.name ?? ""}" from your team?`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setArchiveAgentTarget(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            autoFocus
            data-testid="desktop-im-archive-agent-confirm"
            onClick={() => {
              if (!archiveAgentTarget) return;
              const target = archiveAgentTarget;
              setArchiveAgentTarget(null);
              void onArchiveAgent?.(target);
            }}
          >
            {isZh ? "确认移除" : "Remove"}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
