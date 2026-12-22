/**
 * The JSON export of the whole dashboard: a manifest of what the page shows (its title, when it was exported, the
 * filters its queries use with their values, and each source's provenance and as-of time) with the static HTML copy.
 */

import {
  getUnquotedQueryParameters,
  parseStoredQueryArgs,
  type Dataset,
  type DatasetRun,
  type ParameterValue,
  type Parameters,
  type QuerySource,
} from '@openartifactsai/data-core';
import { collectCalculationInputs, humanizeIdentifier } from '../data/calculations.ts';
import { getDatasetUpdatedAt } from '../data/status.ts';

export type ExportProvenance =
  | { kind: 'query'; connector: string; tool: string; arguments: Record<string, unknown>; inputs: string[] }
  | { kind: 'file'; file: string }
  | { kind: 'store'; path: string }
  | { kind: 'calc' | 'unsupported' };

export type ExportManifestSource = ExportProvenance & {
  id: string;
  title: string;
  description: string;
  as_of: string | null;
};

export interface ExportManifestInput {
  name: string;
  label: string;
  value: ParameterValue | null;
}

export interface DashboardExportManifest {
  version: 1;
  title: string;
  exported_at: string;
  inputs: ExportManifestInput[];
  sources: ExportManifestSource[];
}

/** A file an export makes. */
export interface ExportFile {
  filename: string;
  data: Blob;
}

/** What the page's exports read of the dashboard. */
export interface DashboardExportContext {
  title: string;
  /** Every source, the page's calculations after them. */
  listed: readonly Dataset[];
  /** The sources the page uses. */
  used: readonly Dataset[];
  run(id: string): DatasetRun;
  params: Parameters;
}

const timestampToIso = (at: number | null): string | null => (at === null || !Number.isFinite(at) ? null : new Date(at).toISOString());

function queryProvenance(source: QuerySource): Extract<ExportProvenance, { kind: 'query' }> {
  return {
    kind: 'query',
    connector: source.connector,
    tool: source.tool,
    arguments: parseStoredQueryArgs({ args: source.template ?? source.args }),
    inputs: getUnquotedQueryParameters(source),
  };
}

/** Where a source's rows come from: a connector's tool and its arguments, a file, or neither. */
export function exportDatasetProvenance(dataset: Dataset): ExportProvenance {
  const source = dataset.source;
  if (source.kind === 'query') return queryProvenance(source);
  if (source.kind === 'file') return { kind: 'file', file: source.name };
  if (source.kind === 'store') return { kind: 'store', path: source.path };
  return { kind: source.kind };
}

/** The manifest of the sources given, each with the time its data is from, and the filters their queries use. */
export function buildDashboardExportManifest(
  title: string,
  at: number,
  sources: readonly (readonly [Dataset, number | null])[],
  params: Parameters,
): DashboardExportManifest {
  const listed: ExportManifestSource[] = sources.map(([dataset, updatedAt]) => ({
    id: dataset.id,
    title: dataset.title || dataset.id,
    description: dataset.description,
    ...exportDatasetProvenance(dataset),
    as_of: timestampToIso(updatedAt),
  }));
  const names = [...new Set(listed.flatMap((source) => (source.kind === 'query' ? source.inputs : [])))];
  return {
    version: 1,
    title,
    exported_at: new Date(at).toISOString(),
    inputs: names.map((name) => ({ name, label: humanizeIdentifier(name), value: Object.hasOwn(params, name) ? (params[name] ?? null) : null })),
    sources: listed,
  };
}

/** The marked sources with every source the marked calculations read. */
export function collectExportSourceDependencies(marked: Iterable<string>, listed: readonly Dataset[]): Set<string> {
  const byId = new Map(listed.map((dataset) => [dataset.id, dataset]));
  const ids = new Set(marked);
  for (const id of [...ids]) {
    const source = byId.get(id)?.source;
    if (source?.kind === 'calc') for (const input of collectCalculationInputs(source, (other) => byId.get(other))) ids.add(input);
  }
  return ids;
}

/** Unpaired UTF-16 surrogates as U+FFFD, so the text survives JSON and UTF-8. */
export function replaceLoneSurrogates(text: string): string {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�');
}

/** A `JSON.stringify` replacer that mends lone surrogates in strings and keys. */
export function exportJsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'string') return replaceLoneSurrogates(value);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [replaceLoneSurrogates(key), inner]));
}

/** Characters no file name keeps: format and control characters, line and paragraph separators, invisible marks. */
const FILENAME_INVISIBLE = /[\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\uFFFC\u{13441}\u{13442}\u{1D159}\u0000-\u001F\u007F-\u009F]/gu;
/** Characters a file system reserves, or that read as a path or an escape in one. */
const FILENAME_RESERVED = /[/\\:*?"<>|%]+/g;
/** The longest export file name, in code points and in UTF-8 bytes with its extension. */
const MAX_FILENAME_POINTS = 120;
const MAX_FILENAME_BYTES = 239;
const FILENAME_FALLBACK = 'dashboard';

interface NameRoom {
  points: number;
  bytes: number;
}

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;
const roomAfter = (room: NameRoom, text: string): NameRoom => ({ points: room.points - [...text].length, bytes: room.bytes - utf8Length(text) });
const fits = (room: NameRoom, text: string): boolean => {
  const left = roomAfter(room, text);
  return left.points >= 0 && left.bytes >= 0;
};

/** One part of a file name: line breaks and reserved characters as spaces, invisible ones gone, no dots or spaces at the ends. */
function filenamePart(text: string): string {
  return replaceLoneSurrogates(text)
    .replace(/[\t\n\r]/g, ' ')
    .replace(FILENAME_INVISIBLE, '')
    .replace(FILENAME_RESERVED, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
}

/** `text` cut to the whole characters (graphemes where the browser can tell them) that fit in `room`. */
function fitFilenamePart(text: string, room: NameRoom): string {
  if (fits(room, text)) return text;
  const pieces = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(text), (part) => part.segment) : [...text];
  let kept = '';
  for (const piece of pieces) {
    if (!fits(room, kept + piece)) break;
    kept += piece;
  }
  return kept.replace(/[\s.]+$/, '');
}

/**
 * An export's file name: the cleaned title (or "dashboard"), then " - <detail>" when there is one, within 120 code
 * points and 239 bytes with the extension. The title gives way first, keeping at least half of the room.
 */
export function exportFilename(title: string, extension: string, detail = ''): string {
  const room: NameRoom = { points: MAX_FILENAME_POINTS, bytes: MAX_FILENAME_BYTES - extension.length };
  const name = filenamePart(title) || FILENAME_FALLBACK;
  const head = fitFilenamePart(name, { points: room.points / 2, bytes: room.bytes / 2 });
  const tail = fitFilenamePart(filenamePart(detail), roomAfter(room, `${head} - `));
  const suffix = tail === '' ? '' : ` - ${tail}`;
  return `${fitFilenamePart(name, roomAfter(room, suffix))}${suffix}.${extension}`;
}

/** The JSON text of the export: the manifest of the sources the copy shows, with the copy. */
export function dashboardJsonText(context: DashboardExportContext, marked: Iterable<string>, html: string, at: number): string {
  const included = collectExportSourceDependencies(marked, context.listed);
  const sources = context.used
    .filter((dataset) => included.has(dataset.id))
    .map((dataset) => [dataset, getDatasetUpdatedAt(dataset, context.run(dataset.id))] as const);
  const manifest = buildDashboardExportManifest(context.title, at, sources, context.params);
  return JSON.stringify({ ...manifest, html }, exportJsonReplacer, 2);
}
