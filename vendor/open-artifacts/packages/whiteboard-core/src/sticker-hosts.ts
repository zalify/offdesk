/**
 * Sticker hosts on the stored board: a sticker (or an unlocked highlighter
 * stroke) records the host it sits on and where both were (`on`: `[hostId,
 * hostX, hostY, stickerX, stickerY, offX?, offY?]`). When someone else moves
 * the host and the sticker was not moved, the sticker follows on load
 * ({@link followStickerHosts}); after a local edit the record is refreshed
 * ({@link rebindStickersToHosts}).
 *
 * A followed sticker is a derived element: it remembers its stored twin in
 * {@link persistedElementByDerived} so the shifted position is not written
 * back unless the sticker is edited.
 */

import { bindTableVote, layoutTableStickers } from './table-stickers.ts';
import { canHostSticker, findRiderHost, moveStickersWithHosts, ridesHost } from './attachments.ts';
import { normalizeElementOrKeep, persistedElementByDerived } from './derived.ts';
import { elementLayoutBox, type ElementMeasures } from './geometry.ts';
import { COORDINATE_LIMIT, elementTurn, isElementLocked, type BoardElement, type ElementId, type StickerElement, type StickerOn, type StrokeElement } from './schema.ts';

let stickerRebindSuspended = false;

/** The sticker (or stroke) without a recorded host. */
export function withoutStickerHost(element: StickerElement): StickerElement;
export function withoutStickerHost(element: StrokeElement): StrokeElement;
export function withoutStickerHost(element: StickerElement | StrokeElement): StickerElement | StrokeElement;
export function withoutStickerHost(element: StickerElement | StrokeElement): StickerElement | StrokeElement {
  if (element.type === 'stroke') {
    const { on: _on, ...rest } = element;
    return rest;
  }
  const { on: _on, cell: _cell, ...rest } = element;
  return rest;
}

/** Clamps a coordinate to the board's extent. */
export function clampToBoardExtent(value: number): number {
  return Math.min(COORDINATE_LIMIT, Math.max(-COORDINATE_LIMIT, value));
}

/** True when the declared width and height (where both have them) are equal. */
export function sameDeclaredSize(a: BoardElement, b: BoardElement): boolean {
  return (!('w' in a) || !('w' in b) || a.w === b.w) && (!('h' in a) || !('h' in b) || a.h === b.h);
}

/** True when two offsets match within a tenth of a unit. */
export function nearlySameOffset(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.100001;
}

/** True when a host's size (declared, measured, or text wrap) changed. */
export function hostShapeChanged(before: BoardElement, after: BoardElement, measures?: ElementMeasures): boolean {
  const beforeBox = elementLayoutBox(before, measures);
  const afterBox = elementLayoutBox(after, measures);
  return (
    !sameDeclaredSize(before, after) ||
    (before.type === 'text' && after.type === 'text' && before.wrap !== after.wrap) ||
    beforeBox?.w !== afterBox?.w ||
    beforeBox?.h !== afterBox?.h
  );
}

/**
 * Stickers follow hosts that moved since they were recorded. A sticker that
 * did not move shifts with its host (unless the recorded offset says it was
 * already shifted); a sticker that moved looks for a new host. The same
 * array comes back when nothing follows.
 */
