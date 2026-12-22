/**
 * The row and column handles of a selected table: their words, which lines a
 * Shift- or Cmd-click picks, and where on the table a point falls.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import type { TableMove } from '@openartifactsai/slides-core';

export type LineAxis = 'row' | 'column';

/** The line commands of a handle's menu, in menu order. */
export const LINE_COMMANDS = {
  row: ['row-above', 'row-below', 'row-delete'],
  column: ['column-left', 'column-right', 'column-delete'],
} as const;
export type LineCommand = (typeof LINE_COMMANDS)[LineAxis][number];

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function noun(row: boolean, n: number): string {
  return row ? count(n, 'row', 'rows') : count(n, 'column', 'columns');
}

/** What the handles, their menus and their announcements say. */
export const lineWords = {
  name: (row: boolean): string => (row ? uiText('Row options') : uiText('Column options')),
  tip: (row: boolean, movable: boolean): string =>
    !movable ? uiText('Click for row options') : row ? uiText('Click for row options \u00b7 drag to move') : uiText('Click for column options \u00b7 drag to move'),
  moved: (row: boolean): string => (row ? uiText('Row moved') : uiText('Column moved')),
  movedSeveral: (row: boolean, n: number): string => uiFormat`${noun(row, n)} moved`,
  remove: (row: boolean, n: number): string => uiFormat`Delete ${noun(row, n)}`,
  chosen: (row: boolean, n: number): string => uiFormat`${noun(row, n)} selected`,
  removed: (row: boolean, n: number): string => uiFormat`${noun(row, n)} deleted`,
  header: uiText('Header row'),
  headerNow: (on: boolean): string => (on ? uiText('Header row on') : uiText('Header row off')),
  move: uiText('Move'),
  moveTo: { up: uiText('Row up'), down: uiText('Row down'), left: uiText('Column left'), right: uiText('Column right') } satisfies Record<TableMove, string>,
  table: uiText('Table'),
  command: {
    'row-above': uiText('Insert row above'),
    'row-below': uiText('Insert row below'),
    'row-delete': uiText('Delete row'),
    'column-left': uiText('Insert column left'),
    'column-right': uiText('Insert column right'),
    'column-delete': uiText('Delete column'),
  } satisfies Record<LineCommand, string>,
};

/** Lines picked on one axis, and the line a Shift-click extends from. */
export interface LinePick {
  axis: LineAxis;
  lines: number[];
  anchor: number;
}

/**
 * The pick after a Shift-click (`range`: every line from the anchor) or a
 * Cmd-click (adds the line, or drops it when picked) on `line`. A pick on the
 * other axis starts over, from the cell being typed in when there is one.
 */
export function pickLine(pick: LinePick | null, axis: LineAxis, line: number, range: boolean, typed?: number): LinePick {
  const same = pick?.axis === axis && pick.lines.length > 0 ? pick : null;
  const from = same ?? (typed === undefined ? null : { lines: [typed], anchor: typed });
  if (range) {
    const anchor = from?.anchor ?? line;
    const lines = Array.from({ length: Math.abs(line - anchor) + 1 }, (_, i) => Math.min(line, anchor) + i);
    return { axis, lines, anchor };
  }
  const others = from?.lines.filter((l) => l !== line) ?? [];
  const lines = same?.lines.includes(line) ? others : [...others, line].sort((a, b) => a - b);
  return { axis, lines, anchor: line };
}

/** The line whose span holds `offset`, from the lines' edges (first edge to last); the nearest end line outside. */
export function lineAt(edges: readonly number[], offset: number): number {
  for (let i = 0; i < edges.length - 1; i++) if (offset < edges[i + 1]!) return i;
  return Math.max(0, edges.length - 2);
}

/** The edge nearest `offset`. */
export function nearestEdge(edges: readonly number[], offset: number): number {
  return edges.reduce((best, edge, i) => (Math.abs(edge - offset) < Math.abs(edges[best]! - offset) ? i : best), 0);
}

/** Picked lines as runs of neighbours, [first, last]. */
export function lineRuns(lines: readonly number[]): [number, number][] {
  const sorted = [...lines].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const line of sorted) {
    const last = runs[runs.length - 1];
    if (last && line === last[1] + 1) last[1] = line;
    else runs.push([line, line]);
  }
  return runs;
}
