/** Drawings are data. Only a validated publication reaches a reader; a draft belongs to the author. */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type Block, type OpResult, parseCsv, renderVisual, setVisualText, walk } from '@openartifactsai/docs-core';
import { WorkspaceDirectory } from '@openartifactsai/protocol/workspace-files';
import { blobFilenames } from '../store.ts';
import { blobIdOf } from './blobs.ts';
import type { DocStore } from './store.ts';

type Json = Record<string, unknown>;
type Draft = { basePub: number; code: string; errors: string[] };
export interface DocVisual {
  id: string;
  tab: string;
  pub: number;
  code: string;
  visual: Json | null;
  description?: string;
  draft?: Draft;
  /** The inserted block stays identifiable through acceptance and undo. */
  proposal?: { id: string; block: string; digest: string };
}

export class VisualError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new VisualError(code, message);
}

const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const detail = (error: unknown) => error instanceof Error ? error.message : 'Invalid drawing.';
const codeLimit = 512 * 1024;
const digest = (item: DocVisual) => createHash('sha256').update(JSON.stringify([item.code, item.description])).digest('hex');
const current = (item: DocVisual) => item.proposal?.digest === digest(item);

function source(code: string): Json {
  let value: unknown;
  try {
    value = JSON.parse(code);
  } catch {
    fail('widget-invalid', 'Use a JSON drawing with svg or with definition and sources.');
  }
  if (!record(value)) fail('widget-invalid', 'The drawing must be an object.');
  return value;
}

function codeOf(payload: Json): string {
  const code = typeof payload.code === 'string' ? payload.code : record(payload.visual) ? JSON.stringify(payload.visual) : null;
  if (code === null || Buffer.byteLength(code) > codeLimit) fail('shape', 'Provide visual as an object or code as JSON text up to 512 KiB.');
  return code;
}

function storedText(root: string, ref: unknown): string {
  const id = typeof ref === 'string' && /^blob\/[a-f0-9]{32}$/.test(ref) ? ref.slice(5) : '';
  if (!id) fail('source', 'A CSV source needs the blob/<id> of an upload.');
  try {
    const files = new WorkspaceDirectory(path.dirname(root));
    const names = blobFilenames(fs.readdirSync(files.resolve('_blobs'), { withFileTypes: true }));
    const name = names.get(id);
    if (name) {
      const file = files.resolve(path.join('_blobs', name));
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.size <= 1024 * 1024) {
        const bytes = fs.readFileSync(file);
        if (blobIdOf(bytes) === id) return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      }
    }
  } catch {
    // The caller only learns whether the upload can be used.
  }
  fail('source', 'Choose a CSV upload in this document, UTF-8 and at most 1 MiB.');
}

function csvData(root: string, entry: Json): Json {
  const adapter = entry.adapter;
  if (!record(adapter) || adapter.kind !== 'csv' || adapter.hasHeader !== true || !Array.isArray(adapter.columns))
    fail('source', 'Use a csv adapter with hasHeader: true and one entry per column.');
  const [header, ...rows] = parseCsv(storedText(root, entry.ref));
  if (!header || header.length > 128 || header.length !== adapter.columns.length || new Set(header).size !== header.length || header.some(key => !key.trim() || key.length > 128))
    fail('source', 'Use distinct column names in the first row and match every column in the adapter.');
  if (!rows.length || rows.length > 5000 || rows.length * header.length > 100000)
    fail('source', 'Choose between 1 and 5,000 rows and at most 100,000 cells.');
  const types = adapter.columns.map(column => {
    const given = record(column) ? column.type : column;
    const type = record(given) && given.kind === 'literal' ? given.type : given;
    if (type !== 'string' && type !== 'number' && type !== 'date' && type !== 'datetime' && type !== 'boolean')
      fail('source', 'A CSV column is a string, number, date, datetime or boolean.');
    return type;
  });
  const data = rows.map((row, index) => {
    if (row.length !== header.length) fail('source', 'Check the width of CSV row ' + (index + 2) + '.');
    return Object.fromEntries(header.map((key, position) => {
      const value = row[position]!;
      if (!value) return [key, null];
      switch (types[position]) {
        case 'number':
          if (!value.trim() || !Number.isFinite(Number(value))) fail('source', 'Expected a number in CSV row ' + (index + 2) + '.');
          return [key, Number(value)];
        case 'boolean':
          if (!/^(true|false)$/i.test(value)) fail('source', 'Expected a boolean in CSV row ' + (index + 2) + '.');
          return [key, value.toLowerCase() === 'true'];
        default:
          return [key, value];
      }
    }));
  });
  return { kind: 'data', data };
}

