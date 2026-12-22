/**
 * Element normalization: the one gate every element passes through, whether
 * it comes from the document store, the clipboard, a board file or the
 * agent. Unknown fields are dropped, numbers are clamped, enums fall back to
 * defaults, and an element that cannot be repaired (no position, a bad id,
 * an image without a valid source) is dropped.
 *
 * The output is canonical: normalizing twice gives the same result, which
 * the sync engine relies on to recognize its own writes coming back.
 */

import { readMeetingState } from './meeting-records.ts';
import { DRAWN_STICKER_GLYPH, readStickerDrawing, storedDrawing } from './sticker-drawing/index.ts';
import {
  ARROW_HEAD_KINDS,
  ARROW_HEAD_MODES,
  ARROW_SIDES,
  COORDINATE_LIMIT,
  DEFAULT_STICKER_SIZE,
  DEFAULT_TIMER_MS,
  DRAWING_STYLE_PATTERN,
  ELEMENT_ID_PATTERN,
  FACE_STICKER_ART,
  HEX_COLOR_PATTERN,
  INK_COLOR_ALIASES,
  INK_COLOR_NAMES,
  isBoxElement,
  isRotatableElement,
  MAX_ARROW_BENDS,
  MAX_ARROW_BOW,
  MAX_ARROW_JOG,
  MAX_ARROW_WEIGHT,
  HIGHLIGHTER_COLOR_ALIASES,
  brushKeepsReplay,
  isStrokeBrush,
  maxStrokeWidth,
  MAX_AUTHOR_ID_CHARS,
  MAX_BARE_CLAIMS,
  MAX_BOARD_ELEMENTS,
  MAX_BOARD_INKS,
  MAX_CLAIM_IDS,
  MAX_CLAIMS_WITH_AREA,
  MAX_ELEMENT_GROUPS,
  MAX_ELEMENT_SIZE,
  MAX_HTML_CHARS,
  MAX_HTML_STATE_CHARS,
  EMBED_BOARD_ACCESS,
  MAX_LABEL_CHARS,
  MAX_NOTE_TILT,
  MAX_PLACEHOLDER_CHARS,
  MAX_STROKE_POINTS,
  MAX_TIMER_MS,
  MIN_ELEMENT_SIZE,
  normalizeTurnDegrees,
  FILL_COLOR_ALIASES,
  NOTE_COLORS,
  sameArrowEnd,
  SHAPE_KINDS,
  TEXT_ALIGNMENTS,
  normalizeBoardTextSize,
  WORDS_PATTERN,
  arrowEndIds,
  arrowPartSide,
  type ArrowBends,
  type ArrowElement,
  type ArrowEndSide,
  type ArrowEnd,
  type ArrowHeadKind,
  type ArrowSide,
  type Authorship,
  type BoardContent,
  type BoardElement,
  type BoardInk,
  type ClaimedArea,
  type ElementAuthor,
  type ElementId,
  type FillColor,
  type HexColor,
  type InkColor,
  type StickerOn,
  type StickerCell,
  type TextAlign,
  type TextStyle,
  type TimerFields,
  type ImageElement,
} from './schema.ts';
import { isDrawingStyle } from './drawn-svg/looks.ts';
import { isPageId, normalizePages, normalizePaged } from './pages.ts';
import { clampElementText, EMPTY_SVG_DATA_URL, isSvgImageSource, isUploadedBlobSource, normalizeImageSource } from './image-source.ts';
import { SCREEN_SKETCH_REASONS, SCREEN_SKETCH_STYLES, screenSketchForElement, screenSketchSource, withScreenSketchBudget } from './screen-sketch/index.ts';
import { normalizeImageCrop } from './image-crop.ts';
import { sanitizeAltText } from './alt-text.ts';
import { normalizeStrokeWidths } from './stroke-widths.ts';
import { normalizeStrokeReplay } from './stroke-replay.ts';
import { normalizeDrawingStrokes, normalizeRecolored } from './drawing-edits.ts';
import { normalizeImageHref, normalizeLinkFields, sanitizeShortLabel } from './links.ts';
import { isStickerArt, normalizeStickerGlyph, stickerGlyphForArt } from './stickers.ts';
import { isTableKey, normalizeTable } from './table.ts';
import { sliceChars, truncateAuthorName } from './text-limits.ts';

