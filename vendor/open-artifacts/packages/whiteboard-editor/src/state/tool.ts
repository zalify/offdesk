/**
 * The tool store: the active tool and the options new content gets (the
 * drawing tools, arrow color, shape and weight, shape kind, note color).
 * Tools, the pen in hand, the eraser's way and the arrow's shape are per
 * tab; each pen's color and size, the arrow's color and weight and one's own
 * colors are kept in this browser.
 */

import { create } from 'zustand';
import type { ArrowRoute, FillColor, HexColor, ImageElement, InkColor, NoteColor, ShapeKind, StickerDrawing } from '@openartifactsai/whiteboard-core';
import { ARROW_STROKE, NEW_NOTE_TILT_RANGE, arrowRouteBow } from '@openartifactsai/whiteboard-core';
import { DEFAULT_PEN_KIT, withPen, withoutKitInk, type PenKit, type PenSlot } from '../lib/pen-kit.ts';
import { loadPenPrefs, savePenPrefs, withOwnInk } from '../lib/pen-prefs.ts';
import type { ToolName, ToolPick } from '../lib/tools.ts';

/** A random tilt for a new note, never exactly 0. */
export function randomNoteTilt(random: () => number = Math.random): number {
  return Math.round((random() * 2 - 1) * NEW_NOTE_TILT_RANGE * 10) / 10 || 0.5;
}

/** A sticker to place: a catalog key or the face art, a bare emoji, or a picture of its own; or a picture on the board to place a copy of. */
export interface StickerChoice {
  art?: string;
  glyph?: string;
  drawing?: StickerDrawing;
  picture?: ImageElement;
}

export interface ToolState {
  tool: ToolName;
  /** Kind the shape tool places. */
  shapeKind: ShapeKind;
  /** The Shapes button's last pick (shape kind, arrow, table or section). */
  shapesPick: ToolPick;
  /** The drawing tools: the pen in hand, each pen's color and size, the eraser's way. */
  kit: PenKit;
  /** Weight of new arrows, px (`undefined`: the arrows' default). */
  arrowWeight: number | undefined;
  /** Color of new arrows: a named ink or a custom `#rrggbb`. */
  arrowInk: InkColor;
  /** How new arrows run. */
  arrowRoute: ArrowRoute;
  /** Colors of one's own picked with Any color, oldest first. */
  ownInks: readonly HexColor[];
  /** Color of new notes. */
  noteColor: NoteColor;
  /** Fill of new shapes. */
  shapeColor: FillColor;
  /** The tool stays active after placing one item (double-click a tool). */
  sticky: boolean;
  /** Space or middle button held: temporary hand. */
  handOverride: boolean;
  /** Comment mode: a click drops a comment pin, and the annotation tools draw. */
  commentMode: boolean;
  /** What the sticker tool places; unset until one is picked. */
  sticker: StickerChoice | undefined;
  /** The tilt of the next note (drawn ahead by the note tool's ghost). */
  noteTilt: number;
  /** Takes the next note's tilt and draws a new one. */
  takeNoteTilt(): number;
  pick(pick: ToolPick, options?: { sticky?: boolean }): void;
  /** Replaces the drawing tools. */
  setKit(kit: PenKit): void;
  /** Takes up the drawing tools with `pen` in hand. */
  pickPen(pen: PenSlot): void;
  /** Sets the weight of new arrows (the default weight is stored as none). */
  setArrowWeight(weight: number): void;
  setArrowInk(ink: InkColor): void;
  setArrowRoute(route: ArrowRoute): void;
  /** Keeps `hex` among one's own colors (last). */
  keepOwnInk(hex: HexColor): void;
  /** A color gone from the board: the pens holding it go back to their own colors, the arrow to the plain ink, and it leaves one's own colors. */
  forgetInk(hex: HexColor): void;
  setNoteColor(color: NoteColor): void;
  setShapeColor(color: FillColor): void;
  setHandOverride(on: boolean): void;
  setCommentMode(on: boolean): void;
  /** Arms the sticker tool (`undefined`: the picker is open, no sticker yet). */
  armSticker(sticker: StickerChoice | undefined): void;
  /** Back to select after placing something (unless the tool is sticky). */
  placed(): void;
}

const pen = loadPenPrefs();

/** Comment mode ending this soon after a tool was picked in it (or the comment key pressed) is said, ms. */
export const COMMENT_MODE_TOOL_GRACE_MS = 700;

let commentModeLeavingAt = Number.NEGATIVE_INFINITY;

/** The tool in hand when comment mode began, taken up again when it ends (unless another tool was picked). */
let toolBeforeComments: Pick<ToolState, 'tool' | 'sticky'> | null = null;

