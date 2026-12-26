import { createContext, useContext } from "react";
import type { AgentRunInfo, LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

/** What a chat needs to say who another Agent's message in it is from. */
export interface ChatSenders {
  threadId: string | null;
  /** This chat's own Agent: a message from another of its chats goes by the chat's name. */
  agentId: string | null;
  /** The chat that started this one. */
  parentId: string | null;
  threads: readonly LocalAgentTaskRecord[];
  runs: readonly AgentRunInfo[];
  agents: readonly PrecisionAgentMember[];
  agentOf: (thread: LocalAgentTaskRecord) => PrecisionAgentMember | null;
  titleOf: (thread: LocalAgentTaskRecord) => string;
  onOpen: (threadId: string) => void;
}

export interface ChatSender {
  name: string;
  agent: PrecisionAgentMember | null;
  /** The chat it was written in, when it is known and still there. */
  thread: LocalAgentTaskRecord | null;
}

export const ChatSendersContext = createContext<ChatSenders | null>(null);
export const useChatSenders = () => useContext(ChatSendersContext);

/** The user, not an Agent: `human` in orchestration mail, 用户 in a Bot's mail. */
export function isFromPerson(from: string): boolean {
  return /^(?:human|user|用户|主人)$/i.test(from.trim());
}

const same = (a: string | null | undefined, b: string) =>
  Boolean(a) && a!.trim().toLowerCase() === b.toLowerCase();

/**
 * Who `from` is: `@handle` of an Agent, the short id of a run (`5767d2c0`), the name a run was
 * given, or `orchestrator` / `root` / `parent`, the chat that started this one.
 */
export function resolveChatSender(
  from: string,
  senders: ChatSenders | null,
  isZh: boolean,
): ChatSender {
  const label = from.trim().replace(/^@/, "");
  const upstream = /^(?:orchestrator|root|parent)$/i.test(label);
  const runId = /^[0-9a-f]{8}(?:-[0-9a-f-]+)?$/i.test(label) ? label.toLowerCase() : null;
  const unknown = upstream
    ? isZh ? "主对话" : "Main chat"
    : runId
      ? isZh ? "另一个智能体" : "Another agent"
      : label;
  if (!senders) return { name: unknown, agent: null, thread: null };

  const threadId = upstream
    ? senders.parentId
    : (senders.runs.find((run) =>
        runId ? run.id.toLowerCase().startsWith(runId) : same(run.label, label),
      )?.terminal_id ?? null);
  const thread =
    threadId && threadId !== senders.threadId
      ? (senders.threads.find((t) => t.id === threadId) ?? null)
      : null;
  if (thread) {
    const agent = senders.agentOf(thread);
    const title = senders.titleOf(thread);
    return {
      name: agent && agent.id !== senders.agentId ? agent.name : title || unknown,
      agent,
      thread,
    };
  }
  const agent = runId || upstream
    ? null
    : (senders.agents.find((a) => same(a.handle, label) || same(a.name, label)) ?? null);
  const agentThread = agent
    ? (() => {
        const candidates = [
          ...(agent.terminalId ? [agent.terminalId] : []),
          ...(agent.sessionIds ?? []),
        ];
        for (const tid of candidates) {
          if (!tid || tid === senders.threadId) continue;
          const found = senders.threads.find((t) => t.id === tid);
          if (found) return found;
        }
        return null;
      })()
    : null;
  return { name: agent?.name ?? unknown, agent, thread: agentThread };
}
