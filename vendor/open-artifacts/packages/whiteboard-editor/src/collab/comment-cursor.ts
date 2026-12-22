/**
 * Comment mode's pointer: the comment bubble in this person's own color,
 * ringed so it reads on any board. While a new comment is being written,
 * a mouse click there gives back the plain arrow, so the pointer does not
 * sit on the comment box; moving away or scrolling brings the bubble back.
 * With an annotation tool in hand it is that tool's (a crosshair, the text
 * caret), and over a mark of the comment being written, moving or
 * resizing it.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Point } from '../lib/camera.ts';
import { boardComments, useAnnotateCursor, useComments } from './comments.ts';
import { useMyColor } from './hooks.ts';

/** Screen pixels the pointer moves from a click before the bubble comes back. */
export const COMMENT_CURSOR_RETURN_PX = 40;

/** The bubble's outline (28 × 28, the tail at the bottom left). */
const BUBBLE_PATH = 'M 2 26 L 2 14 A 12 12 0 1 1 14 26 Z';

/** The CSS cursor of comment mode in `color`: the bubble with a white edge over a faint ring; its tip is the hotspot. */
export function commentCursor(color: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">' +
    `<path d="${BUBBLE_PATH}" fill="none" stroke="#0003" stroke-width="3"/>` +
    `<path d="${BUBBLE_PATH}" fill="${color}" stroke="#fff" stroke-width="2"/>` +
    '</svg>';
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 26, crosshair`;
}

/** Whether the pointer at (`x`, `y`) has gone far enough from `from` for the bubble to come back. */
function wentFar(from: Point, x: number, y: number): boolean {
  return (x - from.x) ** 2 + (y - from.y) ** 2 > COMMENT_CURSOR_RETURN_PX ** 2;
}

/** The pointer for the board in comment mode (`default` for a while after a click when a comment is being written). */
export function useCommentCursor(commenting: boolean): string {
  const color = useMyColor();
  const writing = useComments((state) => state.draft !== null);
  const clickedAt = useRef<Point | null>(null);
  const [resting, setResting] = useState(false);
  useEffect(() => {
    if (!commenting) return;
    setResting(writing && clickedAt.current !== null);
    const done = new AbortController();
    const listen = { capture: true, signal: done.signal };
    const bringBack = (): void => {
      clickedAt.current = null;
      setResting(false);
    };
    // Only a click of the mouse's main button rests the pointer: a pen or a finger leaves no pointer on the box.
    window.addEventListener('pointerup', (event) => {
      if (event.pointerType === 'mouse' && event.button === 0) {
        clickedAt.current = { x: event.clientX, y: event.clientY };
        setResting(writing);
      }
    }, listen);
    window.addEventListener('pointermove', (event) => {
      if (clickedAt.current !== null && wentFar(clickedAt.current, event.clientX, event.clientY)) bringBack();
    }, listen);
    window.addEventListener('wheel', bringBack, { ...listen, passive: true });
    return () => done.abort();
  }, [commenting, writing]);
  const bubble = useMemo(() => commentCursor(color), [color]);
  const marks = useAnnotateCursor((state) => state.cursor);
  const tool = boardComments.annotate?.store((state) => state.tool) ?? 'pick';
  if (commenting && tool !== 'pick') return tool === 'text' ? 'text' : 'crosshair';
  if (commenting && marks !== null) return marks;
  return commenting && writing && resting ? 'default' : bubble;
}