/** Anything read from JSON. */
type Loose = Record<string, unknown>;

/* -------------------------------------------------------------------------- */
/* Field helpers                                                              */
/* -------------------------------------------------------------------------- */

/** `value` clamped to `[min, max]`, or `undefined` when it is not a finite number. */
export function clampFiniteNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

/** `input` when it is one of `options`, else `fallback`. */
export function parseEnumValue<T extends string>(input: unknown, options: readonly T[], fallback: T): T {
  return typeof input === 'string' && (options as readonly string[]).includes(input) ? (input as T) : fallback;
}

/**
 * A palette name, any `#rrggbb` (lower-cased), another name the palette is
 * read by (`grey` as `gray`), or `fallback`.
 */
export function normalizePaletteColor<T extends string>(
  color: unknown,
  palette: readonly T[],
  fallback: T,
  aliases: Readonly<Record<string, string>> = (palette as readonly string[]) === NOTE_COLORS ? FILL_COLOR_ALIASES : INK_COLOR_ALIASES,
): T | HexColor {
  if (typeof color !== 'string') return fallback;
  if ((palette as readonly string[]).includes(color)) return color as T;
  if (HEX_COLOR_PATTERN.test(color)) return color.toLowerCase() as HexColor;
  const name = color === 'grey' ? 'gray' : color;
  return Object.hasOwn(aliases, name) ? (aliases[name] as T | HexColor) : fallback;
}

/** A side name, or `undefined`. */
export function normalizeArrowSide(input: unknown): ArrowSide | undefined {
  return typeof input === 'string' && (ARROW_SIDES as readonly string[]).includes(input) ? (input as ArrowSide) : undefined;
}

/** Longest part name an arrow side keeps. */
const MAX_ARROW_PART_SIDE_CHARS = 120;

/** An arrow end's side: an edge or, at an element, the name of one of its parts (a screen sketch's). */
function normalizeArrowEndSide(input: unknown, end: ArrowEnd): ArrowEndSide | undefined {
  return normalizeArrowSide(input) ?? (typeof end === 'string' ? sanitizeShortLabel(input, MAX_ARROW_PART_SIDE_CHARS) || undefined : undefined);
}

/** The arrow without part names at ends that are not screen sketches. */
function withPartSidesOnSketches(arrow: ArrowElement, byId: ReadonlyMap<ElementId, BoardElement>): ArrowElement {
  const stray = (end: ArrowEnd, side: ArrowEndSide | undefined): boolean => {
    if (arrowPartSide(side) === undefined) return false;
    const element = typeof end === 'string' ? byId.get(end) : undefined;
    return element?.type !== 'image' || element.sketch === undefined;
  };
  const [dropFrom, dropTo] = [stray(arrow.from, arrow.fromSide), stray(arrow.to, arrow.toSide)];
  if (!dropFrom && !dropTo) return arrow;
  const { fromSide, toSide, ...rest } = arrow;
  return { ...rest, ...(fromSide !== undefined && !dropFrom ? { fromSide } : {}), ...(toSide !== undefined && !dropTo ? { toSide } : {}) };
}

/** A `[start, end]` pair of head kinds, or `undefined`. */
export function normalizeArrowHeadPair(heads: unknown): readonly [ArrowHeadKind, ArrowHeadKind] | undefined {
  const isHeadKind = (input: unknown): input is ArrowHeadKind => typeof input === 'string' && (ARROW_HEAD_KINDS as readonly string[]).includes(input);
  return Array.isArray(heads) && heads.length === 2 && isHeadKind(heads[0]) && isHeadKind(heads[1]) ? [heads[0], heads[1]] : undefined;
}

/** An element id, or an `[x, y]` point clamped to the board. */
export function normalizeArrowEnd(end: unknown): ArrowEnd | undefined {
  if (typeof end === 'string') return ELEMENT_ID_PATTERN.test(end) ? end : undefined;
  if (!Array.isArray(end) || end.length !== 2) return undefined;
  const x = clampFiniteNumber(end[0], -COORDINATE_LIMIT, COORDINATE_LIMIT);
  const y = clampFiniteNumber(end[1], -COORDINATE_LIMIT, COORDINATE_LIMIT);
  return x === undefined || y === undefined ? undefined : [x, y];
}

