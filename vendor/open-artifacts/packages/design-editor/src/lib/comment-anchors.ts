/**
 * Where a Design comment sits, and where its pin is drawn. Pure.
 *
 * A thread's `anchor` (a JSON string the host stores as is) names one of:
 *
 * - `element`: an element of an artboard, by its template address (`tid` +
 *   child-index `path`, see `@openartifactsai/dc`), with its tag and label as
 *   a fingerprint so it is found again after edits move it. `fx`/`fy` place
 *   the pin as a fraction of the element's box (default: its top-right
 *   corner); `rect` is the box when the comment was made, used while the
 *   artboard is not rendered live. `row` says which copy it is when the
 *   template repeats it (or a parent of it): `row 2 of 5 › item 1 of 3`.
 * - `board`: a whole artboard; `x`/`y` (artboard px) a point on it.
 * - `note`: a canvas note (sticky, title, shape…), `fx`/`fy` as above.
 * - `point`: a point on the canvas (world px).
 * - `area`: a dragged rectangle on the canvas (world px); may span artboards.
 * - `canvas`: the whole design (no pin).
 *
 * Every anchor but `canvas` carries the `page` it was made on: pins show on
 * that page only.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { attributeValue, elementAtPath, elementLabel, elementPath, resolveElement, type TemplateModel } from '@openartifactsai/dc';
import { unionRect, type BoardEntry, type Canvas, type CanvasNote, type Rect } from '@openartifactsai/design-core';
import { cornerOf, expand, intersection, noteAreaPlace, type AreaAnchor, type AreaFrame } from './comment-area.ts';
import type { AnchorState } from '@openartifactsai/editor-kit';

// The shared pin geometry (`@openartifactsai/editor-kit`, pins.ts), re-exported for the design's callers.
export { spreadPins, toScreenPoint, type AnchorState } from '@openartifactsai/editor-kit';

/** An element's fingerprint: what it was when the comment was made. */
export interface ElementPrint {
  tag?: string;
  text?: string;
}

/** One repeated layer an element sits in: the `at`-th (from 1) of `of` copies of template node `tid`. */
export interface RowLayer {
  at: number;
  of: number;
  tid: number;
}

/**
 * The repeated rows an element sits in, outermost first (1 to
 * {@link ROW_LAYERS_MAX} layers), and the innermost row's words as shown.
 */
export interface ElementRow {
  layers: RowLayer[];
  /** Outer positions omitted from the label, when more than three lists nest. */
  outer?: RowLayer[];
  text?: string;
}

/** Most repeated layers an anchor keeps (the innermost ones). */
export const ROW_LAYERS_MAX = 3;
/** Most copies a layer counts. */
export const ROW_COUNT_MAX = 9999;

/** Where a thread sits. */
export type DesignAnchor =
  | ({ kind: 'element'; page: string | null; board: string; tid: number; path: number[]; fx?: number; fy?: number; rect?: Rect; row?: ElementRow } & ElementPrint)
  | { kind: 'board'; page: string | null; board: string; x?: number; y?: number }
  | { kind: 'note'; page: string | null; note: string; fx?: number; fy?: number }
  | { kind: 'point'; page: string | null; x: number; y: number }
  | AreaAnchor
  | { kind: 'canvas' };

/** Longest label text kept in an element fingerprint. */
export const PRINT_TEXT_MAX = 60;

const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isStr = (value: unknown): value is string => typeof value === 'string';
const pageOf = (value: unknown): string | null => (isStr(value) ? value : null);
const fraction = (value: unknown): number | undefined => (isNum(value) ? Math.min(1, Math.max(0, value)) : undefined);
const round = (value: number): number => Math.round(value * 10) / 10;

function rectOf(value: unknown): Rect | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  return isNum(r.x) && isNum(r.y) && isNum(r.w) && isNum(r.h) && r.w >= 0 && r.h >= 0 ? { x: r.x, y: r.y, w: r.w, h: r.h } : undefined;
}

