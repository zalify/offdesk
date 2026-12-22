import { composite, contrastRatio, luminance, toRgba } from './css/color.ts';
import { hasHeaderRow, patchStyle, type StylePatch } from './edit.ts';
import type { Marks, Run, StyleMap, TableCell, TableNode } from './model.ts';
import { stepMergedTableCell } from './table-spans.ts';
import { normalizeRuns } from './text.ts';

export type TableScope =
  | { axis: 'row' | 'col'; lines: readonly number[] }
  | { cell: readonly [number, number] }
  | null;

export type TableMark = 'b' | 'i' | 'u';

export function includesCell(scope: TableScope, row: number, column: number): boolean {
  if (!scope) return true;
  if ('cell' in scope) return scope.cell[0] === row && scope.cell[1] === column;
  return scope.lines.includes(scope.axis === 'row' ? row : column);
}

/** Compute shared padding and column alignments once, without filling the source with repeated attributes. */
export function tableCellStyles(table: TableNode) {
  if (table.ownCells) {
    return (row: number, column: number): StyleMap => {
      const line = table.rows[row]!;
      const cell = line.cells[column]!;
      const style = { ...cell.style };
      if (cell.tag === 'th' && line.style['font-weight']) style['font-weight'] ??= line.style['font-weight'];
      return style;
    };
  }
  const align: (string | undefined)[] = [];
  let padding: string | undefined;
  for (const row of table.rows) {
    row.cells.forEach(({ style }, column) => {
      align[column] ??= style['text-align'];
      padding ??= style.padding;
    });
  }
  return (row: number, column: number): StyleMap => {
    const line = table.rows[row]!;
    const cell = line.cells[column]!;
    const style = { ...cell.style };
    if (align[column]) style['text-align'] ??= align[column];
    if (padding) style.padding ??= padding;
    // The built-in header weight on a th otherwise hides an explicit row weight.
    if (cell.tag === 'th' && line.style['font-weight']) style['font-weight'] ??= line.style['font-weight'];
    return style;
  };
}

export function cellStyle(table: TableNode, row: number, column: number, resolve = tableCellStyles(table)) {
  const line = table.rows[row]!;
  const cell = line.cells[column]!;
  return { ...table.style, ...(cell.tag === 'th' ? { 'font-weight': '600' } : {}), ...line.style, ...resolve(row, column) };
}

export function tableMarkActive(table: TableNode, scope: TableScope, mark: TableMark): boolean {
  let any = false;
  const resolve = tableCellStyles(table);
  for (const [r, row] of table.rows.entries()) {
    for (const [c, cell] of row.cells.entries()) {
      if (!includesCell(scope, r, c)) continue;
      const style = cellStyle(table, r, c, resolve);
      const bold = Number(style['font-weight'] ?? 400) >= 600;
      const italic = style['font-style'] === 'italic';
      const words = cell.runs.filter(run => run.text.trim());
      if (!words.length) {
        if (mark === 'u' || !(mark === 'b' ? bold : italic)) continue;
        any = true;
      }
      for (const run of words) {
        any = true;
        if (run.marks?.[mark]) continue;
        if (mark === 'b' && bold && !run.marks?.regular) continue;
        if (mark === 'i' && italic) continue;
        return false;
      }
    }
  }
  return any;
}

function recolor(cell: TableCell, patch: StylePatch, underline?: boolean): Run[] {
  const changes = (run: Run) => {
    const marks: Marks = { ...run.marks };
    if ('font-style' in patch) delete marks.i;
    if ('font-weight' in patch) {
      delete marks.b;
      delete marks.regular;
    }
    if ('color' in patch) delete marks.color;
    if (underline === true) marks.u = true;
    if (underline === false) delete marks.u;
    return { text: run.text, marks };
  };
  return normalizeRuns(cell.runs.map(changes));
}

export function formatTableCells(table: TableNode, scope: TableScope, patch: StylePatch, underline?: boolean): TableNode {
  const rows = table.rows.map((row, r) => {
    let changed = false;
    const cells = row.cells.map((cell, c) => {
      if (!includesCell(scope, r, c)) return cell;
      changed = true;
      const style = patchStyle(cell.style, patch);
      return { ...cell, style, runs: recolor(cell, patch, underline) };
    });
    return changed ? { ...row, cells } : row;
  });
  return { ...table, rows };
}

