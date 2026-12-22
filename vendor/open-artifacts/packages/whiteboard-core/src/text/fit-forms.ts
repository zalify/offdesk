/**
 * Leave room for a question that wraps onto extra lines in the viewer's
 * fonts. The answer belongs to its question, so the pair moves together
 * when an earlier answer needs space. Never move a separate column or
 * squeeze a form into a fixed object below it.
 */
import { normalizeElementOrKeep } from '../derived.ts';
import { elementBounds, elementLayoutBox } from '../geometry.ts';
import { collectMovingSet, expandSelectionToGroups } from '../groups.ts';
import { pageOf } from '../pages.ts';
import { TEXT_LINE_HEIGHT, elementTurn, isElementLocked, textStyleForSize, type BoardContent, type BoardElement, type TextElement } from '../schema.ts';
import { GROW_BLOCKERS, growthMeetsNeighbor } from './grow-room.ts';
import { questionForAnswer, textOrPlaceholder } from './placeholder.ts';

type LineCount = (text: TextElement) => number;
interface Placement {
  question: TextElement;
  distance: number;
  missing: number;
}

function lineHeight(text: TextElement): number {
  return textStyleForSize(text.size).px * TEXT_LINE_HEIGHT;
}

function samePrompt(first: TextElement, next: TextElement): boolean {
  return first.id === next.id && first.text === next.text && first.wrap === next.wrap && first.size === next.size;
}

/** The next lines of this column, with any stickers attached to them. */
function below(page: BoardElement[], field: TextElement, height: number): Set<string> {
  const box = elementLayoutBox(field);
  if (!box) return new Set();
  const group = expandSelectionToGroups(page, new Set([field.id]));
  const cutoff = field.y + height - lineHeight(field) / 2;
  const ids = new Set<string>();
  for (const item of page) {
    if (item === field || item.type === 'arrow' || !group.has(item.id) || isElementLocked(item)) continue;
    const rect = elementBounds(item);
    if (rect && rect.y >= cutoff && rect.x < box.x + box.w && box.x < rect.x + rect.w) ids.add(item.id);
  }
  return collectMovingSet(page, ids, undefined, { groups: false }).ids;
}

function collides(page: BoardElement[], offsets: Map<string, number>): boolean {
  const fixed = page.filter(item => !offsets.has(item.id) && GROW_BLOCKERS.has(item.type));
  return page.some(item => {
    const shift = offsets.get(item.id);
    if (!shift || !GROW_BLOCKERS.has(item.type)) return false;
    const box = elementLayoutBox(item);
    return !!box && growthMeetsNeighbor(fixed, item.id, box, { ...box, y: box.y + shift });
  });
}

export function createFormFit(lines: LineCount) {
  const adjusted = new WeakMap<BoardElement, BoardElement>();
  let previous = new Map<string, Placement>();
  return (board: BoardContent, elements: BoardElement[], userEdit: boolean): BoardElement[] => {
    const known = previous;
    previous = new Map();
    if (!elements.some(item => item.type === 'text' && item.placeholder !== undefined && item.groups?.length)) return elements;
    const pages = new Map<string, BoardElement[]>();
    for (const item of elements) {
      const number = pageOf(board, item.id);
      const page = pages.get(number);
      if (page) page.push(item);
      else pages.set(number, [item]);
    }
    const offsets = new Map<string, number>();
    for (const page of pages.values()) {
      const answers = page.filter((item): item is TextElement =>
        item.type === 'text' && item.placeholder !== undefined && !isElementLocked(item) && !elementTurn(item));
      answers.sort((a, b) => a.y - b.y);
      for (const field of answers) {
        const question = questionForAnswer(field, page);
        if (!question || elementTurn(question)) continue;
        const distance = field.y - question.y;
        let placement = known.get(field.id);
        if (!placement || !samePrompt(placement.question, question)) {
          const unit = lineHeight(question);
          const room = Math.floor(distance / unit + 0.25);
          const missing = room === 0 ? 0 : Math.ceil(Math.max(0, lines(question) - room) * unit);
          placement = { question, distance, missing };
        }
        // Do not add the same space twice after the measured positions reach
        // storage, and respect the user's own placement during an edit.
        if (userEdit || Math.abs(distance - placement.distance - placement.missing) < 1) placement.missing = 0;
        previous.set(field.id, placement);
        if (!placement.missing || Math.abs(placement.distance - distance) >= 1) continue;

        const shift = placement.missing;
        const height = lineHeight(field) * lines({ ...field, text: textOrPlaceholder(field) });
        const following = below(page, field, height);
        const next = page.reduce((y, item) => item.type === 'text' && following.has(item.id) ? Math.min(y, item.y) : y, Infinity);
        // Spend the gap before moving further rows. Leave a little more than a line.
        const gap = next - (field.y + height) - 1.2 * lineHeight(field);
        const passOn = Math.min(shift, Math.max(0, Math.round(shift - gap)));
        const inherited = offsets.get(question.id) ?? 0;
        const changes = new Map<string, number>();
        for (const id of following) changes.set(id, inherited + passOn);
        const withField = collectMovingSet(page, new Set([field.id]), undefined, { groups: false });
        for (const id of withField.ids) changes.set(id, inherited + shift);
        if (!collides(page, changes)) {
          for (const [id, move] of changes) offsets.set(id, Math.max(move, offsets.get(id) ?? 0));
        }
      }
    }
    if (!offsets.size) return elements;
    return elements.map(item => {
      const move = offsets.get(item.id);
      if (!move || item.type === 'arrow') return item;
      const y = item.y + move;
      const placed = adjusted.get(item);
      if (placed && placed.type !== 'arrow' && placed.y === y) return placed;
      const next = normalizeElementOrKeep({ ...item, y });
      adjusted.set(item, next);
      return next;
    });
  };
}
