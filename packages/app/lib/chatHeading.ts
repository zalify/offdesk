import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import { chatName, resolvePrimaryThreadIdForAgent, threadPlaceLine } from "./imInboxModel";

export interface ChatHeading {
  title: string;
  /** An agent's own chat: the title is the agent's name, and there is nothing to add. */
  isPrimary: boolean;
  /** The task's number, unless the title has it. */
  taskRef: string | null;
  /** The agent's name, unless the title already is it. */
  agentName: string | null;
  /** Without an agent: what runs there and in which folder. */
  place: string | null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The two lines of an open conversation's title, the same on phone, foldable and desktop. What
 * it is doing is said at the composer (`PrecisionChatSeat`), not here.
 */
export function chatHeading({
  thread,
  agent,
  displayRef,
  isZh,
}: {
  thread: LocalAgentTaskRecord;
  agent: Pick<
    PrecisionAgentMember,
    | "id"
    | "name"
    | "terminalId"
    | "sessionIds"
    | "sessionTaskRefs"
    | "runtimeMode"
    | "structuredSessionId"
  > | null;
  /** The number of the task it was started from (`OFF-12`). */
  displayRef?: string | null;
  isZh: boolean;
}): ChatHeading {
  const isPrimary = Boolean(agent && resolvePrimaryThreadIdForAgent(agent) === thread.id);
  const name = chatName({ thread, agent, isPrimary, isZh });
  const title = name.title || (isZh ? "新对话" : "New chat");
  const own = isPrimary && !name.isTask;
  const ref = own ? "" : name.taskRef || displayRef?.trim() || "";
  return {
    title,
    isPrimary: own,
    taskRef: ref && !title.toUpperCase().includes(ref.toUpperCase()) ? ref : null,
    agentName: agent && !same(agent.name, title) ? agent.name : null,
    place: agent ? null : threadPlaceLine(thread, isZh),
  };
}
