import type {
  BrowserStateSnapshot,
  CloudTaskItem,
  CloudTaskList,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import type { DraftInfo, TodoInfo } from "@/lib/api";
import { onlyBotTasks } from "@/lib/botTasks";
import {
  mapTodoStatusToCloud,
  resolveRelayStatus,
  type RelayFailoverOverride,
} from "@/lib/precisionSessionHelpers";
import type { RelayFailoverController } from "@/lib/relayFailover";
import {
  normalizeBotRuntimeMode,
  normalizeBotStructuredSessionId,
  type TerminalBot,
  type WorkItem,
} from "@/lib/terminalBotsApi";
import { mergeAgentSessionLinks } from "@/lib/agentSessionsStore";
import {
  findPersonalTaskList,
  hubGroupListId,
  LOCAL_PERSONAL_LIST_ID,
} from "@/lib/personalTaskList";
import { isTaskEnded } from "@/lib/taskStatus";
import type {
  PrecisionAgentMember,
  PrecisionRelayStatus,
} from "@/components/PrecisionDesktopShell.web";
import type {
  FilesMachineOption,
  PinnedFolderItem,
  PrecisionFileNode,
} from "@/components/PrecisionFilesView.web";
import type { TaskDocData } from "@/components/TaskDocStage.web";

import {
  resolveActiveThread,
  sortActiveThreads,
} from "@/lib/precisionThreadGrouping";

export interface ResolvedMachine {
  id: string;
  name: string;
  online: boolean;
}

export function resolveEffectiveActiveThread(
  records: readonly LocalAgentTaskRecord[],
  activeThreadId: string | null,
): LocalAgentTaskRecord | null {
  if (records.length === 0) return null;
  return resolveActiveThread(sortActiveThreads(records), activeThreadId);
}

export function deriveResolvedMachines(
  hubSnapshot: BrowserStateSnapshot | null,
  fallbackMachines: readonly ResolvedMachine[],
): ResolvedMachine[] {
  const onlineById = new Map<string, boolean>(
    fallbackMachines.map((m) => [m.id, m.online]),
  );
  if (hubSnapshot && hubSnapshot.machines.length > 0) {
    return hubSnapshot.machines.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      online: onlineById.has(m.id) ? Boolean(onlineById.get(m.id)) : true,
    }));
  }
  return [...fallbackMachines];
}

export function derivePrimaryMachine(
  resolvedMachines: readonly ResolvedMachine[],
): ResolvedMachine | null {
  return resolvedMachines.find((m) => m.online) ?? resolvedMachines[0] ?? null;
}

export function deriveRelayStatus(params: {
  relayOverride?: RelayFailoverOverride;
  controller: RelayFailoverController;
  effectiveHubConnected: boolean;
  hubLatencyMs: number | null;
  primaryMachineName?: string;
  isZh: boolean;
  activeHubUrl?: string | null;
  isLocalHubUrl: (url: string | null | undefined) => boolean;
}): PrecisionRelayStatus {
  const {
    relayOverride,
    controller,
    effectiveHubConnected,
    hubLatencyMs,
    primaryMachineName,
    isZh,
    activeHubUrl,
    isLocalHubUrl,
  } = params;

  if (relayOverride) {
    return resolveRelayStatus(relayOverride, true);
  }

  const activeRoute = controller.getActiveRoute();
  const metrics = controller.getMetrics(activeRoute);
  const liveLatency =
    hubLatencyMs !== null
      ? Math.round(hubLatencyMs)
      : metrics.rttMs !== null
        ? Math.round(metrics.rttMs)
        : null;
  const realIsLocal = activeHubUrl
    ? isLocalHubUrl(activeHubUrl)
    : activeRoute === "lan-p2p";
  let hubHost: string | null = null;
  if (activeHubUrl) {
    try {
      hubHost = new URL(activeHubUrl).host || null;
    } catch {
      hubHost = activeHubUrl;
    }
  }

  return {
    ...resolveRelayStatus(
      {
        connected: effectiveHubConnected,
        machineName: primaryMachineName ?? (isZh ? "未连接 Hub" : "No Hub"),
        mode: effectiveHubConnected
          ? realIsLocal
            ? "direct"
            : "encrypted"
          : "offline",
        latencyMs: effectiveHubConnected ? liveLatency : null,
      },
      effectiveHubConnected,
    ),
    hubHost,
  };
}