function clock(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/** Notes that comment mode is being left on purpose (a tool picked in it, the comment key): its end is then said. */
export function markCommentModeLeaving(at: number = clock()): void {
  commentModeLeavingAt = at;
}

/** Whether comment mode ending now was asked for a moment ago (see {@link markCommentModeLeaving}). */
export function commentModeLeftOnPurpose(at: number = clock()): boolean {
  return at - commentModeLeavingAt < COMMENT_MODE_TOOL_GRACE_MS;
}

export const useTool = create<ToolState>()((set, get) => ({
  tool: 'select',
  shapeKind: 'rect',
  shapesPick: { tool: 'shape', kind: 'rect' },
  kit: { ...DEFAULT_PEN_KIT, color: pen.colors, size: pen.sizes, markers: pen.markers },
  arrowWeight: pen.arrowWeight,
  arrowInk: pen.arrowInk,
  arrowRoute: 'elbow',
  ownInks: pen.ownInks,
  noteColor: 'yellow',
  shapeColor: 'white',
  sticky: false,
  handOverride: false,
  commentMode: false,
  sticker: undefined,
  noteTilt: randomNoteTilt(),
  takeNoteTilt() {
    const tilt = get().noteTilt;
    set({ noteTilt: randomNoteTilt() });
    return tilt;
  },
  pick(pick, options) {
    if (get().commentMode) markCommentModeLeaving();
    toolBeforeComments = null;
    const next: Partial<ToolState> = { tool: pick.tool, sticky: options?.sticky ?? false, commentMode: false };
    if (pick.tool === 'shape' && pick.kind) {
      next.shapeKind = pick.kind;
      next.shapesPick = pick;
    } else if (pick.tool === 'table' || pick.tool === 'container' || pick.tool === 'arrow') next.shapesPick = { tool: pick.tool };
    if (pick.tool === 'pen' && pick.pen !== undefined) next.kit = withPen(get().kit, pick.pen);
    set(next);
  },
  setKit(kit) {
    if (kit === get().kit) return;
    set({ kit });
    keepPen();
  },
  pickPen(pen) {
    get().pick({ tool: 'pen', pen });
  },
  setArrowWeight(weight) {
    set({ arrowWeight: weight === ARROW_STROKE.width ? undefined : weight });
    keepPen();
  },
  setArrowInk(ink) {
    set({ arrowInk: ink });
    keepPen();
  },
  setArrowRoute(route) {
    set({ arrowRoute: route });
  },
  keepOwnInk(hex) {
    set({ ownInks: withOwnInk(get().ownInks, hex) });
    keepPen();
  },
  forgetInk(hex) {
    const { kit, arrowInk, ownInks } = get();
    set({ kit: withoutKitInk(kit, hex), arrowInk: arrowInk === hex ? 'ink' : arrowInk, ownInks: ownInks.filter((entry) => entry !== hex) });
    keepPen();
  },
  setNoteColor(color) {
    set({ noteColor: color });
  },
  setShapeColor(color) {
    set({ shapeColor: color });
  },
  setHandOverride(on) {
    if (get().handOverride !== on) set({ handOverride: on });
  },
  setCommentMode(on) {
    const state = get();
    if (on === state.commentMode) return;
    if (on) {
      toolBeforeComments = { tool: state.tool, sticky: state.sticky };
      set({ commentMode: true, tool: 'select' });
      return;
    }
    // The board's tool bar comes back with the tool that was in hand.
    const before = toolBeforeComments;
    toolBeforeComments = null;
    set({ commentMode: false, ...(before && state.tool === 'select' ? before : {}) });
  },
  armSticker(sticker) {
    toolBeforeComments = null;
    set({ tool: 'sticker', sticker, sticky: true, commentMode: false });
  },
  placed() {
    if (!get().sticky && get().tool !== 'pen') set({ tool: 'select' });
  },
}));

/** Keeps the pens (each one's color and size, the marker colors, the arrow's color and weight, one's own colors) in this browser. */
function keepPen(): void {
  const { kit, arrowWeight, arrowInk, ownInks } = useTool.getState();
  savePenPrefs({ colors: kit.color, sizes: kit.size, markers: kit.markers, arrowWeight, arrowInk, ownInks });
}

/** The weight field of a new arrow (none for the default weight). */
export function newArrowWeight(): { weight?: number } {
  const weight = useTool.getState().arrowWeight;
  return weight === undefined ? {} : { weight };
}

/** The bow of a new arrow, from the shape picked in the arrow tray (none for the elbow route). */
export function newArrowBow(): { bow?: number } {
  const bow = arrowRouteBow(useTool.getState().arrowRoute);
  return bow === undefined ? {} : { bow };
}

/** The tool a press acts with right now (the hand while Space is held). */
export function effectiveTool(state: Pick<ToolState, 'tool' | 'handOverride'> = useTool.getState()): ToolName {
  return state.handOverride ? 'hand' : state.tool;
}
