import type { Canvas, CanvasNote } from '@openartifactsai/design-core';
import { noteRect } from '../lib/scene.ts';
import { withContents as sectionMembers } from '../lib/sections.ts';

/** Keep the last measured text size even for an offscreen note or while the renderer is starting. */
const sizes = new Map<string, { w: number; h: number }>();

export function measuredNoteSize(id: string): { w: number; h: number } | undefined {
  return sizes.get(id);
}

export function rememberNoteSize(id: string, w: number, h: number): boolean {
  const last = sizes.get(id);
  if (!w || (last && Math.abs(last.w - w) < 0.5 && Math.abs(last.h - h) < 0.5)) return false;
  sizes.set(id, { w, h });
  return true;
}

/** A note's box as drawn, measured when it has been. */
export const drawnNote = (note: CanvasNote, id: string) => noteRect(note, measuredNoteSize(id));

/** Section operations use the same measured note boxes as layout. */
export function withContents(canvas: Canvas, boards: readonly string[], notes: readonly string[]) {
  return sectionMembers(canvas, boards, notes, drawnNote);
}
