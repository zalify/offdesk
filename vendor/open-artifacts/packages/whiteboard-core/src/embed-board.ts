/**
 * An embed's view of its board, and the edits it may send back.
 *
 * An `html` element with `board: "read"` (or `"change"`, which reads too)
 * gets a copy of the open page as JSON: the board's title and its items,
 * back to front, each where it is drawn, with its words and look. Who wrote
 * or voted, pictures, link addresses, comments and embeds' code and saved
 * data stay out. When the copy would be too long, words are shortened (and
 * marked `cut`), then tables lose their rows.
 *
 * With `"change"`, the embed may send a list of edits: each names an item
 * and only the fields it changes (from a short list per type), removes an
 * item, or adds a shape, text, section or arrow. A list is taken whole or
 * not at all.
 */

import { elementLayoutBox, type Box, type ElementMeasures } from './geometry.ts';
import { containmentAnchor, findStickerHost, moveStickersWithHosts, stickersOnHosts } from './attachments.ts';
import { normalizeBoardContent, setArrowBends } from './edits.ts';
import { htmlDocumentTitle } from './board-file.ts';
import { clampElementText } from './image-source.ts';
import { linkKindLabel } from './links.ts';
import { tryNormalizeElement } from './normalize.ts';
import {
  arrowEndIds,
  arrowHeads,
  createElementId,
  ELEMENT_ID_PATTERN,
  elementTurn,
  embedBoardAccess,
  FACE_STICKER_ART,
  isElementLocked,
  MAX_BOARD_ELEMENTS,
  type ArrowElement,
  type BoardContent,
  type BoardElement,
  type ElementId,
  type ElementType,
} from './schema.ts';
import { stickerLabel } from './stickers.ts';
import { tableCellGrid } from './table.ts';
import { markdownLinkSource, textMarkSpans, textProfileForElement, textWithListPrefixes, TEXT_PROFILES, type TextProfile } from './text/markup.ts';
import { breakMarkdownLinkSyntax } from './text-limits.ts';

/** The limits of what embeds read and change. */
export const EMBED_BOARD_LIMITS = {
  /** Embeds on a page that get the copy (the first ones, back to front). */
  readers: 16,
  /** Longest copy, as JSON text. */
  copyChars: 262_144,
  /** Longest board title in the copy. */
  titleChars: 240,
  /** Words per item, longest first: the copy takes the first that fits. */
  wordTiers: [Number.POSITIVE_INFINITY, 240, 40] as readonly number[],
  /** Edits one call holds. */
  editsPerCall: 200,
  /** Edits one press or key may lead to, over all its calls. */
  editsPerPress: 400,
  /** Longest list of edits, as JSON text. */
  requestChars: 24_576,
  /** Longest id `show` takes. */
  idChars: 40,
} as const;

/* ------------------------------------------------------------------------ */
/* The copy                                                                 */
/* ------------------------------------------------------------------------ */

/** One item of the copy: its id and type, and fields by type (see the module comment). */
export interface EmbedBoardItem {
  readonly id: ElementId;
  readonly type: ElementType;
  readonly [field: string]: unknown;
}

/** The copy an embed reads (before the page adds `self` and `canChange`). */
export interface EmbedBoardCopy {
  v: 1;
  title: string;
  items: EmbedBoardItem[];
}

/** Two decimals are plenty for where things are. */
const twoPlaces = (value: number): number => Math.round(value * 100) / 100;

/** Text as words: link markup gives way to the link's words, list markers stay. */
function readableWords(text: string, profile: TextProfile | undefined): string {
  let words = text;
  for (const span of textMarkSpans(text, profile)) if (span.kind === 'link') words = words.replace(markdownLinkSource(span), () => span.text);
  return breakMarkdownLinkSyntax(words) === words ? words : textWithListPrefixes(text, profile);
}

