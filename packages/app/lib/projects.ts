import type { CloudTaskItem, CloudTaskList, LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { taskListId } from "@/lib/taskListId";
import { isTaskEnded } from "@/lib/taskStatus";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import {
  filterAgentsByUnifiedScope,
  filterThreadsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";

/** What is in no Space: the person's own chats and tasks. */
export const PERSONAL_PROJECT_ID = "__personal__";

/**
 * A project as the app shows it: a Space with the AI employees, chats and tasks that belong to
 * it. Nothing is stored for it: it is put together from what the Hub and Cloud already keep.
 */
export interface Project {
  id: string;
  /** Empty for the personal one: the page names it. */
  name: string;
  /** `null` for the personal one. */
  space: UnifiedSpace | null;
  agents: PrecisionAgentMember[];
  /** Newest first. */
  threads: LocalAgentTaskRecord[];
  /** The list its tasks are in; `null` where it has none of its own (a Space only on this Hub). */
  listId: string | null;
  /** Its tasks that are known here, open ones first. */
  tasks: CloudTaskItem[];
  openTaskCount: number;
  /** Chats being worked on right now. */
  working: number;
  /** Chats that wait for the person. */
  waiting: number;
  /** When anything last happened in it; 0 if nothing has. */
  lastActiveAt: number;
}

function byNewest(a: LocalAgentTaskRecord, b: LocalAgentTaskRecord): number {
  return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
}

function openFirst(a: CloudTaskItem, b: CloudTaskItem): number {
  const ended = Number(isTaskEnded(a.status)) - Number(isTaskEnded(b.status));
  if (ended !== 0) return ended;
  return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
}

function countLive(
  threads: readonly LocalAgentTaskRecord[],
  live: ReadonlyMap<string, ThreadLiveActivity> | undefined,
  state: ThreadLiveActivity["state"],
): number {
  if (!live) return 0;
  return threads.reduce((n, thread) => n + (live.get(thread.id)?.state === state ? 1 : 0), 0);
}

/**
 * Every Space as a project, in the Spaces' order, then the personal one with whatever is in no
 * Space. A chat is in one project only: the first Space that claims it.
 */
export function deriveProjects({
  spaces,
  agents,
  threads,
  lists,
  tasks,
  personalListId,
  live,
}: {
  spaces: readonly UnifiedSpace[];
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  lists: readonly CloudTaskList[];
  tasks: readonly CloudTaskItem[];
  personalListId: string;
  live?: ReadonlyMap<string, ThreadLiveActivity>;
}): Project[] {
  const claimedThreads = new Set<string>();
  const claimedAgents = new Set<string>();
  const claimedTasks = new Set<string>();
  const build = (
    id: string,
    space: UnifiedSpace | null,
    ownAgents: PrecisionAgentMember[],
    ownThreads: LocalAgentTaskRecord[],
    listId: string | null,
    ownTasks: CloudTaskItem[],
  ): Project => {
    const open = ownTasks.filter((task) => !isTaskEnded(task.status)).length;
    const list = listId ? lists.find((l) => l.id === listId) : undefined;
    return {
      id,
      name: space?.name ?? "",
      space,
      agents: ownAgents,
      threads: [...ownThreads].sort(byNewest),
      listId,
      tasks: [...ownTasks].sort(openFirst),
      // Cloud knows how many are open in a list even where its tasks aren't loaded yet
      openTaskCount: Math.max(open, list?.openCount ?? 0),
      working: countLive(ownThreads, live, "working"),
      waiting: countLive(ownThreads, live, "waiting"),
      lastActiveAt: ownThreads.reduce((latest, t) => Math.max(latest, t.updatedAt ?? 0), 0),
    };
  };

  const projects = spaces.map((space) => {
    const ownAgents = filterAgentsByUnifiedScope(agents, space.id, spaces).filter(
      (agent) => !claimedAgents.has(agent.id),
    );
    ownAgents.forEach((agent) => claimedAgents.add(agent.id));
    const ownThreads = filterThreadsByUnifiedScope(threads, space.id, agents, spaces).filter(
      (thread) => !claimedThreads.has(thread.id),
    );
    ownThreads.forEach((thread) => claimedThreads.add(thread.id));
    const listId = space.cloudListId;
    const agentIds = new Set(ownAgents.map((agent) => agent.id));
    // Without a list of its own, its tasks are the ones its AI employees have
    const ownTasks = tasks.filter((task) =>
      listId
        ? taskListId(task, personalListId) === listId
        : Boolean(task.agentId && agentIds.has(task.agentId)),
    );
    ownTasks.forEach((task) => claimedTasks.add(task.id));
    return build(space.id, space, ownAgents, ownThreads, listId, ownTasks);
  });

  projects.push(
    build(
      PERSONAL_PROJECT_ID,
      null,
      agents.filter((agent) => !claimedAgents.has(agent.id)),
      threads.filter((thread) => !claimedThreads.has(thread.id)),
      personalListId,
      tasks.filter(
        (task) => !claimedTasks.has(task.id) && taskListId(task, personalListId) === personalListId,
      ),
    ),
  );
  return projects;
}

/** Tasks that are not ended, in every list: what 全部任务 says under its name. */
export function countOpenTasks(
  lists: readonly CloudTaskList[],
  tasks: readonly CloudTaskItem[],
  personalListId: string,
): number {
  const known = new Map<string, number>();
  for (const task of tasks) {
    if (isTaskEnded(task.status)) continue;
    const id = taskListId(task, personalListId);
    known.set(id, (known.get(id) ?? 0) + 1);
  }
  for (const list of lists) known.set(list.id, Math.max(known.get(list.id) ?? 0, list.openCount ?? 0));
  let total = 0;
  for (const n of known.values()) total += n;
  return total;
}
