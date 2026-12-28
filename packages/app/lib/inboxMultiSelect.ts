import type { ImInboxRow } from "./imInboxModel";

/** Only rows backed by a real thread/session record can be batch-deleted. */
export function isRowBatchDeletable(row: ImInboxRow): boolean {
  return row.kind === "thread" && Boolean(row.thread);
}

/**
 * Collects currently visible deletable rows in exact top-to-bottom display order
 * (expanded Pinned rows, main list rows, then expanded Finished clones).
 */
export function collectVisibleDeletableRows(input: {
  showPinned: boolean;
  pinnedCollapsed: boolean;
  doneFolded: boolean;
  pins: readonly ImInboxRow[];
  rows: readonly ImInboxRow[];
  done: readonly ImInboxRow[];
}): ImInboxRow[] {
  const ordered: ImInboxRow[] = [];
  if (input.showPinned && !input.pinnedCollapsed) {
    for (const row of input.pins) {
      if (isRowBatchDeletable(row)) ordered.push(row);
    }
  }
  for (const row of input.rows) {
    if (isRowBatchDeletable(row)) ordered.push(row);
  }
  if (!input.doneFolded) {
    for (const row of input.done) {
      if (isRowBatchDeletable(row)) ordered.push(row);
    }
  }
  return ordered;
}

export function toggleSelectionId(
  selected: ReadonlySet<string>,
  rowId: string,
): Set<string> {
  const next = new Set(selected);
  if (next.has(rowId)) next.delete(rowId);
  else next.add(rowId);
  return next;
}

/**
 * Shift-click range selection along visible row order.
 * Selects every ID between `anchorId` and `targetId` inclusive when both are visible;
 * otherwise falls back to toggling `targetId`.
 */
export function selectSelectionRange(input: {
  selected: ReadonlySet<string>;
  orderedIds: readonly string[];
  anchorId: string | null;
  targetId: string;
}): Set<string> {
  const { selected, orderedIds, anchorId, targetId } = input;
  const targetIdx = orderedIds.indexOf(targetId);
  const anchorIdx = anchorId ? orderedIds.indexOf(anchorId) : -1;
  if (targetIdx < 0 || anchorIdx < 0) {
    return toggleSelectionId(selected, targetId);
  }
  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  const next = new Set(selected);
  for (let i = start; i <= end; i += 1) {
    const id = orderedIds[i];
    if (id) next.add(id);
  }
  return next;
}

/** Drops any selected IDs that are no longer present in the current deletable set. */
export function pruneSelection(
  selected: ReadonlySet<string>,
  validIds: ReadonlySet<string>,
): Set<string> {
  let changed = false;
  for (const id of selected) {
    if (!validIds.has(id)) {
      changed = true;
      break;
    }
  }
  if (!changed) return selected instanceof Set ? selected : new Set(selected);
  const next = new Set<string>();
  for (const id of selected) {
    if (validIds.has(id)) next.add(id);
  }
  return next;
}

export interface BatchDeleteSummary {
  total: number;
  agentSessionCount: number;
  plainChatCount: number;
  previewTitles: string[];
}

export function summarizeBatchDeleteTargets(
  targets: readonly { title: string; hasAgent: boolean }[],
  maxPreview = 3,
): BatchDeleteSummary {
  let agentSessionCount = 0;
  let plainChatCount = 0;
  const previewTitles: string[] = [];
  for (const t of targets) {
    if (t.hasAgent) agentSessionCount += 1;
    else plainChatCount += 1;
    if (previewTitles.length < maxPreview && t.title.trim()) {
      previewTitles.push(t.title.trim());
    }
  }
  return {
    total: targets.length,
    agentSessionCount,
    plainChatCount,
    previewTitles,
  };
}
