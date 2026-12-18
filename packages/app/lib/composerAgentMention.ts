import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

export interface InlineMentionMatch {
  query: string;
  start: number;
  end: number;
  /** True when `@` appears at the very beginning of the message (ignoring leading whitespace). */
  isLeading: boolean;
}

export interface LeadingAgentDispatch {
  agent: PrecisionAgentMember;
  handle: string;
  body: string;
}

/** Resolve a stable, mentionable handle (without leading `@`) for an agent. */
export function resolveAgentHandle(
  agent: Pick<PrecisionAgentMember, "id" | "name" | "handle">,
): string {
  const raw = (agent.handle ?? "").trim().replace(/^@+/, "");
  if (raw) return raw;
  const fallback = agent.name.trim().replace(/\s+/g, "-");
  return fallback || agent.id;
}

/**
 * Extract an active `@query` mention right before `cursorPos`.
 * Requires `@` to be at start-of-input or preceded by whitespace so email addresses
 * like `foo@bar.com` do not trigger the picker.
 */
export function extractInlineMentionQuery(
  value: string,
  cursorPos: number = value.length,
): InlineMentionMatch | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, value.length));
  const before = value.slice(0, safeCursor);
  const match = before.match(/(^|\s)@([^\s@]*)$/);
  if (!match) return null;
  const prefixWsLen = match[1].length;
  const start = before.length - match[0].length + prefixWsLen;
  const query = match[2] ?? "";
  const isLeading = value.slice(0, start).trim().length === 0;
  return {
    query,
    start,
    end: safeCursor,
    isLeading,
  };
}

/**
 * Filter and rank agents matching `@query` by handle, name, or role.
 * When `currentSpaceId` is provided, agents belonging to the current space
 * are always prioritized ahead of agents from other spaces (while still
 * keeping cross-space agents discoverable).
 */
export function filterMentionAgents(
  agents: readonly PrecisionAgentMember[],
  query: string,
  currentSpaceId?: string | null,
): PrecisionAgentMember[] {
  const q = query.trim().toLowerCase();
  const activeSpace = currentSpaceId?.trim() || null;
  const statusWeight: Record<PrecisionAgentMember["status"], number> = {
    working: 0,
    waiting: 1,
    idle: 2,
    offline: 3,
  };

  const scored: Array<{
    agent: PrecisionAgentMember;
    inCurrentSpace: boolean;
    score: number;
  }> = [];
  for (const agent of agents) {
    const handle = resolveAgentHandle(agent).toLowerCase();
    const name = agent.name.toLowerCase();
    const role = (agent.role ?? "").toLowerCase();
    const inCurrentSpace = Boolean(activeSpace && agent.spaceId === activeSpace);

    if (!q) {
      scored.push({
        agent,
        inCurrentSpace,
        score: statusWeight[agent.status] ?? 2,
      });
      continue;
    }

    let rank = -1;
    if (handle.startsWith(q)) rank = 0;
    else if (name.startsWith(q)) rank = 1;
    else if (handle.includes(q)) rank = 2;
    else if (name.includes(q)) rank = 3;
    else if (role.includes(q)) rank = 4;

    if (rank >= 0) {
      scored.push({
        agent,
        inCurrentSpace,
        score: rank * 10 + (statusWeight[agent.status] ?? 2),
      });
    }
  }

  scored.sort((a, b) => {
    if (a.inCurrentSpace !== b.inCurrentSpace) {
      return a.inCurrentSpace ? -1 : 1;
    }
    return a.score - b.score || a.agent.name.localeCompare(b.agent.name);
  });
  return scored.map((item) => item.agent);
}

/** Replace the active `@query` range with `@handle ` and return the updated string + caret position. */
export function applyAgentMention(
  value: string,
  match: Pick<InlineMentionMatch, "start" | "end">,
  handle: string,
): { nextValue: string; nextCursor: number } {
  const cleanHandle = handle.trim().replace(/^@+/, "");
  const insertion = `@${cleanHandle} `;
  const before = value.slice(0, match.start);
  const after = value.slice(match.end);
  const trimmedAfter = after.startsWith(" ") ? after.slice(1) : after;
  const nextValue = `${before}${insertion}${trimmedAfter}`;
  return {
    nextValue,
    nextCursor: before.length + insertion.length,
  };
}

/**
 * Detect whether the message begins with `@handle` matching a real agent.
 * Used to highlight and route leading-`@` dispatches directly to that agent.
 */
export function parseLeadingAgentDispatch(
  text: string,
  agents: readonly PrecisionAgentMember[],
): LeadingAgentDispatch | null {
  if (agents.length === 0) return null;
  const trimmed = text.trim();
  const match = trimmed.match(/^@([^\s@]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const token = match[1].toLowerCase();
  const body = (match[2] ?? "").trim();

  const found = agents.find((a) => {
    const h = resolveAgentHandle(a).toLowerCase();
    return h === token || a.name.trim().toLowerCase() === token;
  });
  if (!found) return null;
  return {
    agent: found,
    handle: resolveAgentHandle(found),
    body,
  };
}

/** Strip a leading `@handle ` token from a composer draft. */
export function stripLeadingAgentMention(text: string): string {
  return text.replace(/^\s*@[^\s@]+\s*/, "");
}

export interface MentionDispatchContextMessage {
  role: "user" | "assistant";
  text: string;
}

/**
 * Build the prompt delivered to a target Agent when dispatched via leading `@agent`.
 * Includes concise context from the originating conversation when available.
 */
export function buildMentionDispatchPrompt(options: {
  body: string;
  sourceThreadTitle?: string | null;
  sourceThreadRef?: string | null;
  recentMessages?: readonly MentionDispatchContextMessage[];
  isZh: boolean;
}): string {
  const { body, sourceThreadTitle, sourceThreadRef, recentMessages, isZh } =
    options;
  const trimmedBody = body.trim();
  const sourceLabel = [sourceThreadRef?.trim(), sourceThreadTitle?.trim()]
    .filter(Boolean)
    .join(" · ");

  const contextLines = (recentMessages ?? [])
    .filter((m) => m.text.trim().length > 0)
    .slice(-3)
    .map((m) => {
      const compact = m.text.trim().replace(/\s+/g, " ");
      const clipped =
        compact.length > 220 ? `${compact.slice(0, 220)}…` : compact;
      const who =
        m.role === "user"
          ? isZh
            ? "用户"
            : "User"
          : isZh
            ? "助手"
            : "Assistant";
      return `- ${who}: ${clipped}`;
    });

  if (!sourceLabel && contextLines.length === 0) {
    return trimmedBody;
  }

  const header = isZh
    ? `[来自对话${sourceLabel ? `「${sourceLabel}」` : ""}的 @ 派活]`
    : `[Dispatched via @mention${sourceLabel ? ` from "${sourceLabel}"` : ""}]`;

  const parts = [header];
  if (contextLines.length > 0) {
    parts.push(
      isZh ? "最近上下文摘要：" : "Recent context:",
      ...contextLines,
      "",
    );
  }
  parts.push(isZh ? `请处理：${trimmedBody}` : `Task: ${trimmedBody}`);
  return parts.join("\n");
}
