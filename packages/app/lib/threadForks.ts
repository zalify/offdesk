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

/** The links from settings already read at the start: the message list nests from its first paint. */
export function seedThreadForkLinks(
  settings: Record<string, string> | null | undefined,
): void {
  setSharedQueryData<ThreadForkMap>(
    odkQueryKeys.threadForks(),
    parseThreadForkSettings(settings),
    EMPTY_THREAD_FORKS,
  );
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

/** How long a subtask stays among the others after its run ended: long enough to read it. */
export const DONE_SUBTASK_LINGER_MS = 12 * 60 * 60 * 1000;

/**
 * Side chats and subtasks that are done: the message list folds them away under 已完成. A side
 * chat is done once the user says so; a subtask another agent started, some time after its run
 * ended. The one that is open is never folded.
 */
export function doneThreadIds(
  forks: ThreadForkMap,
  activeId: string | null | undefined,
  nowMs: number = Date.now(),
): Set<string> {
  const done = new Set<string>();
  for (const [childId, link] of forks) {
    if (link.kind !== "branch" || link.state !== "done" || childId === activeId) continue;
    if (link.fromRun && link.endedAt != null && nowMs - link.endedAt < DONE_SUBTASK_LINGER_MS) {
      continue;
    }
    done.add(childId);
  }
  return done;
}

/** A side chat needs an agent to branch: Claude Code, Codex or Antigravity. */
export function canBranch(record: Pick<LocalAgentTaskRecord, "agentKind">): boolean {
  const kind = (record.agentKind ?? "").toLowerCase();
  return kind === "claude" || kind === "codex" || kind === "antigravity";
}

/** A side chat someone opened can move to the main list; one a run started belongs to its run. */
export function canUnnest(links: ThreadForkMap | undefined, threadId: string): boolean {
  const link = links?.get(threadId);
  return Boolean(link && !link.fromRun);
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