/** A manual arrow route: `['h'|'v', …offsets]`, at most {@link MAX_ARROW_BENDS} offsets, all finite. */
export function normalizeArrowBends(bends: unknown): ArrowBends | undefined {
  if (!Array.isArray(bends) || (bends[0] !== 'h' && bends[0] !== 'v') || bends.length > MAX_ARROW_BENDS + 1) return undefined;
  const offsets = bends.slice(1).map((value: unknown) => clampFiniteNumber(value, -2 * COORDINATE_LIMIT, 2 * COORDINATE_LIMIT));
  return offsets.every((value): value is number => value !== undefined) ? [bends[0], ...offsets] : undefined;
}

function pickTextAlign(input: Loose): { textAlign?: TextAlign } {
  const textAlign = TEXT_ALIGNMENTS.find((align) => align === input.textAlign);
  return textAlign !== undefined ? { textAlign } : {};
}

/** The `size`, `ink` and `textAlign` of notes, shapes and tables. */
export function normalizeTextStyleFields(input: Loose): TextStyle {
  const size = normalizeBoardTextSize(input.size);
  return {
    ...(size !== undefined ? { size } : {}),
    ...(typeof input.ink === 'string' ? { ink: normalizePaletteColor(input.ink, INK_COLOR_NAMES, 'ink') } : {}),
    ...pickTextAlign(input),
  };
}

/** A text placeholder: one plain line, cleaned like a link title, at most {@link MAX_PLACEHOLDER_CHARS}; `undefined` when empty. */
export function normalizePlaceholder(value: unknown): string | undefined {
  const placeholder = sanitizeShortLabel(value, MAX_PLACEHOLDER_CHARS);
  return placeholder !== '' ? placeholder : undefined;
}

/** The agent's authorship stamps (`by: "agent"`, `words`). */
export function pickAuthorshipFields(input: Loose): Authorship {
  return {
    ...(isAgentAuthor(input.by) ? { by: 'agent' as const } : {}),
    ...(typeof input.words === 'string' && WORDS_PATTERN.test(input.words) ? { words: input.words } : {}),
  };
}

/** True for the agent author marker. */
export function isAgentAuthor(by: unknown): boolean {
  return by === 'agent';
}

function pickBy(input: Loose): { by?: ElementAuthor } {
  return isAgentAuthor(input.by) ? { by: 'agent' } : {};
}

/** Group ids: the first 64 values scanned, valid ids only, deduplicated, at most {@link MAX_ELEMENT_GROUPS}. */
export function normalizeElementGroups(input: Loose): { groups?: string[] } {
  const groups = Array.isArray(input.groups)
    ? [...new Set(input.groups.slice(0, 64).filter((id: unknown): id is string => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id)))].slice(0, MAX_ELEMENT_GROUPS)
    : [];
  return groups.length > 0 ? { groups } : {};
}

/**
 * Timer fields: duration 1 s–6 h (default 5 min), remaining 0–6 h (default
 * the duration), and an end time only when finite and not absurdly far out.
 */
export function normalizeTimerFields(timer: Loose, now = Date.now()): TimerFields {
  const durationMs = Math.round(clampFiniteNumber(timer.durationMs, 1000, MAX_TIMER_MS) ?? DEFAULT_TIMER_MS);
  const remainingMs = Math.round(clampFiniteNumber(timer.remainingMs, 0, MAX_TIMER_MS) ?? durationMs);
  const endsAt = typeof timer.endsAt === 'number' && Number.isFinite(timer.endsAt) ? Math.round(timer.endsAt) : null;
  return { durationMs, endsAt: endsAt !== null && endsAt - now <= MAX_TIMER_MS + 600_000 ? endsAt : null, remainingMs };
}

