import {
  normalizeBotRuntimeMode,
  normalizeBotStructuredSessionId,
  type TerminalBotRuntimeMode,
} from "./terminalBotsApi";

export interface BotRuntimeModeLike {
  terminalId?: string | null;
  terminal_id?: string | null;
  runtimeMode?: TerminalBotRuntimeMode | null;
  runtime_mode?: TerminalBotRuntimeMode | null;
  structuredSessionId?: string | null;
  structured_session_id?: string | null;
  dormantPtyTerminalId?: string | null;
  sessionIds?: readonly string[];
}

/**
 * True when a Bot/Agent is running in `"structured"` mode with a bound
 * `agent_session` id.
 */
export function isStructuredBot(
  bot: BotRuntimeModeLike | null | undefined,
): boolean {
  if (!bot) return false;
  const mode = normalizeBotRuntimeMode(bot.runtimeMode ?? bot.runtime_mode);
  const sid = normalizeBotStructuredSessionId(
    bot.structuredSessionId ?? bot.structured_session_id,
  );
  return mode === "structured" && Boolean(sid);
}

/**
 * Canonical primary conversation thread ID for a Bot/Agent:
 * - In `"structured"` mode with a non-empty `structuredSessionId`, returns `structuredSessionId`.
 * - Otherwise returns `terminalId` (or `terminal_id`), falling back to the first `sessionIds` entry.
 */
export function resolveBotActiveThreadId(
  bot: BotRuntimeModeLike | null | undefined,
): string {
  if (!bot) return "";
  const mode = normalizeBotRuntimeMode(bot.runtimeMode ?? bot.runtime_mode);
  const structuredId = normalizeBotStructuredSessionId(
    bot.structuredSessionId ?? bot.structured_session_id,
  );
  if (mode === "structured" && structuredId) {
    return structuredId;
  }
  const tid = (bot.terminalId ?? bot.terminal_id)?.trim();
  if (tid) return tid;
  const firstSession = bot.sessionIds?.find((sid) => Boolean(sid?.trim()));
  return firstSession?.trim() ?? "";
}

/**
 * When a Bot runs in `"structured"` mode with a bound `structuredSessionId`,
 * returns its distinct dormant PTY `terminalId` (if any) so UI lists suppress
 * the duplicate dormant PTY twin.
 */
export function dormantPtyTerminalIdForBot(
  bot: BotRuntimeModeLike | null | undefined,
): string | null {
  if (!bot || !isStructuredBot(bot)) return null;
  const structuredId = normalizeBotStructuredSessionId(
    bot.structuredSessionId ?? bot.structured_session_id,
  );
  const explicitDormant = bot.dormantPtyTerminalId?.trim() ?? "";
  if (explicitDormant && explicitDormant !== structuredId) {
    return explicitDormant;
  }
  const tid = (bot.terminalId ?? bot.terminal_id)?.trim() ?? "";
  if (!tid || !structuredId || tid === structuredId) return null;
  return tid;
}

/** Collect all dormant PTY twin terminal IDs across a list of Bots/Agents. */
export function collectDormantPtyTerminalIds(
  bots: readonly BotRuntimeModeLike[],
): Set<string> {
  const dormant = new Set<string>();
  for (const bot of bots) {
    const id = dormantPtyTerminalIdForBot(bot);
    if (id) dormant.add(id);
  }
  return dormant;
}

/** True when `threadId` belongs to `bot` (primary terminal, structured session, or 1:N session). */
export function botOwnsThreadId(
  bot: BotRuntimeModeLike & {
    sessions?: readonly { terminal_id: string }[];
  },
  threadId: string | null | undefined,
): boolean {
  const tid = threadId?.trim();
  if (!tid) return false;
  const structuredId = normalizeBotStructuredSessionId(
    bot.structuredSessionId ?? bot.structured_session_id,
  );
  if (structuredId && structuredId === tid) return true;
  const primaryTid = (bot.terminalId ?? bot.terminal_id)?.trim();
  if (primaryTid && primaryTid === tid) return true;
  if (bot.sessionIds?.includes(tid)) return true;
  if (bot.sessions?.some((s) => s.terminal_id === tid)) return true;
  return false;
}
