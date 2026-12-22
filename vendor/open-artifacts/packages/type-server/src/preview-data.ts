import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  DATASETS_COLLECTION, STORED_BLOB_PATH_PATTERN, detectCsvSeparator, getDocumentId, getSavedRowsShape,
  isPlainObject, isSavedRowsPath, isSnapshotOptedOut, isValidDatasetId, normalizeColumnNames, parseDatasetSource,
  parseDelimitedRows, parseFileJson, parseSafeDecimal, sanitizeSingleLine, type DataFileFormat,
} from '@openartifactsai/data-core';
import type { DbHost } from './db-host.ts';
import type { ArtifactStore } from './store.ts';

const MAX_DATASETS = 6;
const MAX_METRICS = 6;
const MAX_ROWS = 50;
const MAX_COLUMNS = 64;
const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_DECLARATIONS = 24;
const MAX_DECLARATION_BYTES = 32 * 1024;

interface PreviewDataset {
  name: string;
  labels: string[];
  series: { name: string; values: (number | null)[] }[];
  /** Recorded rows before limiting the preview to the first 50. */
  total: number;
}

type RecordRow = Record<string, unknown>;

function metricValue(cell: unknown): number | null {
  const value = typeof cell === 'string' ? parseSafeDecimal(cell) : cell;
  return typeof value === 'number' && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : null;
}

function chart(name: string, rows: RecordRow[], total: number, declared: unknown[] = []): PreviewDataset | null {
  const found = new Set(rows.flatMap(Object.keys));
  const ordered = declared.filter((key): key is string => typeof key === 'string' && found.has(key));
  const columns = [...new Set([...ordered, ...found])].slice(0, MAX_COLUMNS);
  const series: PreviewDataset['series'] = [];
  let labels: string[] | undefined;
  for (const key of columns) {
    const cells = rows.map((row) => {
      const cell = Object.hasOwn(row, key) ? row[key] : null;
      return isPlainObject(cell) ? cell.value : cell;
    });
    const values = cells.map(metricValue);
    if (!/^id$/i.test(key) && values.some((value) => value !== null)) {
      if (series.length < MAX_METRICS) series.push({ name: sanitizeSingleLine(key, 64) || String(series.length + 1), values });
    } else if (!labels && cells.some((cell) => typeof cell === 'string' || typeof cell === 'number')) {
      labels = cells.map((cell, index) => sanitizeSingleLine(typeof cell === 'number' ? String(cell) : cell, 64) || String(index + 1));
    }
    if (labels && series.length === MAX_METRICS) break;
  }
  return series.length ? { name, labels: labels ?? rows.map((_, index) => String(index + 1)), series, total } : null;
}

/** Bound rows and columns before expanding sparse or wide files into a table. */
function fileChart(name: string, text: string, format: DataFileFormat): PreviewDataset | null {
  if (format === 'text') return null;
  if (format === 'json') {
    const payload = parseFileJson(text);
    const raw = isPlainObject(payload) ? [payload.rows, payload.data, payload.results].find(Array.isArray) : payload;
    if (!Array.isArray(raw)) return null;
    const rows = raw.filter(isPlainObject);
    const columns = isPlainObject(payload) && Array.isArray(payload.columns) ? payload.columns : [];
    return chart(name, rows.slice(0, MAX_ROWS), rows.length, columns);
  }
  const lines = parseDelimitedRows(text, format === 'tsv' ? '\t' : detectCsvSeparator(text))
    .filter((cells) => cells.length !== 1 || cells[0].trim() !== '');
  const header = lines.shift();
  if (!header) return null;
  const columns = normalizeColumnNames(header.slice(0, MAX_COLUMNS));
  const rows = lines.slice(0, MAX_ROWS).map((cells) =>
    Object.fromEntries(columns.map((column, index) => [column, cells[index]?.trim() || null])));
  return chart(name, rows, lines.length, columns);
}

/** A shared path must never resolve through a link to a viewer's own folder. */
function localPath(store: ArtifactStore, path: string): string {
  const actual = store.resolve(path);
  if (actual !== join(store.resolve('.'), path)) throw new Error('Linked data is not previewed.');
  return actual;
}

async function documentIds(store: ArtifactStore, collection: string): Promise<string[]> {
  const entries = await readdir(localPath(store, `db/${collection}`), { withFileTypes: true });
  return entries.filter((item) => item.isFile() && !item.name.startsWith('.') && item.name.endsWith('.json'))
    .map((item) => item.name.slice(0, -5)).sort();
}

async function savedChart(host: DbHost, store: ArtifactStore, name: string, path: string): Promise<PreviewDataset | null> {
  if (!isSavedRowsPath(path) || /^data\/(users|live)(\/|$)/i.test(path)) return null;
  const paths = getSavedRowsShape(path) === 'document'
    ? [path]
    : (await documentIds(store, path)).map((id) => `${path}/${id}`).filter(isSavedRowsPath);
  const rows: RecordRow[] = [];
  let bytes = 0;
  for (const key of paths.slice(0, MAX_ROWS)) {
    const file = await lstat(localPath(store, `db/${key}.json`));
    bytes += file.size;
    if (!file.isFile() || bytes > MAX_SOURCE_BYTES) return null;
    const data = host.get(key);
    if (data) rows.push({ ...data, id: getDocumentId(key) });
  }
  return chart(name, rows, paths.length);
}

/** Only published dataset declarations, backed by local files or shared saved rows. Never run dashboard code or calls. */
export async function previewData(host: DbHost, store: ArtifactStore): Promise<PreviewDataset[]> {
  const datasets: PreviewDataset[] = [];
  const seen = new Set<string>();
  const ids = await documentIds(store, DATASETS_COLLECTION).catch(() => []);
  for (const id of ids.filter(isValidDatasetId).slice(0, MAX_DECLARATIONS)) {
    if (datasets.length === MAX_DATASETS) break;
    try {
      const path = `${DATASETS_COLLECTION}/${id}`;
      const file = await lstat(localPath(store, `db/${path}.json`));
      if (!file.isFile() || file.size > MAX_DECLARATION_BYTES) continue;
      const doc = host.get(path);
      if (!doc || isSnapshotOptedOut(doc) || !isPlainObject(doc.source)) continue;
      const source = parseDatasetSource(doc.source);
      const name = sanitizeSingleLine(doc.title, 80) || id;
      let result: PreviewDataset | null;
      let key: string;
      if (source?.kind === 'file' && STORED_BLOB_PATH_PATTERN.test(source.url) && source.format !== 'text') {
        key = getDocumentId(source.url);
        if (seen.has(key)) continue;
        const blob = await store.findBlob(key);
        if (!blob || blob.size > MAX_SOURCE_BYTES || dirname(blob.file) !== localPath(store, '_blobs')) continue;
        result = fileChart(name, await readFile(blob.file, 'utf8'), source.format);
      } else if (source?.kind === 'store') {
        key = source.path;
        if (seen.has(key)) continue;
        result = await savedChart(host, store, name, source.path);
      } else continue;
      if (result) {
        seen.add(key);
        datasets.push(result);
      }
    } catch {
      // A missing or partially written dataset need not hide the other charts.
    }
  }
  return datasets;
}