/** Resolve upload references at publication time. A page never needs to open a file to draw a chart. */
function resolveVisual(root: string, code: string): Json {
  const visual = source(code);
  if (record(visual.sources)) {
    const sources = Object.entries(visual.sources);
    if (sources.length > 8) fail('source', 'Use up to eight sources.');
    for (const [name, entry] of sources) {
      if (record(entry) && entry.kind === 'ref') visual.sources[name] = csvData(root, entry);
    }
  }
  if (Buffer.byteLength(JSON.stringify(visual)) > 2 * 1024 * 1024) fail('source', 'Use a smaller drawing or fewer data rows.');
  renderVisual(visual);
  return visual;
}

function linkedSources(code: string): Record<string, Json> {
  const sources = code && source(code).sources;
  if (!record(sources)) return {};
  return Object.fromEntries(Object.entries(sources).filter((pair): pair is [string, Json] =>
    record(pair[1]) && pair[1].kind === 'ref'));
}

function filesIn(code: string): string[] {
  return Object.values(linkedSources(code)).flatMap(entry => typeof entry.ref === 'string' ? [entry.ref] : []);
}

export function visualOf(store: DocStore, id: string): DocVisual {
  const all = store.manifest.visuals;
  const item = all && Object.hasOwn(all, id) ? all[id] : undefined;
  if (!item || item.id !== id || !Number.isSafeInteger(item.pub) || item.pub < 0 || typeof item.code !== 'string')
    fail('absent', 'No drawing with that id.');
  return item;
}

export function readVisual(store: DocStore, id: string, owner: boolean, editor: boolean, payload: Json): Json {
  const active = visualOf(store, id);
  const tab = typeof payload.tab === 'string' ? payload.tab : active.tab;
  const item = payload.atRev === undefined ? active : store.drawingAt(tab, Number(payload.atRev), id);
  if (!item) return { id, pub: 0, pending: true, visual: null };
  const { pub, code, visual, draft, proposal } = item;
  const pending = !!proposal && !pub;
  const state = { id, pub, pending, ...(item.description && pub ? { description: item.description } : {}) };
  if (!pub && !owner) {
    const review = pending && editor && current(item) && store.tabIds().includes(item.tab) && [...walk(store.doc(item.tab).blocks)].some(({ block }) =>
      block.id === proposal.block && block.suggest?.id === proposal.id && block.attrs?.ref === 'node/' + id);
    return { ...state, visual: null, ...(review ? { code, description: item.description } : {}) };
  }
  try {
    if (pub) {
      const drawing = renderVisual(visual);
      if (!owner && filesIn(code).length) return { ...state, drawing };
    }
  } catch (error) {
    if (!owner) fail('widget-invalid', 'This drawing cannot be shown.');
    return { ...state, code, visual: null, draft, error: detail(error) };
  }
  return { ...state, code, visual: pub ? visual : null, ...(pending && owner ? { description: item.description } : {}), ...(owner && draft ? { draft } : {}) };
}