/** The optional reference on a dragged area. Older threads keep only their canvas rectangle. */
function areaFrameOf(raw: unknown): AreaFrame | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const f = raw as Record<string, unknown>;
  const box = rectOf(f.box);
  if (!box || box.x < 0 || box.y < 0 || box.w <= 0 || box.h <= 0 || box.x + box.w > 1.000001 || box.y + box.h > 1.000001) return undefined;
  if (f.kind === 'boards' && Array.isArray(f.boards) && f.boards.length > 0 && f.boards.length <= 7 && f.boards.every(isStr)) return { kind: 'boards', boards: f.boards, box };
  if (f.kind === 'note' && isStr(f.note)) return { kind: 'note', note: f.note, box };
  if (f.kind !== 'element' || !isStr(f.board) || !isStr(f.tag)) return undefined;
  const measured = rectOf(f.measured);
  const index = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!measured || !index(f.tid) || !index(f.instance) || !Array.isArray(f.path) || !f.path.every(index)) return undefined;
  return { kind: 'element', board: f.board, tag: f.tag, ...(isStr(f.id) ? { id: f.id } : {}), ...(isStr(f.text) ? { text: f.text } : {}), tid: f.tid, path: f.path, instance: f.instance, measured, box };
}

/** A stored row, or `undefined` when it is not a valid one. */
function rowFrom(value: unknown): ElementRow | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  if (!Array.isArray(r.layers) || r.layers.length < 1 || r.layers.length > ROW_LAYERS_MAX) return undefined;
  const outer = r.outer ?? [];
  if (!Array.isArray(outer)) return undefined;
  const positions: RowLayer[] = [];
  for (const raw of [...outer, ...r.layers] as unknown[]) {
    if (!raw || typeof raw !== 'object') return undefined;
    const { at, of, tid } = raw as Record<string, unknown>;
    if (!Number.isInteger(at) || !Number.isInteger(of) || !Number.isInteger(tid)) return undefined;
    const layer = { at: at as number, of: of as number, tid: tid as number };
    if (layer.of < 2 || layer.of > ROW_COUNT_MAX || layer.at < 1 || layer.at > layer.of || layer.tid < 0) return undefined;
    positions.push(layer);
  }
  return compact({
    layers: positions.slice(outer.length),
    outer: outer.length ? positions.slice(0, outer.length) : undefined,
    text: isStr(r.text) && r.text ? r.text.slice(0, PRINT_TEXT_MAX) : undefined,
  });
}

/**
 * The row of an element from the repeated layers it sits in (outermost
 * first, as the artboard reports them): the innermost
 * {@link ROW_LAYERS_MAX}, and the innermost one's words. `undefined` when
 * it sits in none.
 */
export function rowOf(rows: readonly { tid: number; at: number; of: number; text?: string }[]): ElementRow | undefined {
  const kept = rows.filter((r) => r.of >= 2 && r.at >= 1 && r.at <= r.of);
  if (!kept.length) return undefined;
  const layers = kept.map((r) => ({ at: r.at, of: Math.min(r.of, ROW_COUNT_MAX), tid: r.tid }));
  const text = kept[kept.length - 1]!.text?.replace(/\s+/g, ' ').trim().slice(0, PRINT_TEXT_MAX);
  return compact({
    layers: layers.slice(-ROW_LAYERS_MAX),
    outer: layers.length > ROW_LAYERS_MAX ? layers.slice(0, -ROW_LAYERS_MAX) : undefined,
    text: text || undefined,
  });
}

/**
 * An element anchor with its row kept only while every layer of it is still
 * repeated (`repeated(tid)`); otherwise a plain element anchor.
 */
export function keepRow(anchor: DesignAnchor, repeated: (tid: number) => boolean): DesignAnchor {
  if (anchor.kind !== 'element' || !anchor.row) return anchor;
  if (anchor.row.layers.every((layer) => repeated(layer.tid))) return anchor;
  const { row: _row, ...plain } = anchor;
  return plain;
}

/** `row 2 of 5`, `item 1 of 3`: the words of a row's layers, outermost first. */
export function rowWords(row: ElementRow): string[] {
  return row.layers.map((layer, i) => `${i === 0 ? 'row' : 'item'} ${layer.at} of ${layer.of}`);
}