export function deriveFilesMachines(
  resolvedMachines: readonly ResolvedMachine[],
  relayMode: PrecisionRelayStatus["mode"],
): FilesMachineOption[] | undefined {
  if (resolvedMachines.length === 0) {
    return undefined;
  }
  const effectiveRelayMode = relayMode === "encrypted" ? "encrypted" : "direct";
  return resolvedMachines.map((m) => ({
    id: m.id,
    label: m.name,
    host: m.id,
    online: m.online,
    relayMode: effectiveRelayMode,
  }));
}

export function deriveFilesPinnedFolders(
  records: readonly LocalAgentTaskRecord[],
  defaultMachineId: string | null | undefined,
): PinnedFolderItem[] {
  if (!defaultMachineId) return [];
  const seen = new Set<string>();
  const items: PinnedFolderItem[] = [];
  for (const rec of records) {
    const cwd = rec.cwd?.trim();
    const mId = rec.machineId || defaultMachineId;
    if (!cwd || cwd === "~") continue;
    const key = `${mId}::${cwd}`;
    // Six for each computer: one with many projects doesn't leave the others without any
    if (seen.has(key) || items.filter((item) => item.machineId === mId).length >= 6) continue;
    seen.add(key);
    const parts = cwd.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
    const label = parts[parts.length - 1] ?? cwd;
    items.push({
      id: `pin-${items.length}-${label}`,
      label,
      path: cwd,
      machineId: mId,
    });
  }
  return items;
}

export function deriveFilesTreesByMachine(params: {
  machineId: string | null | undefined;
  isLive: boolean;
  entries: PrecisionFileNode[];
}): Record<string, PrecisionFileNode[]> | undefined {
  const { machineId, isLive, entries } = params;
  if (!isLive || !machineId || entries.length === 0) {
    return undefined;
  }
  return { [machineId]: entries };
}

