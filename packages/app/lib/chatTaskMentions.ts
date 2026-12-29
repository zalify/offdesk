import type { CloudTaskItem } from "@offdesk/shared";
import { workItemRef, type WorkItem } from "@/lib/terminalBotsApi";
import type { TerminalTranscriptMessage } from "@/lib/terminalTranscriptApi";

const REF_RE = /(?<![\w/-])([A-Z][A-Z0-9]{1,9}-\d{1,6})(?![\w-])/g;
const LINK_RE = /odk:\/\/(?:task|item)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/gi;

/**
 * What a chat says about tasks: every ref (`ME-494`) and task link in what the person and the
 * agent wrote, the latest first, each once. What tools printed is left out: a list of tasks
 * an agent read is not what the chat is about. Not every match is a task (`UTF-8`): they are
 * looked up among the tasks there are.
 */
export function taskKeysInChat(messages: readonly TerminalTranscriptMessage[]): string[] {
  const seen = new Set<string>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === "tool" || !msg.text) continue;
    const found: { at: number; key: string }[] = [];
    for (const m of msg.text.matchAll(REF_RE)) found.push({ at: m.index, key: m[1] });
    for (const m of msg.text.matchAll(LINK_RE)) found.push({ at: m.index, key: m[1].toLowerCase() });
    for (const { key } of found.sort((a, b) => b.at - a.at)) seen.add(key);
  }
  return [...seen];
}

export const sameTaskKeys = (a: readonly string[] | undefined, b: readonly string[]) =>
  Boolean(a) && a!.length === b.length && a!.every((key, i) => key === b[i]);

/** A task a chat names: the agent's item for it where there is one, or the task on Cloud. */
export type NamedTask =
  | { kind: "item"; ref: string; item: WorkItem }
  | { kind: "cloud"; ref: string; task: CloudTaskItem };

/** The tasks behind what a chat names, in that order, each once, without `except` (a ref). */
export function tasksNamedInChat(
  keys: readonly string[],
  items: readonly WorkItem[],
  cloudTasks: readonly CloudTaskItem[],
  except?: string | null,
): NamedTask[] {
  const out: NamedTask[] = [];
  const have = new Set<string>(except ? [except.toUpperCase()] : []);
  for (const key of keys) {
    const item = items.find(
      (it) =>
        it.id === key ||
        it.cloud_task_id === key ||
        it.todo_id === key ||
        it.ref?.toUpperCase() === key ||
        it.cloud_ref?.toUpperCase() === key,
    );
    const task = item ? null : cloudTasks.find((t) => t.id === key || t.ref.toUpperCase() === key);
    const ref = item ? workItemRef(item) : task?.ref;
    if (!ref || have.has(ref.toUpperCase())) continue;
    have.add(ref.toUpperCase());
    if (item) out.push({ kind: "item", ref, item });
    else if (task) out.push({ kind: "cloud", ref, task });
  }
  return out;
}

const CLOSED: ReadonlySet<string> = new Set(["done", "canceled"]);
export const chatTaskOpen = (task: NamedTask) =>
  !CLOSED.has(task.kind === "item" ? task.item.status : task.task.status);

export interface ChatTaskGroups {
  /** What the chat is about and still open: the count on the tab. */
  open: NamedTask[];
  /** The same, finished or dropped. */
  closed: NamedTask[];
  /** In an agent's chat for one task: what else the agent has, which this chat is not about. */
  others: WorkItem[];
}

/**
 * The tasks of a chat. An agent's own chat has everything the agent has, and what was named
 * in it. A chat it has for one task (or on the side) has only what was named in it; the
 * agent's other tasks are apart. A chat without an agent has what names its ref.
 */
export function chatTaskGroups({
  items,
  cloudTasks,
  keys,
  botId,
  ownChat,
  threadRef,
  currentRef,
}: {
  items: readonly WorkItem[];
  cloudTasks: readonly CloudTaskItem[];
  keys: readonly string[];
  botId?: string | null;
  /** The agent's own chat, not one it has for a task. */
  ownChat: boolean;
  threadRef?: string | null;
  /** The task the chat was started on: shown apart, so not again here. */
  currentRef?: string | null;
}): ChatTaskGroups {
  const notCurrent = (it: WorkItem) => !currentRef || workItemRef(it) !== currentRef;
  const byChange = (a: WorkItem, b: WorkItem) => b.updated_at - a.updated_at;
  const named = tasksNamedInChat(keys, items, cloudTasks, currentRef);
  const needle = threadRef?.trim().toLowerCase();
  const base = botId
    ? items.filter((it) => it.bot_id === botId && notCurrent(it)).sort(byChange)
    : needle
      ? items
          .filter(
            (it) =>
              notCurrent(it) &&
              (it.title.toLowerCase().includes(needle) || it.body.toLowerCase().includes(needle)),
          )
          .sort(byChange)
      : [];
  const namedRefs = new Set(named.map((t) => t.ref));
  const rest = base.filter((it) => !namedRefs.has(workItemRef(it)));
  const apart = Boolean(botId) && !ownChat;
  const mine: NamedTask[] = apart
    ? named
    : [...named, ...rest.map((item): NamedTask => ({ kind: "item", ref: workItemRef(item), item }))];
  return {
    open: mine.filter(chatTaskOpen),
    closed: mine.filter((t) => !chatTaskOpen(t)),
    others: apart ? rest : [],
  };
}
