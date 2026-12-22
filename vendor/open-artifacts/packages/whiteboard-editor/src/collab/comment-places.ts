/**
 * Where comments sit, without side effects (unit-tested): the place of a
 * thread's anchor on the board now, and the draft of a new comment at a
 * clicked point or a dragged area (its anchor, label, and what the agent
 * reads about it).
 */

import {
  anchorAreaRect,
  anchorDrawnRect,
  areaAnchorFor,
  areaCommentLabel,
  boardPointTarget,
  commentAreaCover,
  commentBoxCornerPoint,
  createAnchorIdLookup,
  decodeCommentAnchor,
  describeAnchorForAgent,
  elementBounds,
  elementPlainText,
  encodeCommentAnchor,
  nearestCommentBoxCorner,
  normalizeCommentLabelText,
  pickedWordsDetail,
  pickedWordsLabel,
  type BoardElement,
  type Box,
  type CommentAnchor,
  type ElementId,
  type ElementMeasures,
  type PickedWords,
} from '@openartifactsai/whiteboard-core';
import type { AnnotationSpace, Camera } from '@openartifactsai/editor-kit';
import type { JsonRecord } from '@openartifactsai/runtime';
import type { Point } from '../lib/camera.ts';

/**
 * A comment anchor as the comments controller holds it: the encoded core
 * anchor, and for a comment being written, what its draft worked out about
 * it (a {@link CommentDraft}). Stored threads' anchors carry the encoded
 * anchor alone: the host keeps their label and location.
 */
export interface BoardAnchor {
  /** The encoded anchor. */
  anchor: string;
  label?: string;
  detail?: string;
  location?: JsonRecord;
  at?: Point | Box;
  /** A comment on marks drawn in comment mode: the marks show its place, so no frame is drawn round it while it is written. */
  inked?: boolean;
}

/** A comment being written: where it goes, before its first message. */
export interface CommentDraft extends BoardAnchor {
  /** The encoded anchor. */
  anchor: string;
  /** Short human label (`Note "Q3 goals"`). */
  label: string;
  /** What the agent reads about the anchor. */
  detail: string;
  /** Structured location for the agent. */
  location: JsonRecord;
  /** Where the pin sits (board units); a box for an area. */
  at: Point | Box;
}

/** True for the anchor of a comment being written (one made by {@link pointCommentDraft} or {@link areaCommentDraft}). */
export function isCommentDraft(anchor: BoardAnchor): anchor is CommentDraft {
  return anchor.label !== undefined && anchor.detail !== undefined && anchor.location !== undefined && anchor.at !== undefined;
}

/** Where a thread's pin sits now. */
export interface ThreadPlace {
  /** The pin, board units. */
  point: Point;
  /** The area, for an area comment. */
  rect?: Box;
  /** The element it is on, for a comment on an element. */
  id?: string;
}

/**
 * Where an anchor sits on the board now; `undefined` when what it was on is
 * gone (or the anchor is unreadable, or it is about the whole board).
 */
export function anchorPlace(anchor: string, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number): ThreadPlace | undefined {
  if (anchor === '') return undefined;
  const decoded = decodeCommentAnchor(anchor, createAnchorIdLookup(elements.map((element) => element.id)));
  if (decoded === null) return undefined;
  switch (decoded.kind) {
    case 'board':
      return { point: { x: decoded.x, y: decoded.y } };
    case 'item': {
      const element = elements.find((other) => other.id === decoded.id);
      const box = element ? elementBounds(element, measures) : undefined;
      return box ? { point: { x: box.x + decoded.fx * box.w, y: box.y + decoded.fy * box.h }, id: decoded.id } : undefined;
    }
    case 'area':
    case 'item-area': {
      const rect = anchorDrawnRect(anchor, elements, measures, zoom);
      return rect ? { point: commentBoxCornerPoint(rect, decoded.corner), rect, ...(decoded.kind === 'item-area' ? { id: decoded.id } : {}) } : undefined;
    }
  }
}

