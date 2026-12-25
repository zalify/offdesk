import { useEffect, useMemo, useRef, useState } from "react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { BotGroupSummary } from "@/lib/botGroupsApi";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  buildImInboxSections,
  type ImInboxCollapsedMap,
  type ImInboxCustomFoldersState,
  type ImInboxSection,
} from "./imInboxFolders";
import {
  buildImInboxRows,
  filterImInboxRows,
  nextAttentionRowAfter,
  type ImInboxRow,
  type LastSaid,
} from "./imInboxModel";
import { useHubSnapshotCache } from "./computerView";
import { useOdkUiStore } from "./odkUiStore";
import { useImInboxCollapsed, useImInboxFolders, type ImInboxFoldersApi } from "./useImInboxFolders";

/** The message list's rows, sections and groups, for the phone, foldable and desktop lists. */
export function useImInboxList(params: {
  threads: readonly LocalAgentTaskRecord[];
  agents: readonly PrecisionAgentMember[];
  botGroups: readonly BotGroupSummary[];
  pinnedThreadIds: readonly string[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  unreadOnly: boolean;
  query: string;
  /** Side chats and subtasks that are done, folded away at the end. */
  doneIds?: ReadonlySet<string>;
  isZh: boolean;
  initialFolders?: ImInboxCustomFoldersState;
  initialCollapsed?: ImInboxCollapsedMap;
}): {
  sections: ImInboxSection[];
  folders: ImInboxFoldersApi;
  collapsedMap: ImInboxCollapsedMap;
  toggleCollapsed: (sectionId: string, collapsed?: boolean) => void;
} {
  const { threads, agents, botGroups, pinnedThreadIds, threadLiveActivityById, isZh } = params;
  const { unreadOnly, query, doneIds } = params;
  const folders = useImInboxFolders(params.initialFolders);
  const { collapsedMap, toggleCollapsed } = useImInboxCollapsed(params.initialCollapsed);
  const terminals = useHubSnapshotCache()?.terminals;
  const lastSaidById = useMemo(() => {
    const byId = new Map<string, LastSaid>();
    for (const t of terminals ?? []) if (t.last_said) byId.set(t.id, t.last_said);
    return byId;
  }, [terminals]);
  const rows = useMemo(
    () =>
      buildImInboxRows({
        threads,
        agents,
        botGroups,
        pinnedThreadIds,
        threadLiveActivityById,
        lastSaidById,
        isZh,
      }),
    [threads, agents, botGroups, pinnedThreadIds, threadLiveActivityById, lastSaidById, isZh],
  );
  const sections = useMemo(
    () =>
      buildImInboxSections({
        rows: filterImInboxRows({ rows, filter: unreadOnly ? "unread" : "all", query }),
        customFolders: folders.customFolders,
        narrowed: unreadOnly || query.trim().length > 0,
        doneIds,
        isZh,
      }),
    [rows, unreadOnly, query, folders.customFolders, doneIds, isZh],
  );
  return { sections, folders, collapsedMap, toggleCollapsed };
}

const JUMP_HIGHLIGHT_MS = 1200;

/**
 * Tapping 消息 while the list shows scrolls to the next conversation that waits for the
 * user, and marks it for a moment. In a folded group, it goes to the group's name.
 */
export function useInboxJump(sections: readonly ImInboxSection[]) {
  const listRef = useRef<HTMLDivElement>(null);
  const lastRowId = useRef<string | null>(null);
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const jumpSeq = useOdkUiStore((s) => s.inboxJumpSeq);
  const seenSeq = useRef(jumpSeq);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  useEffect(() => {
    if (seenSeq.current === jumpSeq) return;
    seenSeq.current = jumpSeq;
    const shown = sectionsRef.current;
    const rows: ImInboxRow[] = shown.flatMap((s) => s.rows);
    const next = nextAttentionRowAfter(rows, lastRowId.current);
    const list = listRef.current;
    if (!list) return;
    if (!next) {
      list.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    lastRowId.current = next.id;
    const sectionId = shown.find((s) => s.rows.includes(next))?.id ?? "";
    const target =
      list.querySelector(`[data-testid="message-row-${CSS.escape(next.id)}"]`) ??
      list.querySelector(`[data-testid="message-section-${CSS.escape(sectionId)}"]`);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    setHighlightedRowId(next.id);
    const timer = window.setTimeout(() => setHighlightedRowId(null), JUMP_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [jumpSeq]);

  return { listRef, highlightedRowId };
}
