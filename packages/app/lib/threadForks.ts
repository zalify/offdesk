import { useQuery } from "@tanstack/react-query";
import type {
  AgentRunInfo,
  AgentRunStatus,
  LocalAgentTaskRecord,
  SideChatInfo,
  SideChatState,
} from "@offdesk/shared";
import { getSettings, updateSettings } from "./api";
import { odkQueryKeys, setSharedQueryData } from "./queryClient";

/**
 * A "fork" is a conversation started from another one by the temporary runtime
 * switcher (older-Hub fallback path: a continuation session on another engine).
 * The link lives in Hub SQLite per-user settings as `thread.fork.<childId>` so
 * desktop and phone see the same nesting.
 */
export const THREAD_FORK_SETTING_PREFIX = "thread.fork.";

export interface ThreadForkLink {
  parentId: string;
  agent?: string;
  at?: number;
  /**
   * `switch` (default): a temporary engine switch continued here.
   * `branch`: a side chat (支线对话) branched off the parent to handle something
   * else without touching it.
   */
  kind?: ThreadForkKind;
  /** A side chat the Hub tracks: where it stands. */
  state?: SideChatState;
  /** What the agent says it delivered, when it handed the side chat back. */
  summary?: string;
  /** Nested because another agent started it (orchestration worker), not a saved link. */
  fromRun?: true;
  /** For `fromRun`: where the run that started it stands. */
  runStatus?: AgentRunStatus;
  /** For `fromRun`: when its run ended (ms), so the list keeps it a while after. */
  endedAt?: number;
}

export type ThreadForkKind = "switch" | "branch";

export type ThreadForkMap = ReadonlyMap<string, ThreadForkLink>;

export const EMPTY_THREAD_FORKS: ThreadForkMap = new Map();

export function parseThreadForkSettings(
  settings: Record<string, string> | null | undefined,
): Map<string, ThreadForkLink> {
  const out = new Map<string, ThreadForkLink>();
  if (!settings) return out;
  for (const [key, raw] of Object.entries(settings)) {
    if (!key.startsWith(THREAD_FORK_SETTING_PREFIX)) continue;
    const childId = key.slice(THREAD_FORK_SETTING_PREFIX.length);
    if (!childId || !raw) continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.parentId !== "string" || !parsed.parentId) continue;
      if (parsed.parentId === childId) continue;
      out.set(childId, {
        parentId: parsed.parentId,
        agent: typeof parsed.agent === "string" ? parsed.agent : undefined,
        at: typeof parsed.at === "number" ? parsed.at : undefined,
        kind: parsed.kind === "branch" ? "branch" : undefined,
      });
    } catch {
      // ignore malformed entries
    }
  }
  return out;
}

export function useThreadForkLinks(hubConnected: boolean): ThreadForkMap {
  const { data = EMPTY_THREAD_FORKS } = useQuery<ThreadForkMap>({
    queryKey: odkQueryKeys.threadForks(),
    enabled: hubConnected,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await getSettings();
      return parseThreadForkSettings(res.settings);
    },
  });
  return data;
}

/** Persist a fork link to the Hub and update the shared cache right away. */
export async function saveThreadForkLink(
  childId: string,
  link: ThreadForkLink,
): Promise<void> {
  setSharedQueryData<ThreadForkMap>(
    odkQueryKeys.threadForks(),
    (prev) => {
      const next = new Map(prev);
      next.set(childId, link);
      return next;
    },
    EMPTY_THREAD_FORKS,
  );
  await updateSettings({
    [`${THREAD_FORK_SETTING_PREFIX}${childId}`]: JSON.stringify(link),
  });
}

/**
 * The Hub's side chats (newer Hubs) on top of the links saved in settings: the Hub's
 * row wins, and carries the state. A side chat the user moved to the top level has no
 * Hub row, and its settings link is gone too.
 */
export function mergeSideChats(
  links: ThreadForkMap,
  sideChats: readonly SideChatInfo[] | null | undefined,
): ThreadForkMap {
  if (!sideChats || sideChats.length === 0) return links;
  const next = new Map(links);
  for (const chat of sideChats) {
    if (!chat.terminal_id || chat.terminal_id === chat.parent_terminal_id) continue;
    const prev = next.get(chat.terminal_id);
    next.set(chat.terminal_id, {
      parentId: chat.parent_terminal_id,
      agent: prev?.agent,
      at: chat.created_at_ms,
      kind: "branch",
      state: chat.state,
      summary: chat.summary,
    });
  }
  return next;
}