export function deriveMergedListsAndTasks(params: {
  hubTodos: readonly TodoInfo[];
  cloudLists: readonly CloudTaskList[];
  cloudTasks: readonly CloudTaskItem[];
  /** The Cloud lists the Hub's Spaces are linked to, known while Cloud can't be reached. */
  linkedLists?: readonly Pick<CloudTaskList, "id" | "key">[];
  /** What the Bots here are on, and the Bots. */
  workItems?: readonly WorkItem[];
  bots?: readonly Pick<TerminalBot, "id" | "name">[];
  now?: number;
  recordsCount: number;
  primaryMachineName?: string;
  isZh: boolean;
}): { mergedLists: CloudTaskList[]; mergedTasks: CloudTaskItem[] } {
  const {
    hubTodos,
    cloudLists,
    cloudTasks,
    linkedLists = [],
    workItems = [],
    bots = [],
    now = Date.now(),
    recordsCount,
    primaryMachineName,
    isZh,
  } = params;

  const cloudIdSet = new Set(cloudTasks.map((t) => t.id));
  const cloudRefSet = new Set(cloudTasks.map((t) => t.ref));
  const personalList = findPersonalTaskList(cloudLists);
  const cloudPersonalList =
    personalList?.id === LOCAL_PERSONAL_LIST_ID ? undefined : personalList;
  // A to-do made while Cloud was out of reach has its list's key as its group
  const cloudListOfGroup = (group: string) =>
    cloudLists.find(
      (l) => l.id !== LOCAL_PERSONAL_LIST_ID && l.key === group.toUpperCase(),
    );
  const unifiedPersonalKey = cloudPersonalList?.key ?? "ODK";
  const personalListId = cloudPersonalList?.id ?? LOCAL_PERSONAL_LIST_ID;

  const botNames = new Map(bots.map((bot) => [bot.id, bot.name]));
  const itemById = new Map(workItems.map((item) => [item.id, item]));

  const onBot = (itemId: string | null | undefined): Partial<CloudTaskItem> => {
    const item = itemId ? itemById.get(itemId) : undefined;
    if (!item) return itemId ? { itemId } : {};
    return { itemId: item.id, agentId: item.bot_id, agentName: botNames.get(item.bot_id) };
  };

  // A task the Hub keeps too is written on the Hub alone, which passes it on to Cloud. What
  // the Hub has is shown over Cloud's copy from the moment it is written, until Cloud has
  // something newer (the same change come round, or one made elsewhere).
  const todoByCloudId = new Map<string, TodoInfo>();
  const todoByCloudRef = new Map<string, TodoInfo>();
  for (const todo of hubTodos) {
    if (todo.cloud_id) todoByCloudId.set(todo.cloud_id, todo);
    if (todo.cloud_ref) todoByCloudRef.set(todo.cloud_ref, todo);
  }
  const hubCopyOver = (task: CloudTaskItem): Partial<CloudTaskItem> => {
    const todo = todoByCloudId.get(task.id) ?? todoByCloudRef.get(task.ref);
    if (!todo) return {};
    const cloudAt = task.updatedAt ? Date.parse(task.updatedAt) : Number.NaN;
    if (Number.isFinite(cloudAt) && cloudAt > todo.updated_at) return {};
    return {
      title: todo.title,
      description: todo.notes,
      status: mapTodoStatusToCloud(todo.status),
      tags: todo.tags,
      ...(todo.start_date !== undefined ? { startDate: todo.start_date } : {}),
      dueDate: todo.due_date,
      ...(todo.due_has_time !== undefined ? { dueHasTime: todo.due_has_time } : {}),
      ...(todo.recurrence !== undefined ? { recurrence: todo.recurrence } : {}),
      updatedAt: new Date(todo.updated_at).toISOString(),
    };
  };

  const todoTasks: CloudTaskItem[] = hubTodos
    .filter(
      (todo) =>
        !(todo.cloud_id && cloudIdSet.has(todo.cloud_id)) &&
        !(todo.cloud_ref && cloudRefSet.has(todo.cloud_ref)),
    )
    .map((todo, idx) => {
      const rawGroup = todo.project_group?.trim() ?? "";
      const isDefaultGroup =
        !rawGroup || rawGroup === "~" || rawGroup.toUpperCase() === "ODK";
      const cloudList = isDefaultGroup ? undefined : cloudListOfGroup(rawGroup);
      return {
        id: todo.id,
        // An older Hub has none for it: its place in the list, then
        ref: todo.cloud_ref || todo.ref || `ODK-${idx + 1}`,
        listKey: isDefaultGroup
          ? unifiedPersonalKey
          : (cloudList?.key ?? rawGroup.toUpperCase().slice(0, 6)),
        listId: isDefaultGroup
          ? personalListId
          : (cloudList?.id ??
            linkedLists.find((l) => l.key === rawGroup.toUpperCase())?.id ??
            hubGroupListId(rawGroup)),
        teamId: cloudList?.kind === "team" ? cloudList.id : null,
        title: todo.title,
        status: mapTodoStatusToCloud(todo.status),
        isLocalOnly: !todo.cloud_id,
        machineName: primaryMachineName,
        ...onBot(todo.item_id),
      };
    });
  const hubTaskItems = [
    ...todoTasks,
    ...onlyBotTasks({
      items: workItems,
      shown: new Set([...cloudIdSet, ...cloudRefSet, ...todoTasks.map((task) => task.ref)]),
      cloudLoaded: cloudTasks.length > 0,
      botNames,
      listKey: unifiedPersonalKey,
      listId: personalListId,
      now,
    }),
  ];

  const hubGroupLists = new Map<string, CloudTaskList>();
  const localOpenCount = (listId: string) =>
    hubTaskItems.filter((t) => t.listId === listId && !isTaskEnded(t.status))
      .length;
  if (!cloudPersonalList) {
    hubGroupLists.set(LOCAL_PERSONAL_LIST_ID, {
      id: LOCAL_PERSONAL_LIST_ID,
      orgSlug: "local",
      key: "ODK",
      name: isZh ? "个人（本地）" : "Personal (Local)",
      kind: "personal",
      openCount: localOpenCount(LOCAL_PERSONAL_LIST_ID),
    });
  }

  for (const todo of hubTodos) {
    const rawGroup = todo.project_group?.trim() ?? "";
    if (!rawGroup || rawGroup === "~" || rawGroup.toUpperCase() === "ODK") {
      continue;
    }
    // On Cloud already, or going to a list there: that list has it
    if (todo.cloud_id || cloudListOfGroup(rawGroup)) continue;
    const listKey = rawGroup.toUpperCase().slice(0, 6);
    const listId = hubGroupListId(rawGroup);
    const isOpen = !isTaskEnded(todo.status);
    const prev = hubGroupLists.get(listId);
    if (prev) {
      if (isOpen) prev.openCount += 1;
    } else {
      hubGroupLists.set(listId, {
        id: listId,
        orgSlug: "hub",
        key: listKey,
        name: rawGroup,
        kind: "personal",
        openCount: isOpen ? 1 : 0,
      });
    }
  }

  const normalizedCloudLists = cloudLists
    .filter((l) => l.id !== LOCAL_PERSONAL_LIST_ID)
    .map((l) => ({ ...l, openCount: l.openCount + localOpenCount(l.id) }));

  const mergedLists: CloudTaskList[] = [
    ...Array.from(hubGroupLists.values()),
    ...normalizedCloudLists,
  ];
  // The person's own tasks are one list, whatever their refs: what their agents took on is
  // ODK-* among them
  const mergedTasks: CloudTaskItem[] = [
    ...hubTaskItems,
    ...cloudTasks.map((task) => ({
      ...task,
      ...hubCopyOver(task),
      listId: task.teamId ?? personalListId,
      listKey: !task.teamId && cloudPersonalList ? cloudPersonalList.key : task.listKey,
    })),
  ];
  return { mergedLists, mergedTasks };
}

