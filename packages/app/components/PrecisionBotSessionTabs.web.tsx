import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { StatusDotTone } from "@/components/odk-ui";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface BotSessionTabItem {
  terminalId: string;
  label: string;
  isPrimary: boolean;
  tone: StatusDotTone | null;
}

/**
 * An agent's conversations:
 * - Primary session (`agent.terminalId`) is always first, labeled "主对话" / "Main chat".
 * - Additional 1:N sub-sessions follow, ordered by most recently active/created,
 *   labeled by their task_ref or cleaned conversation title.
 */
export function buildBotSessionTabs(params: {
  agent: Pick<
    PrecisionAgentMember,
    "terminalId" | "name" | "sessionIds" | "sessionTaskRefs" | "sessionStatuses"
  >;
  bot?: Pick<TerminalBot, "sessions"> | null;
  threads: readonly LocalAgentTaskRecord[];
  liveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  isZh: boolean;
}): BotSessionTabItem[] {
  const { agent, bot, threads, liveActivityById, isZh } = params;
  const threadById = new Map<string, LocalAgentTaskRecord>();
  for (const rec of threads) {
    threadById.set(rec.id, rec);
  }
  const linkById = new Map<
    string,
    NonNullable<TerminalBot["sessions"]>[number]
  >();
  for (const link of bot?.sessions ?? []) {
    linkById.set(link.terminal_id, link);
  }

  const primaryId = agent.terminalId;
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  if (primaryId) {
    orderedIds.push(primaryId);
    seen.add(primaryId);
  }

  const secondaryIds: string[] = [];
  for (const sid of agent.sessionIds ?? []) {
    if (!sid || seen.has(sid)) continue;
    seen.add(sid);
    secondaryIds.push(sid);
  }
  for (const link of bot?.sessions ?? []) {
    if (!link.terminal_id || seen.has(link.terminal_id)) continue;
    seen.add(link.terminal_id);
    secondaryIds.push(link.terminal_id);
  }

  // Sort secondary sessions chronologically (oldest first so tab positions stay stable as new ones are added).
  secondaryIds.sort((a, b) => {
    const aTime =
      linkById.get(a)?.created_at ?? threadById.get(a)?.updatedAt ?? 0;
    const bTime =
      linkById.get(b)?.created_at ?? threadById.get(b)?.updatedAt ?? 0;
    return aTime - bTime;
  });

  orderedIds.push(...secondaryIds);

  const resolveTone = (tid: string): StatusDotTone | null => {
    const live = liveActivityById?.get(tid);
    if (live?.state === "waiting") return "wa";
    if (live?.state === "working") return "run";
    const status = agent.sessionStatuses?.[tid];
    if (status === "waiting") return "wa";
    if (status === "working") return "run";
    return null;
  };

  let subIdx = 0;
  return orderedIds.map((terminalId) => {
    const isPrimary = terminalId === primaryId;
    if (isPrimary) {
      return {
        terminalId,
        label: isZh ? "主对话" : "Main chat",
        isPrimary: true,
        tone: resolveTone(terminalId),
      };
    }

    subIdx += 1;
    const rec = threadById.get(terminalId);
    const link = linkById.get(terminalId);
    const taskRef = agent.sessionTaskRefs?.[terminalId] ?? link?.task_ref;
    const rawTitle = rec?.title ?? link?.title ?? "";
    const cleaned = rawTitle
      ? cleanConversationTitle(rawTitle, "").trim()
      : "";
    const fallbackLabel = isZh ? `对话 ${subIdx}` : `Chat ${subIdx}`;
    const isSameAsBotName =
      cleaned.toLowerCase() === agent.name.trim().toLowerCase();
    const label =
      cleaned && !isSameAsBotName
        ? cleaned
        : taskRef
          ? taskRef
          : fallbackLabel;

    return {
      terminalId,
      label,
      isPrimary: false,
      tone: resolveTone(terminalId),
    };
  });
}
