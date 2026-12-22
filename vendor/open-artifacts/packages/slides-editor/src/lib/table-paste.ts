import { parseTsv } from '@openartifactsai/editor-kit';
import {
  LIMITS, chartToCells, compileSlide, nodeText, plainRuns, serializeNode, type SlideNode, type TableCell, type TableNode,
} from '@openartifactsai/slides-core';

type ClipboardTable = TableNode | 'over' | undefined;

function checked(rows: TableNode['rows']): ClipboardTable {
  const columns = rows[0]?.cells.length ?? 0;
  if (!columns || rows.length * columns <= 1) return;
  if (rows.length > LIMITS.tableRows || columns > LIMITS.tableColumns || rows.length * columns > LIMITS.slideCells) return 'over';
  return { kind: 'table', rows, style: { 'font-size': '32px' } };
}

function readTable(html: string): ClipboardTable {
  const start = html.search(/<table(?:\s|>)/i);
  const end = html.toLowerCase().lastIndexOf('</table>');
  if (start < 0 || end <= start) return;
  const before = html.slice(0, start).replace(/<(?:head|style)\b[^>]*>[\s\S]*?<\/(?:head|style)>/gi, '');
  const outside = (before + html.slice(end + 8)).replace(/<[^>]*>/g, '').trim();
  if (outside) return;
  const source = html.slice(start, end + 8);
  const result = compileSlide(`<section id="clip">${source}</section>`, { id: 'clip', lints: false, clipboardTable: true });
  const table = result.slide.children[0];
  if (result.slide.children.length !== 1 || table?.kind !== 'table') return;
  const parsed = checked(table.rows);
  if (parsed === 'over' || !parsed) return parsed;
  if (result.diagnostics.some(d => d.level === 'error')) return;
  return parsed;
}

function pipeRows(text: string): string[][] | undefined {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 3 || !lines[1]?.includes('|')) return;
  const cells = lines.map(line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(s => s.trim().replaceAll('\\|', '|')));
  if (!cells[1]?.every(s => /^:?-+:?$/.test(s))) return;
  cells.splice(1, 1);
  return cells;
}

export function pastedTable(text: string, html: string): ClipboardTable {
  if (html.length > 2_000_000 || text.length > 1_000_000) return;
  const rich = html ? readTable(html) : undefined;
  if (rich === 'over') return rich;
  const grid = text.includes('\t') && (!html || rich) ? parseTsv(text, () => true) : pipeRows(text);
  const width = grid?.[0]?.length ?? 0;
  if (!grid || grid.length < 2 || width < 2 || grid.some(row => row.length !== width)) return rich;
  if (!rich && width === 2 && grid.every(row => /^(?:[*\u2022-]|\d+[.)])$/.test(row[0]!.trim()))) return;
  if (grid.length > LIMITS.tableRows || width > LIMITS.tableColumns || width * grid.length > LIMITS.slideCells) return 'over';
  const matching = rich && rich.rows.length === grid.length && rich.rows[0]?.cells.length === width;
  return checked(grid.map((row, r) => ({
    style: matching ? rich.rows[r]!.style : {},
    cells: row.map((value, c): TableCell => {
      const original = matching ? rich.rows[r]!.cells[c] : undefined;
      const runs = original?.runs.map(run => run.text).join('') === value ? original.runs : plainRuns(value.slice(0, LIMITS.textChars));
      return { tag: original?.tag ?? (r === 0 ? 'th' : 'td'), runs, style: original?.style ?? {} };
    }),
  })));
}

function cellText(cell: TableCell): string {
  let value = cell.runs.map(run => run.text).join('');
  if (/^\s*[=+@-]/.test(value) && !/^[+-]?\d+(?:\.\d+)?$/.test(value)) value = "'" + value;
  return /[\t\r\n"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function copyText(node: SlideNode): string {
  if (node.kind === 'chart') {
    return chartToCells(node.chart)
      .map((row) => row.join('\t'))
      .join('\n');
  }
  if (node.kind !== 'table') return nodeText(node);
  return node.rows.map(row => row.cells.map(cellText).join('\t')).join('\n');
}

export function tableMarkup(node: TableNode, rtl: boolean): string {
  const markup = serializeNode({ kind: 'table', rows: node.rows, style: { color: node.style.color, 'font-size': node.style['font-size'] } });
  return rtl ? markup.replace('<table', '<table dir="rtl"') : markup;
}
