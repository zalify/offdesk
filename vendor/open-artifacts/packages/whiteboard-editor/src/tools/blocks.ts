/**
 * The placing tools: Note, Text, Shape, Section and Table.
 *
 * - Note: a click drops a note there, over an item too (the tool stays the
 *   Note tool); with a mouse the note hangs from the pointer by its top edge.
 * - Text: a click starts a new text whose first line sits on it; with a
 *   mouse, a drag sideways sets the width it wraps at.
 * - Shape and Section: drag out a box (Shift keeps it square); a click
 *   drops one of the default size.
 * - Table: a click drops an empty 3 × 3 table and types into its first cell.
 *
 * Each hands the tool back to Select after placing (unless it is sticky).
 */

import { uiText } from '../i18n/locale.ts';
import {
  MAX_ELEMENT_SIZE,
  MIN_DRAG_TEXT_WIDTH,
  MIN_ELEMENT_SIZE,
  type BoardElement,
  type Box,
  type ElementId,
  type TextElement,
} from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';
import { addedMessage, announce } from '../services/announce.ts';
import { editContent } from '../services/actions.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { scrollAtEdges } from './edge-scroll.ts';
import { gestureKey, pastThreshold, type Gesture, type PointerSample } from './gesture.ts';
import {
  DEFAULT_PLACE_SIZE,
  boardSnaps,
  createContainer,
  createNoteAt,
  createShape,
  createShapeAt,
  createTableAt,
  createTextAt,
  currentZoom,
  ensureRoom,
  NOTE_TEMPLATE_SIZE,
  placeElement,
} from './place.ts';
import { dropDepth } from '../lib/note-peel.ts';
import { notePeel } from '../canvas/note-peel.ts';
import { hitContext } from './hit.ts';
import { forgetTap } from './select.ts';
import { snappedNoteCenter } from './snap.ts';
import { TOUCH_MOVE_SLOP_PX } from './touch.ts';

/** A gesture that places something when the press is released without dragging far. */
function placeOnRelease(place: (at: Point) => void): Gesture {
  return {
    cursor: 'crosshair',
    up(end) {
      place(end.board);
    },
  };
}

/**
 * Places a note at `at`. With a mouse (or while the held note shows) the note
 * hangs from the pointer by its top edge, so it goes down a little below it,
 * and lands from the held note.
 */
function placeNote(at: Point, held: boolean): boolean {
  const center = held ? { x: at.x, y: at.y + dropDepth(NOTE_TEMPLATE_SIZE, currentZoom()) } : at;
  const note = createNoteAt(snappedNoteCenter(center, boardSnaps(), hitContext()));
  if (!placeElement(note, { label: uiText('Add note') })) return false;
  notePeel.drop();
  notePeel.land(note);
  return true;
}

/** The Note tool's press. */
export function notePress(sample: PointerSample): Gesture | null {
  forgetTap();
  if (!ensureRoom()) return null;
  const held = sample.event.pointerType === 'mouse' || notePeel.shows();
  return placeOnRelease((at) => placeNote(at, held));
}

/** The Text tool's press: a click starts a text; with a mouse, a drag sideways sets the width it wraps at. */
export function textPress(sample: PointerSample): Gesture | null {
  forgetTap();
  if (!ensureRoom()) return null;
  const at = sample.board;
  if (sample.event.pointerType !== 'mouse') return placeOnRelease(() => placeElement(createTextAt(at), { label: uiText('Add text') }));
  const text = createTextAt(at);
  const key = gestureKey('draw', text.id);
  let shown: TextElement | null = null;
  const write = (next: TextElement): void => {
    if (shown === next) return;
    shown = next;
    editContent(
      (content) =>
        content.elements.some((element) => element.id === next.id)
          ? { ...content, elements: content.elements.map((element) => (element.id === next.id ? next : element)) }
          : { ...content, elements: [...content.elements, next] },
      { label: uiText('Add text'), coalesce: key },
    );
  };
  return {
    cursor: 'crosshair',
    move(next) {
      const width = textDragWidth(at.x, next.board.x, currentZoom());
      if (width === undefined) {
        if (shown !== null) write(text);
        return;
      }
      scrollAtEdges();
      if (shown === null) useSelection.getState().select([text.id]);
      write({ ...text, wrap: width, x: next.board.x < at.x ? at.x - width : at.x });
    },
    up() {
      if (shown === null) {
        placeElement(text, { label: uiText('Add text') });
        return;
      }
      useSelection.getState().select([text.id]);
      useSelection.getState().edit({ kind: 'element', id: text.id, selectAll: true });
      announce(addedMessage('text'));
      useTool.getState().placed();
    },
    cancel() {
      if (shown === null) return;
      editContent((content) => ({ ...content, elements: content.elements.filter((element) => element.id !== text.id) }), { label: uiText('Add text'), coalesce: key });
      useSelection.getState().clear();
    },
  };
}

/**
 * The wrap width a sideways drag of the Text tool from `fromX` to `toX` (board units) gives, or `undefined` while the
 * drag is too short to set one: under the narrowest text, or under two touch slops on screen.
 */
