import type { CloudTaskItem } from "@offdesk/shared";

/**
 * The open tasks of an agent's page: what it works on, then what it can still be given.
 * What other agents work on is on their own pages.
 */
export function tasksForAgent(
  openTasks: readonly CloudTaskItem[],
  agent: { name: string; taskRefs: ReadonlySet<string> },
): { own: CloudTaskItem[]; free: CloudTaskItem[] } {
  const own: CloudTaskItem[] = [];
  const free: CloudTaskItem[] = [];
  for (const task of openTasks) {
    if (task.workedOnBy === agent.name || agent.taskRefs.has(task.ref)) own.push(task);
    else if (!task.workedOnBy) free.push(task);
  }
  return { own, free };
}