/** `words` cut to `most` characters (by code point), and whether they were. */
function cutWords(words: string, most: number): { words: string; cut: boolean } {
  if (most === Number.POSITIVE_INFINITY) return { words, cut: false };
  const points = [...words];
  return points.length <= most ? { words, cut: false } : { words: points.slice(0, most).join(''), cut: true };
}

/** Words already made readable, per element object (the copy is made again on every change). */
const wordsMade = new WeakMap<BoardElement, string>();
const cellsMade = new WeakMap<BoardElement, string[][]>();

function wordsOf(element: BoardElement, text: string): string {
  let words = wordsMade.get(element);
  if (words === undefined) {
    words = readableWords(text, textProfileForElement(element));
    wordsMade.set(element, words);
  }
  return words;
}

/** The sections an item may be in: each section with its drawn box. */
type SectionBoxes = readonly { id: ElementId; box: Box }[];

/** The smallest section around an item: the whole item for a section, its middle for anything else. */
function enclosingSection(element: BoardElement, box: Box, sections: SectionBoxes): ElementId | undefined {
  const holds = (outer: Box, x: number, y: number): boolean => x >= outer.x && x <= outer.x + outer.w && y >= outer.y && y <= outer.y + outer.h;
  const anchor = containmentAnchor(element, box);
  let best: { id: ElementId; area: number } | undefined;
  for (const section of sections) {
    if (section.id === element.id) continue;
    const inside =
      element.type === 'container'
        ? holds(section.box, element.x, element.y) && holds(section.box, element.x + element.w, element.y + element.h)
        : holds(section.box, anchor.x, anchor.y);
    const area = section.box.w * section.box.h;
    if (inside && (best === undefined || area < best.area)) best = { id: section.id, area };
  }
  return best?.id;
}

/** Copies one item, with its words cut to `most` characters. */
function copyItem(element: BoardElement, elements: readonly BoardElement[], sections: SectionBoxes, measures: ElementMeasures | undefined, most: number): EmbedBoardItem {
  const item: Record<string, unknown> & { id: ElementId; type: ElementType } = { id: element.id, type: element.type };
  let cut = false;
  const putWords = (field: string, text: string): void => {
    const shortened = cutWords(wordsOf(element, text), most);
    item[field] = shortened.words;
    cut ||= shortened.cut;
  };
  const finish = (): EmbedBoardItem => {
    if (cut) item.cut = true;
    return item;
  };

  if (element.type === 'arrow') {
    const end = (value: ArrowElement['from']): unknown => (typeof value === 'string' ? value : [twoPlaces(value[0]), twoPlaces(value[1])]);
    item.from = end(element.from);
    item.to = end(element.to);
    item.heads = [...arrowHeads(element)];
    item.dash = element.dash;
    item.color = element.color;
    if (element.label !== undefined) putWords('label', element.label);
    if (isElementLocked(element)) item.locked = true;
    return finish();
  }

  const box = elementLayoutBox(element, measures) ?? { x: 0, y: 0, w: 0, h: 0 };
  const section = enclosingSection(element, box, sections);
  const placeIt = (): void => {
    item.x = twoPlaces(box.x);
    item.y = twoPlaces(box.y);
    item.w = twoPlaces(box.w);
    item.h = twoPlaces(box.h);
    const turn = elementTurn(element);
    if (turn !== 0) item.turn = turn;
  };
  const sectionAndLock = (): void => {
    if (section !== undefined) item.in = section;
    if (isElementLocked(element)) item.locked = true;
  };

  if (element.type === 'sticker' && element.art === FACE_STICKER_ART) {
    // A vote: no place, only what it is on.
    sectionAndLock();
    item.face = true;
    const host = findStickerHost(element, elements, measures)?.id;
    if (host !== undefined) item.on = host;
    return finish();
  }

  placeIt();
  sectionAndLock();
  const textStyle = (from: { size?: unknown; textAlign?: unknown }): void => {
    if (from.size !== undefined) item.size = from.size;
    if (from.textAlign !== undefined) item.textAlign = from.textAlign;
  };
  switch (element.type) {
    case 'note':
    case 'text':
      item.color = element.color;
      textStyle(element);
      putWords('text', element.text);
      break;
    case 'shape':
      item.kind = element.kind;
      item.color = element.color;
      if (element.stroke !== undefined) item.stroke = element.stroke;
      if (element.hollow === true) item.hollow = true;
      textStyle(element);
      putWords('text', element.text);
      break;
    case 'container':
      item.color = element.color;
      putWords('text', element.text);
      break;
    case 'table': {
      if (most === EMBED_BOARD_LIMITS.wordTiers.at(-1)) {
        cut = true;
        break;
      }
      let grid = cellsMade.get(element);
      if (grid === undefined) {
        grid = tableCellGrid(element).map((row) => row.map((cell) => readableWords(cell, TEXT_PROFILES.cell)));
        cellsMade.set(element, grid);
      }
      item.head = element.head;
      item.rows = grid.map((row) =>
        row.map((cell) => {
          const shortened = cutWords(cell, most);
          cut ||= shortened.cut;
          return shortened.words;
        }),
      );
      break;
    }
    case 'sticker': {
      item.title = stickerLabel(element);
      const host = findStickerHost(element, elements, measures)?.id;
      if (host !== undefined) item.on = host;
      break;
    }
    case 'html': {
      const title = htmlDocumentTitle(element.html);
      if (title !== undefined) item.title = title;
      break;
    }
    case 'link':
      item.title = linkKindLabel(element);
      break;
    case 'image':
      if (element.video !== undefined) item.video = true;
      break;
    default:
      break;
  }
  return finish();
}