export function textDragWidth(fromX: number, toX: number, zoom: number): number | undefined {
  const width = Math.min(MAX_ELEMENT_SIZE, Math.round(Math.abs(toX - fromX)));
  return width < MIN_DRAG_TEXT_WIDTH || width * zoom < 2 * TOUCH_MOVE_SLOP_PX ? undefined : width;
}

/** The Table tool's press. */
export function tablePress(sample: PointerSample): Gesture | null {
  forgetTap();
  if (!ensureRoom()) return null;
  const at = sample.board;
  return placeOnRelease(() => placeElement(createTableAt(at), { label: uiText('Add table') }));
}

/**
 * The box a drag from `start` to `end` draws: at least `min` and at most
 * {@link MAX_ELEMENT_SIZE} on each side, square with `square`, growing away
 * from the start in the drag's direction.
 */
export function drawnShapeBox(start: Point, end: Point, square: boolean, min: number): Box {
  let w = Math.abs(end.x - start.x);
  let h = Math.abs(end.y - start.y);
  if (square) w = h = Math.max(w, h);
  w = Math.min(MAX_ELEMENT_SIZE, Math.max(min, w));
  h = Math.min(MAX_ELEMENT_SIZE, Math.max(min, h));
  return { x: end.x < start.x ? start.x - w : start.x, y: end.y < start.y ? start.y - h : start.y, w, h };
}

/** Drag-to-size for shapes and sections. */
function drawBoxGesture(sample: PointerSample, kind: 'shape' | 'container'): Gesture | null {
  forgetTap();
  if (!ensureRoom()) return null;
  const start = sample.board;
  const min = kind === 'container' ? MIN_DRAG_TEXT_WIDTH : MIN_ELEMENT_SIZE;
  const label = kind === 'container' ? uiText('Add section') : uiText('Add shape');
  const make = (box: Box): BoardElement => (kind === 'container' ? createContainer(box) : createShape(useTool.getState().shapeKind, box));
  let id: ElementId | null = null;
  let key = '';
  let template: BoardElement | null = null;
  const write = (box: Box): void => {
    if (!template) return;
    const next = { ...template, x: box.x, y: box.y, w: box.w, h: box.h } as BoardElement;
    editContent(
      (content) =>
        content.elements.some((element) => element.id === next.id)
          ? { ...content, elements: content.elements.map((element) => (element.id === next.id ? next : element)) }
          : { ...content, elements: [...content.elements, next] },
      { label, coalesce: key },
    );
  };
  return {
    cursor: 'crosshair',
    move(next) {
      if (!template && !pastThreshold(sample.screen, next.screen, next.event)) return;
      scrollAtEdges();
      const box = drawnShapeBox(start, next.board, next.event.shiftKey, min);
      if (!template) {
        template = make(box);
        id = template.id;
        key = gestureKey('draw', id);
        useSelection.getState().select([id]);
      }
      write(box);
    },
    up() {
      if (!template || id === null) {
        const element =
          kind === 'container'
            ? createContainer({ x: start.x, y: start.y, w: DEFAULT_PLACE_SIZE.w, h: DEFAULT_PLACE_SIZE.h })
            : createShapeAt(useTool.getState().shapeKind, start);
        placeElement(element, { label });
        return;
      }
      useSelection.getState().select([id]);
      useSelection.getState().edit({ kind: 'element', id, selectAll: true });
      announce(addedMessage(kind));
      useTool.getState().placed();
    },
    cancel() {
      if (id === null) return;
      const gone = id;
      editContent((content) => ({ ...content, elements: content.elements.filter((element) => element.id !== gone) }), { label, coalesce: key });
      useSelection.getState().clear();
    },
  };
}

/** The Shape tool's press. */
export function shapePress(sample: PointerSample): Gesture | null {
  return drawBoxGesture(sample, 'shape');
}

/** The Section tool's press. */
export function containerPress(sample: PointerSample): Gesture | null {
  return drawBoxGesture(sample, 'container');
}

/** Tools whose tool bar button drags one onto the board. */
export type DraggedTool = 'note' | 'text' | 'shape' | 'container' | 'table';

/** Places what a click of `tool` at `at` places (a tool dropped from the tool bar). */
export function placeToolItemAt(tool: DraggedTool, at: Point): boolean {
  if (!ensureRoom()) return false;
  switch (tool) {
    case 'note':
      return placeNote(at, true);
    case 'text':
      return placeElement(createTextAt(at), { label: uiText('Add text') });
    case 'table':
      return placeElement(createTableAt(at), { label: uiText('Add table') });
    case 'container':
      return placeElement(createContainer({ x: at.x, y: at.y, w: DEFAULT_PLACE_SIZE.w, h: DEFAULT_PLACE_SIZE.h }), { label: uiText('Add section') });
    case 'shape':
      return placeElement(createShapeAt(useTool.getState().shapeKind, at), { label: uiText('Add shape') });
  }
}
