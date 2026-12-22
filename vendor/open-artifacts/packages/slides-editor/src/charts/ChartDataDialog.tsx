/**
 * Modal data-table editor for a native `<x-chart>` element.
 *
 * Supports cell-by-cell editing, adding/removing rows and series columns,
 * transposing rows and columns, and pasting TSV/CSV blocks from spreadsheets.
 */

import { useEffect, useState, type ClipboardEvent, type ReactNode } from 'react';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react';
import {
  applyCellsToChart,
  chartToCells,
  transposeChart,
  type ChartSpec,
} from '@openartifactsai/slides-core';
import { Button, Dialog, IconButton, toast } from '@openartifactsai/ui';
import { announce } from '@openartifactsai/editor-kit';
import { uiFormat, uiText } from '../i18n/locale.ts';

interface ChartDataDialogProps {
  open: boolean;
  chart: ChartSpec;
  onChange: (next: ChartSpec) => void;
  onClose: () => void;
}

const MAX_GRID_CELLS = 2400;

export function ChartDataDialog({ open, chart, onChange, onClose }: ChartDataDialogProps): ReactNode {
  const [grid, setGrid] = useState<string[][]>(() => chartToCells(chart));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setGrid(chartToCells(chart));
      setError(null);
    }
  }, [open, chart]);

  const cols = grid[0]?.length ?? 2;
  const rows = grid.length;

  const commitGrid = (nextGrid: string[][]): boolean => {
    const totalCells = nextGrid.length * (nextGrid[0]?.length ?? 0);
    if (totalCells > MAX_GRID_CELLS) {
      setError(uiText('Too much data. Use fewer rows or columns.'));
      return false;
    }
    const updated = applyCellsToChart(chart, nextGrid);
    if (!updated) {
      setError(uiText('Too much data. Use fewer rows or columns.'));
      return false;
    }
    setError(null);
    setGrid(nextGrid);
    onChange(updated);
    return true;
  };

  const setCell = (r: number, c: number, value: string): void => {
    const next = grid.map((row, ri) => (ri === r ? row.map((cell, ci) => (ci === c ? value : cell)) : row));
    commitGrid(next);
  };

  const addRow = (): void => {
    const label = uiFormat`Row ${rows}`;
    const next = [...grid, [label, ...Array.from({ length: cols - 1 }, () => '0')]];
    commitGrid(next);
  };

  const addColumn = (): void => {
    const label = uiFormat`Column ${cols}`;
    const next = grid.map((row, ri) => [...row, ri === 0 ? label : '0']);
    commitGrid(next);
  };

  const removeRow = (r: number): void => {
    if (rows <= 2) return;
    const name = grid[r]?.[0] || uiFormat`Row ${r}`;
    const next = grid.filter((_, ri) => ri !== r);
    if (commitGrid(next)) announce(uiFormat`${name} removed`);
  };

  const removeColumn = (c: number): void => {
    if (cols <= 2) return;
    const name = grid[0]?.[c] || uiFormat`Column ${c}`;
    const next = grid.map((row) => row.filter((_, ci) => ci !== c));
    if (commitGrid(next)) announce(uiFormat`${name} removed`);
  };

  const transpose = (): void => {
    const flipped = transposeChart(chart);
    if (!flipped) {
      toast.add({ title: uiText('Too much data. Use fewer rows or columns.') });
      return;
    }
    setError(null);
    setGrid(chartToCells(flipped));
    onChange(flipped);
  };

  const handlePaste = (r: number, c: number, event: ClipboardEvent<HTMLInputElement>): void => {
    const raw = event.clipboardData.getData('text/plain');
    if (!raw || (!raw.includes('\t') && !raw.includes('\n'))) return;
    event.preventDefault();
    const lines = raw.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
    const matrix = lines.map((line) => line.split('\t'));
    const neededRows = Math.max(rows, r + matrix.length);
    const neededCols = Math.max(cols, c + Math.max(...matrix.map((m) => m.length)));
    if (neededRows * neededCols > MAX_GRID_CELLS) {
      setError(uiText('Too much data. Use fewer rows or columns.'));
      return;
    }
    const next = Array.from({ length: neededRows }, (_, ri) =>
      Array.from({ length: neededCols }, (_, ci) => grid[ri]?.[ci] ?? ''),
    );
    for (let dr = 0; dr < matrix.length; dr++) {
      for (let dc = 0; dc < matrix[dr]!.length; dc++) {
        next[r + dr]![c + dc] = matrix[dr]![dc]!.trim();
      }
    }
    commitGrid(next);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={uiText('Chart data')}
      description={uiText('Type or paste data')}
      className="w-[min(46rem,calc(100vw-2rem))]"
      footer={
        <>
          <Button variant="ghost" size="sm" icon={<ArrowLeftRight className="size-3.5" />} onClick={transpose}>
            {uiText('Switch rows and columns')}
          </Button>
          <div className="flex-1" />
          <Button variant="primary" size="sm" onClick={onClose}>
            {uiText('Done')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {error ? (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        ) : null}
        <div className="max-h-[55vh] overflow-auto rounded-md border border-line bg-surface">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-line bg-surface-2">
                {grid[0]?.map((cell, c) => {
                  const colName = cell || (c === 0 ? uiText('Label') : uiFormat`Column ${c}`);
                  return (
                    <th key={c} className="min-w-[108px] border-r border-line p-1 font-medium last:border-r-0">
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={cell}
                          aria-label={c === 0 ? uiText('Label') : uiFormat`Name of ${uiFormat`Column ${c}`}`}
                          placeholder={c === 0 ? '' : uiFormat`Column ${c}`}
                          onChange={(e) => setCell(0, c, e.target.value)}
                          onPaste={(e) => handlePaste(0, c, e)}
                          className="h-6 w-full min-w-0 rounded bg-transparent px-1.5 text-xs font-medium text-fg outline-none focus:bg-surface focus:ring-1 focus:ring-accent"
                        />
                        {c > 0 && cols > 2 ? (
                          <IconButton
                            size="sm"
                            label={uiFormat`Remove ${colName}`}
                            icon={<Trash2 className="size-3" />}
                            onClick={() => removeColumn(c)}
                          />
                        ) : null}
                      </div>
                    </th>
                  );
                })}
                <th className="w-9 p-1">
                  <IconButton size="sm" label={uiText('Add')} icon={<Plus className="size-3.5" />} onClick={addColumn} />
                </th>
              </tr>
            </thead>
            <tbody>
              {grid.slice(1).map((row, idx) => {
                const r = idx + 1;
                const rowName = row[0] || uiFormat`Row ${r}`;
                return (
                  <tr key={r} className="border-b border-line last:border-b-0">
                    {row.map((cell, c) => {
                      const colName = grid[0]?.[c] || uiFormat`Column ${c}`;
                      return (
                        <td key={c} className="border-r border-line p-1 last:border-r-0">
                          <input
                            type="text"
                            value={cell}
                            aria-label={c === 0 ? uiFormat`Name of ${uiFormat`Row ${r}`}` : uiFormat`${rowName}, ${colName}`}
                            onChange={(e) => setCell(r, c, e.target.value)}
                            onPaste={(e) => handlePaste(r, c, e)}
                            className="h-6 w-full min-w-0 rounded bg-transparent px-1.5 text-xs text-fg tabular-nums outline-none focus:bg-surface-2 focus:ring-1 focus:ring-accent"
                          />
                        </td>
                      );
                    })}
                    <td className="w-9 p-1 text-center">
                      {rows > 2 ? (
                        <IconButton
                          size="sm"
                          label={uiFormat`Remove ${rowName}`}
                          icon={<Trash2 className="size-3" />}
                          onClick={() => removeRow(r)}
                        />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={addRow}>
            {uiText('Add')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