/**
 * Agents another agent started (orchestration workers, `offdesk orchestrate spawn`) nest
 * under the conversation that started them, as side chats: done once the run ends. A link
 * saved in settings or a side chat the Hub tracks wins. Derived from the runs each time, so
 * there is nothing to unnest or confirm.
 */
export function mergeRunChildren(
  links: ThreadForkMap,
  runs: readonly AgentRunInfo[] | null | undefined,
): ThreadForkMap {
  if (!runs || runs.length === 0) return links;
  const terminalOf = new Map<string, string>();
  for (const run of runs) if (run.terminal_id) terminalOf.set(run.id, run.terminal_id);
  let next: Map<string, ThreadForkLink> | null = null;
  for (const run of runs) {
    const child = run.terminal_id;
    const parent = run.parent_run_id ? terminalOf.get(run.parent_run_id) : undefined;
    if (!child || !parent || child === parent || links.has(child)) continue;
    const ended = run.ended_at_ms != null || run.status === "gone";
    next ??= new Map(links);
    next.set(child, {
      parentId: parent,
      at: run.started_at_ms,
      kind: "branch",
      state: ended ? "done" : "active",
      fromRun: true,
      runStatus: run.status,
      ...(ended ? { endedAt: run.ended_at_ms ?? run.updated_at_ms } : {}),
    });
  }
  return next ?? links;
}

/** How many of a conversation's side chats aren't done yet. */
export function openSideChatCount(links: ThreadForkMap, parentId: string): number {
  let n = 0;
  for (const link of links.values()) {
    if (link.kind === "branch" && link.parentId === parentId && link.state !== "done") n += 1;
  }
  return n;
}

/** A side chat needs an agent to branch: Claude Code, Codex or Antigravity. */
export function canBranch(record: Pick<LocalAgentTaskRecord, "agentKind">): boolean {
  const kind = (record.agentKind ?? "").toLowerCase();
  return kind === "claude" || kind === "codex" || kind === "antigravity";
}

/**
 * Move a nested conversation back to the top level (转为主对话): the link is
 * cleared in Hub settings, so every device un-nests it.
 */
export async function removeThreadForkLink(childId: string): Promise<void> {
  setSharedQueryData<ThreadForkMap>(
    odkQueryKeys.threadForks(),
    (prev) => {
      if (!prev.has(childId)) return prev;
      const next = new Map(prev);
      next.delete(childId);
      return next;
    },
    EMPTY_THREAD_FORKS,
  );
  await updateSettings({ [`${THREAD_FORK_SETTING_PREFIX}${childId}`]: "" });
}

const RUNTIME_SUFFIX_RE = /\s*\((Claude Code|Codex|Antigravity)\)\s*$/;

function normalizeTitle(title: string): string {
  return title
    .trim()
    .replace(/^[\s✳✴✶✻✽✦✧*•\u2800-\u28FF]+/, "")
    .trim();
}

/** Strip the ` (Claude Code)` style suffix the fallback switch path appends. */
export function stripRuntimeSuffix(title: string): string {
  return normalizeTitle(title).replace(RUNTIME_SUFFIX_RE, "").trim();
}


/**
 * How a conversation came from another one: a subtask another agent started, a side chat
 * (支线) the user opened, or a temporary engine switch that carried on elsewhere.
 */
export type ThreadOriginKind = "subtask" | "branch" | "switch";

export function threadOriginKind(link?: ThreadForkLink | null): ThreadOriginKind {
  if (link?.kind === "branch") return link.fromRun ? "subtask" : "branch";
  return "switch";
}

export function formatThreadOriginKind(kind: ThreadOriginKind, isZh: boolean): string {
  if (kind === "subtask") return isZh ? "子任务" : "Subtask";
  if (kind === "branch") return isZh ? "支线" : "Side chat";
  return isZh ? "临时切换" : "Switched engine";
}

export interface ThreadOrigin {
  /** The conversation it came from directly (one level up, never the whole chain). */
  parentId: string;
  kind: ThreadOriginKind;
  link?: ThreadForkLink;
}

/**
 * Each conversation's direct origin: a saved link, a side chat the Hub tracks or a run
 * another run started (kept even when that conversation is gone, so the row can still
 * name it), else for forks made before links were saved a ` (Engine)` title suffix whose
 * base title matches another conversation.
 */
