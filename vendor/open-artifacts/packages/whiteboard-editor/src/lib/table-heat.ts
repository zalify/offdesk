/**
 * Table cell colors and heat maps as the page offers them: the color a new
 * heat map takes, what is said after each change, and the small ramp a heat
 * map toggle shows.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { fillColorLabel } from './color-names.ts';
import { defaultTableHeatColor, tableHeatLevels, tableCellValue, tableColumnIds, plainTextOfMarkup, type TableHeatLevel, type TableCellMap, tableHeatPaint, tableLineHasHeat, tableRowIds, type ColorScheme, type FillColor, type TableAxis, type TableElement, type TableHeat } from '@openartifactsai/whiteboard-core';

/** What is said after a cell color or heat map change. */
export const TABLE_TINT_MESSAGES = {
  heatAdded: (color: FillColor) => uiFormat`Heat map added: ${fillColorLabel(color)}`,
  heatRemoved: uiText('Heat map removed'),
  heatColor: (color: FillColor) => uiFormat`Heat map color: ${fillColorLabel(color)}`,
  fill: (color: FillColor) => uiFormat`Fill color: ${fillColorLabel(color)}`,
  fillUpdated: (color: FillColor) => uiFormat`Fill color updated to ${fillColorLabel(color)}`,
  fillRemoved: uiText('Fill color removed'),
  switched: (axis: TableAxis): string => (axis === 'rows' ? uiText('Row heat map added. Column heat maps removed.') : uiText('Column heat map added. Row heat maps removed.')),
} as const;

/** Names of the heat map toggles and removals. */
export const TABLE_HEAT_LABELS = {
  toggle: (axis: TableAxis): string => (axis === 'rows' ? uiText('Heat map this row') : uiText('Heat map this column')),
  remove: (axis: TableAxis): string => (axis === 'rows' ? uiText('Remove row heat map') : uiText('Remove column heat map')),
} as const;

/** Why a heat map cannot be turned on for a line. */
export const HEAT_NEEDS_NUMBERS = uiText('A heat map needs two numbers of the same kind');

/** Why the heat map of one line cannot be turned on (absent when it can, or when it is on and may be turned off). */
export function heatRefusal(table: Pick<TableElement, 'cols' | 'rows' | 'head' | 'heat'>, axis: TableAxis, line: string): string | undefined {
  return table.heat?.[axis]?.[line] === undefined && !tableLineHasHeat(table, axis, line) ? HEAT_NEEDS_NUMBERS : undefined;
}

const OTHER_AXIS: Readonly<Record<TableAxis, TableAxis>> = { rows: 'cols', cols: 'rows' };

/** What is said after setting the heat map of one column or row to `color` (`""` takes it off), given the heat maps before. */
export function heatChangeMessage(before: TableHeat | undefined, axis: TableAxis, line: string, color: FillColor | ''): string {
  if (color === '') return TABLE_TINT_MESSAGES.heatRemoved;
  if (Object.keys(before?.[OTHER_AXIS[axis]] ?? {}).length > 0) return TABLE_TINT_MESSAGES.switched(axis);
  return before?.[axis]?.[line] !== undefined ? TABLE_TINT_MESSAGES.heatColor(color) : TABLE_TINT_MESSAGES.heatAdded(color);
}

/** The color a heat map turned on for a line takes: the one it has, else the last one picked, else the table's default. */
export function heatColorFor(table: Pick<TableElement, 'color' | 'heat'>, axis: TableAxis, line: string, lastPicked: FillColor | undefined): FillColor {
  return table.heat?.[axis]?.[line] ?? lastPicked ?? defaultTableHeatColor(table);
}

/** A CSS gradient from a heat map's lowest shade to its highest. */
export function heatRampGradient(color: FillColor, scheme: ColorScheme): string {
  return `linear-gradient(90deg, ${tableHeatPaint(color, 0, scheme).fill}, ${tableHeatPaint(color, 1, scheme).fill})`;
}

