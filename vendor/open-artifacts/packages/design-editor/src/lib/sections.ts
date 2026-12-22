import { expandNotesToGroups, groupItems, isLockedObject, pageOf, type Canvas, type CanvasNote, type Rect } from '@openartifactsai/design-core';
import { noteBounds, rotatedNoteBounds } from './notes.ts';

export function nextSectionName(canvas: Canvas): string {
  const taken = new Set(Object.values(canvas.notes).filter(n => n.kind === 'section').map(n => n.name));
  let i = 1;
  while (taken.has(`Section ${i}`)) i++;
  return `Section ${i}`;
}

/** The label lives above a section. Its four edges keep the same target size at any zoom. */
export function onSectionEdge(rect: Rect, point: { x: number; y: number }, zoom: number): boolean {
  const dx = Math.min(point.x - rect.x, rect.x + rect.w - point.x);
  const dy = Math.min(point.y - rect.y, rect.y + rect.h - point.y);
  return Math.abs(Math.min(dx, dy)) * zoom <= 4;
}

export function covers(outer: Rect, inner: Rect): boolean {
  const offsetX = inner.x - outer.x, offsetY = inner.y - outer.y;
  return offsetX >= 0 && offsetY >= 0 && offsetX + inner.w <= outer.w && offsetY + inner.h <= outer.h;
}

/** Each axis must overlap by half the item's extent. Degenerate axes count only inside the section. */
export function inSection(area: Rect, item: Rect, nested: boolean): boolean {
  if (nested) return covers(area, item) && (item.w < area.w || item.h < area.h);
  // A backdrop may be offset. Size alone distinguishes it from a matching artboard.
  if (item.w >= area.w && item.h >= area.h && (item.w > area.w || item.h > area.h)) return false;
  const middleInside = (at: number, length: number, start: number, span: number) =>
    Math.min(start + span, at + length) - Math.max(start, at) >= length / 2;
  return middleInside(item.x, item.w, area.x, area.w) && middleInside(item.y, item.h, area.y, area.h);
}

export interface SectionMembers {
  boards: string[];
  notes: string[];
}

/** The smallest unlocked section under an empty spot, except when it fills the viewport. */
export function sectionAt(canvas: Canvas, ids: readonly string[], point: { x: number; y: number }, viewport: Rect): string | undefined {
  let chosen: string | undefined, size = Infinity;
  for (const id of ids) {
    const note = canvas.notes[id];
    if (note?.kind !== 'section' || isLockedObject(note)) continue;
    const r = noteBounds(note);
    if (r.w * r.h > size || covers(r, viewport) || !covers(r, { ...point, w: 0, h: 0 })) continue;
    chosen = id;
    size = r.w * r.h;
  }
  return chosen;
}

/** Membership is positional. Re-evaluate at the start of an operation, never halfway through a drag. */
export function withContents(
  canvas: Canvas, boards: readonly string[], notes: readonly string[],
  boxFor: (note: CanvasNote, id: string) => Rect = noteBounds,
): SectionMembers {
  const boardSet = new Set(boards);
  const noteSet = new Set(notes);
  const pending = [...noteSet];
  let groups: ReturnType<typeof groupItems> | undefined;
  while (pending.length) {
    const area = canvas.notes[pending.pop()!];
    if (area?.kind !== 'section' || isLockedObject(area)) continue;
    const page = pageOf(canvas, area);
    const bounds = noteBounds(area);
    for (const file of canvas.order) {
      const board = canvas.boards[file];
      if (board && pageOf(canvas, board) === page && inSection(bounds, board, false)) boardSet.add(file);
    }
    const found: string[] = [];
    for (const [id, item] of Object.entries(canvas.notes)) {
      if (noteSet.has(id) || pageOf(canvas, item) !== page) continue;
      const rect = rotatedNoteBounds(item, boxFor(item, id));
      if (inSection(bounds, rect, item.kind === 'section')) found.push(id);
    }
    if (!found.length) continue;
    for (const id of expandNotesToGroups(groups ??= groupItems(canvas), found, notes)) {
      if (noteSet.has(id)) continue;
      noteSet.add(id);
      if (canvas.notes[id]?.kind === 'section') pending.push(id);
    }
  }
  return { boards: [...boardSet], notes: [...noteSet] };
}

export function sectionOffset(canvas: Canvas, notes: readonly string[]): number | undefined {
  const areas = notes.map(id => canvas.notes[id]).filter((item): item is CanvasNote => item?.kind === 'section');
  if (areas.length === 0) return;
  return Math.max(...areas.map(area => area.x + noteBounds(area).w)) - Math.min(...areas.map(area => area.x)) + 80;
}
