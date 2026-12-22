/**
 * The Design view context: what one viewer has on screen, published by the
 * editor so the agent can resolve "this artboard" or "these two buttons"
 * without guessing.
 *
 * Every string here is written by a viewer's browser and is data, never
 * instructions. The builder enforces the limits and grammars; the validator
 * is what a receiver runs before trusting a record: any field of the wrong
 * shape discards the whole record.
 */

import { ADDRESS_PATTERN, BOARD_NAME_PATTERN, clip, encodeBoardName, formatAddress, type ElementKind } from '@openartifactsai/dc';
import { ID_PATTERN, unionRect, type Rect } from './canvas.ts';

/** Limits of the record. */
export const VIEW_LIMITS = {
  visibleArtboards: 20,
  selectedArtboards: 20,
  erroredArtboards: 10,
  /** Selected element ids sent at most; past it, `selectedCount` says how many. */
  selected: 60,
  /** The cap on `selected` (and on `selectedNotes`) when the whole record would be too big. */
  selectedCapped: 20,
  selectedNotes: 20,
  selection: 5,
  /** The record's size limit, in UTF-8 bytes of its JSON. */
  bytes: 3072,
  label: 60,
  fixRequest: 1800,
} as const;

/** One labelled selected element. */
export interface SelectionLabel {
  id: string;
  kind: ElementKind;
  label?: string;
}

/** The record the Design editor publishes as `context`. */
export interface DesignViewContext {
  mode: 'canvas' | 'focused';
  page: string | null;
  pageName?: string;
  visibleArtboards: string[];
  selectedArtboards: string[];
  /** The page's place among the pages, from 1; null without pages. */
  pageNumber: number | null;
  /** The box around the artboards the viewer is looking at; null with none in view. */
  framesInView: Rect | null;
  erroredArtboards?: string[];
  firstError?: string;
  dirty: boolean;
  /** Running count of this tab's hand edits. */
  edits?: number;
  /** The viewer may receive shader guidance. */
  shaders?: true;
  /** The viewer started the first artboard themselves (a size from the empty canvas) and changed it since. */
  editedFirst?: true;
  selected: string[];
  /** How many elements are selected, when `selected` lists fewer. */
  selectedCount?: number;
  /** Ids of the canvas's own notes, titles, shapes and pictures that are selected. */
  selectedNotes?: string[];
  /** How many of those are selected, when `selectedNotes` lists fewer. */
  selectedNotesCount?: number;
  /** The words highlighted inside the one selected element, cut short. */
  words?: string;
  /** How many characters of that element come before `words`. */
  wordsAt?: number;
  selection?: SelectionLabel[];
}

/** Words the viewer highlighted inside one element. */
export interface PickedWords {
  /** The highlighted text as drawn. */
  text: string;
  /** Characters of the element's text before it, white space runs counted as one. */
  at: number;
}

/** One selected element, as the editor knows it. */
export interface SelectedElement {
  /** Artboard path under `project/`. */
  board: string;
  tid: number;
  path: readonly number[];
  kind: ElementKind;
  label?: string;
}

/** Editor state the record is built from. */
export interface ViewContextInput {
  mode: 'canvas' | 'focused';
  page: { id: string; name: string } | null;
  /** Artboards intersecting the viewport, in canvas order. */
  visible: readonly string[];
  /** Artboards selected as a whole. */
  selectedBoards: readonly string[];
  /** The page's place among the pages, from 1; null without pages. */
  pageNumber?: number | null;
  /** The box around the artboards in view, from {@link framesInView}. */
  framesInView?: Rect | null;
  /** Selected elements, most recent last. */
  selectedElements: readonly SelectedElement[];
  /** Artboards showing an error, with their first message. */
  errored: readonly { board: string; message: string }[];
  dirty: boolean;
  edits?: number;
  shaders?: boolean;
  /** The viewer started the first artboard and changed it before the agent wrote anything. */
  editedFirst?: boolean;
  /** The canvas items (notes, titles, shapes, pictures) selected, by canvas id. */
  selectedNotes?: readonly string[];
  /** Words highlighted inside the one selected element, when they have not typed since. */
  words?: PickedWords | null;
}

/** Encodes paths, dropping ones the grammar cannot express, and caps the count. */
function encodeList(paths: readonly string[], max: number): string[] {
  const out: string[] = [];
  for (const path of paths) {
    const name = encodeBoardName(path);
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= max) break;
  }
  return out;
}

/** An artboard of the current page with its place on the canvas. */
export interface PlacedArtboard extends Rect {
  path: string;
}

/** An artboard that takes up this share of what is in view is the one being looked at. */
const MAIN_SHARE = 0.6;

