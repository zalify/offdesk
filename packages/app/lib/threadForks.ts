import { useQuery } from "@tanstack/react-query";
import type { AgentRunInfo, LocalAgentTaskRecord, SideChatInfo, SideChatState } from "@offdesk/shared";
import { getSettings, updateSettings } from "./api";
import { odkQueryKeys, setSharedQueryData } from "./queryClient";
import { formatRuntimeDisplayName } from "./conversationRuntimeSwitch";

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
    });
  }
  return next ?? links;
}

/**
 * Side chats that are done fold away: they show only while their conversation, or one
 * of its side chats, is the one open.
 */
export function foldedSideChats(
  links: ThreadForkMap,
  parents: ReadonlyMap<string, string>,
  activeId: string | null | undefined,
): Set<string> {
  const activeRoot = activeId ? (parents.get(activeId) ?? activeId) : null;
  const folded = new Set<string>();
  for (const [childId, link] of links) {
    if (link.kind !== "branch" || link.state !== "done") continue;
    if (childId === activeId) continue;
    const root = parents.get(childId) ?? link.parentId;
    if (root === activeRoot) continue;
    folded.add(childId);
  }
  return folded;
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
 * Resolve each thread's root parent: an explicit Hub link first, then (for forks
 * created before links were saved) a ` (Engine)` title suffix whose base title
 * matches another thread. Chains collapse to the root so nesting is one level.
 */
export function resolveThreadParents(
  threads: readonly LocalAgentTaskRecord[],
  forks: ThreadForkMap,
): Map<string, string> {
  const byId = new Map(threads.map((t) => [t.id, t] as const));
  const byTitle = new Map<string, LocalAgentTaskRecord[]>();
  for (const t of threads) {
    const title = normalizeTitle(t.title);
    if (!title || RUNTIME_SUFFIX_RE.test(title)) continue;
    const list = byTitle.get(title) ?? [];
    list.push(t);
    byTitle.set(title, list);
  }

  const direct = new Map<string, string>();
  for (const t of threads) {
    const link = forks.get(t.id);
    if (link && link.parentId !== t.id && byId.has(link.parentId)) {
      direct.set(t.id, link.parentId);
      continue;
    }
    const title = normalizeTitle(t.title);
    if (!RUNTIME_SUFFIX_RE.test(title)) continue;
    const base = stripRuntimeSuffix(title);
    const candidates = (byTitle.get(base) ?? []).filter((c) => c.id !== t.id);
    if (candidates.length === 0) continue;
    const earlier = candidates.filter((c) => c.createdAt <= t.createdAt);
    const pool = earlier.length > 0 ? earlier : candidates;
    const pick = pool.reduce((best, c) =>
      c.createdAt > best.createdAt ? c : best,
    );
    direct.set(t.id, pick.id);
  }

  const roots = new Map<string, string>();
  for (const childId of direct.keys()) {
    let cur = childId;
    const seen = new Set<string>([cur]);
    while (direct.has(cur)) {
      const next = direct.get(cur)!;
      if (seen.has(next)) break;
      seen.add(next);
      cur = next;
    }
    if (cur !== childId && !direct.has(cur)) roots.set(childId, cur);
  }
  return roots;
}

/**
 * For a nested row whose own parent isn't the root it sits under (a side chat opened from
 * another nested conversation): that parent's id, so the row can say where it came from.
 */
export function nestedOriginIds(
  forks: ThreadForkMap,
  roots: ReadonlyMap<string, string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [childId, root] of roots) {
    const direct = forks.get(childId)?.parentId;
    if (direct && direct !== root && direct !== childId) out.set(childId, direct);
  }
  return out;
}

export interface NestedThreadEntry {
  record: LocalAgentTaskRecord;
  /** 0 = top-level conversation, 1 = temporary engine switch under its parent. */
  depth: 0 | 1;
  /** For depth 1: whether this is the last child under its parent. */
  isLastChild: boolean;
  /**
   * For depth 0: a parent with nested rows, or the row right after a group.
   * Gets extra space above so the group reads as one block.
   */
  gapBefore?: boolean;
}