/** A short human label of an element: `Note "Q3 goals"`. */
export function elementCommentLabel(element: BoardElement): string {
  const kind = element.type === 'container' ? 'Section' : element.type === 'html' ? 'Embed' : element.type === 'stroke' ? 'Drawing' : element.type.charAt(0).toUpperCase() + element.type.slice(1);
  const text = normalizeCommentLabelText(elementPlainText(element), 32);
  return text ? `${kind} "${text}"` : kind;
}

/** The element a comment at a board point is on (none when `onItem` is false: on the board). */
export function commentElementAt(point: Point, elements: readonly BoardElement[], measures?: ElementMeasures, onItem = true): BoardElement | undefined {
  const hitId = onItem ? boardPointTarget(point.x, point.y, elements, measures).selected[0] : undefined;
  return hitId === undefined ? undefined : elements.find((other) => other.id === hitId);
}

/**
 * The draft for a comment at a board point: on the element under it, if any
 * (unless `onItem` is false: on the board). `picked`: the words or cell of
 * that element it is about.
 */
export function pointCommentDraft(point: Point, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number, onItem = true, picked?: PickedWords): CommentDraft {
  return elementCommentDraft(point, commentElementAt(point, elements, measures, onItem), elements, measures, zoom, picked);
}

/**
 * The draft for a comment on an element, pinned at a board point on it
 * (`picked`: its words or cell it is about). With `selection` (several
 * items selected, this one among them) it is named for how many there are,
 * and the agent reads them all.
 */
export function itemCommentDraft(element: BoardElement, point: Point, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number, picked?: PickedWords, selection?: ReadonlySet<ElementId>): CommentDraft {
  return elementCommentDraft(point, element, elements, measures, zoom, picked, selection && selection.size > 1 ? selection : undefined);
}

function elementCommentDraft(point: Point, element: BoardElement | undefined, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number, picked?: PickedWords, selection?: ReadonlySet<ElementId>): CommentDraft {
  const box = element ? elementBounds(element, measures) : undefined;
  const anchor: CommentAnchor =
    element && box && box.w > 0 && box.h > 0
      ? { kind: 'item', id: element.id, fx: Math.min(1, Math.max(0, (point.x - box.x) / box.w)), fy: Math.min(1, Math.max(0, (point.y - box.y) / box.h)) }
      : { kind: 'board', x: Math.round(point.x), y: Math.round(point.y) };
  const encoded = encodeCommentAnchor(anchor);
  const on = element && anchor.kind === 'item' && picked?.id === element.id ? picked : undefined;
  const label = element ? elementCommentLabel(element) : 'Board';
  return {
    anchor: encoded,
    label: selection ? `${selection.size} items` : on && element ? pickedWordsLabel(on, element, label) : label,
    detail: describeAnchorForAgent(encoded, elements, measures, zoom, selection, false, false, false, on ? pickedWordsDetail(on) : undefined),
    location: { x: Math.round(point.x), y: Math.round(point.y), ...(selection ? { ids: [...selection] } : element ? { ids: [element.id] } : {}) },
    at: point,
  };
}

/** The draft for a comment on a dragged area (`release`: where the pointer let go, the pin's corner). */
export function areaCommentDraft(rect: Box, release: Point, elements: readonly BoardElement[], measures?: ElementMeasures, zoom?: number): CommentDraft {
  const cover = commentAreaCover(rect, elements, measures, zoom);
  const corner = nearestCommentBoxCorner(rect, release);
  const encoded = encodeCommentAnchor(areaAnchorFor(rect, corner, cover));
  return {
    anchor: encoded,
    label: areaCommentLabel(cover, 'Area'),
    detail: describeAnchorForAgent(encoded, elements, measures, zoom),
    location: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      w: Math.round(rect.w),
      h: Math.round(rect.h),
      ids: cover.items.slice(0, 50).map((element) => element.id),
    },
    at: rect,
  };
}