/** Whether a row may take a heat map: any row of the table but its header row. */
export function takesRowHeat(table: Pick<TableElement, 'head' | 'rows'>, row: string): boolean {
  return table.rows[row] !== undefined && !(table.head && tableRowIds(table)[0] === row);
}

/** Describe the visible paint. A manual cell fill overrides the computed shade. */
export function cellPaintDescription(fill: FillColor | undefined, shade: TableHeatLevel | undefined): string | undefined {
  if (fill !== undefined) return TABLE_TINT_MESSAGES.fill(fill);
  if (!shade) return undefined;
  const { level, color } = shade;
  const range = level <= 0 ? uiText('lowest') : level >= 1 ? uiText('highest') : level < 1 / 3 ? uiText('low') : level > 2 / 3 ? uiText('high') : uiText('middle');
  return uiFormat`Heat map: ${fillColorLabel(color)}, ${range}`;
}

/**
 * A compact color key for keyboard navigation. Call out continuous bands once
 * and use headers when possible. A completely filled grid is a set of rows.
 */
export function tableColorKey(table: TableElement, shades?: TableCellMap<TableHeatLevel>): string {
  if (!table.fills && !table.heat) return '';
  const order = tableRowIds(table);
  const rows = table.head ? order.slice(1) : order;
  const cols = tableColumnIds(table);
  if (!rows.length || !cols.length) return '';
  const levels = shades ?? tableHeatLevels(table);
  const same = (line: (FillColor | undefined)[]) => line.every(color => color === line[0]) ? line[0] : undefined;
  const fill = (row: string, col: string) => table.fills?.[row]?.[col];
  const columnFills = cols.map(col => same(rows.map(row => fill(row, col))));
  const rowFills = rows.map(row => same(cols.map(col => fill(row, col))));
  const groups = new Map<string, string[]>();
  let count = 0;
  const max = 8;
  function describe(kind: 'Heat map' | 'Fill', color: FillColor, place: string): void {
    if (++count > max) return;
    const label = kind === 'Fill' ? uiFormat`Fill ${fillColorLabel(color)}` : uiFormat`Heat map ${fillColorLabel(color)}`;
    const list = groups.get(label) ?? [];
    list.push(place);
    groups.set(label, list);
  }
  const columnName = (col: string, index: number): string => {
    const header = table.head && order[0] ? plainTextOfMarkup(tableCellValue(table, order[0], col)).trim() : '';
    return header ? `\u201c${header.slice(0, 40)}\u201d` : uiFormat`column ${index + 1}`;
  };
  const rowName = (index: number) => uiFormat`row ${index + (table.head ? 2 : 1)}`;
  cols.forEach((col, i) => {
    const color = table.heat?.cols?.[col];
    if (color && rows.some(row => !fill(row, col) && levels[row]?.[col])) describe('Heat map', color, columnName(col, i));
  });
  rows.forEach((row, i) => {
    const color = table.heat?.rows?.[row];
    if (color && cols.some(col => !fill(row, col) && levels[row]?.[col])) describe('Heat map', color, rowName(i));
  });
  columnFills.forEach((color, i) => {
    if (color && rowFills.some(row => row !== color)) describe('Fill', color, columnName(cols[i]!, i));
  });
  rows.forEach((row, i) => {
    const band = rowFills[i];
    if (band) describe('Fill', band, rowName(i));
    else cols.forEach((col, j) => {
      const color = fill(row, col);
      if (color && color !== columnFills[j]) describe('Fill', color, `${rowName(i)} ${columnName(col, j)}`);
    });
  });
  const text = Array.from(groups, ([name, places]) => `${name}: ${places.join(', ')}.`);
  const extra = count - max;
  if (extra > 0) text.push(extra === 1 ? uiText('1 more colored place.') : uiFormat`${extra} more colored places.`);
  return text.join(' ');
}