export function deriveActiveTaskDocData(params: {
  hubDrafts: readonly DraftInfo[];
  primaryMachineName?: string;
  isZh: boolean;
}): TaskDocData {
  const { hubDrafts, primaryMachineName, isZh } = params;
  const topDraft = hubDrafts[0];
  if (topDraft) {
    return {
      ref: topDraft.project_group
        ? topDraft.project_group.toUpperCase().slice(0, 6)
        : "DOC",
      title: topDraft.title || (isZh ? "未命名文档" : "Untitled Doc"),
      status: "in-progress",
      machineName: primaryMachineName,
      specMarkdown: topDraft.content || "",
      checklist: [],
      comments: [],
    };
  }
  return {
    ref: "ODK",
    title: isZh ? "暂无 Hub 文档" : "No Hub Docs Yet",
    status: "not-started",
    machineName: primaryMachineName,
    specMarkdown: isZh
      ? "当前连接的 Hub 中还没有文档草稿。你可以在 Agent 对话中生成或同步文档。"
      : "No drafts found on the connected Hub yet. Create or sync docs from an Agent session.",
    checklist: [],
    comments: [],
  };
}

export function deriveAgentMembers(
  hubBots: readonly TerminalBot[],
  agentRuns?: BrowserStateSnapshot["agent_runs"],
  liveTerminals?: BrowserStateSnapshot["terminals"],
  liveAgentSessions?: BrowserStateSnapshot["agent_sessions"],
): PrecisionAgentMember[] {
  const activeRunStatusByTerminal = new Map<string, string>();
  for (const run of agentRuns ?? []) {
    if (
      run.terminal_id &&
      (run.status === "working" ||
        run.status === "starting" ||
        run.status === "waiting")
    ) {
      activeRunStatusByTerminal.set(run.terminal_id, run.status);
    }
  }
  const liveTerminalIds =
    liveTerminals !== undefined
      ? new Set(
          liveTerminals
            .filter((t) => t.reachable !== false)
            .map((t) => t.id),
        )
      : null;
  const agentSessionById = new Map<
    string,
    NonNullable<BrowserStateSnapshot["agent_sessions"]>[number]
  >();
  for (const session of liveAgentSessions ?? []) {
    if (session.id) agentSessionById.set(session.id, session);
  }
  return hubBots
    .filter((b) => !b.archived_at)
    .map((bot) => {
      const runtimeMode = normalizeBotRuntimeMode(bot.runtime_mode);
      const structuredSessionId = normalizeBotStructuredSessionId(
        bot.structured_session_id,
      );
      const isStructured =
        runtimeMode === "structured" && Boolean(structuredSessionId);
      const dormantPtyId =
        isStructured &&
        bot.terminal_id &&
        bot.terminal_id !== structuredSessionId
          ? bot.terminal_id
          : null;
      const effectiveTerminalId = isStructured
        ? structuredSessionId!
        : bot.terminal_id;
      const mergedLinks = mergeAgentSessionLinks(
        bot.id,
        bot.terminal_id,
        bot.sessions,
      ).filter((l) => !dormantPtyId || l.terminal_id !== dormantPtyId);
      const sessionIds = isStructured
        ? [
            structuredSessionId!,
            ...mergedLinks
              .map((l) => l.terminal_id)
              .filter((id) => id !== structuredSessionId),
          ]
        : mergedLinks.map((l) => l.terminal_id);
      const sessionTaskRefs: Record<string, string> = {};
      const sessionScopes: Record<string, { scopeKey: string; scopeLabel?: string | null }> = {};
      for (const link of mergedLinks) {
        if (link.task_ref) {
          sessionTaskRefs[link.terminal_id] = link.task_ref;
        }
        if (link.scope_key) {
          sessionScopes[link.terminal_id] = {
            scopeKey: link.scope_key,
            ...(link.scope_label ? { scopeLabel: link.scope_label } : null),
          };
        }
      }
      let runningCount = 0;
      let waitingCount = 0;
      let anyWorking = false;
      let anyWaiting = false;
      const sessionStatuses: Record<string, "working" | "waiting" | "idle"> = {};
      for (const tid of sessionIds) {
        const boundSession = agentSessionById.get(tid);
        if (boundSession) {
          if (boundSession.status === "asked") {
            runningCount += 1;
            waitingCount += 1;
            anyWaiting = true;
            sessionStatuses[tid] = "waiting";
            continue;
          }
          if (
            boundSession.status === "working" ||
            boundSession.status === "starting"
          ) {
            runningCount += 1;
            anyWorking = true;
            sessionStatuses[tid] = "working";
            continue;
          }
          sessionStatuses[tid] = "idle";
          continue;
        }
        const rs = activeRunStatusByTerminal.get(tid);
        if (rs === "working" || rs === "starting") {
          runningCount += 1;
          anyWorking = true;
          sessionStatuses[tid] = "working";
        } else if (rs === "waiting") {
          runningCount += 1;
          waitingCount += 1;
          anyWaiting = true;
          sessionStatuses[tid] = "waiting";
        } else {
          sessionStatuses[tid] = "idle";
        }
      }
      if (
        runningCount === 0 &&
        (bot.run_status === "working" ||
          bot.run_status === "starting" ||
          bot.run_status === "waiting")
      ) {
        runningCount = 1;
        if (bot.run_status === "waiting") {
          waitingCount = 1;
          anyWaiting = true;
          if (effectiveTerminalId) sessionStatuses[effectiveTerminalId] = "waiting";
        } else {
          anyWorking = true;
          if (effectiveTerminalId) sessionStatuses[effectiveTerminalId] = "working";
        }
      }
      const sleepState = bot.sleep_state ?? "active";
      const boundStructuredSession = structuredSessionId
        ? agentSessionById.get(structuredSessionId)
        : undefined;
      const hasLiveStructuredSession =
        isStructured &&
        (boundStructuredSession
          ? boundStructuredSession.status !== "disconnected"
          : bot.machine_online !== false);
      const hasAnyLiveSession =
        hasLiveStructuredSession ||
        (liveTerminalIds
          ? sessionIds.some((tid) => liveTerminalIds.has(tid))
          : bot.reachable !== false);
      const status: PrecisionAgentMember["status"] = anyWaiting
        ? "waiting"
        : anyWorking ||
            bot.run_status === "working" ||
            bot.run_status === "starting" ||
            sleepState === "waking"
          ? "working"
          : bot.machine_online === false
            ? "offline"
            : sleepState === "hibernated" || sleepState === "hibernating"
              ? "idle"
              : sleepState === "wake_failed"
                ? "offline"
                : hasLiveStructuredSession ||
                    bot.reachable !== false ||
                    hasAnyLiveSession
                  ? "idle"
                  : "offline";
      return {
        id: bot.id,
        terminalId: effectiveTerminalId,
        machineId: bot.machine_id,
        name: bot.name,
        handle: bot.handle,
        role: bot.role,
        group: bot.group ?? null,
        engine: bot.engine,
        isManager: Boolean(bot.is_manager),
        keepAwake: Boolean(bot.keep_awake),
        injectNotes: bot.inject_notes,
        notifyMuted: bot.notify_muted ?? false,
        notifyOnPermission: bot.notify_on_permission ?? true,
        notifyOnDone: bot.notify_on_done ?? true,
        notifyOnError: bot.notify_on_error ?? true,
        dueAt: bot.due_at ?? null,
        dueLabel: bot.due_label ?? null,
        statusText: bot.status_text ?? null,
        lastText: bot.last_text ?? null,
        lastRole: bot.last_role ?? null,
        lastAt: bot.last_at ?? null,
        sleepState,
        machineOnline: bot.machine_online,
        status,
        unread: Boolean(bot.unread),
        cwd: bot.cwd,
        spaceId: bot.space_id ?? null,
        sessionIds,
        sessionTaskRefs,
        ...(Object.keys(sessionScopes).length > 0 ? { sessionScopes } : null),
        sessionStatuses,
        runningCount,
        waitingCount,
        embedSessionCount: bot.embed_session_count ?? 0,
        activeRoutineCount: bot.active_routine_count ?? 0,
        runtimeMode,
        structuredSessionId,
        dormantPtyTerminalId: dormantPtyId,
        archivedAt: bot.archived_at ?? null,
      };
    });
}