export function resolveThreadOrigins(
  threads: readonly LocalAgentTaskRecord[],
  forks: ThreadForkMap,
): Map<string, ThreadOrigin> {
  const byTitle = new Map<string, LocalAgentTaskRecord[]>();
  for (const t of threads) {
    const title = normalizeTitle(t.title);
    if (!title || RUNTIME_SUFFIX_RE.test(title)) continue;
    const list = byTitle.get(title) ?? [];
    list.push(t);
    byTitle.set(title, list);
  }

  const out = new Map<string, ThreadOrigin>();
  for (const t of threads) {
    const link = forks.get(t.id);
    if (link && link.parentId && link.parentId !== t.id) {
      out.set(t.id, { parentId: link.parentId, kind: threadOriginKind(link), link });
      continue;
    }
    const title = normalizeTitle(t.title);
    if (!RUNTIME_SUFFIX_RE.test(title)) continue;
    const base = stripRuntimeSuffix(title);
    const candidates = (byTitle.get(base) ?? []).filter((c) => c.id !== t.id);
    if (candidates.length === 0) continue;
    const earlier = candidates.filter((c) => c.createdAt <= t.createdAt);
    const pool = earlier.length > 0 ? earlier : candidates;
    const pick = pool.reduce((best, c) => (c.createdAt > best.createdAt ? c : best));
    out.set(t.id, { parentId: pick.id, kind: "switch" });
  }
  return out;
}

/**
 * How long a subtask another agent started stays listed, marked done, after its run
 * ends: long enough to come back and read what it did, instead of it vanishing.
 */
export const DONE_SUBTASK_LINGER_MS = 12 * 60 * 60 * 1000;

/**
 * Side chats and subtasks that are done drop out of the list (the conversation they came
 * from still lists them under 派生 N, and the list's 已收起 row shows them again), except
 * the one that is open. A side chat drops out once the user confirms it done; a subtask
 * another agent started stays `DONE_SUBTASK_LINGER_MS` after its run ended.
 */
export function hiddenDoneThreads(
  forks: ThreadForkMap,
  activeId: string | null | undefined,
  nowMs: number = Date.now(),
): Set<string> {
  const hidden = new Set<string>();
  for (const [childId, link] of forks) {
    if (link.kind !== "branch" || link.state !== "done") continue;
    if (childId === activeId) continue;
    if (link.fromRun && link.endedAt != null && nowMs - link.endedAt < DONE_SUBTASK_LINGER_MS) continue;
    hidden.add(childId);
  }
  return hidden;
}

export function formatFoldedDoneToggle(count: number, shown: boolean, isZh: boolean): string {
  if (shown) return isZh ? "收起已完成的对话" : "Hide finished conversations";
  return isZh ? `已收起 ${count} 个已完成的对话` : `${count} finished conversations hidden`;
}

export function formatAgentArchivedToggle(count: number, shown: boolean, isZh: boolean): string {
  if (shown) {
    return isZh ? `收起已结单 / 历史会话 (${count})` : `Hide completed / archived (${count})`;
  }
  return isZh ? `已结单 / 历史会话 (${count})` : `Completed / Archived (${count})`;
}

/** Fold a conversation's subtasks into one row from this many on. */
export const SUBTASK_FOLD_MIN = 3;

const RUNNING_RUN_STATUSES: ReadonlySet<AgentRunStatus> = new Set([
  "starting",
  "working",
  "waiting",
]);

export function isRunningSubtask(link?: ThreadForkLink | null): boolean {
  return !!link?.runStatus && RUNNING_RUN_STATUSES.has(link.runStatus);
}

export interface SubtaskGroup {
  /** The conversation that started them. */
  parentId: string;
  /** In list order. */
  records: LocalAgentTaskRecord[];
  /** How many of their runs are starting, working or waiting. */
  running: number;
  /** The one with the latest activity. */
  latest: LocalAgentTaskRecord;
}

export type ThreadListEntry =
  | { type: "thread"; record: LocalAgentTaskRecord }
  | { type: "subtasks"; group: SubtaskGroup };

/**
 * The conversation list: every conversation is a top-level row in the given order, done
 * side chats and subtasks left out (`hidden`). Subtasks another agent started under the
 * same conversation fold into one row once there are `SUBTASK_FOLD_MIN` of them, placed
 * where the first of them (in the given order) would be. Side chats the user opened and
 * engine switches never fold.
 */