/** Custom inks: valid hex colors with a time, deduplicated (lower case), oldest first, last {@link MAX_BOARD_INKS}. */
export function normalizeBoardInks(inks: unknown): BoardInk[] {
  const seen = new Set<string>();
  const result: BoardInk[] = [];
  for (const entry of Array.isArray(inks) ? inks : []) {
    const { color, at } = (typeof entry === 'object' && entry !== null ? entry : {}) as Loose;
    if (typeof color !== 'string' || !HEX_COLOR_PATTERN.test(color) || typeof at !== 'number' || !Number.isFinite(at)) continue;
    const lower = color.toLowerCase() as HexColor;
    if (seen.has(lower)) continue;
    seen.add(lower);
    result.push({ color: lower, at });
  }
  return result.sort((a, b) => a.at - b.at || (a.color < b.color ? -1 : 1)).slice(-MAX_BOARD_INKS);
}

/**
 * Agent claims: one per key, an area only when its numbers are finite, ids
 * capped; sorted by key, at most {@link MAX_CLAIMS_WITH_AREA} with an area or
 * ids and {@link MAX_BARE_CLAIMS} bare ones.
 */
export function normalizeClaimedAreas(claimed: unknown): ClaimedArea[] {
  const byKey = new Map<string, ClaimedArea>();
  for (const entry of Array.isArray(claimed) ? claimed : []) {
    const fields = (typeof entry === 'object' && entry !== null ? entry : {}) as Loose;
    const key = fields.key;
    if (typeof key !== 'string' || byKey.has(key)) continue;
    const geometry = (['x', 'y', 'w', 'h'] as const).flatMap((field): [string, unknown][] => (fields[field] === undefined ? [] : [[field, fields[field]]]));
    const hasArea =
      typeof fields.x === 'number' && typeof fields.y === 'number' && geometry.every(([, value]) => typeof value === 'number' && Number.isFinite(value));
    const ids = (Array.isArray(fields.ids) ? fields.ids : [])
      .filter((id: unknown): id is string => typeof id === 'string' && ELEMENT_ID_PATTERN.test(id))
      .slice(0, MAX_CLAIM_IDS);
    byKey.set(
      key,
      ELEMENT_ID_PATTERN.test(key)
        ? {
            key,
            ...(hasArea ? (Object.fromEntries(geometry) as Partial<ClaimedArea>) : {}),
            ...(ids.length > 0 ? { ids } : {}),
            ...((hasArea || ids.length > 0) && isPageId(fields.page) ? { page: fields.page } : {}),
          }
        : { key },
    );
  }
  let [withArea, bare] = [0, 0];
  return [...byKey.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .flatMap((claim) => ((Object.keys(claim).length > 1 ? ++withArea <= MAX_CLAIMS_WITH_AREA : ++bare <= MAX_BARE_CLAIMS) ? [claim] : []));
}

/** A stable id for an element that came without one (FNV-1a of its JSON). */
export function derivedElementId(element: unknown, attempt: number): ElementId {
  let hash = 2166136261;
  for (const char of `${JSON.stringify(element)}#${attempt}`) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `e-${hash.toString(36)}`;
}

/* -------------------------------------------------------------------------- */
/* Elements                                                                   */
/* -------------------------------------------------------------------------- */

const size = (value: unknown, fallback: number): number => clampFiniteNumber(value, MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE) ?? fallback;
const coordinate = (value: unknown): number | undefined => clampFiniteNumber(value, -COORDINATE_LIMIT, COORDINATE_LIMIT);
const elementText = (value: unknown): string => clampElementText(sliceChars(value, Number.POSITIVE_INFINITY));
const fill = (value: unknown, fallback: (typeof NOTE_COLORS)[number]): FillColor => normalizePaletteColor(value, NOTE_COLORS, fallback);
const ink = (value: unknown): InkColor => normalizePaletteColor(value, INK_COLOR_NAMES, 'ink');

export function stickerCell(value: unknown): StickerCell | undefined {
  if (!Array.isArray(value)) return undefined;
  const [host, row, column, x, y] = value;
  if (typeof host !== 'string' || !ELEMENT_ID_PATTERN.test(host) || !isTableKey(row)) return undefined;
  if (!isTableKey(column)) return [host, row];
  const valid = (v: unknown): v is number => typeof v === 'number' && coordinate(v) === v;
  return valid(x) && valid(y) ? [host, row, column, x, y] : [host, row, column];
}

/** A sticker's (or highlighter's) host position, when valid. */
function normalizeStickerOn(on: unknown): { on?: StickerOn } {
  const parts: readonly unknown[] = Array.isArray(on) && (on.length === 5 || on.length === 7) ? on : [];
  const [hostId, hostX, hostY, stickerX, stickerY, offX, offY] = parts;
  const exact = (value: unknown): value is number => coordinate(value) === value;
  if (!(typeof hostId === 'string' && ELEMENT_ID_PATTERN.test(hostId) && exact(hostX) && exact(hostY) && exact(stickerX) && exact(stickerY))) return {};
  if (offX === undefined) return { on: [hostId, hostX, hostY, stickerX, stickerY] };
  return exact(offX) && exact(offY) ? { on: [hostId, hostX, hostY, stickerX, stickerY, offX, offY] } : {};
}

/** Normalizes the type-specific fields; `undefined` when the element cannot be kept. */
function normalizeElementFields(raw: unknown, takenIds: ReadonlySet<ElementId>): BoardElement | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const input = raw as Loose;
  if (typeof input.id === 'string' && !ELEMENT_ID_PATTERN.test(input.id)) return undefined;
  let id = typeof input.id === 'string' ? input.id : derivedElementId(raw, 0);
  for (let attempt = 1; takenIds.has(id); attempt++) id = derivedElementId(raw, attempt);

  if (input.type === 'arrow') {
    const from = normalizeArrowEnd(input.from);
    const to = normalizeArrowEnd(input.to);
    if (from === undefined || to === undefined || sameArrowEnd(from, to)) return undefined;
    const fromSide = normalizeArrowEndSide(input.fromSide, from);
    const toSide = normalizeArrowEndSide(input.toSide, to);
    const jog = clampFiniteNumber(input.jog, -MAX_ARROW_JOG, MAX_ARROW_JOG);
    const bends = normalizeArrowBends(input.bends);
    const bow = clampFiniteNumber(input.bow, -MAX_ARROW_BOW, MAX_ARROW_BOW);
    const bowAt = clampFiniteNumber(input.bowAt, (1 - MAX_ARROW_BOW) / 2, (1 + MAX_ARROW_BOW) / 2);
    const weight = clampFiniteNumber(input.weight, 1, MAX_ARROW_WEIGHT);
    const heads = normalizeArrowHeadPair(input.heads);
    const label = sliceChars(input.label, MAX_LABEL_CHARS).trim();
    return {
      type: 'arrow',
      id,
      from,
      to,
      ...(fromSide !== undefined ? { fromSide } : {}),
      ...(toSide !== undefined ? { toSide } : {}),
      ...(jog !== undefined ? { jog } : {}),
      ...(bends !== undefined ? { bends } : {}),
      ...(bow !== undefined ? { bow } : {}),
      ...(bowAt !== undefined ? { bowAt } : {}),
      head: parseEnumValue(input.head, ARROW_HEAD_MODES, 'end'),
      ...(heads !== undefined ? { heads } : {}),
      dash: input.dash === true,
      ...(input.dash === true && input.flow === true ? { flow: true as const } : {}),
      ...(weight !== undefined ? { weight } : {}),
      color: ink(input.color),
      ...(label !== '' ? { label } : {}),
      ...pickAuthorshipFields(input),
    };
  }

  const cell = input.type === 'sticker' ? stickerCell(input.cell) : undefined;
  const x = coordinate(input.x) ?? (cell ? 0 : undefined);
  const y = coordinate(input.y) ?? (cell ? 0 : undefined);
  if (x === undefined || y === undefined) return undefined;

  switch (input.type) {
    case 'note': {
      const author = typeof input.author === 'string' ? truncateAuthorName(input.author) : '';
      const authorId = sliceChars(input.authorId, MAX_AUTHOR_ID_CHARS);
      return {
        type: 'note',
        id,
        x,
        y,
        w: size(input.w, 180),
        h: size(input.h, 180),
        color: fill(input.color, 'yellow'),
        ...normalizeTextStyleFields(input),
        text: elementText(input.text),
        tilt: clampFiniteNumber(input.tilt, -MAX_NOTE_TILT, MAX_NOTE_TILT) ?? 0,
        ...(author !== '' ? { author } : {}),
        ...(authorId !== '' ? { authorId } : {}),
        ...pickAuthorshipFields(input),
      };
    }
    case 'stroke': {
      if (!Array.isArray(input.points) || input.points.length < 2) return undefined;
      const points: number[] = [];
      const count = Math.min(input.points.length, MAX_STROKE_POINTS * 2) & -2;
      for (let index = 0; index < count; index++) {
        const value = coordinate(input.points[index]);
        if (value === undefined) return undefined;
        points.push(value);
      }
      if (points.length < 2) return undefined;
      const brush = isStrokeBrush(input.brush) ? input.brush : undefined;
      const widths = brush === undefined ? normalizeStrokeWidths(input.widths, points.length / 2) : undefined;
      const wet = brushKeepsReplay(brush) ? normalizeStrokeReplay(input.wet) : undefined;
      return {
        type: 'stroke',
        id,
        x,
        y,
        points,
        color: brush === 'highlighter' ? normalizePaletteColor(input.color, INK_COLOR_NAMES, 'ink', HIGHLIGHTER_COLOR_ALIASES) : ink(input.color),
        width: clampFiniteNumber(input.width, 1, maxStrokeWidth(brush)) ?? 4,
        ...(widths !== undefined ? { widths } : {}),
        ...(brush !== undefined ? { brush } : {}),
        ...(brush === 'highlighter' ? normalizeStickerOn(input.on) : {}),
        ...(wet !== undefined ? { wet } : {}),
      };
    }
    case 'shape': {
      const stroke = typeof input.stroke === 'string' ? ink(input.stroke) : undefined;
      const inkNamedAsFill = typeof input.color === 'string' && (INK_COLOR_NAMES as readonly string[]).includes(input.color);
      return {
        type: 'shape',
        id,
        kind: parseEnumValue(input.kind, SHAPE_KINDS, 'rect'),
        x,
        y,
        w: size(input.w, 240),
        h: size(input.h, 160),
        color: fill(input.color, inkNamedAsFill ? 'white' : 'green'),
        ...(stroke !== undefined ? { stroke } : {}),
        ...normalizeTextStyleFields(input),
        ...(input.hollow === true && stroke !== undefined ? { hollow: true as const } : {}),
        text: elementText(input.text),
        ...(input.solid === true ? { solid: true as const } : {}),
        ...pickAuthorshipFields(input),
      };
    }
    case 'container':
      return {
        type: 'container',
        id,
        x,
        y,
        w: size(input.w, 480),
        h: size(input.h, 320),
        color: fill(input.color, 'white'),
        text: elementText(input.text),
        ...(input.lay === 'rows' || input.lay === 'columns' ? { lay: input.lay } : {}),
        ...pickAuthorshipFields(input),
      };
    case 'text': {
      const wrap = clampFiniteNumber(input.wrap, MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE);
      const placeholder = normalizePlaceholder(input.placeholder);
      const text = elementText(input.text);
      return {
        type: 'text',
        id,
        x,
        y,
        text: placeholder !== undefined && text.trim() === '' ? '' : text,
        size: normalizeBoardTextSize(input.size) ?? 'body',
        color: ink(input.color),
        ...(wrap !== undefined ? { wrap } : {}),
        ...pickTextAlign(input),
        ...(placeholder !== undefined ? { placeholder } : {}),
        ...pickAuthorshipFields(input),
      };
    }
    case 'image': {
      if (typeof input.sketch === 'string') return normalizeScreenSketch(id, x, y, input);
      const src = normalizeImageSource(input.src);
      if (src === undefined) return undefined;
      const crop = normalizeImageCrop(input.crop);
      const video = typeof input.video === 'string' && isUploadedBlobSource(input.video) ? normalizeImageSource(input.video) : undefined;
      const href = video === undefined ? normalizeImageHref(input.href) : undefined;
      const style = isSvgImageSource(src) && typeof input.style === 'string' && DRAWING_STYLE_PATTERN.test(input.style) ? input.style : undefined;
      const brushed = isSvgImageSource(src) ? normalizeDrawingStrokes(input.brushed) : undefined;
      const recolored = isSvgImageSource(src) ? normalizeRecolored(input.recolored) : undefined;
      return {
        type: 'image',
        id,
        x,
        y,
        w: size(input.w, 240),
        h: size(input.h, 180),
        src,
        ...(crop !== undefined ? { crop } : {}),
        ...(video !== undefined ? { video } : {}),
        ...(href !== undefined ? { href } : {}),
        ...(style !== undefined ? { style } : {}),
        ...(typeof input.alt === 'string' ? { alt: sanitizeAltText(input.alt) } : {}),
        ...(input.sketchWhy === SCREEN_SKETCH_REASONS.picture ? { sketchWhy: SCREEN_SKETCH_REASONS.picture } : {}),
        ...pickBy(input),
        ...(brushed !== undefined ? { brushed } : {}),
        ...(recolored !== undefined ? { recolored } : {}),
        ...(input.brushedOff === true && (brushed ?? recolored) !== undefined ? { brushedOff: true as const } : {}),
      };
    }
    case 'sticker': {
      const drawing = readStickerDrawing(input);
      const art = drawing === undefined && isStickerArt(input.art) ? input.art : undefined;
      const glyph =
        normalizeStickerGlyph(input.glyph) ??
        (art !== undefined ? (stickerGlyphForArt(art) ?? (art === FACE_STICKER_ART ? '🙂' : undefined)) : drawing !== undefined ? DRAWN_STICKER_GLYPH : undefined);
      if (glyph === undefined) return undefined;
      const authorId = sliceChars(input.authorId, MAX_AUTHOR_ID_CHARS);
      return {
        type: 'sticker',
        id,
        x,
        y,
        w: size(input.w, DEFAULT_STICKER_SIZE),
        h: size(input.h, DEFAULT_STICKER_SIZE),
        glyph,
        ...(art !== undefined ? { art } : {}),
        ...(drawing !== undefined ? storedDrawing(drawing) : {}),
        ...(authorId !== '' ? { authorId } : {}),
        ...normalizeStickerOn(input.on),
        ...(cell && { cell }),
      };
    }
    case 'html': {
      const state = typeof input.state === 'string' && input.state !== '' && input.state.length <= MAX_HTML_STATE_CHARS ? input.state : undefined;
      const access = EMBED_BOARD_ACCESS.find((value) => value === input.board);
      return {
        type: 'html',
        id,
        x,
        y,
        w: size(input.w, 480),
        h: size(input.h, 320),
        html: sliceChars(input.html, MAX_HTML_CHARS),
        ...(state !== undefined ? { state } : {}),
        ...(access !== undefined ? { board: access } : {}),
        ...pickBy(input),
      };
    }
    case 'timer':
      return { type: 'timer', id, x, y, ...normalizeTimerFields(input) };
    case 'link': {
      const link = normalizeLinkFields(input);
      return link === undefined ? undefined : { type: 'link', id, x, y, ...link };
    }
    case 'table':
      return {
        type: 'table',
        id,
        x,
        y,
        ...normalizeTable(input, clampElementText),
        head: input.head !== false,
        color: fill(input.color, 'white'),
        ...normalizeTextStyleFields(input),
        ...pickAuthorshipFields(input),
      };
    default:
      return undefined;
  }
}