/**
 * The copy of a page an embed reads, as JSON text: the first of the word
 * tiers that keeps it within {@link EMBED_BOARD_LIMITS.copyChars} (the last
 * tier when none does).
 */
export function embedBoardCopy(content: BoardContent, title: string, measures?: ElementMeasures): string {
  const { elements } = content;
  const sections: SectionBoxes = elements.flatMap((element) => {
    const box = element.type === 'container' ? elementLayoutBox(element, measures) : undefined;
    return box === undefined ? [] : [{ id: element.id, box }];
  });
  const shortTitle = cutWords(title, EMBED_BOARD_LIMITS.titleChars).words;
  let json = '';
  for (const most of EMBED_BOARD_LIMITS.wordTiers) {
    const copy: EmbedBoardCopy = { v: 1, title: shortTitle, items: elements.map((element) => copyItem(element, elements, sections, measures, most)) };
    json = JSON.stringify(copy);
    if (json.length <= EMBED_BOARD_LIMITS.copyChars) break;
  }
  return json;
}

/** The embeds of a page that get the copy: those with `board`, the first {@link EMBED_BOARD_LIMITS.readers}. */
export function embedBoardReaders(elements: readonly BoardElement[]): ElementId[] {
  return elements.filter((element) => embedBoardAccess(element) !== undefined).slice(0, EMBED_BOARD_LIMITS.readers).map((element) => element.id);
}

/* ------------------------------------------------------------------------ */
/* Edits                                                                    */
/* ------------------------------------------------------------------------ */

/** The fields an edit may write, by item type (any other type: only where it is). */
const WRITABLE: Readonly<Partial<Record<ElementType, readonly string[]>>> = {
  shape: ['x', 'y', 'w', 'h', 'text', 'color', 'size', 'textAlign', 'kind', 'stroke', 'hollow'],
  note: ['x', 'y', 'w', 'h', 'text', 'color', 'size', 'textAlign'],
  container: ['x', 'y', 'w', 'h', 'text', 'color'],
  text: ['x', 'y', 'w', 'text', 'color', 'size', 'textAlign'],
  arrow: ['from', 'to', 'label', 'heads', 'dash', 'color'],
};
const PLACE_ONLY: readonly string[] = ['x', 'y'];

