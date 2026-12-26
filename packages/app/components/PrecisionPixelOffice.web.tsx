import React, { Suspense, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Briefcase,
  Building2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Crown,
  Loader2,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import type { CloudTeamMember } from "@/lib/cloudClient";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  dormantPtyTerminalIdForBot,
  resolveBotActiveThreadId,
} from "@/lib/botRuntimeMode";
import {
  filterAgentsForFocusMode,
  isAgentPinned,
  partitionCompactAgentThreads,
} from "@/lib/pinnedUnreadFocus";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import {
  filterAgentsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import {
  ActionChip,
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  PaneLoading,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  StatusDot,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";
import {
  cleanConversationTitle,
  ConversationAgentLogo,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import { PrecisionBotSkillsSection } from "./PrecisionBotSkillsSection.web";
import type { AgentWorkspaceTab } from "./PrecisionAgentWorkspace.web";
import {
  resolveThreadDotVariant,
  type PrecisionAgentMember,
} from "./PrecisionDesktopShell.web";
import { lazyComponent } from "@/lib/lazyWithReload";
const PrecisionTeamOpsDashboard = lazyComponent(() =>
  import("./PrecisionTeamOpsDashboard.web").then((m) => ({
    default: m.PrecisionTeamOpsDashboard,
  })),
);

export const PIXEL_OFFICE_ALL_SPACE_ID = "__all__";
export const PIXEL_OFFICE_UNASSIGNED_SPACE_ID = "__unassigned__";

const SPACE_COLOR_PRESETS = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#e11d48",
  "#0891b2",
] as const;

export interface PixelOfficeAgentCounts {
  working: number;
  waiting: number;
  idle: number;
  offline: number;
  total: number;
}

export interface PixelAgentSeat {
  deskX: number;
  deskY: number;
  agentX: number;
  agentY: number;
  inLounge: boolean;
}

export type AgentRosterStatusFilter =
  | "all"
  | "focus"
  | "waiting"
  | "working"
  | "idle"
  | "offline";

export function filterAgentsBySpace(
  agents: readonly PrecisionAgentMember[],
  spaceId: string,
): PrecisionAgentMember[] {
  if (!spaceId || spaceId === PIXEL_OFFICE_ALL_SPACE_ID) {
    return [...agents];
  }
  if (spaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID) {
    return agents.filter((a) => !a.spaceId);
  }
  return agents.filter((a) => a.spaceId === spaceId);
}

export function computeOfficeAgentCounts(
  agents: readonly PrecisionAgentMember[],
): PixelOfficeAgentCounts {
  let working = 0;
  let waiting = 0;
  let idle = 0;
  let offline = 0;
  for (const agent of agents) {
    if (agent.status === "working") working += 1;
    else if (agent.status === "waiting") waiting += 1;
    else if (agent.status === "offline") offline += 1;
    else idle += 1;
  }
  return { working, waiting, idle, offline, total: agents.length };
}

/**
 * Legacy helper retained for backwards compatibility with existing callers/tests.
 */
export function computePixelAgentSeat(
  index: number,
  status: PrecisionAgentMember["status"],
): PixelAgentSeat {
  const cols = 3;
  const col = index % cols;
  const row = Math.floor(index / cols) % 2;
  const deskX = 24 + col * 78;
  const deskY = 78 + row * 78;
  const inLounge = status === "idle" || status === "offline";
  const loungeCol = index % 2;
  const loungeRow = Math.floor(index / 2) % 3;
  const loungeX = 278 + loungeCol * 38;
  const loungeY = 144 + loungeRow * 28;
  return {
    deskX,
    deskY,
    agentX: inLounge ? loungeX : deskX + 20,
    agentY: inLounge ? loungeY : deskY + 18,
    inLounge,
  };
}

function agentStatusPriority(status: PrecisionAgentMember["status"]): number {
  switch (status) {
    case "waiting":
      return 3;
    case "working":
      return 2;
    case "idle":
      return 1;
    case "offline":
    default:
      return 0;
  }
}

export function collectAgentThreads(
  agent: PrecisionAgentMember,
  threads: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord[] {
  const dormantPtyId = dormantPtyTerminalIdForBot(agent);
  const primaryId = resolveBotActiveThreadId(agent);
  const ids = new Set<string>();
  if (primaryId) ids.add(primaryId);
  if (agent.structuredSessionId) ids.add(agent.structuredSessionId);
  if (agent.terminalId && agent.terminalId !== dormantPtyId) {
    ids.add(agent.terminalId);
  }
  for (const id of agent.sessionIds ?? []) {
    if (id && id !== dormantPtyId) ids.add(id);
  }
  const rank = (rec: LocalAgentTaskRecord): number => {
    const live = agent.sessionStatuses?.[rec.id];
    if (live === "waiting" || rec.status === "in-review") return 2;
    if (live === "working") return 1;
    return 0;
  };
  return threads
    .filter((t) => ids.has(t.id))
    .sort((a, b) => {
      // Keep the Bot's primary session anchored first so temporary handoff/question
      // sessions never push the main conversation out of view.
      const aPrimary = a.id === primaryId;
      const bPrimary = b.id === primaryId;
      if (aPrimary !== bPrimary) return aPrimary ? -1 : 1;
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return rb - ra;
      return b.updatedAt - a.updatedAt;
    });
}

/**
 * Resolve the primary conversation to open when clicking a Bot's top row:
 * prefers the bound `structuredSessionId` when running in structured mode,
 * otherwise its canonical primary terminal (`agent.terminalId`) so
 * temporary handoff/question threads never hijack the main row click.
 */
export function resolveAgentPrimaryThread(
  agent: PrecisionAgentMember,
  threads: readonly LocalAgentTaskRecord[],
): LocalAgentTaskRecord | null {
  const primaryId = resolveBotActiveThreadId(agent);
  if (primaryId) {
    const primary = threads.find((t) => t.id === primaryId);
    if (primary) return primary;
  }
  return collectAgentThreads(agent, threads)[0] ?? null;
}

/**
 * Sort AI employees so agents needing user decisions float first, followed by
 * actively working agents, idle agents, and offline agents — tie-broken by most
 * recent thread activity.
 */
export function sortAgentsByPriority(
  agents: readonly PrecisionAgentMember[],
  threads: readonly LocalAgentTaskRecord[] = [],
): PrecisionAgentMember[] {
  const latestByAgent = new Map<string, number>();
  for (const agent of agents) {
    const matched = collectAgentThreads(agent, threads);
    latestByAgent.set(
      agent.id,
      matched.reduce((max, t) => Math.max(max, t.updatedAt), 0),
    );
  }
  return [...agents].sort((a, b) => {
    const pa = agentStatusPriority(a.status);
    const pb = agentStatusPriority(b.status);
    if (pa !== pb) return pb - pa;
    const ta = latestByAgent.get(a.id) ?? 0;
    const tb = latestByAgent.get(b.id) ?? 0;
    if (ta !== tb) return tb - ta;
    return a.name.localeCompare(b.name);
  });
}

function statusDotTone(status: PrecisionAgentMember["status"]): StatusDotTone {
  switch (status) {
    case "working":
      return "online";
    case "waiting":
      return "wa";
    case "offline":
      return "offline";
    case "idle":
    default:
      return "idle";
  }
}

function statusBadgeVariant(
  status: PrecisionAgentMember["status"],
): "success" | "warning" | "secondary" | "outline" {
  switch (status) {
    case "working":
      return "success";
    case "waiting":
      return "warning";
    case "offline":
      return "outline";
    case "idle":
    default:
      return "secondary";
  }
}

function statusLabel(
  status: PrecisionAgentMember["status"],
  isZh: boolean,
): string {
  switch (status) {
    case "working":
      return isZh ? "工作中" : "Working";
    case "waiting":
      return isZh ? "等你确认" : "Needs you";
    case "offline":
      return isZh ? "离线" : "Offline";
    case "idle":
    default:
      return isZh ? "空闲" : "Idle";
  }
}

export interface PrecisionPixelOfficeProps {
  agents: readonly PrecisionAgentMember[];
  /** True while the initial Hub bootstrap/agents sync is still in flight. */
  hubLoading?: boolean;
  spaces?: readonly SpaceInfo[];
  /** Unified local + Offdesk Cloud spaces (takes precedence over raw `spaces` when provided). */
  unifiedSpaces?: readonly UnifiedSpace[];
  /** Top-level Org display name (e.g. "Zalify" from Better Auth Org, or user-customized HQ name). */
  orgName?: string;
  onRenameOrg?: (nextName: string) => void;
  threads?: readonly LocalAgentTaskRecord[];
  selectedSpaceId?: string;
  onSelectSpace?: (spaceId: string) => void;
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  onMoveAgentToSpace?: (agentId: string, spaceId: string | null) => Promise<void>;
  cloudSignedIn?: boolean;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<unknown>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  /** Controlled selected agent ID (kept in sync with Desktop/Foldable shell). */
  selectedAgentId?: string | null;
  /** Currently active thread ID (highlighted inside the compact mobile Agent session tree). */
  activeThreadId?: string | null;
  /** Start a new session for the given Agent directly from the mobile session tree. */
  onStartAgentThread?: (
    agent: PrecisionAgentMember,
  ) => Promise<LocalAgentTaskRecord | null | void> | void;
  /** Optional initial sub-tab when rendering the embedded workspace. */
  workspaceInitialTab?: AgentWorkspaceTab;
  /** When provided, the right Master-Detail column renders the selected Agent's live Chat directly instead of the topic-card overview. */
  renderDirectChat?: (ctx: {
    agent: PrecisionAgentMember;
    threads: LocalAgentTaskRecord[];
  }) => React.ReactNode;
  /** Render the full 1:N Agent Workspace directly in the Master-Detail right pane. */
  renderAgentWorkspace?: (ctx: {
    agent: PrecisionAgentMember;
    initialTab?: AgentWorkspaceTab;
    onOpenThread: (record: LocalAgentTaskRecord) => void;
    onEnterThreadMode: () => void;
  }) => React.ReactNode;
  /** Open a specific conversation directly from the embedded Agent Workspace. */
  onOpenThread?: (record: LocalAgentTaskRecord) => void;
  /** Switch directly into thread view (used after creating a new session without re-resolving stale closures). */
  onEnterThreadMode?: () => void;
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  onOpenAgentWorkspace: (agent: PrecisionAgentMember) => void;
  onOpenAgentChat: (agent: PrecisionAgentMember) => void;
  onNewAgent?: () => void;
  onNewTask?: () => void;
  /** Phone single-column mode: tapping an employee navigates to full-screen workspace. */
  compact?: boolean;
  /** Controlled compact search bar open state (phone mode). */
  compactSearchOpen?: boolean;
  /** Callback when compact search bar open state changes. */
  onCompactSearchOpenChange?: (open: boolean) => void;
  /** Hide the inline "+ New" button in compact mode when the parent header provides it. */
  hideCompactNewButton?: boolean;
  /** Hub-synced pinned thread IDs (used for Focus filtering & pin indicators). */
  pinnedThreadIds?: readonly string[];
  /** Optional callback to toggle pin state for a thread. */
  onTogglePinThread?: (threadId: string) => void;
  className?: string;
}

/**
 * Agents Team Workbench (Master-Detail layout aligned with Tasks UI):
 * - Left column: single h-12 Space strip, search + status filter + New Agent, and live
 *   priority-sorted AI employee roster showing active task/session context at a glance.
 * - Right column (Foldable & Desktop): directly embeds the selected AI employee's full
 *   1:N Workspace (parallel conversations, quick assignment, tasks, dossier & artifacts)
 *   with inline Space switcher & quick Open Chat button — zero unnecessary jumps.
 */
export function PrecisionPixelOffice({
  agents,
  hubLoading = false,
  spaces = [],
  unifiedSpaces,
  orgName,
  onRenameOrg,
  threads = [],
  selectedSpaceId: controlledSpaceId,
  onSelectSpace,
  onCreateSpace,
  onMoveAgentToSpace,
  cloudSignedIn = false,
  onPromoteSpaceToCloud,
  cloudTeamMembers = [],
  selectedAgentId: controlledAgentId,
  activeThreadId = null,
  onStartAgentThread,
  workspaceInitialTab = "sessions",
  renderDirectChat,
  renderAgentWorkspace,
  onOpenThread,
  onEnterThreadMode,
  onSelectAgent,
  onOpenAgentWorkspace,
  onOpenAgentChat,
  onNewAgent,
  onNewTask,
  compact = false,
  compactSearchOpen,
  onCompactSearchOpenChange,
  hideCompactNewButton = false,
  pinnedThreadIds = [],
  onTogglePinThread,
  className,
}: PrecisionPixelOfficeProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const resolvedOrgName = orgName?.trim() || (isZh ? "我的总部" : "My HQ");

  const resolvedSpaces = useMemo<UnifiedSpace[]>(() => {
    if (unifiedSpaces && unifiedSpaces.length > 0) return [...unifiedSpaces];
    return spaces.map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color || "#2563eb",
      kind: "local" as const,
      localSpaceId: s.id,
      cloudListId: null,
      cloudListKey: null,
      orgId: null,
      orgName: null,
      orgSlug: null,
      openTaskCount: 0,
    }));
  }, [spaces, unifiedSpaces]);

  const [internalSpaceId, setInternalSpaceId] = useState<string>(
    PIXEL_OFFICE_ALL_SPACE_ID,
  );
  const activeSpaceId = controlledSpaceId ?? internalSpaceId;
  const setActiveSpace = (next: string) => {
    if (controlledSpaceId === undefined) setInternalSpaceId(next);
    onSelectSpace?.(next);
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [internalCompactSearchOpen, setInternalCompactSearchOpen] =
    useState(false);
  const effectiveCompactSearchOpen =
    compactSearchOpen !== undefined
      ? compactSearchOpen
      : internalCompactSearchOpen;
  const setEffectiveCompactSearchOpen = (next: boolean) => {
    if (compactSearchOpen === undefined) {
      setInternalCompactSearchOpen(next);
    }
    onCompactSearchOpenChange?.(next);
  };
  const [statusFilter, setStatusFilter] =
    useState<AgentRosterStatusFilter>("all");
  const [expandedAgentIds, setExpandedAgentIds] = useState<
    Record<string, boolean>
  >({});
  const [expandedMoreAgentIds, setExpandedMoreAgentIds] = useState<
    Record<string, boolean>
  >({});
  const [viewMode, setViewMode] = useState<"agents" | "ops">("agents");
  const [internalSelectedAgentId, setInternalSelectedAgentId] = useState<
    string | null
  >(null);
  const activeSelectedAgentId =
    controlledAgentId !== undefined
      ? controlledAgentId
      : internalSelectedAgentId;

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Org rename dialog state
  const [renameOrgOpen, setRenameOrgOpen] = useState(false);
  const [orgNameDraft, setOrgNameDraft] = useState(resolvedOrgName);

  // Create Space dialog state
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [spaceColor, setSpaceColor] = useState<string>(SPACE_COLOR_PRESETS[0]);
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [spaceError, setSpaceError] = useState<string | null>(null);

  // Move agent to space state
  const [movingAgentId, setMovingAgentId] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  // Promote local space to Cloud state
  const [promotingSpaceId, setPromotingSpaceId] = useState<string | null>(null);
  const [promoteNotice, setPromoteNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const spaceById = useMemo(() => {
    const map = new Map<string, UnifiedSpace>();
    for (const s of resolvedSpaces) {
      map.set(s.id, s);
      if (s.localSpaceId) map.set(s.localSpaceId, s);
      if (s.cloudListId) map.set(s.cloudListId, s);
    }
    return map;
  }, [resolvedSpaces]);

  const activeSpaceObj = useMemo(
    () =>
      activeSpaceId === PIXEL_OFFICE_ALL_SPACE_ID ||
      activeSpaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID
        ? null
        : (resolvedSpaces.find((s) => s.id === activeSpaceId) ?? null),
    [activeSpaceId, resolvedSpaces],
  );

  // Agents in the active Space (before search/status filter)
  const spaceScopedAgents = useMemo(() => {
    const scoped =
      activeSpaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID
        ? agents.filter((a) => !a.spaceId)
        : filterAgentsByUnifiedScope(agents, activeSpaceId, resolvedSpaces);
    return sortAgentsByPriority(scoped, threads);
  }, [activeSpaceId, agents, resolvedSpaces, threads]);

  const counts = useMemo(
    () => computeOfficeAgentCounts(spaceScopedAgents),
    [spaceScopedAgents],
  );

  const pinnedSet = useMemo(() => new Set(pinnedThreadIds), [pinnedThreadIds]);

  const unreadCount = useMemo(
    () => spaceScopedAgents.filter((a) => Boolean(a.unread)).length,
    [spaceScopedAgents],
  );

  const focusAgents = useMemo(
    () =>
      filterAgentsForFocusMode({
        agents: spaceScopedAgents,
        pinnedThreadIds,
      }),
    [pinnedThreadIds, spaceScopedAgents],
  );

  const showFocusChip =
    pinnedThreadIds.length > 0 || counts.waiting > 0 || unreadCount > 0;
  const effectiveStatusFilter: AgentRosterStatusFilter =
    statusFilter === "focus" && !showFocusChip ? "all" : statusFilter;

  // Pre-compute each agent's threads & active counts for crisp roster rendering
  const agentMetaById = useMemo(() => {
    const map = new Map<
      string,
      {
        threads: LocalAgentTaskRecord[];
        activeCount: number;
        totalSessions: number;
        latestThread: LocalAgentTaskRecord | null;
      }
    >();
    for (const agent of spaceScopedAgents) {
      const matched = collectAgentThreads(agent, threads);
      let activeCount = 0;
      for (const rec of matched) {
        const live = agent.sessionStatuses?.[rec.id];
        if (
          live === "working" ||
          live === "waiting" ||
          rec.status === "in-review"
        ) {
          activeCount += 1;
        }
      }
      // Match PrecisionAgentWorkspace's exact chat count (rendered threads) so the
      // roster badge and right-hand workspace header never disagree.
      const totalSessions = matched.length;
      map.set(agent.id, {
        threads: matched,
        activeCount,
        totalSessions,
        latestThread: matched[0] ?? null,
      });
    }
    return map;
  }, [spaceScopedAgents, threads]);

  // Filtered list by status chip + search query
  const visibleAgents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base =
      effectiveStatusFilter === "focus"
        ? focusAgents
        : spaceScopedAgents.filter(
            (agent) =>
              effectiveStatusFilter === "all" ||
              agent.status === effectiveStatusFilter,
          );
    if (!q) return base;
    return base.filter((agent) => {
      const meta = agentMetaById.get(agent.id);
      const latestTitle = meta?.latestThread
        ? cleanConversationTitle(meta.latestThread.title).toLowerCase()
        : "";
      const latestRef = (
        (meta?.latestThread &&
          agent.sessionTaskRefs?.[meta.latestThread.id]) ||
        meta?.latestThread?.ref ||
        ""
      ).toLowerCase();
      return (
        agent.name.toLowerCase().includes(q) ||
        (agent.handle ?? "").toLowerCase().includes(q) ||
        (agent.role ?? "").toLowerCase().includes(q) ||
        (agent.engine ?? "").toLowerCase().includes(q) ||
        latestTitle.includes(q) ||
        latestRef.includes(q)
      );
    });
  }, [
    agentMetaById,
    effectiveStatusFilter,
    focusAgents,
    searchQuery,
    spaceScopedAgents,
  ]);

  const selectedAgent = useMemo(() => {
    if (visibleAgents.length === 0) return null;
    if (activeSelectedAgentId) {
      const found = visibleAgents.find((a) => a.id === activeSelectedAgentId);
      if (found) return found;
    }
    return visibleAgents[0] ?? null;
  }, [activeSelectedAgentId, visibleAgents]);

  const selectedAgentMeta = selectedAgent
    ? agentMetaById.get(selectedAgent.id)
    : undefined;

  const hasUnassigned = useMemo(
    () => resolvedSpaces.length > 0 && agents.some((a) => !a.spaceId),
    [agents, resolvedSpaces.length],
  );

  const handleSelectRow = (agent: PrecisionAgentMember) => {
    if (controlledAgentId === undefined) {
      setInternalSelectedAgentId(agent.id);
    }
    onSelectAgent?.(agent);
    if (compact) {
      onOpenAgentWorkspace(agent);
    }
  };

  const handleCreateSpaceSubmit = async () => {
    const trimmed = spaceName.trim();
    if (!trimmed || !onCreateSpace || creatingSpace) return;
    setCreatingSpace(true);
    setSpaceError(null);
    try {
      const created = await onCreateSpace({ name: trimmed, color: spaceColor });
      setSpaceName("");
      setNewSpaceOpen(false);
      if (created && created.id) {
        setActiveSpace(created.id);
      }
    } catch (err) {
      setSpaceError(
        err instanceof Error
          ? err.message
          : isZh
            ? "创建空间失败"
            : "Failed to create space",
      );
    } finally {
      setCreatingSpace(false);
    }
  };

  const handleMoveSpaceChange = async (nextVal: string) => {
    if (!selectedAgent || !onMoveAgentToSpace) return;
    const targetSpaceId =
      nextVal === PIXEL_OFFICE_UNASSIGNED_SPACE_ID ? null : nextVal;
    const prevSpaceId = selectedAgent.spaceId ?? null;
    if (targetSpaceId === prevSpaceId) return;
    setMovingAgentId(selectedAgent.id);
    setMoveError(null);
    try {
      await onMoveAgentToSpace(selectedAgent.id, targetSpaceId);
    } catch (err) {
      setMoveError(
        err instanceof Error
          ? err.message
          : isZh
            ? "切换空间失败"
            : "Failed to move agent",
      );
    } finally {
      setMovingAgentId(null);
    }
  };

  const statusChips: {
    id: AgentRosterStatusFilter;
    label: string;
    count: number;
    toneClass?: string;
  }[] = [
    {
      id: "all",
      label: isZh ? "全部" : "All",
      count: counts.total,
    },
    ...(showFocusChip
      ? [
          {
            id: "focus" as const,
            label: isZh ? "聚焦" : "Focus",
            count: focusAgents.length,
            toneClass: "text-brand",
          },
        ]
      : []),
    ...(counts.waiting > 0
      ? [
          {
            id: "waiting" as const,
            label: isZh ? "等你确认" : "Needs you",
            count: counts.waiting,
            toneClass: "text-amber-600 dark:text-amber-400",
          },
        ]
      : []),
    {
      id: "working",
      label: isZh ? "工作中" : "Working",
      count: counts.working,
      toneClass: "text-emerald-600 dark:text-emerald-400",
    },
    ...(counts.idle > 0
      ? [
          {
            id: "idle" as const,
            label: isZh ? "空闲" : "Idle",
            count: counts.idle,
          },
        ]
      : []),
    ...(counts.offline > 0
      ? [
          {
            id: "offline" as const,
            label: isZh ? "离线" : "Offline",
            count: counts.offline,
          },
        ]
      : []),
  ];

  const handleWorkspaceOpenThread = (record: LocalAgentTaskRecord) => {
    if (onOpenThread) {
      onOpenThread(record);
    } else if (selectedAgent) {
      onOpenAgentChat(selectedAgent);
    }
  };

  const opsSpaceId = activeSpaceObj
    ? (activeSpaceObj.localSpaceId ?? activeSpaceObj.id)
    : null;
  const opsSpaceName = activeSpaceObj ? activeSpaceObj.name : resolvedOrgName;

  const showSearchRow =
    !compact || effectiveCompactSearchOpen || searchQuery.trim().length > 0;

  const renderSpaceStrip = () => (
    <div
      aria-label={isZh ? "空间筛选" : "Spaces"}
      className={cn(
        "flex shrink-0 items-center gap-1.5 border-b border-border-outline/70 bg-background-secondary px-2.5",
        compact ? "h-10" : "h-12",
      )}
    >
      <div className="scrollbar-hidden flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 pr-2">
        <ActionChip
          active={activeSpaceId === PIXEL_OFFICE_ALL_SPACE_ID}
          onClick={() => setActiveSpace(PIXEL_OFFICE_ALL_SPACE_ID)}
          data-testid="pixel-office-space-all"
          className={cn(
            "h-7 shrink-0 items-center rounded-lg px-2 leading-none",
            activeSpaceId === PIXEL_OFFICE_ALL_SPACE_ID
              ? "font-semibold"
              : "border-transparent bg-transparent",
          )}
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-foreground text-[9.5px] font-bold text-background">
            {(resolvedOrgName[0] ?? "O").toUpperCase()}
          </span>
          <span className="max-w-[92px] truncate leading-none">
            {resolvedOrgName}
          </span>
          <span className="font-mono text-[11px] leading-none text-foreground-muted">
            {agents.length}
          </span>
        </ActionChip>

        {resolvedSpaces.map((space) => {
          const count = filterAgentsByUnifiedScope(
            agents,
            space.id,
            resolvedSpaces,
          ).length;
          const isSel = activeSpaceId === space.id;
          return (
            <ActionChip
              key={space.id}
              active={isSel}
              onClick={() => setActiveSpace(space.id)}
              data-testid={`pixel-office-space-${space.id}`}
              className={cn(
                "h-7 shrink-0 items-center rounded-lg px-2 leading-none",
                isSel ? "font-semibold" : "border-transparent bg-transparent",
              )}
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: space.color || "#2563eb" }}
              />
              <span className="max-w-[88px] truncate leading-none">
                {space.name}
              </span>
              {space.kind === "cloud" ? (
                <Cloud size={10.5} className="shrink-0 text-brand" />
              ) : null}
              <span className="font-mono text-[11px] leading-none text-foreground-muted">
                {count}
              </span>
            </ActionChip>
          );
        })}

        {hasUnassigned ? (
          <ActionChip
            active={activeSpaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID}
            onClick={() => setActiveSpace(PIXEL_OFFICE_UNASSIGNED_SPACE_ID)}
            data-testid="pixel-office-space-unassigned"
            className={cn(
              "h-7 shrink-0 items-center rounded-lg px-2 leading-none",
              activeSpaceId === PIXEL_OFFICE_UNASSIGNED_SPACE_ID
                ? "font-semibold"
                : "border-transparent bg-transparent",
            )}
          >
            <span className="leading-none">{isZh ? "未分组" : "Unassigned"}</span>
            <span className="font-mono text-[11px] leading-none text-foreground-muted">
              {agents.filter((a) => !a.spaceId).length}
            </span>
          </ActionChip>
        ) : null}
      </div>

      <div
        className="flex shrink-0 items-center gap-0.5 border-l border-border-outline/60 pl-1.5"
        data-testid="pixel-office-space-actions"
      >
        <ActionChip
          active={viewMode === "ops"}
          tone={viewMode === "ops" ? "brand" : "default"}
          onClick={() =>
            setViewMode((prev) => (prev === "ops" ? "agents" : "ops"))
          }
          data-testid="pixel-office-ops-toggle"
          title={isZh ? "打开团队运营看板" : "Open Team Ops Dashboard"}
          className={cn(
            "h-7 shrink-0 items-center rounded-lg leading-none",
            compact ? "px-1.5 text-[11px]" : "px-2 text-[11.5px]",
          )}
        >
          <Activity size={12} strokeWidth={1.9} />
          <span>{compact ? (isZh ? "看板" : "Ops") : isZh ? "运营看板" : "Ops"}</span>
        </ActionChip>
        {onRenameOrg ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              setOrgNameDraft(resolvedOrgName);
              setRenameOrgOpen(true);
            }}
            aria-label={isZh ? "自定义总部名称" : "Rename Org"}
            title={isZh ? "自定义总部名称" : "Rename Org"}
            data-testid="pixel-office-rename-org"
          >
            <Pencil size={12} strokeWidth={1.85} />
          </IconButton>
        ) : null}
        {onCreateSpace ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              setSpaceError(null);
              setNewSpaceOpen(true);
            }}
            aria-label={isZh ? "新建空间" : "New Space"}
            title={isZh ? "新建空间" : "New Space"}
            data-testid="pixel-office-new-space"
          >
            <Building2 size={13} strokeWidth={1.85} />
          </IconButton>
        ) : null}
      </div>
    </div>
  );

  return (
    <section
      data-testid="precision-pixel-office"
      aria-label={isZh ? "智能体团队" : "AI Team"}
      className={cn(
        "@container relative flex h-full min-h-0 w-full overflow-hidden bg-background-secondary text-foreground",
        viewMode === "ops" && "flex-col",
        className,
      )}
    >
      {viewMode === "ops" ? (
        <>
          {renderSpaceStrip()}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Suspense fallback={<PaneLoading />}>
              <PrecisionTeamOpsDashboard
                spaceId={opsSpaceId}
                spaceName={opsSpaceName}
                bots={spaceScopedAgents}
                isZh={isZh}
                onBack={() => setViewMode("agents")}
                onOpenBotChat={(botId) => {
                  const matched =
                    spaceScopedAgents.find((a) => a.id === botId) ??
                    agents.find((a) => a.id === botId);
                  if (!matched) return;
                  setViewMode("agents");
                  if (onOpenAgentChat) {
                    onOpenAgentChat(matched);
                  } else {
                    handleSelectRow(matched);
                  }
                }}
              />
            </Suspense>
          </div>
        </>
      ) : (
      <>
      {/* ── Left Master Column: Space Strip + Search + Live AI Employee Roster ── */}
      <div
        data-testid="agents-workbench-roster"
        className={cn(
          "flex min-h-0 flex-col bg-background-secondary",
          compact
            ? "min-w-0 flex-1"
            : "min-w-0 flex-1 @[600px]:w-[42%] @[600px]:min-w-[276px] @[600px]:max-w-[348px] @[600px]:flex-none @[600px]:shrink-0 @[840px]:w-[324px] @[1040px]:w-[352px] @[1240px]:w-[376px]",
        )}
      >
        {/* Single crisp h-12 Space switcher strip (matches Tasks & Detail header height) */}
        {renderSpaceStrip()}

        {/* Compact Search + New Agent toolbar (mirrors Tasks UI; collapsible in compact phone mode) */}
        {showSearchRow ? (
          <div
            data-testid="agents-roster-search-row"
            className={cn(
              "flex shrink-0 items-center gap-1.5 px-2.5",
              compact ? "pt-1.5 pb-1" : "pt-2 pb-1.5",
            )}
          >
            <div className="relative min-w-0 flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute top-1/2 left-2.5 z-10 -translate-y-1/2 text-foreground-muted"
              />
              <Input
                size="sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isZh ? "搜索智能体…" : "Search agents…"}
                className="pl-7 pr-7"
                data-testid="agents-roster-search"
              />
              {searchQuery || (compact && effectiveCompactSearchOpen) ? (
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => {
                    if (searchQuery) {
                      setSearchQuery("");
                    } else if (compact) {
                      setEffectiveCompactSearchOpen(false);
                    }
                  }}
                  aria-label={
                    searchQuery
                      ? isZh
                        ? "清除搜索"
                        : "Clear search"
                      : isZh
                        ? "关闭搜索"
                        : "Close search"
                  }
                  className="absolute top-1/2 right-1 z-10 h-5 w-5 -translate-y-1/2 text-foreground-muted"
                >
                  <X size={11} />
                </IconButton>
              ) : null}
            </div>
            {onNewAgent && !(compact && hideCompactNewButton) ? (
              <Button
                variant="primary"
                size="xs"
                onClick={onNewAgent}
                data-testid="pixel-office-new-agent"
                className="h-8 shrink-0 gap-1 px-2.5"
              >
                <Plus size={13} strokeWidth={2.2} />
                <span>{isZh ? "新建" : "New"}</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Compact Status Filter Strip + Optional Sync Space to Cloud (and compact inline Search/+New when hidden) */}
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-1.5 px-2.5",
            compact ? "pt-1 pb-1.5" : "pb-2",
          )}
        >
          <div className="scrollbar-hidden flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {statusChips.map((chip) => {
              const active = effectiveStatusFilter === chip.id;
              return (
                <ActionChip
                  key={chip.id}
                  active={active}
                  data-testid={`pixel-office-status-${chip.id}`}
                  onClick={() =>
                    setStatusFilter((prev) =>
                      prev === chip.id && chip.id !== "all" ? "all" : chip.id,
                    )
                  }
                  className={cn(
                    "h-6 shrink-0 rounded-md px-1.5 text-[11px] leading-none",
                    active
                      ? "font-semibold"
                      : "border-transparent bg-transparent text-foreground-muted",
                  )}
                >
                  <span className={cn(!active && chip.toneClass)}>
                    {chip.label}
                  </span>
                  <span className="font-mono text-[10.5px] opacity-75">
                    {chip.count}
                  </span>
                </ActionChip>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {activeSpaceObj &&
            activeSpaceObj.kind === "local" &&
            cloudSignedIn &&
            onPromoteSpaceToCloud ? (
              <Button
                variant="outline"
                size="xs"
                disabled={promotingSpaceId === activeSpaceObj.id}
                onClick={async () => {
                  setPromotingSpaceId(activeSpaceObj.id);
                  setPromoteNotice(null);
                  try {
                    await onPromoteSpaceToCloud(activeSpaceObj);
                    setPromoteNotice({
                      tone: "success",
                      text: isZh
                        ? `「${activeSpaceObj.name}」已升级为云端空间`
                        : `"${activeSpaceObj.name}" synced to Cloud Space`,
                    });
                  } catch (err) {
                    setPromoteNotice({
                      tone: "error",
                      text:
                        err instanceof Error
                          ? err.message
                          : isZh
                            ? "升级为云端空间失败，请稍后重试"
                            : "Failed to sync Space to Cloud",
                    });
                  } finally {
                    setPromotingSpaceId(null);
                  }
                }}
                data-testid="pixel-office-promote-cloud-space"
                className={cn(
                  "h-6 shrink-0 gap-1",
                  compact ? "px-1.5 text-[10.5px]" : "px-2 text-[11px]",
                )}
              >
                {promotingSpaceId === activeSpaceObj.id ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Cloud size={11} strokeWidth={1.9} />
                )}
                <span>{isZh ? "同步云端" : "Sync Cloud"}</span>
              </Button>
            ) : null}

            {compact && !showSearchRow && !hideCompactNewButton ? (
              <>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setEffectiveCompactSearchOpen(true)}
                  aria-label={isZh ? "搜索智能体" : "Search agents"}
                  title={isZh ? "搜索智能体" : "Search agents"}
                  data-testid="pixel-office-compact-search-toggle"
                  className="h-6 w-6 shrink-0 text-foreground-muted hover:text-foreground"
                >
                  <Search size={13} strokeWidth={1.9} />
                </IconButton>
                {onNewAgent ? (
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={onNewAgent}
                    data-testid="pixel-office-new-agent"
                    className="h-6 shrink-0 gap-0.5 px-2 text-[11px]"
                  >
                    <Plus size={12} strokeWidth={2.2} />
                    <span>{isZh ? "新建" : "New"}</span>
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {promoteNotice ? (
          <div className="shrink-0 px-2.5 pb-2">
            <Alert
              variant={promoteNotice.tone === "error" ? "error" : "success"}
              className="flex items-center justify-between gap-2 py-1.5"
            >
              <AlertDescription className="text-[11.5px]">
                {promoteNotice.text}
              </AlertDescription>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setPromoteNotice(null)}
              >
                {isZh ? "知道了" : "Dismiss"}
              </Button>
            </Alert>
          </div>
        ) : null}

        {/* Live AI Employees Roster (clean flush white surface; never overlaps right split divider) */}
        <div
          role="list"
          aria-label={isZh ? "AI 员工列表" : "AI Employees"}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-border bg-surface"
        >
          {visibleAgents.length === 0 ? (
            hubLoading && agents.length === 0 ? (
              <div
                className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-10 text-center"
                data-testid="pixel-office-agents-loading"
              >
                <div className="flex size-10 items-center justify-center rounded-xl border border-border-outline bg-background-secondary text-foreground-muted">
                  <Loader2 size={18} strokeWidth={1.8} className="animate-spin" />
                </div>
                <div className="text-xs font-medium text-foreground-secondary">
                  {isZh ? "正在同步智能体…" : "Syncing agents…"}
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-10 text-center">
                <div className="flex size-10 items-center justify-center rounded-xl border border-border-outline bg-background-secondary text-foreground-muted">
                  <Sparkles size={18} strokeWidth={1.7} />
                </div>
                <div className="text-xs font-medium text-foreground-secondary">
                  {searchQuery || effectiveStatusFilter !== "all"
                    ? isZh
                      ? "没有匹配的智能体"
                      : "No matching agents"
                    : isZh
                      ? "当前空间还没有智能体"
                      : "No agents in this Space yet"}
                </div>
                {searchQuery || effectiveStatusFilter !== "all" ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setSearchQuery("");
                      setStatusFilter("all");
                    }}
                  >
                    {isZh ? "清除筛选" : "Clear filters"}
                  </Button>
                ) : onNewAgent ? (
                  <Button variant="outline" size="xs" onClick={onNewAgent}>
                    <Plus size={12} />
                    <span>{isZh ? "新建智能体" : "New Agent"}</span>
                  </Button>
                ) : null}
              </div>
            )
          ) : (
            <div className="divide-y divide-border-outline/50">
              {visibleAgents.map((agent) => {
                const isSel = !compact && agent.id === selectedAgent?.id;
                const meta = agentMetaById.get(agent.id);
                const latestThread = meta?.latestThread ?? null;
                const latestTaskRef =
                  (latestThread && agent.sessionTaskRefs?.[latestThread.id]) ||
                  null;
                const rawLatestTitle = latestThread
                  ? cleanConversationTitle(latestThread.title) ||
                    latestThread.ref
                  : "";
                const latestTitleDistinct =
                  rawLatestTitle &&
                  rawLatestTitle.trim().toLowerCase() !==
                    agent.name.trim().toLowerCase();
                const latestSummary = latestTitleDistinct
                  ? rawLatestTitle
                  : agent.role?.trim() ||
                    ((agent.sleepState === "hibernated" ||
                      agent.sleepState === "hibernating") &&
                    agent.machineOnline !== false
                      ? isZh
                        ? "休眠待命，发消息自动唤醒"
                        : "Sleeping · wakes on message"
                      : isZh
                        ? "在线待命，随时派活"
                        : "Ready for assignment");
                const showLatestRef = Boolean(
                  latestTaskRef &&
                    !latestSummary
                      .toUpperCase()
                      .startsWith(latestTaskRef.toUpperCase()),
                );
                const spaceObj = agent.spaceId
                  ? spaceById.get(agent.spaceId)
                  : undefined;
                const agentBrand = resolveConversationAgent({
                  agentKind: agent.engine,
                  title: latestThread?.title,
                });
                const activityAge =
                  latestThread && latestThread.updatedAt > 0
                    ? (formatThreadActivityAge(
                        latestThread.updatedAt,
                        nowMs,
                        isZh,
                      ) ?? "")
                    : "";

                const agentThreads = meta?.threads ?? [];
                const agentPinned = isAgentPinned(agent, pinnedSet);
                const hasTreeSessions = compact && agentThreads.length > 1;
                const defaultTreeExpanded =
                  hasTreeSessions &&
                  (agent.id === selectedAgent?.id ||
                    Boolean(
                      activeThreadId &&
                        agentThreads.some((t) => t.id === activeThreadId),
                    ));
                const isTreeExpanded =
                  hasTreeSessions &&
                  (expandedAgentIds[agent.id] ?? defaultTreeExpanded);
                const showSpaceMetaRow =
                  !compact ||
                  (activeSpaceId === PIXEL_OFFICE_ALL_SPACE_ID &&
                    Boolean(spaceObj));
                const treePartition = isTreeExpanded
                  ? partitionCompactAgentThreads({
                      threads: agentThreads,
                      primaryTerminalId: agent.terminalId,
                      activeThreadId,
                      pinnedThreadIds,
                      maxVisible: 3,
                    })
                  : null;
                const isShowingAllTreeThreads = Boolean(
                  expandedMoreAgentIds[agent.id],
                );
                const renderedTreeThreads = treePartition
                  ? isShowingAllTreeThreads
                    ? agentThreads
                    : treePartition.visibleThreads
                  : [];
                const hiddenTreeCount = treePartition
                  ? treePartition.hiddenThreads.length
                  : 0;

                const renderSessionMeta = () =>
                  hasTreeSessions ? (
                    <UnstyledAction
                      data-testid={`pixel-office-tree-toggle-${agent.id}`}
                      aria-expanded={isTreeExpanded}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedAgentIds((prev) => ({
                          ...prev,
                          [agent.id]: !(
                            prev[agent.id] ?? defaultTreeExpanded
                          ),
                        }));
                      }}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-md border border-border-outline/70 bg-background-secondary/80 font-medium text-foreground-secondary transition-colors hover:text-foreground",
                        compact
                          ? "px-1.5 py-0 text-[10.5px] leading-4"
                          : "px-1.5 py-0.5 text-[11px]",
                      )}
                    >
                      {isTreeExpanded ? (
                        <ChevronDown size={10.5} strokeWidth={2} />
                      ) : (
                        <ChevronRight size={10.5} strokeWidth={2} />
                      )}
                      <span>
                        {isZh
                          ? `${agentThreads.length} 会话`
                          : `${agentThreads.length} chats`}
                      </span>
                    </UnstyledAction>
                  ) : (
                    <span
                      className={cn(
                        "shrink-0 text-foreground-muted",
                        compact && "text-[10.5px]",
                      )}
                    >
                      {isZh
                        ? `${meta?.totalSessions ?? 0} 对话`
                        : `${meta?.totalSessions ?? 0} ${
                            (meta?.totalSessions ?? 0) === 1 ? "chat" : "chats"
                          }`}
                    </span>
                  );

                return (
                  <div
                    key={agent.id}
                    className="flex flex-col"
                    data-testid={`pixel-office-roster-group-${agent.id}`}
                  >
                  <UnstyledAction
                    role="listitem"
                    onClick={() => handleSelectRow(agent)}
                    data-testid={`pixel-office-roster-${agent.id}`}
                    className={cn(
                      "group relative flex w-full items-start gap-2.5 px-3 text-left transition-colors",
                      compact ? "py-2" : "py-2.5",
                      isSel
                        ? "bg-brand-soft/65 shadow-[inset_2px_0_0_var(--color-brand)]"
                        : "hover:bg-background-secondary/70",
                    )}
                  >
                    {/* Employee Avatar + Live Status Indicator */}
                    <div className="relative mt-0.5 shrink-0">
                      <AgentAvatarBadge
                        agent={agent}
                        size="md"
                        active={isSel}
                      />
                      <span
                        aria-hidden="true"
                        className="absolute -right-0.5 -bottom-0.5 flex size-3 items-center justify-center rounded-full bg-surface"
                      >
                        <StatusDot
                          tone={statusDotTone(agent.status)}
                          className="size-2"
                        />
                      </span>
                    </div>

                    {/* Employee Name, Live Activity, & Session Meta */}
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-semibold text-foreground">
                            {agent.name}
                          </span>
                          {agentPinned ? (
                            <Pin
                              size={10.5}
                              className="shrink-0 text-brand"
                              data-testid={`pixel-office-agent-pinned-${agent.id}`}
                            />
                          ) : null}
                          {agent.isManager ? (
                            <Badge
                              variant="warning"
                              size="sm"
                              data-testid={`pixel-office-manager-badge-${agent.id}`}
                            >
                              <Crown size={9.5} className="mr-0.5" />
                              Manager
                            </Badge>
                          ) : null}
                          <ConversationAgentLogo
                            agent={agentBrand}
                            size={11}
                            className="shrink-0 opacity-65"
                          />
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {agent.unread ? (
                            <span
                              data-testid={`pixel-office-agent-unread-${agent.id}`}
                              aria-label={isZh ? "有未读消息" : "Unread"}
                              className="size-2 shrink-0 rounded-full bg-brand"
                            />
                          ) : null}
                          {agent.status === "waiting" ? (
                            <Badge variant="warning" size="sm">
                              {isZh ? "等你确认" : "Needs you"}
                            </Badge>
                          ) : meta && meta.activeCount > 1 ? (
                            <span className="font-mono text-[11px] font-medium text-foreground-secondary">
                              {isZh
                                ? `${meta.activeCount} 并行`
                                : `${meta.activeCount} active`}
                            </span>
                          ) : agent.status === "offline" ? (
                            <span className="text-[11px] text-foreground-muted">
                              {isZh ? "离线" : "Offline"}
                            </span>
                          ) : agent.sleepState === "waking" ? (
                            <span className="text-[11px] text-foreground-muted">
                              {isZh ? "唤醒中" : "Waking"}
                            </span>
                          ) : (agent.sleepState === "hibernated" ||
                              agent.sleepState === "hibernating") &&
                            agent.machineOnline !== false &&
                            agent.status === "idle" ? (
                            <span className="text-[11px] text-foreground-muted">
                              {isZh ? "休眠" : "Sleeping"}
                            </span>
                          ) : activityAge ? (
                            <span className="font-mono text-[11px] tabular-nums text-foreground-muted">
                              {activityAge}
                            </span>
                          ) : null}
                          {compact ? (
                            <ChevronRight
                              size={13}
                              className="text-foreground-muted/70"
                            />
                          ) : null}
                        </div>
                      </div>

                      {/* Live task / conversation line (in compact mode without Space badge, inline session toggle/count on right) */}
                      <div className="flex min-w-0 items-center justify-between gap-2 text-[12px] text-foreground-secondary">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {showLatestRef ? (
                            <span className="shrink-0 font-mono text-[11px] font-medium text-foreground-muted">
                              {latestTaskRef}
                            </span>
                          ) : null}
                          <span className="truncate">{latestSummary}</span>
                        </div>
                        {!showSpaceMetaRow ? renderSessionMeta() : null}
                      </div>

                      {/* Quiet single-line micro-meta: Space · Session count (omitted in compact Space view to save a full row) */}
                      {showSpaceMetaRow ? (
                        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[11px] text-foreground-muted">
                          {activeSpaceId === PIXEL_OFFICE_ALL_SPACE_ID &&
                          spaceObj ? (
                            <>
                              <span className="inline-flex min-w-0 items-center gap-1">
                                <span
                                  className="size-1.5 shrink-0 rounded-full"
                                  style={{
                                    backgroundColor: spaceObj.color || "#2563eb",
                                  }}
                                />
                                <span className="max-w-[96px] truncate">
                                  {spaceObj.name}
                                </span>
                              </span>
                              <span aria-hidden="true" className="opacity-50">
                                ·
                              </span>
                            </>
                          ) : null}
                          {renderSessionMeta()}
                        </div>
                      ) : null}
                    </div>
                  </UnstyledAction>

                  {isTreeExpanded ? (
                    <div
                      data-testid={`pixel-office-tree-${agent.id}`}
                      className="mb-1.5 ml-8 mr-3 flex flex-col gap-0.5 border-l border-border-outline/80 pl-2.5 pt-0.5"
                    >
                      {renderedTreeThreads.map((rec) => {
                        const originalIdx = agentThreads.indexOf(rec);
                        const isPrimary =
                          rec.id === agent.terminalId || originalIdx === 0;
                        const isRecActive = activeThreadId === rec.id;
                        const isRecPinned = pinnedSet.has(rec.id);
                        const rawTitle = cleanConversationTitle(rec.title, "");
                        const label =
                          rawTitle &&
                          !rawTitle.startsWith("~/") &&
                          !rawTitle.startsWith("/")
                            ? rawTitle
                            : isPrimary
                              ? isZh
                                ? `${agent.name} 主会话`
                                : `${agent.name} Main`
                              : isZh
                                ? `会话 ${originalIdx + 1}`
                                : `Chat ${originalIdx + 1}`;
                        const recAge =
                          rec.updatedAt > 0
                            ? formatThreadActivityAge(rec.updatedAt, nowMs, isZh)
                            : "";
                        return (
                          <div
                            key={rec.id}
                            className="flex min-w-0 items-center gap-0.5"
                          >
                            <UnstyledAction
                              data-testid={`pixel-office-tree-thread-${rec.id}`}
                              onClick={() => {
                                onSelectAgent?.(agent);
                                if (onOpenThread) {
                                  onOpenThread(rec);
                                } else {
                                  onOpenAgentChat(agent);
                                }
                              }}
                              className={cn(
                                "flex min-h-[32px] min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors",
                                isRecActive
                                  ? "bg-brand/10 font-medium text-brand"
                                  : "text-foreground-secondary hover:bg-background-secondary/80 hover:text-foreground",
                              )}
                            >
                              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                <StatusDot
                                  tone={resolveThreadDotVariant(rec.status)}
                                  size="sm"
                                  className="shrink-0"
                                />
                                {isRecPinned && !onTogglePinThread ? (
                                  <Pin
                                    size={10.5}
                                    className="shrink-0 text-brand"
                                    data-testid={`pixel-office-tree-pinned-${rec.id}`}
                                  />
                                ) : null}
                                <span className="min-w-0 flex-1 truncate">
                                  {label}
                                </span>
                                {isPrimary ? (
                                  <span className="shrink-0 rounded bg-background-secondary px-1 py-0.5 text-[9.5px] font-medium text-foreground-muted">
                                    {isZh ? "主会话" : "Main"}
                                  </span>
                                ) : null}
                              </span>
                              {recAge ? (
                                <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-foreground-muted">
                                  {recAge}
                                </span>
                              ) : null}
                            </UnstyledAction>
                            {onTogglePinThread ? (
                              <IconButton
                                variant="ghost"
                                size="icon-xs"
                                onClick={() => onTogglePinThread(rec.id)}
                                aria-label={
                                  isRecPinned
                                    ? isZh
                                      ? "取消置顶会话"
                                      : "Unpin chat"
                                    : isZh
                                      ? "置顶会话"
                                      : "Pin chat"
                                }
                                title={
                                  isRecPinned
                                    ? isZh
                                      ? "取消置顶"
                                      : "Unpin"
                                    : isZh
                                      ? "置顶"
                                      : "Pin"
                                }
                                data-testid={`pixel-office-tree-pin-toggle-${rec.id}`}
                                className={cn(
                                  "size-6 shrink-0",
                                  isRecPinned
                                    ? "text-brand"
                                    : "text-foreground-muted/50 hover:text-foreground",
                                )}
                              >
                                <Pin
                                  size={10.5}
                                  strokeWidth={1.9}
                                  className={cn(
                                    "shrink-0",
                                    isRecPinned && "text-brand",
                                  )}
                                  data-testid={
                                    isRecPinned
                                      ? `pixel-office-tree-pinned-${rec.id}`
                                      : undefined
                                  }
                                />
                              </IconButton>
                            ) : null}
                          </div>
                        );
                      })}
                      {hiddenTreeCount > 0 ? (
                        <UnstyledAction
                          data-testid={`pixel-office-tree-more-${agent.id}`}
                          onClick={() =>
                            setExpandedMoreAgentIds((prev) => ({
                              ...prev,
                              [agent.id]: !prev[agent.id],
                            }))
                          }
                          className="flex min-h-[30px] w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11.5px] font-medium text-foreground-muted transition-colors hover:bg-background-secondary/80 hover:text-foreground"
                        >
                          <ChevronDown
                            size={11}
                            strokeWidth={2}
                            className={cn(
                              "shrink-0 transition-transform",
                              isShowingAllTreeThreads && "rotate-180",
                            )}
                          />
                          <span>
                            {isShowingAllTreeThreads
                              ? isZh
                                ? "收起历史会话"
                                : "Hide older chats"
                              : isZh
                                ? `展开其余 ${hiddenTreeCount} 条历史会话`
                                : `Show ${hiddenTreeCount} older ${
                                    hiddenTreeCount === 1 ? "chat" : "chats"
                                  }`}
                          </span>
                        </UnstyledAction>
                      ) : null}
                      {onStartAgentThread ? (
                        <UnstyledAction
                          data-testid={`pixel-office-tree-new-${agent.id}`}
                          onClick={() => {
                            void onStartAgentThread(agent);
                          }}
                          className="flex min-h-[32px] w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-medium text-foreground-muted transition-colors hover:bg-background-secondary/80 hover:text-foreground"
                        >
                          <Plus size={12} strokeWidth={2} />
                          <span>{isZh ? "新建会话" : "New chat"}</span>
                        </UnstyledAction>
                      ) : null}
                    </div>
                  ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {/* Compact Cloud Team Human Members footer (when viewing a Cloud Space) */}
          {cloudTeamMembers.length > 0 ? (
            <div className="mt-auto border-t border-border-outline/70 bg-background-secondary/40 px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-wide text-foreground-muted">
                <span className="inline-flex items-center gap-1">
                  <Users size={11} />
                  <span>
                    {isZh
                      ? `人类同事 (${cloudTeamMembers.length})`
                      : `Team Members (${cloudTeamMembers.length})`}
                  </span>
                </span>
                <Cloud size={11} className="text-brand" />
              </div>
              <div className="flex flex-wrap gap-1">
                {cloudTeamMembers.map((member) => (
                  <Badge key={member.id} variant="outline" size="sm">
                    <span>{member.name}</span>
                    {member.role ? (
                      <span className="ml-1 opacity-60">{member.role}</span>
                    ) : null}
                  </Badge>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Crisp 1px Master-Detail hairline divider (never overlapped by child cards) */}
      {!compact ? (
        <div
          aria-hidden="true"
          data-testid="agents-workbench-divider"
          className="hidden w-px shrink-0 bg-border @[600px]:block"
        />
      ) : null}

      {/* ── Right Detail Column (Foldable & Desktop): Direct Live Chat (preferred) or Embedded 1:N Agent Workspace ── */}
      {!compact ? (
        <div
          data-testid="agents-workbench-detail"
          className="hidden min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background-secondary @[600px]:flex"
        >
          {selectedAgent ? (() => {
            const selectedAgentThreads = collectAgentThreads(selectedAgent, threads);
            if (renderDirectChat && selectedAgentThreads.length > 0) {
              return (
                <div
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                  data-testid="agents-workbench-direct-chat"
                >
                  {renderDirectChat({
                    agent: selectedAgent,
                    threads: selectedAgentThreads,
                  })}
                </div>
              );
            }
            if (renderAgentWorkspace) {
              return (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <React.Fragment key={selectedAgent.id}>
                    {renderAgentWorkspace({
                      agent: selectedAgent,
                      initialTab: workspaceInitialTab,
                      onOpenThread: handleWorkspaceOpenThread,
                      onEnterThreadMode: () =>
                        onEnterThreadMode
                          ? onEnterThreadMode()
                          : onOpenAgentChat(selectedAgent),
                    })}
                  </React.Fragment>
                </div>
              );
            }
            return (
            <>
              {/* Standalone Fallback Header Bar (only when renderAgentWorkspace is not provided) */}
              <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary px-3.5">
                <div className="flex min-w-0 items-center gap-2">
                  <StatusDot tone={statusDotTone(selectedAgent.status)} />
                  <span className="truncate text-[13px] font-semibold text-foreground">
                    {selectedAgent.name}
                  </span>
                  {selectedAgent.handle ? (
                    <span className="hidden truncate font-mono text-[11.5px] text-foreground-muted @[880px]:inline">
                      @{selectedAgent.handle}
                    </span>
                  ) : null}

                  {/* Compact inline Space selector */}
                  {onMoveAgentToSpace ? (
                    <div className="ml-1 flex shrink-0 items-center gap-1">
                      {(() => {
                        const unassignedLabel = isZh ? "未分组" : "Unassigned";
                        const moveSpaceItems: Record<string, string> = {
                          [PIXEL_OFFICE_UNASSIGNED_SPACE_ID]: unassignedLabel,
                        };
                        for (const space of resolvedSpaces) {
                          moveSpaceItems[space.id] =
                            space.kind === "cloud"
                              ? `${space.name} (${isZh ? "云端" : "Cloud"})`
                              : space.name;
                        }
                        const currentSpaceVal =
                          selectedAgent.spaceId ??
                          PIXEL_OFFICE_UNASSIGNED_SPACE_ID;
                        const currentSpaceLabel =
                          moveSpaceItems[currentSpaceVal] ?? unassignedLabel;
                        return (
                          <Select
                            items={moveSpaceItems}
                            value={currentSpaceVal}
                            disabled={movingAgentId === selectedAgent.id}
                            onValueChange={(val) => {
                              if (val) void handleMoveSpaceChange(val);
                            }}
                          >
                            <SelectTrigger
                              size="sm"
                              data-testid="pixel-office-move-space-select"
                              className="h-7 min-w-[92px] max-w-[148px] text-xs"
                            >
                              <SelectValue
                                placeholder={isZh ? "所属空间" : "Space"}
                              >
                                {currentSpaceLabel}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem
                                value={PIXEL_OFFICE_UNASSIGNED_SPACE_ID}
                              >
                                {unassignedLabel}
                              </SelectItem>
                              {resolvedSpaces.map((space) => (
                                <SelectItem key={space.id} value={space.id}>
                                  {moveSpaceItems[space.id]}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        );
                      })()}
                      {movingAgentId === selectedAgent.id ? (
                        <Loader2
                          size={12}
                          className="animate-spin text-brand"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {onNewTask ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={onNewTask}
                      data-testid="pixel-office-new-task"
                      className="hidden gap-1 @[820px]:inline-flex"
                    >
                      <Plus size={12} strokeWidth={2} />
                      <span>{isZh ? "新建任务" : "New Task"}</span>
                    </Button>
                  ) : null}
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onOpenAgentChat(selectedAgent)}
                    data-testid="pixel-office-open-chat"
                    className="gap-1.5"
                  >
                    <MessageSquare size={12} strokeWidth={1.9} />
                    <span>{isZh ? "进入对话" : "Open Chat"}</span>
                  </Button>
                </div>
              </div>

              {moveError ? (
                <div className="shrink-0 border-b border-danger/25 bg-danger/5 px-3.5 py-1.5 text-xs text-danger">
                  {moveError}
                </div>
              ) : null}

              {/* Fallback detail card when renderAgentWorkspace is omitted */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto bg-surface p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="truncate text-base font-semibold text-foreground">
                            {selectedAgent.name}
                          </h2>
                          {selectedAgent.handle ? (
                            <span className="font-mono text-xs text-foreground-muted">
                              @{selectedAgent.handle}
                            </span>
                          ) : null}
                        </div>
                        {selectedAgent.role ? (
                          <p className="mt-1 text-xs text-foreground-secondary">
                            {selectedAgent.role}
                          </p>
                        ) : null}
                      </div>
                      <Badge
                        variant={statusBadgeVariant(selectedAgent.status)}
                        size="sm"
                      >
                        {statusLabel(selectedAgent.status, isZh)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedAgent.engine ? (
                        <Badge variant="mono" size="sm">
                          {selectedAgent.engine}
                        </Badge>
                      ) : null}
                      <Badge variant="secondary" size="sm">
                        {isZh
                          ? `${selectedAgentMeta?.totalSessions ?? 1} 个会话`
                          : `${selectedAgentMeta?.totalSessions ?? 1} sessions`}
                      </Badge>
                    </div>

                    {selectedAgentMeta &&
                    selectedAgentMeta.threads.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                          {isZh ? "活跃与历史对话" : "Conversations"}
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {selectedAgentMeta.threads.slice(0, 6).map((rec) => (
                            <UnstyledAction
                              key={rec.id}
                              onClick={() => handleWorkspaceOpenThread(rec)}
                              className="flex items-center justify-between gap-2 rounded-xl border border-border-outline bg-background-secondary/50 px-3 py-2 text-left text-xs hover:border-brand/40 hover:bg-brand-soft/30"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="shrink-0 font-mono text-[11px] font-semibold text-brand">
                                  {selectedAgent.sessionTaskRefs?.[rec.id] ??
                                    rec.ref}
                                </span>
                                <span className="truncate font-medium text-foreground">
                                  {cleanConversationTitle(rec.title) || rec.ref}
                                </span>
                              </div>
                              <ChevronRight
                                size={13}
                                className="shrink-0 text-foreground-muted"
                              />
                            </UnstyledAction>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <PrecisionBotSkillsSection
                      botId={selectedAgent.id}
                      machineId={selectedAgent.machineId}
                      compact
                    />

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => onOpenAgentChat(selectedAgent)}
                      >
                        <MessageSquare size={14} strokeWidth={1.8} />
                        <span>{isZh ? "进入对话" : "Open Chat"}</span>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenAgentWorkspace(selectedAgent)}
                        data-testid="pixel-office-open-workspace"
                      >
                        <Briefcase size={13} strokeWidth={1.8} />
                        <span>{isZh ? "工作区" : "Workspace"}</span>
                      </Button>
                    </div>
                  </div>
              </div>
            </>
            );
          })() : hubLoading && agents.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl border border-border-outline bg-surface text-foreground-muted shadow-2xs">
                <Loader2 size={20} strokeWidth={1.8} className="animate-spin" />
              </div>
              <div className="text-sm font-medium text-foreground">
                {isZh ? "正在加载工作台…" : "Loading workspace…"}
              </div>
              <p className="max-w-xs text-xs text-foreground-muted">
                {isZh
                  ? "正在从 Hub 同步智能体与活跃会话列表。"
                  : "Syncing agents and active conversations from your Hub."}
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl border border-border-outline bg-surface text-foreground-muted shadow-2xs">
                <Sparkles size={20} strokeWidth={1.6} />
              </div>
              <div className="text-sm font-medium text-foreground">
                {isZh ? "选择一位 AI 员工查看工作台" : "Select an AI employee"}
              </div>
              <p className="max-w-xs text-xs text-foreground-muted">
                {isZh
                  ? "每个智能体都有独立的 SOUL、长期记忆与工具权限，可以同时推进多个并行对话与任务。"
                  : "Each agent has its own SOUL, memory, and tools to run multiple conversations and tasks in parallel."}
              </p>
              {onNewAgent ? (
                <Button variant="primary" size="sm" onClick={onNewAgent}>
                  <Plus size={14} />
                  <span>{isZh ? "新建智能体" : "New Agent"}</span>
                </Button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
      </>
      )}

      {/* Rename Org Dialog */}
      <Dialog
        open={renameOrgOpen}
        onOpenChange={setRenameOrgOpen}
        data-testid="pixel-office-rename-org-dialog"
        maxWidth="sm"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "自定义组织（Org）名称" : "Customize Org Name"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "作为所有空间顶层的总览名称（例如 Zalify / 我的工作室）。"
              : "Displayed as the top-level overview across all your Spaces."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Input
            size="sm"
            value={orgNameDraft}
            onChange={(e) => setOrgNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onRenameOrg?.(orgNameDraft.trim());
                setRenameOrgOpen(false);
              }
            }}
            placeholder={isZh ? "例如：Zalify" : "e.g. Zalify"}
          />
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRenameOrgOpen(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => {
              onRenameOrg?.(orgNameDraft.trim());
              setRenameOrgOpen(false);
            }}
          >
            {isZh ? "保存" : "Save"}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Create New Space Dialog */}
      <Dialog
        open={newSpaceOpen}
        onOpenChange={setNewSpaceOpen}
        data-testid="pixel-office-new-space-dialog"
        maxWidth="sm"
      >
        <DialogHeader>
          <DialogTitle>{isZh ? "新建空间" : "Create Space"}</DialogTitle>
          <DialogDescription>
            {isZh
              ? "为不同项目或团队创建独立工作空间，隔离智能体与对话上下文。"
              : "Create an isolated Space to organize agents and conversations by team or project."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="pixel-office-new-space-name"
              className="text-xs font-medium text-foreground-secondary"
            >
              {isZh ? "空间名称" : "Space Name"}
            </label>
            <Input
              id="pixel-office-new-space-name"
              size="sm"
              value={spaceName}
              onChange={(e) => setSpaceName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleCreateSpaceSubmit();
                }
              }}
              placeholder={isZh ? "例如：Offdesk / Growth" : "e.g. Offdesk / Growth"}
              data-testid="pixel-office-new-space-name"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "标识色" : "Accent Color"}
            </span>
            <div className="flex items-center gap-2">
              {SPACE_COLOR_PRESETS.map((hex) => (
                <UnstyledAction
                  key={hex}
                  onClick={() => setSpaceColor(hex)}
                  aria-label={hex}
                  className={cn(
                    "size-6 rounded-full border-2 transition-transform",
                    spaceColor === hex
                      ? "scale-110 border-foreground"
                      : "border-transparent opacity-75 hover:opacity-100",
                  )}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>

          {spaceError ? (
            <span className="text-xs text-danger" role="alert">
              {spaceError}
            </span>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setNewSpaceOpen(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={!spaceName.trim() || creatingSpace}
            onClick={() => void handleCreateSpaceSubmit()}
            data-testid="pixel-office-new-space-submit"
          >
            {creatingSpace ? (
              <Loader2 size={13} className="animate-spin" />
            ) : null}
            <span>{isZh ? "创建" : "Create"}</span>
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}

export default PrecisionPixelOffice;