export function deriveArchivedAgentMembers(
  archivedBots: readonly TerminalBot[],
): PrecisionAgentMember[] {
  return archivedBots.map((bot) => ({
    id: bot.id,
    terminalId: bot.terminal_id ?? "",
    machineId: bot.machine_id,
    name: bot.name,
    handle: bot.handle,
    role: bot.role,
    group: bot.group ?? null,
    engine: bot.engine,
    isManager: Boolean(bot.is_manager),
    keepAwake: Boolean(bot.keep_awake),
    injectNotes: bot.inject_notes,
    notifyMuted: bot.notify_muted ?? false,
    notifyOnPermission: bot.notify_on_permission ?? true,
    notifyOnDone: bot.notify_on_done ?? true,
    notifyOnError: bot.notify_on_error ?? true,
    dueAt: bot.due_at ?? null,
    dueLabel: bot.due_label ?? null,
    statusText: bot.status_text ?? null,
    lastText: bot.last_text ?? null,
    lastRole: bot.last_role ?? null,
    lastAt: bot.last_at ?? null,
    sleepState: bot.sleep_state ?? "hibernated",
    machineOnline: bot.machine_online,
    status: "offline",
    unread: false,
    cwd: bot.cwd,
    spaceId: bot.space_id ?? null,
    sessionIds: [],
    sessionTaskRefs: {},
    sessionStatuses: {},
    runningCount: 0,
    waitingCount: 0,
    embedSessionCount: bot.embed_session_count ?? 0,
    activeRoutineCount: bot.active_routine_count ?? 0,
    runtimeMode: normalizeBotRuntimeMode(bot.runtime_mode),
    structuredSessionId: normalizeBotStructuredSessionId(
      bot.structured_session_id,
    ),
    archivedAt: bot.archived_at ?? null,
  }));
}