function applyEdits(code: string, edits: unknown): string {
  if (!Array.isArray(edits) || !edits.length || edits.length > 64) fail('shape', 'Give one to 64 draft edits.');
  for (const edit of edits) {
    if (!record(edit) || !record(edit.quote) || typeof edit.replacement !== 'string') fail('shape', 'Each edit needs a quote and a replacement.');
    const { exact, prefix = '', suffix = '' } = edit.quote;
    if (typeof exact !== 'string' || !exact || typeof prefix !== 'string' || typeof suffix !== 'string') fail('shape', 'Use an exact quote, optionally with a prefix and suffix.');
    const needle = prefix + exact + suffix;
    const found = code.indexOf(needle);
    if (found < 0) fail('quote-not-found', 'Read the draft again and use an exact quote.');
    if (code.indexOf(needle, found + 1) >= 0) fail('quote-ambiguous', 'Include enough surrounding text to identify one occurrence.');
    const at = found + prefix.length;
    code = codeOf({ code: code.slice(0, at) + edit.replacement + code.slice(at + exact.length) });
  }
  return code;
}

const partOfPath = (part: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(part) && !['prototype', '__proto__', 'constructor'].includes(part);

function patchAt(input: Json, path: string[], value: unknown, remove: boolean): void {
  if (path.length < 2 || path.length > 12 || path.some(part => !partOfPath(part)) || !(path[0] === 'definition' || (path[0] === 'sources' && path.length === 2)))
    fail('patch-path', 'Use a definition field or a whole named source.');
  let at: unknown = input;
  for (const [index, key] of path.entries()) {
    const last = index === path.length - 1;
    if (Array.isArray(at)) {
      const n = Number(key);
      if (!Number.isInteger(n) || n < 0 || n >= at.length || String(n) !== key) fail('patch-path', 'Use an existing array position.');
      if (!last) at = at[n];
      else if (remove) at.splice(n, 1);
      else at[n] = value;
    } else if (record(at)) {
      if ((!last || remove) && !Object.hasOwn(at, key)) fail('patch-path', 'No such field.');
      if (!last) at = at[key];
      else if (remove) delete at[key];
      else at[key] = value;
    } else fail('patch-path', 'No such path.');
  }
}

function patched(code: string, payload: Json): string {
  const input = source(code);
  if (payload.kind === 'definition') {
    if (!Array.isArray(payload.path) || !(typeof payload.value === 'string' || payload.value === null)) fail('shape', 'A display label takes a path and text or null.');
    const fields = payload.path.map(String);
    if (!/^(title|note|axes\.[xy]\.\d+\.title|marks\.\d+\.title)$/.test(fields.join('.')) || fields.some(key => key.includes('.')))
      fail('patch-path', 'Only a display label may change here.');
    patchAt(input, ['definition', ...fields], payload.value, payload.value === null);
  } else {
    if (payload.basePub !== undefined || !Array.isArray(payload.patches) || payload.patches.length < 1 || payload.patches.length > 32)
      fail('shape', 'Send one to 32 patches against the publication, without basePub.');
    for (const patch of payload.patches) {
      if (!record(patch) || typeof patch.path !== 'string' || !(patch.op === 'remove' || (patch.op === 'set' && Object.hasOwn(patch, 'value'))))
        fail('shape', 'Each patch needs path and op (remove, or set with value).');
      patchAt(input, patch.path.split('.'), patch.value, patch.op === 'remove');
    }
  }
  return codeOf({ visual: input });
}

function commitVisual(store: DocStore, item: DocVisual, code: string, mode: 'automatic' | 'stage' | 'publish' | 'patch'): Json {
  let visual: Json | null = null;
  const errors: string[] = [];
  try {
    visual = resolveVisual(store.root, code);
  } catch (error) {
    if (mode === 'publish' || mode === 'patch') fail('widget-invalid', detail(error));
    errors.push(detail(error));
  }
  if (mode === 'stage' || errors.length) {
    item.draft = { code, basePub: item.pub, errors };
  } else {
    item.code = code;
    item.visual = visual;
    item.pub++;
    if (mode !== 'patch') delete item.draft;
    delete item.proposal;
  }
  (store.manifest.visuals ??= {})[item.id] = item;
  store.touch();
  const status = errors.length ? 'staged-with-errors' : mode === 'stage' ? 'staged' : 'published';
  return { pub: item.pub, outcome: status, report: { status, errors } };
}

export function createVisual(store: DocStore, tab: string, payload: Json): Json {
  const item: DocVisual = { id: randomUUID(), tab, pub: 0, code: '', visual: null };
  if (payload.description !== undefined) {
    if (typeof payload.description !== 'string' || payload.description.length > 4096) fail('shape', 'Use a description of up to 4096 characters.');
    item.description = payload.description;
  }
  return { minted: item.id, ...commitVisual(store, item, codeOf(payload), 'automatic') };
}

export function updateVisual(store: DocStore, id: string, payload: Json, owner: boolean): Json {
  const item = visualOf(store, id);
  if (item.proposal && !item.pub) fail('widget-pending', 'Decide the suggestion before changing the drawing.');
  if (!owner && (payload.kind !== 'text' || !item.pub || filesIn(item.code).length))
    fail('not_writer', 'Only the document owner can change the drawing source.');
  if ((payload.kind === 'draft' || payload.kind === 'definition' || payload.kind === 'data' || payload.basePub !== undefined) && payload.kind !== 'spec-patch' && payload.basePub !== item.pub)
    fail(payload.kind === 'definition' ? 'definition-stale' : 'widget-stale', 'Read the current publication and try again.');
  switch (payload.kind) {
    case 'draft':
      if (payload.publishOnly === true) {
        if (item.draft) fail('widget-draft-busy', 'Finish the earlier change before applying this preview.');
        const code = codeOf(payload);
        if (!isDeepStrictEqual(linkedSources(item.code), linkedSources(code)))
          fail('source', 'A preview cannot replace a linked data source.');
        return commitVisual(store, item, code, 'publish');
      }
      return commitVisual(store, item, codeOf(payload), 'automatic');
    case 'draft-edit':
      if (item.draft && item.draft.basePub !== item.pub) fail('widget-stale', 'The publication changed. Read it and redraw with its current pub.');
      return commitVisual(store, item, applyEdits(item.draft?.code ?? item.code, payload.edits), 'stage');
    case 'publish':
      if (!item.draft) fail('no-draft', 'There is no draft to publish.');
      if (item.draft.basePub !== item.pub) fail('widget-stale', 'The published drawing changed. Read it before publishing.');
      return commitVisual(store, item, item.draft.code, 'publish');
    case 'discard':
      delete item.draft;
      store.touch();
      return { outcome: 'discarded', pub: item.pub };
    case 'text': {
      if (typeof payload.id !== 'string' || typeof payload.value !== 'string') fail('shape', 'Use a text id and a replacement label.');
      let visual: unknown;
      try {
        visual = setVisualText(item.visual, payload.id, payload.value);
        if (record(visual) && filesIn(item.code).length) visual.sources = source(item.code).sources;
      } catch (error) {
        fail('text-id', detail(error));
      }
      return commitVisual(store, item, codeOf({ visual }), 'patch');
    }
    case 'definition':
    case 'spec-patch':
      return commitVisual(store, item, patched(item.code, payload), 'patch');
    case 'data': {
      if (item.draft) fail('widget-draft-busy', 'Finish the earlier change before editing the chart data.');
      const input = source(item.code);
      const changes = payload.changes === undefined ? [payload] : payload.changes;
      if (!Array.isArray(changes) || !changes.length || !record(input.sources)) fail('shape', 'Provide at least one inline data source.');
      const edited = new Set<string>();
      let cells = 0;
      for (const change of changes) {
        if (!record(change) || typeof change.source !== 'string' || !partOfPath(change.source) || edited.has(change.source))
          fail('shape', 'Provide each source name once.');
        const name = change.source;
        edited.add(name);
        const existing = Object.hasOwn(input.sources, name) ? input.sources[name] : null;
        if (!record(existing) || existing.kind !== 'data' || !Array.isArray(existing.data))
          fail('source', 'Only inline chart data sources can be edited directly.');
        if (!Array.isArray(change.rows) || !change.rows.length || change.rows.length > 5000)
          fail('shape', 'Provide between 1 and 5,000 data rows.');
        for (const [index, row] of change.rows.entries()) {
          if (!record(row)) fail('shape', `Data row ${index + 1} must be an object.`);
          for (const [key, value] of Object.entries(row)) {
            if (['__proto__', 'constructor', 'prototype'].includes(key) ||
              !(value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)))
              fail('shape', `Invalid cell in row ${index + 1}, column ${key}.`);
            if (++cells > 100000) fail('source', 'Too many cells in data source.');
          }
        }
        input.sources[name] = { ...existing, data: change.rows };
      }
      return commitVisual(store, item, codeOf({ visual: input }), 'patch');
    }
    default:
      fail('shape', 'Choose text, definition, spec-patch, data, draft, draft-edit, publish or discard.');
  }
}

