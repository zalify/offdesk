import {
  isOdkRef,
  type AgentSessionInfo,
  type CloudTaskItem,
  type CloudTaskList,
  type CloudTaskStatus,
  type LocalAgentTaskRecord,
  type LocalAgentTaskStatus,
} from "@offdesk/shared";
import type { TodoInfo } from "@/lib/api";
import { MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import type { LocalTaskRefStore } from "@/lib/localTaskRefs";
import type {
  PrecisionRelayMode,
  PrecisionRelayStatus,
} from "@/components/PrecisionDesktopShell.web";

export interface CreateLocalSessionInput {
  sessionId?: string;
  title?: string;
  cwd?: string;
  machineId?: string;
  agentKind?: string;
}

/**
 * Seed initial `ODK-*` sessions into an empty `LocalTaskRefStore` so a fresh
 * workspace opens with real persistent `ODK-*` records. Idempotent: if the
 * store already holds records, returns them unchanged.
 */
export function seedDefaultLocalSessions(
  store: LocalTaskRefStore,
): LocalAgentTaskRecord[] {
  const existing = store.list();
  if (existing.length > 0) {
    return existing;
  }

  const localMocks = MOCK_CLOUD_TASKS.filter((task) => task.isLocalOnly);
  return localMocks.map((task) =>
    store.allocate({
      sessionId: task.id,
      title: task.title,
      cwd: "~/workspaces/offdesk",
      machineId: task.machineName ?? "mac-studio-m3",
      agentKind: task.agentName ?? "Claude Code",
      status: task.status,
    }),
  );
}

/**
 * Allocate a fresh persistent `ODK-*` session record in `store`.
 */
export function createLocalSessionRecord(
  store: LocalTaskRefStore,
  input: CreateLocalSessionInput = {},
): LocalAgentTaskRecord {
  const nextSeq = store.getNextSeq();
  const trimmedTitle = input.title?.trim();
  const sessionId =
    input.sessionId?.trim() || `local-session-${nextSeq}-${Date.now()}`;

  return store.allocate({
    sessionId,
    title: trimmedTitle || `New Agent Session #${nextSeq}`,
    cwd: input.cwd?.trim() || "~/workspaces/offdesk",
    machineId: input.machineId?.trim() || "mac-studio-m3",
    agentKind: input.agentKind?.trim() || "Claude Code",
    status: "in-progress",
  });
}

/**
 * Ensure a Cloud or local task has a bound persistent local `ODK-*` session
 * record so clicking `Open Chat` / `Start Chat` focuses a real thread.
 */
export function bindCloudTaskToLocalSession(
  store: LocalTaskRefStore,
  task: CloudTaskItem,
  defaults: { cwd?: string; machineId?: string; agentKind?: string } = {},
): LocalAgentTaskRecord {
  const byId = store.getBySessionId(task.id);
  if (byId) return byId;

  const onlyHere = task.isLocalOnly ?? isOdkRef(task.ref);
  if (onlyHere) {
    const byRef = store.getByRef(task.ref);
    if (byRef) return byRef;
  }

  const byCloudRef = store.getByCloudRef(task.ref);
  if (byCloudRef) return byCloudRef;

  const allocated = store.allocate({
    sessionId: task.id,
    title: task.title,
    cwd: defaults.cwd ?? "~/workspaces/offdesk",
    machineId: task.machineName ?? defaults.machineId ?? "mac-studio-m3",
    agentKind: task.agentName ?? defaults.agentKind ?? "Claude Code",
    status: task.status,
  });

  if (!onlyHere) {
    const promoted = store.promoteToCloud(allocated.ref, {
      listKey: task.listKey,
      cloudRef: task.ref,
      taskId: task.id,
    });
    if (promoted) return promoted;
  }

  return allocated;
}

/**
 * Promote an existing local `ODK-*` task record to a target Cloud list key.
 */
export function promoteLocalSessionToCloud(
  store: LocalTaskRefStore,
  task: CloudTaskItem,
  targetListKey: string,
  cloudNumber?: number,
): LocalAgentTaskRecord | undefined {
  const existing =
    store.getBySessionId(task.id) ??
    (isOdkRef(task.ref) ? store.getByRef(task.ref) : undefined);

  if (!existing) return undefined;

  const seq = cloudNumber ?? 170 + store.getNextSeq();
  const normalizedKey = targetListKey.trim().toUpperCase();
  const cloudRef = `${normalizedKey}-${seq}`;

  return store.promoteToCloud(existing.ref, {
    listKey: normalizedKey,
    cloudRef,
    taskId: `cloud-${normalizedKey.toLowerCase()}-${seq}`,
  });
}

export interface CloudWorkspaceOverride {
  signedIn?: boolean;
  lists?: CloudTaskList[];
  tasks?: CloudTaskItem[];
  onMoveToCloud?: (
    task: CloudTaskItem,
    targetListKey: string,
  ) => void | Promise<void>;
}

export interface RelayFailoverOverride {
  connected?: boolean;
  machineName?: string;
  mode?: PrecisionRelayMode;
  latencyMs?: number | null;
  onClick?: () => void;
}

export function resolveRelayStatus(
  relayOverride?: RelayFailoverOverride,
  fallbackConnected = true,
): PrecisionRelayStatus {
  const connected = relayOverride?.connected ?? fallbackConnected;
  if (!connected || relayOverride?.mode === "offline") {
    return {
      machineName: relayOverride?.machineName ?? "Offline",
      mode: "offline",
      latencyMs: null,
    };
  }
  return {
    machineName: relayOverride?.machineName ?? "Mac Studio",
    mode: relayOverride?.mode ?? "direct",
    latencyMs:
      relayOverride?.latencyMs !== undefined ? relayOverride.latencyMs : 12,
  };
}

export function mapAgentStatusToLocal(
  status: AgentSessionInfo["status"],
): LocalAgentTaskStatus {
  switch (status) {
    case "starting":
    case "working":
      return "in-progress";
    case "asked":
      return "in-review";
    default:
      return "not-started";
  }
}

export function mapTodoStatusToCloud(
  status: TodoInfo["status"],
): CloudTaskStatus {
  switch (status) {
    case "done":
      return "done";
    case "canceled":
      return "canceled";
    case "in-progress":
      return "in-progress";
    case "in-review":
      return "in-review";
    case "not-started":
    case "open":
    default:
      return "not-started";
  }
}

export function purgeStaleMockSeedRecords(store: LocalTaskRefStore): void {
  const mockIds = new Set(
    MOCK_CLOUD_TASKS.filter((t) => t.isLocalOnly).map((t) => t.id),
  );
  for (const rec of store.list()) {
    if (mockIds.has(rec.id)) {
      store.remove(rec.id);
    }
  }
}
