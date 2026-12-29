/**
 * Pure ordering and pointer-drag layout math for reordering pinned conversations.
 *
 * `pinnedThreadIds` in `useOdkUiStore` is global across spaces, whereas a single space view
 * only renders the pinned rows belonging to that space (and not currently elevated into
 * "Needs you"). All reordering preserves hidden/other-space pin slots untouched.
 */

export interface DragTileRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Immutably move an item from `fromIndex` to `toIndex`. */
export function moveItemInList<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Reorder only the visible pinned IDs within the full `allPinnedIds` array,
 * keeping every other-space or temporarily elevated pinned ID at its existing slot.
 */
export function reorderVisiblePinnedIds(
  allPinnedIds: readonly string[],
  nextVisibleIds: readonly string[],
): string[] {
  const cleanedNext: string[] = [];
  const nextSeen = new Set<string>();
  for (const raw of nextVisibleIds) {
    const id = raw.trim();
    if (!id || nextSeen.has(id)) continue;
    nextSeen.add(id);
    cleanedNext.push(id);
  }
  if (cleanedNext.length < 2) {
    return [...allPinnedIds];
  }

  // Only reorder IDs that actually exist in `allPinnedIds` so stale references never inject ghosts.
  const allSet = new Set(allPinnedIds);
  const validNext = cleanedNext.filter((id) => allSet.has(id));
  if (validNext.length < 2) {
    return [...allPinnedIds];
  }
  const visibleSet = new Set(validNext);

  let cursor = 0;
  return allPinnedIds.map((id) => {
    if (!visibleSet.has(id)) return id;
    const replacement = validNext[cursor];
    cursor += 1;
    return replacement ?? id;
  });
}

/** Resolve the canonical key stored in `pinnedThreadIds` for a pinned inbox row. */
export function resolvePinnedRowKey(
  row: {
    id: string;
    thread?: { id?: string | null } | null;
    agent?: {
      id?: string | null;
      terminalId?: string | null;
      structuredSessionId?: string | null;
    } | null;
  },
  pinnedSet: ReadonlySet<string>,
): string {
  if (pinnedSet.has(row.id)) return row.id;
  const threadId = row.thread?.id?.trim();
  if (threadId && pinnedSet.has(threadId)) return threadId;
  const structuredId = row.agent?.structuredSessionId?.trim();
  if (structuredId && pinnedSet.has(structuredId)) return structuredId;
  const terminalId = row.agent?.terminalId?.trim();
  if (terminalId && pinnedSet.has(terminalId)) return terminalId;
  const agentId = row.agent?.id?.trim();
  if (agentId && pinnedSet.has(agentId)) return agentId;
  return row.id;
}

/**
 * Collect all keys that identify the same inbox row across hibernated/woken states
 * so unpinning a Bot's primary conversation clears every alias (e.g. `agent.id`,
 * `terminalId`, `structuredSessionId`, and `thread.id`). Non-primary clone rows
 * only return their own thread/row key.
 */
export function collectPinnedRowAliases(row: {
  id: string;
  primary?: boolean;
  thread?: { id?: string | null } | null;
  agent?: {
    id?: string | null;
    terminalId?: string | null;
    structuredSessionId?: string | null;
  } | null;
}): string[] {
  const out: string[] = [];
  const add = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (trimmed && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  };
  add(row.thread?.id);
  add(row.id);
  if (row.primary && row.agent) {
    add(row.agent.structuredSessionId);
    add(row.agent.terminalId);
    add(row.agent.id);
  }
  return out;
}

/** The slot nearest to the tile being dragged, in a grid whose tiles were at `rects`. */
export function dragTargetIndex(
  rects: readonly DragTileRect[],
  dragIndex: number,
  delta: { x: number; y: number },
): number {
  const from = rects[dragIndex];
  if (!from) return dragIndex;
  let target = dragIndex;
  let nearest = Number.POSITIVE_INFINITY;
  rects.forEach((slot, index) => {
    const x = from.left + from.width / 2 + delta.x - (slot.left + slot.width / 2);
    const y = from.top + from.height / 2 + delta.y - (slot.top + slot.height / 2);
    const distance = x * x + y * y;
    if (distance < nearest) {
      nearest = distance;
      target = index;
    }
  });
  return target;
}

/** How far a tile moves aside while the one at `dragIndex` is held over `targetIndex`. */
export function dragTileOffset(
  rects: readonly DragTileRect[],
  index: number,
  dragIndex: number,
  targetIndex: number,
): { x: number; y: number } {
  const slot =
    index > dragIndex && index <= targetIndex
      ? index - 1
      : index < dragIndex && index >= targetIndex
        ? index + 1
        : index;
  const from = rects[index];
  const to = rects[slot];
  return from && to ? { x: to.left - from.left, y: to.top - from.top } : { x: 0, y: 0 };
}