/** Drops `undefined` fields (so the stored JSON stays small). */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** Reads a stored anchor; anything unreadable is the whole design. */
export function parseAnchor(text: string): DesignAnchor {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'canvas' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { kind: 'canvas' };
  const a = raw as Record<string, unknown>;
  const page = pageOf(a.page);
  switch (a.kind) {
    case 'element':
      if (!isStr(a.board) || !isNum(a.tid) || !Array.isArray(a.path) || !a.path.every((n) => Number.isInteger(n) && (n as number) >= 0)) break;
      return compact({
        kind: 'element',
        page,
        board: a.board,
        tid: a.tid,
        path: a.path as number[],
        fx: fraction(a.fx),
        fy: fraction(a.fy),
        rect: rectOf(a.rect),
        tag: isStr(a.tag) ? a.tag : undefined,
        text: isStr(a.text) ? a.text : undefined,
        row: rowFrom(a.row),
      });
    case 'board':
      if (!isStr(a.board)) break;
      return compact({ kind: 'board', page, board: a.board, x: isNum(a.x) ? a.x : undefined, y: isNum(a.y) ? a.y : undefined });
    case 'note':
      if (!isStr(a.note)) break;
      return compact({ kind: 'note', page, note: a.note, fx: fraction(a.fx), fy: fraction(a.fy) });
    case 'point':
      if (!isNum(a.x) || !isNum(a.y)) break;
      return { kind: 'point', page, x: a.x, y: a.y };
    case 'area': {
      const r = rectOf(a);
      if (!r) break;
      const corner = Number.isInteger(a.corner) && (a.corner as number) >= 0 && (a.corner as number) <= 3 ? (a.corner as number) : undefined;
      return compact({ kind: 'area', page, ...r, corner, frame: areaFrameOf(a.frame) });
    }
  }
  return { kind: 'canvas' };
}

/** The stored form of an anchor. */
export function serializeAnchor(anchor: DesignAnchor): string {
  if (anchor.kind === 'area') {
    const { draftDetail, ...stored } = anchor;
    return JSON.stringify(stored);
  }
  return JSON.stringify(compact(anchor));
}

/** The page an anchor shows on (`undefined`: every page, the whole design). */
export function anchorPage(anchor: DesignAnchor): string | null | undefined {
  return anchor.kind === 'canvas' ? undefined : anchor.page;
}

/** True when an anchor's pin belongs on `page` (the canvas' first page stands for `null`). */
export function onPage(anchor: DesignAnchor, page: string | null, firstPage: string | null): boolean {
  if (anchor.kind === 'canvas') return false;
  const own = anchor.page ?? firstPage;
  const here = page ?? firstPage;
  return own === here;
}

/* -------------------------------------------------------------------------- */
/* Making anchors                                                              */
/* -------------------------------------------------------------------------- */

/** The fingerprint of an element. */
export function printOf(model: TemplateModel, tid: number): ElementPrint {
  const element = model.elements[tid];
  if (!element) return {};
  const text = elementLabel(element);
  return compact({ tag: element.tag, text: text ? text.slice(0, PRINT_TEXT_MAX) : undefined });
}

/**
 * The anchor of a press at `local` (artboard px) on an element whose box is
 * `box` (artboard px; `null` when it is not measured).
 */
export function elementAnchor(input: { page: string | null; board: string; tid: number; path: readonly number[]; model: TemplateModel; box: Rect | null; local?: { x: number; y: number }; row?: ElementRow }): DesignAnchor {
  const { box, local } = input;
  const at =
    box && local && box.w > 0 && box.h > 0
      ? { fx: round(Math.min(1, Math.max(0, (local.x - box.x) / box.w)) * 100) / 100, fy: round(Math.min(1, Math.max(0, (local.y - box.y) / box.h)) * 100) / 100 }
      : {};
  return compact({
    kind: 'element',
    page: input.page,
    board: input.board,
    tid: input.tid,
    path: [...input.path],
    ...at,
    rect: box ? { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) } : undefined,
    ...printOf(input.model, input.tid),
    row: input.row,
  });
}

/** The anchor of a press on an artboard (outside any element), `local` in artboard px. */
export function boardAnchor(page: string | null, board: string, local?: { x: number; y: number }): DesignAnchor {
  return local ? { kind: 'board', page, board, x: Math.round(local.x), y: Math.round(local.y) } : { kind: 'board', page, board };
}