/**
 * A screen sketch: its markup and width are what it is; the drawing, its
 * height and its words are made from them here. One with no width (or that
 * had none) is kept, not drawn.
 */
function normalizeScreenSketch(id: ElementId, x: number, y: number, input: Loose): ImageElement {
  const markup = input.sketch as string;
  const width = typeof input.w === 'number' && input.sketchWhy !== SCREEN_SKETCH_REASONS.noWidth ? size(input.w, 240) : undefined;
  const style = typeof input.style === 'string' && (SCREEN_SKETCH_STYLES as readonly string[]).includes(input.style) ? input.style : undefined;
  const sketch = screenSketchForElement(id, markup, width, typeof input.sketchWhy === 'string' && input.sketchAt === undefined ? input.sketchWhy : undefined);
  return {
    type: 'image',
    id,
    x,
    y,
    w: sketch.w,
    h: sketch.h,
    src: screenSketchSource(id, sketch) ?? EMPTY_SVG_DATA_URL,
    sketch: markup,
    ...(sketch.words.length > 0 ? { sketchWords: sketch.words } : {}),
    ...(sketch.svg !== undefined ? { sketchAt: { w: sketch.w, h: sketch.h } } : {}),
    ...(sketch.why !== undefined ? { sketchWhy: sketch.why } : {}),
    ...(typeof input.alt === 'string' ? { alt: sanitizeAltText(input.alt) } : {}),
    ...pickBy(input),
    ...(style !== undefined ? { style } : {}),
  };
}

