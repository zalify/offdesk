/**
 * Drawing on a drawing: which drawing is open for it (and on which of its
 * layers), the tools in the tray (the one in hand and each one's size),
 * the colors picked on that drawing, and what the tray points at now (a
 * shape picked from the keyboard, the layer under the eraser). Painting
 * goes on while the Pen tool is in hand; `services/drawing-paint.ts`
 * opens and closes it.
 */

import { create } from 'zustand';
import type { DrawingStroke, DrawingStrokeTool, ElementId } from '@openartifactsai/whiteboard-core';

/** The drawing being drawn on, and the layer strokes are kept to. */
export interface PaintingOn {
  id: ElementId;
  layer?: string;
}

/** The tray's tools: the one in hand and each tool's size step. */
export interface PaintKit {
  tool: DrawingStrokeTool;
  size: Readonly<Record<DrawingStrokeTool, 0 | 1 | 2>>;
}

/** Colors picked per tool, for the drawing `in` only. */
export interface PaintColors {
  in?: ElementId;
  picked: Readonly<Partial<Record<DrawingStrokeTool, string>>>;
}

export interface DrawingPaintState {
  on: PaintingOn | null;
  /** Only the view sees these strokes until the pointer is released. */
  preview?: Readonly<Record<string, DrawingStroke>>;
  kit: PaintKit;
  colors: PaintColors;
  /** What the frame names now: a shape picked from the keyboard, or the layer under the eraser. */
  pointed: string | null;
  /** The outline of the shape picked from the keyboard, in viewBox units. */
  outline: readonly (readonly number[])[] | null;
  open(on: PaintingOn): void;
  close(): void;
  setKit(kit: PaintKit): void;
  pickColor(id: ElementId, tool: DrawingStrokeTool, color: string): void;
  point(name: string | null, outline?: readonly (readonly number[])[] | null): void;
}

export const DEFAULT_PAINT_KIT: PaintKit = { tool: 'fill', size: { line: 1, pencil: 1, fill: 1, away: 1 } };

export const useDrawingPaint = create<DrawingPaintState>()((set) => ({
  on: null,
  kit: DEFAULT_PAINT_KIT,
  colors: { picked: {} },
  pointed: null,
  outline: null,
  open: (on) => set((state) => ({ on, preview: undefined, pointed: null, outline: null, kit: state.kit.tool === 'away' ? { ...state.kit, tool: 'fill' } : state.kit })),
  close: () => set({ on: null, preview: undefined, pointed: null, outline: null }),
  setKit: (kit) => set({ kit }),
  pickColor: (id, tool, color) => set((state) => ({ colors: { in: id, picked: { ...(state.colors.in === id ? state.colors.picked : {}), [tool]: color } } })),
  point: (name, outline = null) => set({ pointed: name, outline }),
}));
