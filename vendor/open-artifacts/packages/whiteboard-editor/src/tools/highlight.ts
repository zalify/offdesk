/**
 * Laying a highlighter stroke onto the line of text it was drawn along:
 * finds the item under the stroke's middle, measures the lines of text its
 * view shows, and lays the stroke onto the nearest one
 * (`lib/highlight-snap.ts`).
 */

import { elementTurn, topElementAt, type Box } from '@openartifactsai/whiteboard-core';
import { screenToBoard } from '../lib/camera.ts';
import { MAX_HIGHLIGHT_LINE_TURN, layHighlightOnLine, type LaidHighlight } from '../lib/highlight-snap.ts';
import { surfaceRef } from '../canvas/surface.ts';
import { useCamera } from '../state/camera.ts';
import { hitContext } from './hit.ts';

/** Text in these is not part of an item's lines (who wrote a note, words only screen readers hear). */
const NOT_LINES = '.wb-note-author,.wb-sr,.sr-only,[hidden]';

/** The lines of text in a view, as client rects: the runs of each line joined into one. */
export function textLineRects(node: Element): DOMRect[] {
  const shown = (text: Node): number =>
    text.textContent?.trim() && text.parentElement?.closest(NOT_LINES) == null ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, { acceptNode: shown });
  const range = document.createRange();
  const runs: DOMRect[] = [];
  while (walker.nextNode() !== null) {
    range.selectNodeContents(walker.currentNode);
    runs.push(...range.getClientRects());
  }
  const lines: DOMRect[] = [];
  for (const run of runs) {
    const middle = run.y + run.height / 2;
    const line = lines.find((each) => Math.abs(each.y + each.height / 2 - middle) < run.height / 2);
    if (line === undefined) {
      lines.push(DOMRect.fromRect(run));
      continue;
    }
    const right = Math.max(line.right, run.right);
    line.x = Math.min(line.x, run.x);
    line.width = right - line.x;
  }
  return lines;
}

/**
 * A highlighter stroke (`points`, board units, `width` wide) laid onto the
 * line of text it runs along, on the item under its middle; `undefined`
 * when there is none. A laid stroke is at most `most` wide.
 */
export function highlightOnLine(points: readonly number[], width: number, most: number): LaidHighlight | undefined {
  const context = hitContext();
  const middle = 2 * Math.floor(points.length / 4);
  const under = topElementAt(
    context.elements.filter((element) => element.type !== 'stroke' && element.type !== 'sticker'),
    points[middle] ?? 0,
    points[middle + 1] ?? 0,
    width / 2,
    context.measures,
    context.byId,
    context.zoom,
  );
  if (under === undefined || under.type === 'arrow') return undefined;
  const turn = (((elementTurn(under) + 180) % 360) - 180) + (under.type === 'note' ? under.tilt : 0);
  if (Math.abs(turn) > MAX_HIGHLIGHT_LINE_TURN) return undefined;
  const node = document.querySelector(`.wb-surface [data-wb-id="${CSS.escape(under.id)}"]`);
  const surface = surfaceRef.current?.getBoundingClientRect();
  if (node === null || surface === undefined) return undefined;
  const { camera } = useCamera.getState();
  const lines = textLineRects(node).map((rect): Box => {
    const at = screenToBoard(camera, { x: rect.left - surface.left, y: rect.top - surface.top });
    return { x: at.x, y: at.y, w: rect.width / camera.zoom, h: rect.height / camera.zoom };
  });
  return layHighlightOnLine(points, width, lines, turn, most);
}