function stringArraysEqual(
  a?: readonly string[],
  b?: readonly string[],
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function stringRecordsEqual(
  a?: Readonly<Record<string, string>>,
  b?: Readonly<Record<string, string>>,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function sessionScopesEqual(
  a?: Readonly<Record<string, { scopeKey: string; scopeLabel?: string | null }>>,
  b?: Readonly<Record<string, { scopeKey: string; scopeLabel?: string | null }>>,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (
      a[k]?.scopeKey !== b[k]?.scopeKey ||
      (a[k]?.scopeLabel ?? null) !== (b[k]?.scopeLabel ?? null)
    ) {
      return false;
    }
  }
  return true;
}

function agentMemberEqual(
  a: PrecisionAgentMember,
  b: PrecisionAgentMember,
): boolean {
  return (
    a.id === b.id &&
    a.terminalId === b.terminalId &&
    a.machineId === b.machineId &&
    a.name === b.name &&
    a.handle === b.handle &&
    a.role === b.role &&
    a.group === b.group &&
    a.engine === b.engine &&
    a.isManager === b.isManager &&
    a.keepAwake === b.keepAwake &&
    a.injectNotes === b.injectNotes &&
    a.notifyMuted === b.notifyMuted &&
    a.notifyOnPermission === b.notifyOnPermission &&
    a.notifyOnDone === b.notifyOnDone &&
    a.notifyOnError === b.notifyOnError &&
    a.dueAt === b.dueAt &&
    a.dueLabel === b.dueLabel &&
    a.statusText === b.statusText &&
    a.lastText === b.lastText &&
    a.lastRole === b.lastRole &&
    a.lastAt === b.lastAt &&
    a.sleepState === b.sleepState &&
    a.machineOnline === b.machineOnline &&
    a.status === b.status &&
    a.unread === b.unread &&
    a.cwd === b.cwd &&
    a.spaceId === b.spaceId &&
    a.runningCount === b.runningCount &&
    a.waitingCount === b.waitingCount &&
    a.embedSessionCount === b.embedSessionCount &&
    a.activeRoutineCount === b.activeRoutineCount &&
    a.runtimeMode === b.runtimeMode &&
    a.structuredSessionId === b.structuredSessionId &&
    a.dormantPtyTerminalId === b.dormantPtyTerminalId &&
    a.archivedAt === b.archivedAt &&
    stringArraysEqual(a.sessionIds, b.sessionIds) &&
    stringRecordsEqual(a.sessionTaskRefs, b.sessionTaskRefs) &&
    sessionScopesEqual(a.sessionScopes, b.sessionScopes) &&
    stringRecordsEqual(a.sessionStatuses, b.sessionStatuses)
  );
}

/**
 * Preserve JS object references for unchanged `PrecisionAgentMember` entries across
 * live Hub WebSocket / polling snapshots so unrelated agent updates never churn
 * downstream React memos or effects.
 */
export function stabilizeAgentMembers(
  prev: readonly PrecisionAgentMember[],
  next: PrecisionAgentMember[],
): PrecisionAgentMember[] {
  if (prev.length === 0) return next;
  const prevById = new Map<string, PrecisionAgentMember>();
  for (const item of prev) prevById.set(item.id, item);

  let allSame = prev.length === next.length;
  const stabilized = next.map((item, idx) => {
    const existing = prevById.get(item.id);
    if (existing && agentMemberEqual(existing, item)) {
      if (allSame && prev[idx] !== existing) allSame = false;
      return existing;
    }
    allSame = false;
    return item;
  });

  return allSame ? (prev as PrecisionAgentMember[]) : stabilized;
}

export function deriveRecentCwds(params: {
  records: readonly LocalAgentTaskRecord[];
  activeThreadId: string | null;
  terminals?: BrowserStateSnapshot["terminals"];
}): string[] {
  const { records, activeThreadId, terminals } = params;
  const out: string[] = [];
  const activeRec = records.find((r) => r.id === activeThreadId);
  if (activeRec?.cwd) out.push(activeRec.cwd);
  for (const term of terminals ?? []) {
    if (term.cwd) out.push(term.cwd);
  }
  for (const rec of records) {
    if (rec.cwd) out.push(rec.cwd);
  }
  return out;
}

export interface TerminalSlotConfig {
  machineId: string;
  terminalId: string;
  cols: number;
  rows: number;
  cwd: string;
}

export function resolveTerminalSlotConfig(
  activeThread: LocalAgentTaskRecord,
  terminals: BrowserStateSnapshot["terminals"] | undefined,
  primaryMachineId?: string,
): TerminalSlotConfig | null {
  const matchedTerm = (terminals ?? []).find(
    (term) => term.id === activeThread.id,
  );
  const machineId =
    matchedTerm?.machine_id ?? activeThread.machineId ?? primaryMachineId ?? "";
  const terminalId = matchedTerm?.id ?? activeThread.id;
  if (!machineId || !terminalId) {
    return null;
  }
  return {
    machineId,
    terminalId,
    cols: matchedTerm?.cols ?? 120,
    rows: matchedTerm?.rows ?? 36,
    cwd: matchedTerm?.cwd ?? activeThread.cwd,
  };
}