export function followStickerHosts(elements: readonly BoardElement[], measures?: ElementMeasures): readonly BoardElement[] {
  if (!elements.some((element) => ridesHost(element) && element.on !== undefined)) return layoutTableStickers(elements, measures);
  const byId = new Map(elements.map((element) => [element.id, element]));
  const followed = elements.map((element): BoardElement => {
    if (!ridesHost(element) || element.on === undefined) return element;
    const [hostId, hostX, hostY, stickerX, stickerY, offsetX, offsetY] = element.on;
    const host = byId.get(hostId);
    if (host === undefined || !canHostSticker(host)) return element;
    const stickerUnmoved = element.x === stickerX && element.y === stickerY;
    if (stickerUnmoved && element.type === 'sticker' && element.cell?.[0] === hostId && host.type === 'table' && host.rows[element.cell[1]]) return element;
    const hostUnmoved = host.x === hostX && host.y === hostY;
    if (stickerUnmoved && hostUnmoved) return element;
    const keptOffset =
      offsetX !== undefined && offsetY !== undefined && Math.abs(host.x - hostX - offsetX) < 0.5 && Math.abs(host.y - hostY - offsetY) < 0.5;
    const [x, y] =
      stickerUnmoved && !keptOffset
        ? [clampToBoardExtent(element.x + host.x - hostX), clampToBoardExtent(element.y + host.y - hostY)]
        : [element.x, element.y];
    const nextHost = stickerUnmoved ? host : findRiderHost(element, elements, measures, '');
    if (nextHost === undefined) return withoutStickerHost(element);
    const offset: [number, number] | [] =
      hostUnmoved && nextHost === host ? [clampToBoardExtent(element.x - stickerX), clampToBoardExtent(element.y - stickerY)] : [];
    const source = element.type === 'sticker' && !stickerUnmoved
      ? nextHost.type === 'table' ? bindTableVote(element, { ...element, x: stickerX, y: stickerY }, nextHost, nextHost, measures) : withoutStickerHost(element)
      : element;
    const next: BoardElement = { ...source, x, y, on: [nextHost.id, nextHost.x, nextHost.y, x, y, ...offset] as StickerOn };
    persistedElementByDerived.set(next, { ...element });
    return next;
  });
  return layoutTableStickers(followed.some((element, index) => element !== elements[index]) ? followed : elements, measures);
}

/** Copies followed stickers and highlighters so they lose their derived mark (they will be stored as they are). */
export function unmarkFollowedStickers(elements: readonly BoardElement[]): readonly BoardElement[] {
  const followed = (element: BoardElement): boolean => ridesHost(element) && persistedElementByDerived.has(element);
  return elements.some(followed) ? elements.map((element) => (followed(element) ? { ...element } : element)) : elements;
}

/** Runs `run` without moving stickers onto resized hosts (for edits that set stickers themselves). */
export function withStickerRebindSuspended(run: () => void): void {
  const previous = stickerRebindSuspended;
  stickerRebindSuspended = true;
  try {
    run();
  } finally {
    stickerRebindSuspended = previous;
  }
}

/**
 * Refreshes stickers' (and highlighters') host records after an edit
 * (`before` → `after`):
 * - a sticker left alone whose host was resized or moved by this edit
 *   moves with it (scaled to the new size);
 * - every sticker that moved, or whose host changed, records its current
 *   host (or drops the record when it sits on nothing);
 * - a locked stroke that was edited drops its record.
 * The same array comes back when nothing changes.
 */