/** Check the draft when one exists. A preview never changes the publication. */
export function previewVisual(root: string, value: Json) {
  if (value.pending) fail('widget-pending', 'Accept the suggestion to see the drawing.');
  const draft = record(value.draft) ? value.draft : null;
  return renderVisual(draft && typeof draft.code === 'string' ? resolveVisual(root, draft.code) : value.visual);
}

/** Withhold a proposed drawing until the person accepts its insertion. */
export function proposeVisuals(store: DocStore, tab: string, blocks: Block[], id: string, created: Map<string, Json>): string[] {
  const proposed: string[] = [];
  for (const { block } of walk(blocks)) {
    if (block.type !== 'embed' || block.suggest?.id !== id || block.suggest.op !== 'ins') continue;
    const ref = block.attrs?.ref;
    const key = typeof ref === 'string' && ref.startsWith('node/') ? ref.slice(5) : '';
    const ack = created.get(key);
    if (!ack) continue;
    const item = visualOf(store, key);
    if (!item.pub || !item.visual || item.tab !== tab || filesIn(item.code).length)
      fail('loads_in_pending', 'A proposed drawing needs a valid inline drawing in this tab, with no file references.');
    item.proposal = { id, block: block.id, digest: digest(item) };
    item.pub = 0;
    item.visual = null;
    Object.assign(ack, { pub: 0, outcome: 'proposed_not_created', report: { status: 'proposed_not_created' } });
    proposed.push(key);
  }
  return proposed;
}