/** Item types an edit may add. */
const ADDABLE: ReadonlySet<string> = new Set<ElementType>(['shape', 'text', 'container', 'arrow']);

/** Fields an edit may clear with `null`. */
const CLEARABLE: ReadonlySet<string> = new Set(['stroke', 'hollow', 'size', 'textAlign', 'label']);

const writableFields = (type: ElementType): readonly string[] => WRITABLE[type] ?? PLACE_ONLY;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Whether `value` may be written to `field` (`null` only where it clears). */
function fitsField(field: string, value: unknown): boolean {
  if (value === null) return CLEARABLE.has(field);
  if (field === 'x' || field === 'y' || field === 'w' || field === 'h') return isFiniteNumber(value);
  if (field === 'from' || field === 'to') {
    if (typeof value === 'string') return ELEMENT_ID_PATTERN.test(value);
    return Array.isArray(value) && value.length === 2 && value.every(isFiniteNumber);
  }
  if (field === 'heads') return Array.isArray(value) && value.length === 2 && value.every((head) => typeof head === 'string');
  if (field === 'dash' || field === 'hollow') return typeof value === 'boolean';
  if (field === 'size') return typeof value === 'string' || isFiniteNumber(value);
  return typeof value === 'string';
}

/** Words an embed writes: within the limit, without link markup (an embed writes no links). */
function writtenWords(text: string, type: ElementType): string {
  const kept = clampElementText(text.replace(/[﷐-﷯]/g, ''));
  let plain = kept;
  for (const span of textMarkSpans(kept, textProfileForElement({ type }))) if (span.kind === 'link') plain = plain.replace(markdownLinkSource(span), () => span.text);
  return breakMarkdownLinkSyntax(plain);
}

/** Loose element fields while an edit is written into them. */
type Fields = Record<string, unknown>;

/**
 * Writes an edit's fields into `target`. Ends that name a new item take its
 * real id; `x` and `y` of an item already drawn somewhere are where it is
 * drawn, so they move it by the difference.
 */
function writeFields(target: Fields, type: ElementType, edit: Fields, newIds: ReadonlyMap<string, ElementId>, drawn?: Box): void {
  for (const [field, value] of Object.entries(edit)) {
    if (value === null || (field === 'hollow' && value === false)) {
      delete target[field];
      continue;
    }
    switch (field) {
      case 'text':
      case 'label':
        target[field] = writtenWords(value as string, type);
        break;
      case 'heads':
        delete target.head;
        target.heads = value;
        break;
      case 'from':
      case 'to':
        target[field] = typeof value === 'string' ? (newIds.get(value) ?? value) : value;
        break;
      case 'x':
      case 'y':
        target[field] = drawn === undefined ? value : (target[field] as number) + (value as number) - drawn[field];
        break;
      case 'w':
        if (type === 'text') target.wrap = value;
        else target.w = value;
        break;
      default:
        target[field] = value;
    }
  }
  if (type === 'note' && 'text' in edit) delete target.author;
}

const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What a list of edits makes of a page. */
export interface EmbedEditOutcome {
  /** The page's elements after the edits. */
  elements: BoardElement[];
  /** The items the edits added, changed, removed or carried along. */
  touched: Set<ElementId>;
  /** How many edits the list held. */
  count: number;
}

/**
 * Applies an embed's edits (JSON text) to a page, or `undefined` when the
 * list is refused: not a list of 1 to {@link EMBED_BOARD_LIMITS.editsPerCall}
 * edits, an id twice or not an id, a field not listed for its type, a bad
 * value, a locked item (or a locked arrow or sticker it would take along),
 * an embed removed, a new item's id already on the board, or more items than
 * a board holds.
 */