/** The anchor of a press on a note whose box is `rect` (world px). */
export function noteAnchor(page: string | null, note: string, rect: Rect | null, world?: { x: number; y: number }): DesignAnchor {
  if (!rect || !world || rect.w <= 0 || rect.h <= 0) return { kind: 'note', page, note };
  const fx = Math.min(1, Math.max(0, (world.x - rect.x) / rect.w));
  const fy = Math.min(1, Math.max(0, (world.y - rect.y) / rect.h));
  return { kind: 'note', page, note, fx: Math.round(fx * 100) / 100, fy: Math.round(fy * 100) / 100 };
}

/**
 * The anchor of a dragged area (world px) from where the drag started (`a`) to where it was let go (`b`), normalized
 * so `w`/`h` are positive. `corner` is the corner it was let go at: the pin
 * goes there, where the composer opened.
 */
export function areaAnchor(page: string | null, a: { x: number; y: number }, b: { x: number; y: number }): AreaAnchor {
  const corner = (b.x >= a.x ? 1 : 0) | (b.y >= a.y ? 2 : 0);
  return { kind: 'area', page, x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)), w: Math.round(Math.abs(a.x - b.x)), h: Math.round(Math.abs(a.y - b.y)), corner };
}

/* -------------------------------------------------------------------------- */
/* Resolving anchors                                                           */
/* -------------------------------------------------------------------------- */

/**
 * An anchor against the current design. Its `state` (see `AnchorState`):
 * `moved` is an element found again by its fingerprint at another address,
 * `detached` an element that is gone (the pin falls back to its artboard),
 * `orphaned` an artboard or note that is gone (the thread shows in the list only).
 */
export interface ResolvedAnchor {
  anchor: DesignAnchor;
  state: AnchorState;
  /** The element's address now (element anchors that resolved). */
  element?: { tid: number; path: number[]; rowRect?: Rect };
}

/** What resolving reads from the design. */
export interface AnchorDocument {
  canvas: Pick<Canvas, 'boards' | 'notes'>;
  /** The parsed template of an artboard, `null` when its source is unknown. */
  model(board: string): TemplateModel | null;
  /** undefined while the frame is unavailable, null when the live row cannot be located. */
  rowRect?(board: string, tid: number, layers: readonly RowLayer[]): Rect | null | undefined;
}

/** True when an element still matches a fingerprint (an empty one matches anything with the same tag). */
function matches(model: TemplateModel, tid: number, print: ElementPrint): boolean {
  const element = model.elements[tid];
  if (!element) return false;
  if (print.tag && element.tag !== print.tag) return false;
  if (print.text !== undefined) {
    const text = elementLabel(element)?.slice(0, PRINT_TEXT_MAX);
    if (text !== print.text) return false;
  }
  return true;
}

/** Finds an element anchor's element in a model. */
export function findElement(model: TemplateModel, anchor: ElementPrint & { tid: number; path: number[] }): { tid: number; path: number[]; exact: boolean } | null {
  const print: ElementPrint = { ...(anchor.tag ? { tag: anchor.tag } : {}), ...(anchor.text !== undefined ? { text: anchor.text } : {}) };
  const exact = resolveElement(model, anchor.tid, anchor.path);
  if (exact && matches(model, anchor.tid, print)) return { tid: anchor.tid, path: [...anchor.path], exact: true };
  // The same path or the same tid, if it is still the same element.
  const byPath = elementAtPath(model, anchor.path);
  const pathTid = byPath ? model.tidOf.get(byPath) : undefined;
  if (byPath && pathTid !== undefined && matches(model, pathTid, print)) return { tid: pathTid, path: [...anchor.path], exact: false };
  if (model.elements[anchor.tid] && matches(model, anchor.tid, print)) return { tid: anchor.tid, path: elementPath(model, model.elements[anchor.tid]!), exact: false };
  // Elsewhere: the one element with the same tag and label (labelled elements only, so a match means something).
  if (print.tag && print.text) {
    const found = model.elements.map((_, tid) => tid).filter((tid) => matches(model, tid, print));
    if (found.length === 1) return { tid: found[0]!, path: elementPath(model, model.elements[found[0]!]!), exact: false };
  }
  return null;
}