export function flatThreadList(
  ordered: readonly LocalAgentTaskRecord[],
  origins: ReadonlyMap<string, ThreadOrigin>,
  hidden?: ReadonlySet<string>,
): ThreadListEntry[] {
  const visible = hidden && hidden.size > 0 ? ordered.filter((t) => !hidden.has(t.id)) : ordered;
  const subtasksOf = new Map<string, LocalAgentTaskRecord[]>();
  for (const t of visible) {
    const origin = origins.get(t.id);
    if (origin?.kind !== "subtask") continue;
    const list = subtasksOf.get(origin.parentId) ?? [];
    list.push(t);
    subtasksOf.set(origin.parentId, list);
  }

  const out: ThreadListEntry[] = [];
  const emittedGroups = new Set<string>();
  for (const t of visible) {
    const origin = origins.get(t.id);
    const siblings = origin?.kind === "subtask" ? subtasksOf.get(origin.parentId) : undefined;
    if (!origin || !siblings || siblings.length < SUBTASK_FOLD_MIN) {
      out.push({ type: "thread", record: t });
      continue;
    }
    if (emittedGroups.has(origin.parentId)) continue;
    emittedGroups.add(origin.parentId);
    out.push({
      type: "subtasks",
      group: {
        parentId: origin.parentId,
        records: siblings,
        running: siblings.filter((s) => isRunningSubtask(origins.get(s.id)?.link)).length,
        latest: siblings.reduce((best, s) => (s.updatedAt > best.updatedAt ? s : best)),
      },
    });
  }
  return out;
}

export function formatSubtaskGroupTitle(group: SubtaskGroup, isZh: boolean): string {
  const n = group.records.length;
  const base = isZh ? `${n} 个子任务` : `${n} subtasks`;
  if (group.running === 0) return base;
  return isZh ? `${base} · ${group.running} 进行中` : `${base} · ${group.running} running`;
}

/** Where a derived conversation stands, as its parent lists it. */
export type DerivedThreadStatus = "running" | "needs-you" | "done";

export function derivedThreadStatus(link?: ThreadForkLink | null): DerivedThreadStatus {
  if (link?.state === "done") return "done";
  if (link?.state === "review" || link?.runStatus === "waiting") return "needs-you";
  return "running";
}

export function formatDerivedThreadStatus(status: DerivedThreadStatus, isZh: boolean): string {
  if (status === "done") return isZh ? "已完成" : "Done";
  if (status === "needs-you") return isZh ? "等你回复" : "Needs you";
  return isZh ? "进行中" : "Running";
}

export interface DerivedThreadNode {
  record: LocalAgentTaskRecord;
  origin: ThreadOrigin;
  /** 1 = came straight from the conversation, 2 = from one of those, … */
  depth: number;
}

/** How many conversations came straight from this one (done ones included). */
export function derivedThreadCount(
  parentId: string,
  origins: ReadonlyMap<string, ThreadOrigin>,
): number {
  let n = 0;
  for (const origin of origins.values()) if (origin.parentId === parentId) n += 1;
  return n;
}

/**
 * The conversations that came from this one (done ones included), each followed by the
 * ones that came from it, oldest first, down to `maxDepth` levels.
 */
