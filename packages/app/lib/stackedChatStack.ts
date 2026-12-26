import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { resolveBotActiveThreadId } from "@/lib/botRuntimeMode";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

/** Maximum number of simultaneously stacked Bot peek sheets. */
export const MAX_STACKED_CHAT_DEPTH = 3;

/**
 * Push `targetThreadId` onto the stacked peek drawer stack.
 *
 * Rules:
 * - Empty targets are ignored.
 * - Clicking the base main chat collapses an open stack back to `[]` (or stays `[]`).
 * - Clicking the currently top stacked chat is a no-op.
 * - Clicking a chat that is already deeper in the stack pops back to it (no duplicates).
 * - Otherwise appends `targetThreadId` and trims the oldest layer beyond `MAX_STACKED_CHAT_DEPTH`.
 */
export function pushStackedChat(
  stack: readonly string[],
  targetThreadId: string,
  baseThreadId: string | null,
): string[] {
  const target = targetThreadId.trim();
  if (!target) return [...stack];
  if (baseThreadId && target === baseThreadId) {
    return [];
  }
  if (stack.length > 0 && stack[stack.length - 1] === target) {
    return [...stack];
  }
  const existingIdx = stack.indexOf(target);
  if (existingIdx >= 0) {
    return stack.slice(0, existingIdx + 1);
  }
  const next = [...stack, target];
  if (next.length > MAX_STACKED_CHAT_DEPTH) {
    return next.slice(next.length - MAX_STACKED_CHAT_DEPTH);
  }
  return next;
}

/** Pop the topmost stacked peek sheet. */
export function popStackedChat(stack: readonly string[]): string[] {
  if (stack.length === 0) return [];
  return stack.slice(0, -1);
}

/** Jump directly back to layer `index` in the stack (0-based). */
export function popStackedChatToIndex(
  stack: readonly string[],
  index: number,
): string[] {
  if (stack.length === 0) return [];
  if (index < 0) return [];
  if (index >= stack.length - 1) return [...stack];
  return stack.slice(0, index + 1);
}

/** Remove stale thread IDs or any entry that matches the current base thread. */
export function pruneStackedChats(
  stack: readonly string[],
  validThreadIds: ReadonlySet<string>,
  baseThreadId: string | null,
): string[] {
  if (stack.length === 0) return [];
  const next: string[] = [];
  for (const id of stack) {
    if (!id || id === baseThreadId) continue;
    if (!validThreadIds.has(id)) continue;
    if (!next.includes(id)) next.push(id);
  }
  return next;
}

/** Resolve the primary live thread ID for an Agent from loaded records. */
export function resolveAgentThreadId(
  agent: Pick<
    PrecisionAgentMember,
    "terminalId" | "sessionIds" | "runtimeMode" | "structuredSessionId"
  >,
  threads: readonly LocalAgentTaskRecord[],
): string | null {
  const primary = resolveBotActiveThreadId(agent);
  if (primary && threads.some((t) => t.id === primary)) {
    return primary;
  }
  if (agent.terminalId && threads.some((t) => t.id === agent.terminalId)) {
    return agent.terminalId;
  }
  if (agent.sessionIds && agent.sessionIds.length > 0) {
    for (const sid of agent.sessionIds) {
      if (threads.some((t) => t.id === sid)) return sid;
    }
  }
  return null;
}