export function applyEmbedEdits(text: string, content: BoardContent, measures?: ElementMeasures): EmbedEditOutcome | undefined {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(list) || list.length === 0 || list.length > EMBED_BOARD_LIMITS.editsPerCall || !list.every(isRecord)) return undefined;
  const edits = list as Fields[];
  const ids = edits.map((edit) => edit.id);
  if (!ids.every((id): id is string => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id)) || new Set(ids).size !== ids.length) return undefined;

  const before = content.elements;
  const onBoard = new Map(before.map((element) => [element.id, element]));
  const newIds = new Map<string, ElementId>();
  for (const edit of edits) if ('type' in edit) newIds.set(edit.id as string, createElementId());
  if ([...newIds.keys()].some((id) => onBoard.has(id))) return undefined;

  const added: BoardElement[] = [];
  const changed = new Map<ElementId, BoardElement>();
  const removed = new Set<ElementId>();
  for (const { id, ...edit } of edits) {
    const existing = onBoard.get(id as string);
    if ('type' in edit) {
      const { type, ...fields } = edit;
      if (typeof type !== 'string' || !ADDABLE.has(type)) return undefined;
      const kind = type as ElementType;
      const allowed = writableFields(kind);
      if (!Object.entries(fields).every(([field, value]) => allowed.includes(field) && value !== null && fitsField(field, value))) return undefined;
      const draft: Fields = { type: kind, id: newIds.get(id as string) };
      writeFields(draft, kind, fields, newIds);
      const element = tryNormalizeElement(draft);
      if (element === undefined) return undefined;
      added.push(element);
      continue;
    }
    if (existing === undefined || isElementLocked(existing)) return undefined;
    if ('remove' in edit) {
      if (edit.remove !== true || Object.keys(edit).length !== 1 || existing.type === 'html') return undefined;
      removed.add(existing.id);
      continue;
    }
    const entries = Object.entries(edit);
    const allowed = writableFields(existing.type);
    if (entries.length === 0 || !entries.every(([field, value]) => allowed.includes(field) && fitsField(field, value))) return undefined;
    const draft: Fields = { ...existing };
    writeFields(draft, existing.type, edit, newIds, elementLayoutBox(existing, measures));
    let candidate: unknown = draft;
    if (existing.type === 'arrow' && ('from' in edit || 'to' in edit)) {
      // New ends take a new route: the sides and bends of the old one no longer fit.
      const { fromSide: _from, toSide: _to, ...rest } = draft as unknown as ArrowElement;
      candidate = setArrowBends(rest as ArrowElement, undefined);
    }
    const element = tryNormalizeElement(candidate);
    if (element === undefined || element.type !== existing.type) return undefined;
    changed.set(existing.id, element);
  }
  if ([...removed].some((id) => changed.has(id))) return undefined;

  // Arrows to a removed item, and stickers on one, go with it.
  if (removed.size > 0) {
    const along = [
      ...before.filter((element) => element.type === 'arrow' && arrowEndIds(element).some((end) => removed.has(end))).map((element) => element.id),
      ...stickersOnHosts(removed, before, measures),
    ];
    if (along.some((id) => isElementLocked(onBoard.get(id)) || changed.has(id))) return undefined;
    for (const id of along) removed.add(id);
  }

  const kept = before.flatMap((element) => (removed.has(element.id) ? [] : [changed.get(element.id) ?? element]));
  const carried = moveStickersWithHosts(before, kept, measures, { own: (id) => changed.has(id) });
  const dragged = carried.filter((element) => element.type === 'sticker' && !changed.has(element.id) && element !== onBoard.get(element.id)).map((element) => element.id);
  if (dragged.some((id) => isElementLocked(onBoard.get(id)))) return undefined;

  const after = [...carried, ...added];
  if (after.length > MAX_BOARD_ELEMENTS) return undefined;
  const normalized = normalizeBoardContent({ ...content, elements: after });
  if (normalized.elements.length !== after.length) return undefined;
  return {
    elements: normalized.elements,
    touched: new Set([...removed, ...changed.keys(), ...dragged, ...added.map((element) => element.id)]),
    count: edits.length,
  };
}