export function derivedThreadTree(
  rootId: string,
  threads: readonly LocalAgentTaskRecord[],
  origins: ReadonlyMap<string, ThreadOrigin>,
  maxDepth = 3,
): DerivedThreadNode[] {
  const childrenOf = new Map<string, LocalAgentTaskRecord[]>();
  for (const t of threads) {
    const origin = origins.get(t.id);
    if (!origin) continue;
    const list = childrenOf.get(origin.parentId) ?? [];
    list.push(t);
    childrenOf.set(origin.parentId, list);
  }
  for (const list of childrenOf.values()) list.sort((a, b) => a.createdAt - b.createdAt);

  const out: DerivedThreadNode[] = [];
  const seen = new Set<string>([rootId]);
  const walk = (parentId: string, depth: number) => {
    if (depth > maxDepth) return;
    for (const child of childrenOf.get(parentId) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push({ record: child, origin: origins.get(child.id)!, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(rootId, 1);
  return out;
}

export interface AgentSidebarThreadEntry {
  record: LocalAgentTaskRecord;
  /** Direct origin when this row is a side chat or engine switch derived from an Agent thread. */
  origin: ThreadOrigin | null;
  /** 0 = main Agent thread, 1+ = nested derived thread (side chat / switched engine). */
  depth: number;
}

/**
 * Build the nested thread entries shown directly beneath an Agent row in the left sidebar.
 *
 * - Includes side chats (`kind === "branch"`, non-subtask) and temporary engine switches
 *   (`kind === "switch"`) derived from any of the Agent's threads (up to 3 levels deep),
 *   skipping `hidden` (done) threads unless they are currently open.
 * - When an Agent has only 1 main thread and 1+ visible derived threads, returns only the
 *   derived threads (clicking the Agent row itself already opens that single main thread).
 * - When an Agent has 2+ main threads, returns each main thread followed immediately by its
 *   derived threads.
 * - When an Agent has <= 1 main thread and no visible derived threads, returns `[]`.
 */
export function collectAgentSidebarEntries(
  agentThreads: readonly LocalAgentTaskRecord[],
  allThreads: readonly LocalAgentTaskRecord[],
  origins: ReadonlyMap<string, ThreadOrigin>,
  hidden?: ReadonlySet<string>,
): AgentSidebarThreadEntry[] {
  if (agentThreads.length === 0) return [];
  const mainIds = new Set(agentThreads.map((t) => t.id));
  const seenDerived = new Set<string>();
  const derivedByMain = new Map<string, AgentSidebarThreadEntry[]>();

  for (const main of agentThreads) {
    const descendants = derivedThreadTree(main.id, allThreads, origins, 3);
    const list: AgentSidebarThreadEntry[] = [];
    for (const node of descendants) {
      if (node.origin.kind === "subtask") continue;
      if (mainIds.has(node.record.id)) continue;
      if (hidden?.has(node.record.id)) continue;
      if (seenDerived.has(node.record.id)) continue;
      seenDerived.add(node.record.id);
      list.push({
        record: node.record,
        origin: node.origin,
        depth: node.depth,
      });
    }
    if (list.length > 0) {
      derivedByMain.set(main.id, list);
    }
  }

  if (agentThreads.length === 1) {
    return derivedByMain.get(agentThreads[0]!.id) ?? [];
  }

  const out: AgentSidebarThreadEntry[] = [];
  for (const main of agentThreads) {
    out.push({ record: main, origin: null, depth: 0 });
    const children = derivedByMain.get(main.id);
    if (children) out.push(...children);
  }
  return out;
}

/**
 * Collect completed side chats (`chat done`) and archived/finished derived threads
 * belonging to an Agent's conversations that are currently folded out of the active
 * sidebar list (`hiddenDoneIds`). Returned newest-first so users can easily inspect
 * or resume recent completed side chats without cluttering active threads.
 */
export function collectAgentArchivedEntries(
  agentThreads: readonly LocalAgentTaskRecord[],
  allThreads: readonly LocalAgentTaskRecord[],
  origins: ReadonlyMap<string, ThreadOrigin>,
  hiddenDoneIds: ReadonlySet<string>,
): AgentSidebarThreadEntry[] {
  if (agentThreads.length === 0 || hiddenDoneIds.size === 0) return [];
  const mainIds = new Set(agentThreads.map((t) => t.id));
  const seen = new Set<string>();
  const out: AgentSidebarThreadEntry[] = [];

  for (const main of agentThreads) {
    const descendants = derivedThreadTree(main.id, allThreads, origins, 3);
    for (const node of descendants) {
      if (mainIds.has(node.record.id)) continue;
      if (!hiddenDoneIds.has(node.record.id)) continue;
      if (seen.has(node.record.id)) continue;
      seen.add(node.record.id);
      out.push({
        record: node.record,
        origin: node.origin,
        depth: node.depth,
      });
    }
  }

  return out.sort((a, b) => b.record.updatedAt - a.record.updatedAt);
}

/**
 * Resolve the owning Agent for a derived thread (side chat or engine switch) by walking
 * `threadForks` upward (up to 4 hops) until an ancestor terminal in `directOwners` is found.
 */
export function resolveDerivedThreadOwner<T>(
  terminalId: string,
  directOwners: ReadonlyMap<string, T>,
  forks: ThreadForkMap,
): T | undefined {
  const direct = directOwners.get(terminalId);
  if (direct !== undefined) return direct;
  let current = terminalId;
  const visited = new Set<string>([current]);
  for (let hop = 0; hop < 4; hop += 1) {
    const link = forks.get(current);
    if (!link?.parentId || visited.has(link.parentId)) break;
    visited.add(link.parentId);
    const owner = directOwners.get(link.parentId);
    if (owner !== undefined) return owner;
    current = link.parentId;
  }
  return undefined;
}