export function rebindStickersToHosts(before: readonly BoardElement[], after: readonly BoardElement[], measures?: ElementMeasures): readonly BoardElement[] {
  const lockedOnHost = (element: BoardElement): element is StrokeElement => element.type === 'stroke' && element.on !== undefined && isElementLocked(element);
  if (!after.some((element) => ridesHost(element) || lockedOnHost(element))) return after;
  const beforeById = new Map(before.map((element) => [element.id, element]));
  const afterById = new Map(after.map((element) => [element.id, element]));
  const rehosts = new Map(
    (stickerRebindSuspended ? [] : after).flatMap((element): Array<[ElementId, ElementId]> => {
      if (element.type === 'sticker' && element.cell) return [];
      const hostId = ridesHost(element) && beforeById.get(element.id) === element ? element.on?.[0] : undefined;
      if (hostId === undefined) return [];
      const hostBefore = beforeById.get(hostId);
      const hostAfter = afterById.get(hostId);
      if (hostBefore === undefined || hostAfter === undefined || hostBefore === hostAfter || !canHostSticker(hostBefore) || !canHostSticker(hostAfter)) return [];
      if (elementTurn(hostAfter) !== 0 && elementTurn(hostBefore) === elementTurn(hostAfter) && (hostAfter.type === 'note' || hostAfter.type === 'text')) return [];
      const reshaped = hostShapeChanged(hostBefore, hostAfter, measures);
      if ((!reshaped && hostBefore.x === hostAfter.x && hostBefore.y === hostAfter.y) || findRiderHost(element, before, measures)?.id !== hostId) return [];
      return !reshaped || (!(hostAfter.type === 'text' && hostAfter.wrap === undefined) && findRiderHost(element, after, measures)?.id !== hostId)
        ? [[element.id, hostId]]
        : [];
    }),
  );
  const rehosted: readonly BoardElement[] =
    rehosts.size === 0
      ? after
      : moveStickersWithHosts(before, [...after], measures, { hosts: rehosts, only: true, stretch: true }).map((element) =>
          ridesHost(element) && rehosts.has(element.id) ? { ...element, x: clampToBoardExtent(element.x), y: clampToBoardExtent(element.y) } : element,
        );
  const rebound = rehosted.map((element): BoardElement => {
    const previous = beforeById.get(element.id);
    if (!ridesHost(element)) return previous !== element && lockedOnHost(element) ? withoutStickerHost(element) : element;
    const hostId = element.on?.[0] ?? (previous !== undefined && previous !== element ? findRiderHost(previous, before, measures)?.id : undefined);
    const hostCandidate = hostId === undefined ? undefined : afterById.get(hostId);
    const host = hostCandidate !== undefined && canHostSticker(hostCandidate) ? hostCandidate : undefined;
    const hostBefore = host === undefined ? undefined : beforeById.get(host.id);
    if (element.type === 'sticker' && element.cell && previous === element && host?.type === 'table') {
      if (Object.hasOwn(host.rows, element.cell[1])) return element;
      return withoutStickerHost(element);
    }
    if (previous === element && (host === undefined || hostBefore === host)) return element;
    const movedWithHost =
      host !== undefined &&
      (element.type === 'sticker' || hostBefore !== host) &&
      previous?.type === element.type &&
      hostBefore !== undefined &&
      canHostSticker(hostBefore) &&
      sameDeclaredSize(hostBefore, host) &&
      nearlySameOffset(element.x - previous.x, host.x - hostBefore.x) &&
      nearlySameOffset(element.y - previous.y, host.y - hostBefore.y);
    const standsAt = (x: number, y: number): boolean => element.x === x && element.y === y;
    const keepsRecordedHost =
      previous === undefined ||
      (previous.type === element.type && standsAt(previous.x, previous.y)) ||
      (element.on !== undefined && standsAt(element.on[3], element.on[4])) ||
      (hostBefore !== undefined && host !== undefined && (hostShapeChanged(hostBefore, host, measures) || elementTurn(hostBefore) !== elementTurn(host)));
    const nextHost = movedWithHost ? host : findRiderHost(element, rehosted, measures, keepsRecordedHost ? hostId : '');
    const record: StickerOn | undefined = nextHost === undefined ? undefined : [nextHost.id, nextHost.x, nextHost.y, element.x, element.y];
    const sameRecord = element.on !== undefined && String(record) === String(element.on.slice(0, 5));
    if (element.type === 'sticker' && !previous && element.cell && !nextHost) return element;
    const bound = element.type === 'sticker' && nextHost?.type === 'table'
      ? bindTableVote(element, previous, nextHost, beforeById.get(nextHost.id), measures)
      : element.type === 'sticker' && element.cell ? withoutStickerHost(element) : element;
    if (bound === element && sameRecord && !persistedElementByDerived.has(element)) return element;
    return record === undefined ? withoutStickerHost(bound) : normalizeElementOrKeep({ ...bound, on: sameRecord ? element.on : record });
  });
  const next = rebound.some((element, index) => element !== rehosted[index]) ? rebound : rehosted;
  return layoutTableStickers(next, measures, false);
}