/** Resolves an anchor against the design. */
export function resolveAnchor(anchor: DesignAnchor, doc: AnchorDocument): ResolvedAnchor {
  switch (anchor.kind) {
    case 'canvas':
    case 'point':
      return { anchor, state: 'ok' };
    case 'area': {
      const f = anchor.frame;
      if (!f) return { anchor, state: 'ok' };
      if (f.kind === 'note') return { anchor, state: doc.canvas.notes[f.note] ? 'ok' : 'orphaned' };
      if (f.kind === 'boards') return { anchor, state: f.boards.some((path) => doc.canvas.boards[path]) ? 'ok' : 'orphaned' };
      if (!doc.canvas.boards[f.board]) return { anchor, state: 'orphaned' };
      const model = doc.model(f.board);
      if (!model) return { anchor, state: 'ok', element: { tid: f.tid, path: f.path } };
      // A stable HTML id survives a change of template address, even among siblings with the same tag.
      if (f.id) {
        const hasId = (tid: number) => model.elements[tid]?.tag === f.tag && attributeValue(model.elements[tid]!, 'id') === f.id;
        const exact = resolveElement(model, f.tid, f.path);
        if (exact && hasId(f.tid)) return { anchor, state: 'ok', element: { tid: f.tid, path: f.path } };
        const matching = model.elements.map((_, tid) => tid).filter(hasId);
        if (matching.length !== 1) return { anchor, state: 'detached' };
        const tid = matching[0]!;
        return { anchor, state: 'moved', element: { tid, path: elementPath(model, model.elements[tid]!) } };
      }
      const found = findElement(model, f);
      return found ? { anchor, state: found.exact ? 'ok' : 'moved', element: found } : { anchor, state: 'detached' };
    }
    case 'note':
      return { anchor, state: doc.canvas.notes[anchor.note] ? 'ok' : 'orphaned' };
    case 'board':
      return { anchor, state: doc.canvas.boards[anchor.board] ? 'ok' : 'orphaned' };
    case 'element': {
      if (!doc.canvas.boards[anchor.board]) return { anchor, state: 'orphaned' };
      const model = doc.model(anchor.board);
      const found = model ? findElement(model, anchor) : { tid: anchor.tid, path: [...anchor.path], exact: true };
      if (!found) return { anchor, state: 'detached' };
      const element: NonNullable<ResolvedAnchor['element']> = { tid: found.tid, path: found.path };
      if (anchor.row && doc.rowRect) {
        const positions = anchor.row.outer ? [...anchor.row.outer, ...anchor.row.layers] : anchor.row.layers;
        const layers = found.tid === anchor.tid ? positions : positions.map((layer) => layer.tid === anchor.tid ? { ...layer, tid: found.tid } : layer);
        const rect = doc.rowRect(anchor.board, found.tid, layers);
        if (rect === null) return { anchor, state: 'detached' };
        if (rect) element.rowRect = rect;
      }
      return { anchor, state: found.exact ? 'ok' : 'moved', element };
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Pins                                                                        */
/* -------------------------------------------------------------------------- */

/** What pin placement reads besides the anchor. */
export interface PinContext {
  boards: Readonly<Record<string, BoardEntry>>;
  notes: Readonly<Record<string, CanvasNote>>;
  /** A note's box (world px). */
  noteRect(note: CanvasNote, id?: string): Rect;
  /** The last live measurement of a dragged area's container, kept while the frame shows a snapshot. */
  areaMeasurements?: WeakMap<AreaFrame, Rect | null>;
  /** An element's box in artboard px. For area anchors, undefined means no live frame and null means a missing instance. */
  elementRect?(board: string, tid: number, instance?: number): Rect | null | undefined;
}

/** The current area and its release corner, shared by the highlight, pin and reveal action. */
function areaPlace(anchor: AreaAnchor, element: ResolvedAnchor['element'], ctx: PinContext) {
  const corner = anchor.corner ?? 1;
  const f = anchor.frame;
  let rect: Rect | null = null;
  if (!f) rect = { x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h };
  else if (f.kind === 'note') {
    const note = ctx.notes[f.note];
    return note ? noteAreaPlace(f.box, ctx.noteRect(note, f.note), note, corner) : null;
  } else if (f.kind === 'boards') {
    const bounds = unionRect(f.boards.flatMap((path) => ctx.boards[path] ? [ctx.boards[path]!] : []));
    if (bounds) rect = expand(f.box, bounds);
  } else if (element) {
    const board = ctx.boards[f.board];
    if (!board) return null;
    let bounds = ctx.elementRect?.(f.board, element.tid, f.instance);
    if (bounds === undefined) {
      bounds = ctx.areaMeasurements?.get(f);
      if (bounds === undefined) bounds = f.measured;
    } else {
      ctx.areaMeasurements?.set(f, bounds);
    }
    if (bounds) rect = intersection(expand(f.box, { ...bounds, x: board.x + bounds.x, y: board.y + bounds.y }), board);
  }
  return rect ? { rect, point: cornerOf(rect, corner) } : null;
}

function elementBox(anchor: Extract<DesignAnchor, { kind: 'element' }>, resolved: ResolvedAnchor, ctx: PinContext): Rect | undefined {
  if (anchor.row) return resolved.state === 'detached' ? undefined : resolved.element?.rowRect ?? anchor.rect;
  const live = resolved.element && ctx.elementRect?.(anchor.board, resolved.element.tid);
  return live ?? anchor.rect;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/**
 * The world point a resolved anchor's pin sits at, or `null` when it has
 * none (the whole design, or an orphaned anchor). Pins follow what they are
 * anchored to: an artboard or note moved on the canvas carries its pins.
 */
export function pinWorld(resolved: ResolvedAnchor, ctx: PinContext): { x: number; y: number } | null {
  const { anchor, state } = resolved;
  if (state === 'orphaned') return null;
  switch (anchor.kind) {
    case 'canvas':
      return null;
    case 'point':
      return { x: anchor.x, y: anchor.y };
    case 'area':
      return areaPlace(anchor, resolved.element, ctx)?.point ?? null;
    case 'note': {
      const note = ctx.notes[anchor.note];
      if (!note) return null;
      const r = ctx.noteRect(note);
      return { x: r.x + (anchor.fx ?? 1) * r.w, y: r.y + (anchor.fy ?? 0) * r.h };
    }
    case 'board': {
      const entry = ctx.boards[anchor.board];
      if (!entry) return null;
      if (anchor.x === undefined || anchor.y === undefined) return { x: entry.x + entry.w, y: entry.y };
      return { x: entry.x + clamp(anchor.x, 0, entry.w), y: entry.y + clamp(anchor.y, 0, entry.h) };
    }
    case 'element': {
      const entry = ctx.boards[anchor.board];
      if (!entry) return null;
      const box = elementBox(anchor, resolved, ctx);
      if (!box) return { x: entry.x + entry.w, y: entry.y };
      const local = { x: box.x + (anchor.fx ?? 1) * box.w, y: box.y + (anchor.fy ?? 0) * box.h };
      return { x: entry.x + clamp(local.x, 0, entry.w), y: entry.y + clamp(local.y, 0, entry.h) };
    }
  }
}

/** The world box an anchor highlights while its thread is open (`null`: none). */
export function anchorHighlight(resolved: ResolvedAnchor, ctx: PinContext): (Rect & { rotate?: number }) | null {
  const { anchor, state } = resolved;
  if (state === 'orphaned') return null;
  switch (anchor.kind) {
    case 'area':
      return areaPlace(anchor, resolved.element, ctx)?.rect ?? null;
    case 'board': {
      const e = ctx.boards[anchor.board];
      return e ? { x: e.x, y: e.y, w: e.w, h: e.h } : null;
    }
    case 'note': {
      const note = ctx.notes[anchor.note];
      return note ? ctx.noteRect(note) : null;
    }
    case 'element': {
      const e = ctx.boards[anchor.board];
      if (!e) return null;
      if (state === 'detached' || !resolved.element) return null;
      const box = elementBox(anchor, resolved, ctx);
      return box ? { x: e.x + box.x, y: e.y + box.y, w: box.w, h: box.h } : null;
    }
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Labels and locations                                                        */
/* -------------------------------------------------------------------------- */

/** An artboard's display name. */
export function boardName(path: string, entry: BoardEntry | undefined): string {
  return entry?.title || path.replace(/^.*\//, '').replace(/\.dc\.html$/, '');
}

/** A note's display name. */
export function noteName(note: CanvasNote | undefined): string {
  if (!note) return uiText('Deleted note');
  const text = (note.kind === 'section' ? note.name : note.kind === 'image' ? note.alt : note.text)?.trim().replace(/\s+/g, ' ');
  const kind = note.kind === 'section' ? uiText('Section') : note.video ? uiText('Video') : note.kind === 'title1' ? uiText('Text') : note.kind === 'rect' ? uiText('Rectangle') : note.kind === 'oval' ? uiText('Ellipse') : note.kind === 'pen' ? uiText('Drawing') : note.kind === 'line' ? uiText('Line') : note.kind === 'arrow' ? uiText('Arrow') : note.kind === 'image' ? uiText('Image') : note.kind === 'link' ? uiText('Link') : uiText('Sticky');
  return text ? `${kind} "${text.length > 30 ? `${text.slice(0, 29)}…` : text}"` : kind;
}

/** A short label: `Home › Button "Sign up"`, `Canvas › Area`. */
export function anchorLabel(anchor: DesignAnchor, canvas: Pick<Canvas, 'boards' | 'notes'>): string {
  switch (anchor.kind) {
    case 'canvas':
      return uiText('Whole design');
    case 'point':
      return uiText('Canvas');
    case 'area':
      return uiText('Canvas \u203a Area');
    case 'note':
      return noteName(canvas.notes[anchor.note]);
    case 'board': {
      const entry = canvas.boards[anchor.board];
      return entry ? boardName(anchor.board, entry) : uiFormat`Deleted artboard (${boardName(anchor.board, undefined)})`;
    }
    case 'element': {
      const entry = canvas.boards[anchor.board];
      const head = entry ? boardName(anchor.board, entry) : uiFormat`Deleted artboard (${boardName(anchor.board, undefined)})`;
      return [head, ...(anchor.row ? rowWords(anchor.row) : []), elementWhat(anchor)].join(' › ');
    }
  }
}

/** An element anchor's own words: `Button "Sign up"`. */
function elementWhat(anchor: Extract<DesignAnchor, { kind: 'element' }>): string {
  return anchor.text ? `${anchor.tag ?? uiText('Element')} "${anchor.text.length > 30 ? `${anchor.text.slice(0, 29)}\u2026` : anchor.text}"` : (anchor.tag ?? uiText('Element'));
}

/**
 * What the agent reads about an element in a repeated row:
 * `Button "Edit", row 2 of 5, item 1 of 3, shown as "Ada Lovelace"`.
 * `undefined` for anything else.
 */
export function anchorDetail(anchor: DesignAnchor): string | undefined {
  if (anchor.kind === 'area') return anchor.draftDetail;
  if (anchor.kind !== 'element' || !anchor.row) return undefined;
  const shown = anchor.row.text ? `, shown as "${anchor.row.text}"` : '';
  return `${elementWhat(anchor)}, ${rowWords(anchor.row).join(', ')}${shown}`;
}

/** Location details the agent reads with a thread (paths under `project/`). */
export function anchorLocation(anchor: DesignAnchor, address: (board: string, tid: number, path: readonly number[]) => string | null): Record<string, string | number | { x: number; y: number } | { x: number; y: number; w: number; h: number }> {
  const out: Record<string, string | number | { x: number; y: number } | { x: number; y: number; w: number; h: number }> = { kind: anchor.kind };
  if (anchor.kind !== 'canvas' && anchor.page) out.page = anchor.page;
  switch (anchor.kind) {
    case 'element': {
      out.artboard = anchor.board;
      const id = address(anchor.board, anchor.tid, anchor.path);
      if (id) out.element = id;
      if (anchor.row) out.row = rowWords(anchor.row).join(', ');
      break;
    }
    case 'board':
      out.artboard = anchor.board;
      if (anchor.x !== undefined && anchor.y !== undefined) out.point = { x: anchor.x, y: anchor.y };
      break;
    case 'note':
      out.note = anchor.note;
      break;
    case 'point':
      out.point = { x: anchor.x, y: anchor.y };
      break;
    case 'area':
      out.area = { x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h };
      break;
  }
  return out;
}

/** Artboards an area anchor overlaps (in canvas order). */
export function boardsInArea(area: Rect, boards: Readonly<Record<string, BoardEntry>>, paths: readonly string[]): string[] {
  return paths.filter((path) => {
    const e = boards[path];
    return e && e.x < area.x + area.w && e.x + e.w > area.x && e.y < area.y + area.h && e.y + e.h > area.y;
  });
}