/**
 * Normalizes one element: its type's fields, then the shared `turn` (only on
 * rotatable types, omitted when 0), `locked` and `groups`, in that order.
 * `takenIds` are ids already used (a missing id is derived to avoid them).
 */
export function normalizeElement(raw: unknown, takenIds: ReadonlySet<ElementId> = new Set()): BoardElement | undefined {
  const element = normalizeElementFields(raw, takenIds);
  if (element === undefined) return undefined;
  const input = raw as Loose;
  const turn = isRotatableElement(element) ? normalizeTurnDegrees(input.turn) : 0;
  const extras = {
    ...(turn !== 0 ? { turn } : {}),
    ...(input.locked === true ? { locked: true as const } : {}),
    ...normalizeElementGroups(input),
  };
  return Object.keys(extras).length === 0 ? element : { ...element, ...extras };
}

/** {@link normalizeElement} with no taken ids. */
export function tryNormalizeElement(raw: unknown): BoardElement | undefined {
  return normalizeElement(raw, new Set());
}

/**
 * Parses board content: up to {@link MAX_BOARD_ELEMENTS} elements (later
 * duplicates get derived ids), arrows whose attached ends are missing or not
 * boxes are dropped, and the timer, inks and claims are normalized.
 */
export function parseBoardContent(raw: unknown): BoardContent {
  const content = (typeof raw === 'object' && raw !== null ? raw : {}) as Loose;
  const elements: BoardElement[] = [];
  const takenIds = new Set<ElementId>();
  const rawElements: unknown[] = Array.isArray(content.elements) ? content.elements : [];
  withScreenSketchBudget(() => {
    for (const rawElement of rawElements) {
      if (elements.length >= MAX_BOARD_ELEMENTS) break;
      const element = normalizeElement(rawElement, takenIds);
      if (element !== undefined) {
        takenIds.add(element.id);
        elements.push(element);
      }
    }
  });
  const boxIds = new Set(elements.filter(isBoxElement).map((element) => element.id));
  const byId = new Map(elements.map((element) => [element.id, element] as const));
  const meeting = readMeetingState(content.meeting);
  const kept = elements
    .filter((element) => element.type !== 'arrow' || arrowEndIds(element).every((id) => boxIds.has(id)))
    .map((element) => (element.type === 'arrow' ? withPartSidesOnSketches(element, byId) : element));
  const pages = Array.isArray(content.pages) ? normalizePages(content.pages) : undefined;
  return {
    elements: kept,
    ...(meeting ? { meeting } : {}),
    ...(typeof content.timer === 'object' && content.timer !== null ? { timer: normalizeTimerFields(content.timer as Loose) } : {}),
    ...(Array.isArray(content.inks) ? { inks: normalizeBoardInks(content.inks) } : {}),
    ...(Array.isArray(content.claimed) ? { claimed: normalizeClaimedAreas(content.claimed) } : {}),
    ...(isDrawingStyle(content.pinnedStyle) || content.pinnedStyle === false ? { pinnedStyle: content.pinnedStyle } : {}),
    ...(typeof content.snap === 'boolean' ? { snap: content.snap } : {}),
    ...(pages !== undefined ? { pages } : {}),
    ...(content.paged !== undefined ? { paged: normalizePaged(content.paged, kept, pages ?? []) } : {}),
  };
}