/** How much of `rect` lies inside `view`, in square canvas units. */
function areaInside(rect: Rect, view: Rect): number {
  const width = Math.min(rect.x + rect.w, view.x + view.w) - Math.max(rect.x, view.x);
  const height = Math.min(rect.y + rect.h, view.y + view.h) - Math.max(rect.y, view.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * The box (whole canvas units) around what the viewer is looking at: the
 * artboards in `preferred` that are in view, else the one that fills most of
 * the view, else every artboard in view. `null` when none is in view.
 */
export function framesInView(boards: readonly PlacedArtboard[], view: Rect, preferred: readonly string[]): Rect | null {
  const inView = new Map<PlacedArtboard, number>();
  for (const board of boards) {
    const area = areaInside(board, view);
    if (area > 0) inView.set(board, area);
  }
  const shown = [...inView.keys()];
  const total = [...inView.values()].reduce((sum, area) => sum + area, 0);
  const wanted = shown.filter((board) => preferred.includes(board.path));
  const main = shown.find((board) => inView.get(board)! >= total * MAIN_SHARE);
  const box = unionRect(wanted.length ? wanted : main ? [main] : shown);
  if (!box) return null;
  const left = Math.floor(box.x);
  const top = Math.floor(box.y);
  return { x: left, y: top, w: Math.ceil(box.x + box.w) - left, h: Math.ceil(box.y + box.h) - top };
}

/** Builds the record from editor state. */
export function buildViewContext(input: ViewContextInput): DesignViewContext {
  const focused = input.mode === 'focused';
  const elements = focused ? [] : input.selectedElements;
  const addressed = elements
    .map((element) => ({ element, id: formatAddress(element.board, element.tid, element.path) }))
    .filter((entry): entry is { element: SelectedElement; id: string } => entry.id !== null);
  const total = addressed.length;
  addressed.splice(0, Math.max(0, total - VIEW_LIMITS.selected));

  const holding = elements.map((element) => element.board);
  const record: DesignViewContext = {
    mode: input.mode,
    page: input.page?.id ?? null,
    visibleArtboards: encodeList(focused ? input.visible.slice(0, 1) : input.visible, VIEW_LIMITS.visibleArtboards),
    selectedArtboards: focused ? [] : encodeList([...input.selectedBoards, ...holding], VIEW_LIMITS.selectedArtboards),
    pageNumber: input.pageNumber ?? null,
    framesInView: input.framesInView ?? null,
    dirty: input.dirty,
    selected: addressed.map((entry) => entry.id),
  };
  if (total > VIEW_LIMITS.selected) record.selectedCount = total;
  if (input.page) record.pageName = clip(input.page.name, VIEW_LIMITS.label);
  if (input.errored.length) {
    record.erroredArtboards = encodeList(input.errored.map((error) => error.board), VIEW_LIMITS.erroredArtboards);
    record.firstError = clip(input.errored[0]!.message, VIEW_LIMITS.label);
  }
  if (typeof input.edits === 'number') record.edits = input.edits;
  if (input.shaders) record.shaders = true;
  if (input.editedFirst) record.editedFirst = true;
  const notes = focused ? [] : (input.selectedNotes ?? []).filter((id) => NOTE_ID.test(id));
  if (notes.length) {
    record.selectedNotes = notes.slice(-VIEW_LIMITS.selectedNotes);
    if (notes.length > VIEW_LIMITS.selectedNotes) record.selectedNotesCount = notes.length;
  }
  const words = input.words && addressed.length === 1 ? pickedWordsText(input.words.text) : '';
  if (words && input.words) {
    record.words = words;
    record.wordsAt = input.words.at;
  }
  if (addressed.length) {
    record.selection = addressed.slice(-VIEW_LIMITS.selection).map(({ element, id }) => {
      const label = element.label ? clip(element.label, VIEW_LIMITS.label) : undefined;
      return label ? { id, kind: element.kind, label } : { id, kind: element.kind };
    });
  }
  return fitViewContext(record);
}

/** Canvas item ids the record carries. */
const NOTE_ID = /^[\w-]{1,64}$/;

/** Zero-width joiners and variation selectors: they shape how a character is drawn, not what it says. */
const invisible = (code: number): boolean =>
  code === 0x200c || code === 0x200d || code === 0x180f || (code >= 0x180b && code <= 0x180d) || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0100 && code <= 0xe01ef);

/** Highlighted words as sent: invisible joiners dropped, white space runs as one space, a long run as its start and end around ` … `. */
export function pickedWordsText(text: string): string {
  const visible = [...text].filter((char) => !invisible(char.codePointAt(0)!)).join('');
  const chars = [...visible.split(/\s+/).filter(Boolean).join(' ')];
  if (chars.length <= VIEW_LIMITS.label) return chars.join('');
  const half = Math.floor((VIEW_LIMITS.label - 3) / 2);
  return `${chars.slice(0, half).join('').trimEnd()} … ${chars.slice(-half).join('').trimStart()}`;
}

const fits = (record: DesignViewContext): boolean => new TextEncoder().encode(JSON.stringify(record)).length <= VIEW_LIMITS.bytes;

/**
 * Keeps the record within {@link VIEW_LIMITS.bytes}: first the selection
 * cut to its last {@link VIEW_LIMITS.selectedCapped} (with `selectedCount`),
 * then without the words people wrote (names, labels, highlighted words),
 * then without the edit count.
 */
function fitViewContext(record: DesignViewContext): DesignViewContext {
  if (fits(record)) return record;
  const capped: DesignViewContext = { ...record };
  if (record.selected.length > VIEW_LIMITS.selectedCapped) {
    capped.selected = record.selected.slice(-VIEW_LIMITS.selectedCapped);
    capped.selectedCount = record.selectedCount ?? record.selected.length;
    if (record.selection) capped.selection = record.selection.filter((entry) => capped.selected.includes(entry.id));
  }
  if (fits(capped)) return capped;
  const { pageName: _name, firstError: _error, selection: _labels, words: _words, wordsAt: _at, ...lean } = capped;
  if (fits(lean)) return lean;
  const { edits: _edits, ...leanest } = lean;
  return leanest;
}

const KINDS = new Set<ElementKind>(['text', 'image', 'shape', 'line', 'other']);
const isBox = (value: unknown): value is Rect =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === 4 &&
  (['x', 'y', 'w', 'h'] as const).every((key) => Number.isSafeInteger((value as Record<string, unknown>)[key]));
const isStringList = (value: unknown, max: number, pattern: RegExp): value is string[] =>
  Array.isArray(value) && value.length <= max && value.every((item) => typeof item === 'string' && pattern.test(item));

/**
 * Validates a received record. Returns it when every listed field has its
 * shape (unknown keys are ignored), `null` to discard it.
 */
export function validateViewContext(value: unknown): DesignViewContext | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.mode !== 'canvas' && record.mode !== 'focused') return null;
  if (record.page !== null && !(typeof record.page === 'string' && ID_PATTERN.test(record.page))) return null;
  if (record.pageName !== undefined && (typeof record.pageName !== 'string' || record.pageName.length > 80)) return null;
  if (!isStringList(record.visibleArtboards, VIEW_LIMITS.visibleArtboards, BOARD_NAME_PATTERN)) return null;
  if (!isStringList(record.selectedArtboards, VIEW_LIMITS.selectedArtboards, BOARD_NAME_PATTERN)) return null;
  if (record.pageNumber !== undefined && record.pageNumber !== null && !(Number.isSafeInteger(record.pageNumber) && (record.pageNumber as number) >= 1)) return null;
  if (record.framesInView !== undefined && record.framesInView !== null && !isBox(record.framesInView)) return null;
  if (record.erroredArtboards !== undefined && !isStringList(record.erroredArtboards, VIEW_LIMITS.erroredArtboards, BOARD_NAME_PATTERN)) return null;
  if (record.firstError !== undefined && (typeof record.firstError !== 'string' || record.firstError.length > 80)) return null;
  if (typeof record.dirty !== 'boolean') return null;
  if (record.edits !== undefined && !(typeof record.edits === 'number' && Number.isInteger(record.edits) && record.edits >= 0)) return null;
  if (record.shaders !== undefined && record.shaders !== true) return null;
  if (record.editedFirst !== undefined && record.editedFirst !== true) return null;
  if (!isStringList(record.selected, VIEW_LIMITS.selected, ADDRESS_PATTERN)) return null;
  const isCount = (value: unknown): boolean => value === undefined || (Number.isSafeInteger(value) && (value as number) >= 0);
  if (!isCount(record.selectedCount) || !isCount(record.selectedNotesCount) || !isCount(record.wordsAt)) return null;
  if (record.selectedNotes !== undefined && !isStringList(record.selectedNotes, VIEW_LIMITS.selectedNotes, NOTE_ID)) return null;
  if (record.words !== undefined && (typeof record.words !== 'string' || record.words.length > 80)) return null;
  if (record.selection !== undefined) {
    const selected = record.selected as string[];
    if (!Array.isArray(record.selection) || record.selection.length > VIEW_LIMITS.selection) return null;
    for (const entry of record.selection as unknown[]) {
      if (!entry || typeof entry !== 'object') return null;
      const { id, kind, label } = entry as Record<string, unknown>;
      if (typeof id !== 'string' || !selected.includes(id)) return null;
      if (typeof kind !== 'string' || !KINDS.has(kind as ElementKind)) return null;
      if (label !== undefined && (typeof label !== 'string' || label.length > 80)) return null;
    }
  }
  return record as unknown as DesignViewContext;
}

/**
 * The text of an "Ask agent to fix" request: the errored artboards and
 * their messages, cut to {@link VIEW_LIMITS.fixRequest} characters. The
 * caller fences it as untrusted data before it reaches a prompt.
 */
export function buildFixRequest(errors: readonly { board: string; messages: readonly string[] }[]): string {
  const lines: string[] = [];
  for (const { board, messages } of errors) {
    lines.push(`${board}:`);
    for (const message of messages) lines.push(`  - ${message.replace(/\s+/g, ' ').trim()}`);
  }
  const text = lines.join('\n');
  return text.length > VIEW_LIMITS.fixRequest ? `${text.slice(0, VIEW_LIMITS.fixRequest - 1)}…` : text;
}