/**
 * Flatten an ordered thread list into rows where forked conversations sit right
 * under their parent. A family takes the position of its highest-ranked member,
 * so a busy fork keeps its original conversation near the top. Children keep
 * the input order among themselves. A fork whose parent is not in this list
 * (filtered out, or in another bucket) stays a top-level row.
 */
export function nestForkedThreads(
  ordered: readonly LocalAgentTaskRecord[],
  parents: ReadonlyMap<string, string>,
  hidden?: ReadonlySet<string>,
): NestedThreadEntry[] {
  if (hidden && hidden.size > 0) {
    ordered = ordered.filter((t) => !hidden.has(t.id));
  }
  if (parents.size === 0) {
    return ordered.map((record) => ({ record, depth: 0, isLastChild: false }));
  }
  const present = new Set(ordered.map((t) => t.id));
  const childrenOf = new Map<string, LocalAgentTaskRecord[]>();
  const rootOf = (t: LocalAgentTaskRecord): string => {
    const p = parents.get(t.id);
    return p && present.has(p) ? p : t.id;
  };
  for (const t of ordered) {
    const root = rootOf(t);
    if (root === t.id) continue;
    const list = childrenOf.get(root) ?? [];
    list.push(t);
    childrenOf.set(root, list);
  }

  const out: NestedThreadEntry[] = [];
  const emitted = new Set<string>();
  const byId = new Map(ordered.map((t) => [t.id, t] as const));
  for (const t of ordered) {
    const rootId = rootOf(t);
    if (emitted.has(rootId)) continue;
    emitted.add(rootId);
    const root = byId.get(rootId);
    if (!root) continue;
    const kids = childrenOf.get(rootId) ?? [];
    const prev = out[out.length - 1];
    out.push({
      record: root,
      depth: 0,
      isLastChild: false,
      gapBefore: !!prev && (kids.length > 0 || prev.depth === 1),
    });
    kids.forEach((kid, i) => {
      out.push({ record: kid, depth: 1, isLastChild: i === kids.length - 1 });
    });
  }
  return out;
}

/**
 * Row label for a nested conversation: 支线对话 for a side chat, otherwise the
 * engine a temporary switch continued on.
 */
export function formatForkRowLabel(
  record: Pick<LocalAgentTaskRecord, "agentKind" | "title">,
  isZh: boolean,
  link?: ThreadForkLink | null,
): string {
  if (link?.kind === "branch") {
    if (link.state === "review") return isZh ? "支线 · 等你确认" : "Side chat · needs you";
    if (link.state === "done") return isZh ? "支线 · 已完成" : "Side chat · done";
    return isZh ? "支线对话" : "Side chat";
  }
  const suffix = RUNTIME_SUFFIX_RE.exec(normalizeTitle(record.title))?.[1];
  const engine = suffix ?? formatRuntimeDisplayName(record.agentKind);
  return isZh ? `${engine} · 临时切换` : `${engine} · temporary switch`;
}

/**
 * A nested row hugs its parent: indented so the guide line drops from the
 * parent's engine icon, shorter and muted, and pulled up against the parent.
 * Put it last in `cn(...)` so it wins over the row's own height and padding.
 */
export function forkChildRowClass(isLastChild: boolean, active = false): string {
  return [
    "-mt-1 ml-[26px] w-[calc(100%-26px)] h-auto min-h-8 py-1 text-[12.5px]",
    active ? "" : "text-foreground-muted",
    "before:pointer-events-none before:absolute before:-left-2 before:top-[-8px] before:w-px before:bg-border before:content-['']",
    isLastChild ? "before:h-[calc(50%+8px)]" : "before:bottom-0",
    "after:pointer-events-none after:absolute after:-left-2 after:top-1/2 after:h-px after:w-2 after:bg-border after:content-['']",
  ].join(" ");
}

/** Space above a parent with nested rows and above the row after a group. */
export const FORK_GROUP_GAP_CLASS = "mt-2";