export function decideVisuals(visuals: Record<string, DocVisual> | undefined, tab: string, results: OpResult[], blocks: Block[]): boolean {
  if (!visuals || !results.some(result => result.decided || result.undecided)) return false;
  const embedded = new Map([...walk(blocks)].filter(({ block }) => block.type === 'embed').map(({ block }) => [block.id, block]));
  let changed = false;
  for (const item of Object.values(visuals)) {
    const proposal = item?.proposal;
    if (!proposal || item.tab !== tab) continue;
    const block = embedded.get(proposal.block);
    if (block?.attrs?.ref !== 'node/' + item.id) continue;
    for (const { decided, undecided } of results) {
      if (decided?.suggestId === proposal.id && decided.verdict === 'accept' && !block.suggest && !item.pub) {
        const visual = source(item.code);
        if (!current(item) || filesIn(item.code).length) fail('widget-stale', 'The proposed drawing changed. Review it again.');
        try {
          renderVisual(visual);
        } catch (error) {
          fail('widget-invalid', detail(error));
        }
        item.visual = visual;
        item.pub = 1;
        changed = true;
      } else if (undecided?.suggestId === proposal.id && block.suggest?.id === proposal.id && item.pub === 1) {
        item.visual = null;
        item.pub = 0;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Give a copied tab its own publications. Two placements of one chart still edit the same drawing in the copy.
 * Drafts and pending suggestions belong to the original tab.
 */
export function copyTabDrawings(store: DocStore, from: string, tab: string, blocks: Block[], owner: boolean) {
  const items = store.manifest.visuals;
  if (!items) return { copied: 0, linked: 0 };
  const placements = new Map<string, Block[]>();
  for (const { block } of walk(blocks)) {
    const ref = block.attrs?.ref;
    if (block.type !== 'embed' || typeof ref !== 'string' || !ref.startsWith('node/')) continue;
    const sourceId = ref.slice(5);
    if (!Object.hasOwn(items, sourceId)) continue;
    const group = placements.get(sourceId);
    if (group) group.push(block);
    else placements.set(sourceId, [block]);
  }
  // Bound both the new publications and the rewritten blocks. Never split a drawing's placements.
  let checked = 0, copied = 0, rewritten = 0;
  for (const [sourceId, group] of placements) {
    const item = items[sourceId]!;
    if (++checked > 32 || rewritten + group.length > 64) continue;
    if (!owner || item.tab !== from || !item.pub || !item.visual) continue;
    const id = randomUUID();
    items[id] = {
      id, tab, pub: 1, code: item.code, visual: structuredClone(item.visual),
      ...(item.description !== undefined ? { description: item.description } : {}),
    };
    for (const block of group) block.attrs = { ...block.attrs, ref: 'node/' + id };
    copied++;
    rewritten += group.length;
  }
  if (copied) store.touch();
  return { copied, linked: placements.size - copied };
}

export function drawingIds(blocks: Block[]): Set<string> {
  const ids = new Set<string>();
  for (const { block } of walk(blocks)) {
    const ref = block.attrs?.ref;
    if (block.type === 'embed' && typeof ref === 'string' && ref.startsWith('node/')) ids.add(ref.slice(5));
  }
  return ids;
}

/** Keep only published source with a kept revision. An upload may be gone by restore time. */
export function keptDrawings(items: Record<string, DocVisual> | undefined, blocks: Block[]) {
  if (!items) return {};
  const pending = new Set([...walk(blocks)].filter(({ block }) => block.type === 'embed' && block.suggest?.op === 'ins').map(({ block }) => block.id));
  const drawings = [...drawingIds(blocks)].flatMap(id => {
    const item = Object.hasOwn(items, id) ? items[id] : undefined;
    if (!item?.pub || !item.visual || (item.proposal && pending.has(item.proposal.block))) return [];
    const { code, visual, description } = item;
    return [[id, { code, pub: item.pub, description, ...(filesIn(code).length ? { visual } : {}) }]];
  });
  return drawings.length ? { drawings: Object.fromEntries(drawings) } : {};
}

export function publishedAt(snapshot: unknown, id: string, tab: string): DocVisual | null {
  const saved = record(snapshot) && record(snapshot.drawings) ? snapshot.drawings : {};
  const old = Object.hasOwn(saved, id) ? saved[id] : undefined;
  if (!record(old) || typeof old.code !== 'string' || typeof old.pub !== 'number' || old.pub < 1) return null;
  const visual = filesIn(old.code).length ? old.visual : source(old.code);
  if (!record(visual)) fail('widget-invalid', 'Missing drawing data.');
  const description = typeof old.description === 'string' ? old.description : undefined;
  return { id, tab, code: old.code, description, visual, pub: old.pub };
}

/** A restored publication gets a fresh pub so edits based on the replaced one cannot accidentally land. */
export function restoredDrawings(items: Record<string, DocVisual>, tab: string, ids: Set<string>, snapshot: unknown): Record<string, DocVisual> {
  const next = { ...items };
  for (const id of ids) {
    const item = Object.hasOwn(items, id) ? items[id] : undefined;
    if (!item || !item.pub || item.tab !== tab) continue;
    const old = publishedAt(snapshot, id, tab);
    if (!old || old.code === item.code) continue;
    renderVisual(old.visual);
    next[id] = { ...old, draft: item.draft, pub: item.pub + 1 };
  }
  return next;
}
