/** Inline spreadsheet-style editor for a chart's embedded data sources. */
import { announce } from '@openartifactsai/editor-kit';
import { Button, Dialog, isComposingKey } from '@openartifactsai/ui';
import { Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { CallDenied, docClient } from '../app/doc-client.ts';
import {
  DATA_EDIT_WORDS,
  type DataRow,
  formatCellValue,
  publicationData,
  validateDataGrid,
} from './data-edit.ts';
import { type Publication } from './model.ts';

interface DraftRow {
  cells: Record<string, string>;
  original?: DataRow;
}

function draftRow(columns: string[], original?: DataRow): DraftRow {
  return { original, cells: Object.fromEntries(columns.map(col => [col, formatCellValue(original?.[col] ?? null)])) };
}

export function EditDataDialog({
  item,
  title,
  writable,
  refresh,
  close,
}: {
  item: Publication;
  title: string;
  writable: boolean;
  refresh: () => void;
  close: () => void;
}): ReactNode {
  const sources = useMemo(() => publicationData(item), [item]);
  const [sourceIndex, setSourceIndex] = useState(0);
  const active = sources[sourceIndex] ?? sources[0];
  const [drafts, setDrafts] = useState(() => sources.map(source => source.rows.map(row => draftRow(source.columns, row))));
  const grid = drafts[sourceIndex] ?? [];
  const setGrid = (update: (rows: DraftRow[]) => DraftRow[]) =>
    setDrafts(all => all.map((rows, index) => index === sourceIndex ? update(rows) : rows));
  const [cellError, setCellError] = useState<{ row: number; column: string; message: string } | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!active) return null;

  const switchSource = (nextIndex: number) => {
    const next = sources[nextIndex];
    if (!next) return;
    setSourceIndex(nextIndex);
    setCellError(null);
    setSubmitError('');
  };

  const updateCell = (rowIndex: number, col: string, value: string) => {
    setGrid(prev => prev.map((row, i) => (i === rowIndex ? { ...row, cells: { ...row.cells, [col]: value } } : row)));
    if (cellError?.row === rowIndex && cellError.column === col) setCellError(null);
    setSubmitError('');
  };

  const addRow = () => {
    const blank = draftRow(active.columns);
    setGrid(prev => [...prev, blank]);
    announce('Row added');
  };

  const deleteRow = (rowIndex: number) => {
    if (grid.length <= 1) return;
    setGrid(prev => prev.filter((_, i) => i !== rowIndex));
    setCellError(null);
    announce('Row deleted');
  };

  const save = async () => {
    if (!writable || busy) return;
    const changes: { source: string; rows: DataRow[] }[] = [];
    for (const [index, source] of sources.entries()) {
      const rows = drafts[index]!;
      const validated = validateDataGrid(source.columns, source.kinds, rows.map(row => row.cells), rows.map(row => row.original));
      if (!validated.ok) {
        setSourceIndex(index);
        setCellError({ row: validated.row, column: validated.column, message: validated.error });
        return;
      }
      if (JSON.stringify(source.rows) !== JSON.stringify(validated.rows)) changes.push({ source: source.name, rows: validated.rows });
    }
    if (!changes.length) return close();
    setBusy(true);
    setSubmitError('');
    try {
      await docClient().call({
        member: {
          verb: 'update',
          ref: { object: 'node', id: item.id },
          engine: 'widget',
          payload: {
            kind: 'data',
            changes,
            basePub: item.pub,
          },
        },
      });
      refresh();
      announce(DATA_EDIT_WORDS.saved);
      close();
    } catch (reason) {
      const code = reason instanceof CallDenied ? reason.reason : '';
      if (code === 'widget-stale') setSubmitError(DATA_EDIT_WORDS.stale);
      else if (code === 'widget-draft-busy') setSubmitError(DATA_EDIT_WORDS.busy);
      else setSubmitError(reason instanceof Error ? reason.message : 'Couldn\u2019t save the chart data.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={`Edit data for ${title}`}
      description={DATA_EDIT_WORDS.hint}
      onOpenChange={open => { if (!open) close(); }}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!writable || busy} onClick={() => void save()}>
            {busy ? 'Saving\u2026' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="edit-chart-data-dialog">
        {sources.length > 1 ? (
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Data sources">
            {sources.map((src, idx) => (
              <button
                key={src.name}
                type="button"
                role="tab"
                aria-selected={idx === sourceIndex}
                className={`rounded-control px-2.5 py-1 text-xs font-medium ${idx === sourceIndex ? 'bg-surface-3 text-fg' : 'text-muted hover:text-fg'}`}
                onClick={() => switchSource(idx)}
              >
                {src.name}
              </button>
            ))}
          </div>
        ) : null}

        <div className="max-h-80 overflow-auto rounded-control border border-line">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 bg-surface-2">
              <tr>
                <th className="w-8 border-b border-r border-line px-1.5 py-1 text-center font-medium text-muted">#</th>
                {active.columns.map(col => (
                  <th key={col} className="border-b border-r border-line px-2 py-1 text-left font-medium text-fg">
                    {col}
                  </th>
                ))}
                <th className="w-8 border-b border-line px-1 py-1" aria-label="Row actions" />
              </tr>
            </thead>
            <tbody>
              {grid.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-line last:border-b-0">
                  <td className="border-r border-line px-1.5 py-1 text-center tabular-nums text-muted">{rowIndex + 1}</td>
                  {active.columns.map(col => {
                    const hasError = cellError?.row === rowIndex && cellError.column === col;
                    return (
                      <td key={col} className={`border-r border-line p-0 ${hasError ? 'bg-danger/10' : ''}`}>
                        <input
                          type="text"
                          aria-label={`${col}, row ${rowIndex + 1}`}
                          aria-invalid={hasError || undefined}
                          disabled={busy}
                          value={row.cells[col] ?? ''}
                          className={`block w-full bg-transparent px-2 py-1 text-xs text-fg outline-none focus:bg-surface-2 ${active.kinds[col] === 'number' ? 'text-right tabular-nums' : ''} ${hasError ? 'ring-1 ring-inset ring-danger' : ''}`}
                          onChange={event => updateCell(rowIndex, col, event.target.value)}
                          onKeyDown={event => {
                            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !isComposingKey(event.nativeEvent)) {
                              event.preventDefault();
                              void save();
                            }
                          }}
                        />
                      </td>
                    );
                  })}
                  <td className="px-1 py-0.5 text-center">
                    <button
                      type="button"
                      aria-label={`Delete row ${rowIndex + 1}`}
                      disabled={busy || grid.length <= 1}
                      className="rounded p-1 text-muted hover:text-danger disabled:opacity-30"
                      onClick={() => deleteRow(rowIndex)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button size="sm" disabled={busy || grid.length >= 5000} onClick={addRow}>
            <Plus className="mr-1 size-3.5" />
            Add row
          </Button>
          <span className="text-xs text-muted">{grid.length} {grid.length === 1 ? 'row' : 'rows'}</span>
        </div>

        {cellError ? (
          <p className="text-xs text-danger" role="alert">
            Row {cellError.row + 1}, {cellError.column}: {cellError.message}
          </p>
        ) : null}
        {submitError ? (
          <p className="text-xs text-danger" role="alert">{submitError}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