export function toggleTableMark(table: TableNode, scope: TableScope, key: TableMark): TableNode {
  const on = !tableMarkActive(table, scope, key);
  if (key === 'u') return formatTableCells(table, scope, {}, on);
  return formatTableCells(table, scope, key === 'b' ? { 'font-weight': on ? '700' : '400' } : { 'font-style': on ? 'italic' : 'normal' });
}

/** Alignment belongs to the column unless the table uses per-cell styling (`data-cells`). */
export function alignTableColumns(table: TableNode, scope: TableScope, value?: string): TableNode {
  if (table.ownCells && scope && 'cell' in scope) {
    return formatTableCells(table, scope, { 'text-align': value });
  }
  const columns = scope && 'cell' in scope ? { axis: 'col' as const, lines: [scope.cell[1]] } : scope?.axis === 'col' ? scope : null;
  return formatTableCells(table, columns, { 'text-align': value });
}

function readableInk(ink: string | undefined, fill: string | undefined, page: string): string | undefined {
  const back = toRgba(fill ?? '');
  if (!back) return ink;
  const flat = composite(back, toRgba(page) ?? toRgba('#fff')!);
  if (contrastRatio(toRgba(ink ?? '') ?? toRgba('#111')!, flat) >= 4.5) return ink;
  return luminance(flat) < 0.18 ? '#ffffff' : '#000000';
}

/** Applying a column color keeps the header's separate band. */
export function fillTableCells(table: TableNode, scope: TableScope, color?: string, canvas = '#ffffff'): TableNode {
  const header = hasHeaderRow(table);
  const wholeRow = !scope || ('axis' in scope && scope.axis === 'row');
  const rows = table.rows.map((row, r) => {
    if (scope && 'axis' in scope && scope.axis === 'col' && r === 0 && header) return row;
    if (wholeRow && !includesCell(scope, r, 0)) return row;
    const style = wholeRow ? patchStyle(row.style, { background: color }) : row.style;
    const cells = row.cells.map((cell, c) => {
      if (!includesCell(scope, r, c)) return cell;
      const background = wholeRow ? undefined : color;
      const ink = cell.style.color ?? table.style.color;
      const ground = background ?? style.background ?? table.style.background;
      const readable = readableInk(ink, ground, canvas);
      const next = patchStyle(cell.style, { background });
      if (ink !== readable) next.color = readable;
      const runs = cell.runs.map(run => {
        if (!run.marks?.color) return run;
        const adjusted = readableInk(run.marks.color, ground, canvas);
        return adjusted === run.marks.color ? run : { ...run, marks: { ...run.marks, color: adjusted } };
      });
      return { ...cell, style: next, runs: normalizeRuns(runs) };
    });
    return { style, cells };
  });
  return { ...table, rows };
}

export function stepTableCell(
  table: TableNode,
  [row, col]: readonly [number, number],
  key: 'Enter' | 'Tab' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
  back: boolean,
): readonly [number, number] | null {
  const hasMerges = table.rows.some((r) => r.cells.some((c) => (c.colspan ?? 1) > 1 || (c.rowspan ?? 1) > 1 || c.covered));
  if (hasMerges || key.startsWith('Arrow')) {
    const dir =
      key === 'Tab'
        ? back
          ? 'prev'
          : 'next'
        : key === 'Enter'
          ? back
            ? 'up'
            : 'down'
          : key === 'ArrowUp'
            ? 'up'
            : key === 'ArrowDown'
              ? 'down'
              : key === 'ArrowLeft'
                ? 'left'
                : 'right';
    const next = stepMergedTableCell(table, { row, col }, dir);
    return next ? [next.row, next.col] : null;
  }
  const width = table.rows[0]?.cells.length ?? 0;
  const next = row * width + col + (back ? -1 : 1) * (key === 'Enter' ? width : 1);
  if (!width || next < 0 || next >= table.rows.length * width) return null;
  return [Math.floor(next / width), next % width];
}
