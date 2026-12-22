/** Reading, validating and editing inline chart data. */
import { type Publication, record } from './model.ts';

export type CellKind = 'string' | 'number' | 'date' | 'boolean';
export type CellValue = string | number | boolean | null;
export type DataRow = Record<string, CellValue>;

export interface InlineDataSource {
  name: string;
  columns: string[];
  kinds: Record<string, CellKind>;
  rows: DataRow[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

export const DATA_EDIT_WORDS = {
  invalidNumber: 'Enter a number without commas or units, like 1250.5.',
  invalidDate: 'Enter a date like 2026-10-31.',
  invalidBoolean: 'Enter true or false.',
  hint: 'Press Enter to edit.',
  stale: 'The chart just changed, so your edit wasn\u2019t saved. Close and open Edit data again to see the latest values.',
  busy: 'An earlier change to this chart isn\u2019t finished. Try again once it\u2019s done.',
  saved: 'Chart data updated',
} as const;

export function inferColumnKind(values: readonly unknown[]): CellKind {
  const present = values.filter(v => v !== null && v !== undefined && v !== '');
  if (!present.length) return 'string';
  if (present.every(v => typeof v === 'number')) return 'number';
  if (present.every(v => typeof v === 'boolean')) return 'boolean';
  if (present.every(v => typeof v === 'string' && ISO_DATE_RE.test(v.trim()))) return 'date';
  return 'string';
}

/** Extracts editable inline `kind: 'data'` sources from a chart's published visual JSON. */
export function inlineDataSources(visual: unknown): InlineDataSource[] {
  if (!record(visual) || !record(visual.sources)) return [];
  const out: InlineDataSource[] = [];
  for (const [name, entry] of Object.entries(visual.sources)) {
    if (!record(entry) || entry.kind !== 'data' || !Array.isArray(entry.data) || !entry.data.length) continue;
    const rawRows = entry.data.filter(record);
    if (rawRows.length !== entry.data.length || rawRows.some(row => Object.entries(row).some(([key, val]) =>
      ['__proto__', 'constructor', 'prototype'].includes(key) ||
      !(val === null || typeof val === 'string' || typeof val === 'boolean' || Number.isFinite(val))))) continue;
    const columns: string[] = [];
    for (const row of rawRows) {
      for (const key of Object.keys(row)) {
        if (!columns.includes(key)) columns.push(key);
      }
    }
    if (!columns.length) continue;
    const rows: DataRow[] = rawRows.map(row => {
      const normalized: DataRow = {};
      for (const col of columns) {
        if (!Object.hasOwn(row, col)) continue;
        const val = row[col];
        normalized[col] = typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean' ? val : null;
      }
      return normalized;
    });
    const kinds: Record<string, CellKind> = {};
    for (const col of columns) {
      kinds[col] = inferColumnKind(rows.map(r => r[col]));
    }
    out.push({ name, columns, kinds, rows });
  }
  return out;
}

// The rendered chart can contain rows resolved from a linked file. Only its saved inline sources are editable.
export function publicationData(item: Publication): InlineDataSource[] {
  if (!item.code) return [];
  try {
    return inlineDataSources(JSON.parse(item.code));
  } catch {
    return [];
  }
}

export function formatCellValue(value: CellValue): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

export function parseCellInput(raw: string, kind: CellKind): { ok: true; value: CellValue } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (kind === 'number') {
    if (/,/.test(trimmed) || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
      return { ok: false, error: DATA_EDIT_WORDS.invalidNumber };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return { ok: false, error: DATA_EDIT_WORDS.invalidNumber };
    return { ok: true, value: parsed };
  }
  if (kind === 'date') {
    if (!ISO_DATE_RE.test(trimmed)) return { ok: false, error: DATA_EDIT_WORDS.invalidDate };
    const day = trimmed.slice(0, 10);
    const check = new Date(day);
    if (!Number.isFinite(check.getTime()) || check.toISOString().slice(0, 10) !== day) {
      return { ok: false, error: DATA_EDIT_WORDS.invalidDate };
    }
    return { ok: true, value: trimmed };
  }
  if (kind === 'boolean') {
    if (!/^(true|false)$/i.test(trimmed)) return { ok: false, error: DATA_EDIT_WORDS.invalidBoolean };
    return { ok: true, value: trimmed.toLowerCase() === 'true' };
  }
  return { ok: true, value: raw };
}

export function validateDataGrid(
  columns: readonly string[],
  kinds: Record<string, CellKind>,
  draftRows: readonly Record<string, string>[],
  original: readonly (DataRow | undefined)[] = [],
): { ok: true; rows: DataRow[] } | { ok: false; row: number; column: string; error: string } {
  const rows: DataRow[] = [];
  for (let r = 0; r < draftRows.length; r++) {
    const out: DataRow = {};
    for (const col of columns) {
      const raw = draftRows[r]![col] ?? '';
      const saved = original[r];
      if (saved && raw === formatCellValue(saved[col] ?? null)) {
        if (Object.hasOwn(saved, col)) out[col] = saved[col]!;
        continue;
      }
      const parsed = parseCellInput(raw, kinds[col] ?? 'string');
      if (!parsed.ok) return { ok: false, row: r, column: col, error: parsed.error };
      out[col] = parsed.value;
    }
    rows.push(out);
  }
  return { ok: true, rows };
}
