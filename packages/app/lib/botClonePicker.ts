import type { BotSessionTabItem } from "@/components/PrecisionBotSessionTabs.web";
import type { ImInboxRow } from "@/lib/imInboxModel";
import type { ThreadForkMap } from "@/lib/threadForks";

export interface BotCloneEntry {
  row: ImInboxRow;
  isBranch: boolean;
  isReview: boolean;
  isWorking: boolean;
  isAttention: boolean;
}

export interface BotCloneSummary {
  botId: string;
  mainRow: ImInboxRow | null;
  clones: BotCloneEntry[];
  totalClones: number;
  activeClones: number;
  hasReview: boolean;
  hasWorking: boolean;
  hasAttention: boolean;
  pillTone: "wa" | "run" | null;
}

function clonePriority(entry: BotCloneEntry): number {
  if (entry.isReview) return 4;
  if (entry.row.needsApproval) return 3;
  if (entry.isWorking) return 2;
  if (entry.row.unread || entry.row.unreadCount > 0) return 1;
  return 0;
}

/**
 * Group non-done sibling clones per Bot so the Bot's primary row in the flat
 * Message List can render a lightweight clickable `N 分身` pill and open the
 * unified searchable clone picker without disturbing global recency ordering.
 */
export function buildBotCloneSummaries({
  rows,
  doneIds,
  threadForks,
}: {
  rows: readonly ImInboxRow[];
  doneIds?: ReadonlySet<string>;
  threadForks?: ThreadForkMap;
}): Map<string, BotCloneSummary> {
  const byBot = new Map<string, { mainRow: ImInboxRow | null; clones: BotCloneEntry[] }>();

  for (const row of rows) {
    if (row.kind !== "thread" || !row.agent?.id) continue;
    if (doneIds?.has(row.id)) continue;

    const botId = row.agent.id;
    let bucket = byBot.get(botId);
    if (!bucket) {
      bucket = { mainRow: null, clones: [] };
      byBot.set(botId, bucket);
    }

    if (row.primary) {
      if (!bucket.mainRow) bucket.mainRow = row;
      continue;
    }

    const fork = threadForks?.get(row.id);
    const isBranch = fork?.kind === "branch";
    const isReview = fork?.state === "review";
    const isWorking = row.working || row.statusTone === "working" || row.statusTone === "waking";
    const isAttention = isReview || row.needsApproval || row.unread || row.unreadCount > 0;

    bucket.clones.push({
      row,
      isBranch,
      isReview,
      isWorking,
      isAttention,
    });
  }

  const result = new Map<string, BotCloneSummary>();
  for (const [botId, bucket] of byBot) {
    bucket.clones.sort((a, b) => {
      const pa = clonePriority(a);
      const pb = clonePriority(b);
      if (pa !== pb) return pb - pa;
      if (a.row.lastActivityMs !== b.row.lastActivityMs) {
        return b.row.lastActivityMs - a.row.lastActivityMs;
      }
      return a.row.id.localeCompare(b.row.id);
    });

    let activeClones = 0;
    let hasReview = false;
    let hasWorking = false;
    let hasAttention = false;
    for (const c of bucket.clones) {
      if (c.isReview) hasReview = true;
      if (c.isWorking) hasWorking = true;
      if (c.isAttention) hasAttention = true;
      if (c.isWorking || c.isAttention) activeClones += 1;
    }

    const pillTone: "wa" | "run" | null =
      hasReview || bucket.clones.some((c) => c.row.needsApproval)
        ? "wa"
        : hasWorking
          ? "run"
          : null;

    result.set(botId, {
      botId,
      mainRow: bucket.mainRow,
      clones: bucket.clones,
      totalClones: bucket.clones.length,
      activeClones,
      hasReview,
      hasWorking,
      hasAttention,
      pillTone,
    });
  }

  return result;
}

export function filterBotCloneEntries(
  entries: readonly BotCloneEntry[],
  query: string,
): BotCloneEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter(({ row }) => {
    const fields = [row.title, row.preview, row.taskRef, row.thread?.title];
    return fields.some((f) => Boolean(f) && f!.toLowerCase().includes(q));
  });
}

export function filterAgentChatsByQuery(
  chats: readonly BotSessionTabItem[],
  query: string,
): BotSessionTabItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...chats];
  return chats.filter((chat) => chat.label.toLowerCase().includes(q));
}