/** Slack (screen px) when an item's box is checked to hold marks. */
const HOLD_SLACK_PX = 2;
/** Room left round marks for the area they comment on (screen px). */
export const MARKS_AREA_PAD_PX = 8;
/** How closely the marks' box must match what an item shows (overlap over union) to be about that item. */
export const MARKS_MATCH_LEAST = 0.4;

/** How much two boxes overlap, over the area they take together (0 to 1). */
export function boxMatch(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const both = w * h;
  const union = a.w * a.h + b.w * b.h - both;
  return union > 0 ? both / union : 0;
}

/**
 * The draft for a comment on marks drawn on their own (`box`: round the marks, board units). On the item the marks
 * are drawn round (its shown box matches theirs) or the smallest item that holds them, whichever is smaller; else on
 * the area round the marks (relative to the section they sit in, when they do). `shown`: the box an item shows (the
 * words of a text), else its bounds. The pin goes at the marks' top right.
 */
export function marksCommentDraft(box: Box, elements: readonly BoardElement[], measures?: ElementMeasures, zoom = 1, shown?: (element: BoardElement) => Box | undefined): CommentDraft {
  const slack = HOLD_SLACK_PX / zoom;
  let holder: { element: BoardElement; area: number } | null = null;
  let around: { element: BoardElement; area: number; match: number } | null = null;
  for (const element of elements) {
    if (element.type === 'arrow') continue;
    const at = shown?.(element) ?? elementBounds(element, measures);
    if (!at || !(at.w > 0 && at.h > 0)) continue;
    const area = at.w * at.h;
    // A section is about what it holds: marks inside one are an area of it.
    const holds = element.type !== 'container' && box.x >= at.x - slack && box.y >= at.y - slack && box.x + box.w <= at.x + at.w + slack && box.y + box.h <= at.y + at.h + slack;
    if (holds && (!holder || area < holder.area)) holder = { element, area };
    const match = boxMatch(box, at);
    if (match >= MARKS_MATCH_LEAST && (!around || match > around.match)) around = { element, area, match };
  }
  const on = around && (!holder || around.area < holder.area) ? around.element : holder?.element;
  const corner = { x: box.x + box.w, y: box.y };
  if (on) {
    const at = elementBounds(on, measures);
    const pin = at ? { x: Math.min(at.x + at.w, Math.max(at.x, corner.x)), y: Math.min(at.y + at.h, Math.max(at.y, corner.y)) } : corner;
    return { ...itemCommentDraft(on, pin, elements, measures, zoom), inked: true };
  }
  const pad = MARKS_AREA_PAD_PX / zoom;
  const rect = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
  return { ...areaCommentDraft(rect, { x: rect.x + rect.w, y: rect.y }, elements, measures, zoom), inked: true };
}

/** The space of a page of the board. */
export function boardSpace(page: string): AnnotationSpace {
  return { kind: 'board', unit: 'units', at: { page } };
}

/** The kit's camera for the board's (the kit's is an offset in screen pixels; the board's names its top-left point). */
export function kitCamera(board: { x: number; y: number; zoom: number }): Camera {
  return { x: -board.x * board.zoom, y: -board.y * board.zoom, zoom: board.zoom };
}

/** The box of a stored anchor on the open page now (board units), or null where it does not resolve. */
export function anchorBox(anchor: string, elements: readonly BoardElement[], measures?: ElementMeasures): Box | null {
  if (anchor === '') return null;
  const decoded = decodeCommentAnchor(anchor, createAnchorIdLookup(elements.map((element) => element.id)));
  if (decoded === null) return null;
  const byId = (id: string): BoardElement | undefined => elements.find((element) => element.id === id);
  switch (decoded.kind) {
    case 'board':
      return { x: decoded.x, y: decoded.y, w: 0, h: 0 };
    case 'item': {
      const element = byId(decoded.id);
      return (element && elementBounds(element, measures)) ?? null;
    }
    default:
      return anchorAreaRect(decoded, byId, measures);
  }
}
