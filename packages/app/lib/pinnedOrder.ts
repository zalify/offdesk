/**
 * Pure ordering and pointer-drag layout math for reordering pinned conversations.
 *
 * `pinnedThreadIds` in `useOdkUiStore` is global across spaces, whereas a single space view
 * only renders the pinned rows belonging to that space (and not currently elevated into
 * "Needs you"). All reordering preserves hidden/other-space pin slots untouched.
 */

export interface DragRowRect {
  top: number;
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
    agent?: { id?: string | null; terminalId?: string | null } | null;
  },
  pinnedSet: ReadonlySet<string>,
): string {
  if (pinnedSet.has(row.id)) return row.id;
  const threadId = row.thread?.id?.trim();
  if (threadId && pinnedSet.has(threadId)) return threadId;
  const terminalId = row.agent?.terminalId?.trim();
  if (terminalId && pinnedSet.has(terminalId)) return terminalId;
  const agentId = row.agent?.id?.trim();
  if (agentId && pinnedSet.has(agentId)) return agentId;
  return row.id;
}

/**
 * Given initial bounding rects for every row in the pinned section, the index being dragged,
 * and the pointer vertical delta (`pointerY - startY`), compute the target slot index.
 */
export function computeVerticalDragTargetIndex(params: {
  rects: readonly DragRowRect[];
  dragIndex: number;
  deltaY: number;
}): number {
  const { rects, dragIndex, deltaY } = params;
  if (dragIndex < 0 || dragIndex >= rects.length) return dragIndex;
  const dragRect = rects[dragIndex];
  const dragCenterY = dragRect.top + dragRect.height / 2 + deltaY;

  let target = dragIndex;
  if (deltaY > 0) {
    for (let i = dragIndex + 1; i < rects.length; i += 1) {
      const mid = rects[i].top + rects[i].height / 2;
      if (dragCenterY > mid) target = i;
      else break;
    }
  } else if (deltaY < 0) {
    for (let i = dragIndex - 1; i >= 0; i -= 1) {
      const mid = rects[i].top + rects[i].height / 2;
      if (dragCenterY < mid) target = i;
      else break;
    }
  }
  return target;
}

/**
 * Visual vertical transform offset (px) for each row while dragging `dragIndex` toward `targetIndex`.
 */
export function computeDragRowOffsetY(params: {
  rects: readonly DragRowRect[];
  index: number;
  dragIndex: number;
  targetIndex: number;
  deltaY: number;
}): number {
  const { rects, index, dragIndex, targetIndex, deltaY } = params;
  if (rects.length === 0 || dragIndex < 0 || dragIndex >= rects.length) return 0;

  if (index === dragIndex) {
    const first = rects[0];
    const last = rects[rects.length - 1];
    const current = rects[dragIndex];
    const minDelta = first.top - current.top - 8;
    const maxDelta = last.top + last.height - (current.top + current.height) + 8;
    return Math.max(minDelta, Math.min(maxDelta, deltaY)) || 0;
  }

  const stride =
    dragIndex + 1 < rects.length
      ? rects[dragIndex + 1].top - rects[dragIndex].top
      : dragIndex > 0
        ? rects[dragIndex].top - rects[dragIndex - 1].top
        : rects[dragIndex].height;

  if (targetIndex > dragIndex && index > dragIndex && index <= targetIndex) {
    return -stride || 0;
  }
  if (targetIndex < dragIndex && index >= targetIndex && index < dragIndex) {
    return stride || 0;
  }
  return 0;
}
