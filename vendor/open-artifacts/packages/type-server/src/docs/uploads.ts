/**
 * A doc's files: the uploads in the artifact's `_blobs/`, who added each and when (kept in `doc/.uploads.json`, written
 * when the upload arrives), and whether the doc still uses it. A file its tabs name is in the document; one only a
 * deleted tab names is used there; the rest are not in the document, and those may be deleted for everyone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BLOB_ID, mediaType } from '@openartifactsai/docs-core';
import type { WorkspaceDirectory } from '@openartifactsai/protocol/workspace-files';
import { HttpError, mimeOf } from '../http.ts';
import { blobFilenames } from '../store.ts';
import { drawingIds } from './visuals.ts';
import type { DocStore } from './store.ts';

export const UPLOADS_FILE = '.uploads.json';

/** The doc folder (`<artifact>/doc`), where the records are kept. */
export type DocFolder = Pick<DocStore, 'root'>;
/** How long a file just added stays undeletable: a picture on its way into the text is not yet named by it. */
export const SETTLE_MS = 10 * 60 * 1000;
/** How many upload records a doc keeps; the oldest go first. */
export const UPLOADS_MAX = 5000;

export interface UploadRecord {
  /** Who added it, by the id the doc's records name people with. */
  by: string;
  /** When it was last added (the same bytes added again count from then). */
  at: string;
}

/** `in`: a tab names it; `deleted-tab`: only a deleted tab does; `none`: nothing does. */
export type FileUse = 'in' | 'deleted-tab' | 'none';

export interface DocFile {
  id: string;
  contentType: string;
  bytes: number;
  by: string | null;
  addedAt: string | null;
  use: FileUse;
  /** From when it may be deleted (ms since the epoch); 0 when it was added before the doc kept track. */
  settlesAt: number;
}

export type DeleteRefusal = 'absent' | 'in_use' | 'not_uploader' | 'too_new';

/** A kept record, when it is one: who (an id) and when (a parseable time). */
function asRecord(value: unknown): UploadRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<Record<keyof UploadRecord, unknown>>;
  if (typeof record.by !== 'string' || typeof record.at !== 'string') return null;
  return Number.isNaN(Date.parse(record.at)) ? null : { by: record.by, at: record.at };
}

function readRecords(store: DocFolder): Map<string, UploadRecord> {
  let raw: unknown = null;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(store.root, UPLOADS_FILE), 'utf8'));
  } catch {}
  const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : [];
  return new Map(entries.flatMap(([id, value]) => {
    const record = BLOB_ID.test(id) ? asRecord(value) : null;
    return record ? [[id, record] as const] : [];
  }));
}

function writeRecords(store: DocFolder, files: WorkspaceDirectory, records: Map<string, UploadRecord>): void {
  while (records.size > UPLOADS_MAX) records.delete(records.keys().next().value!);
  const file = files.resolve(path.join(store.root, UPLOADS_FILE), false);
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(records), null, 2) + '\n');
  fs.renameSync(temporary, file);
}

/** Remembers that `by` added upload `id` now; adding the same bytes again counts from now. */
export function noteUpload(store: DocFolder, files: WorkspaceDirectory, id: string, by: string, now = Date.now()): void {
  if (!BLOB_ID.test(id) || !by) return;
  const records = readRecords(store);
  records.delete(id);
  records.set(id, { by, at: new Date(now).toISOString() });
  writeRecords(store, files, records);
}

/** The uploads of the artifact, by id, with their stored file names. */
function storedUploads(files: Pick<WorkspaceDirectory, 'resolve'>): Map<string, string> {
  try {
    return blobFilenames(fs.readdirSync(files.resolve('_blobs'), { withFileTypes: true }));
  } catch {
    return new Map();
  }
}

/** How much a doc may hold before people other than its owner can add no more, in bytes. */
export const GUEST_STORE_MAX = 1024 * 1024 * 1024;

/** Refuses a guest's upload once the doc holds `max` bytes of files, so a link to edit it can't fill the owner's disk. */
export function assertRoomForGuest(files: Pick<WorkspaceDirectory, 'resolve'>, max = GUEST_STORE_MAX): void {
  let held = 0;
  for (const name of storedUploads(files).values()) {
    try {
      held += fs.statSync(files.resolve(path.join('_blobs', name))).size;
    } catch {}
  }
  if (held >= max) throw new HttpError(413, 'invalid', 'This document has no room for more files. Its owner can delete the ones it doesn’t use.');
}

/**
 * The type a file added from the page is stored and served under: what its own bytes say, never what the request calls
 * it. Only pictures and videos are taken, so an upload can't put a web page or a script on this server's address.
 */
export function uploadTypeOf(bytes: Uint8Array): string {
  const type = mediaType(bytes);
  if (!type || type === 'image/svg+xml') throw new HttpError(415, 'invalid', 'This document holds only images and videos: PNG, JPEG, GIF, WebP, MP4 or WebM.');
  return type;
}

/** Types that only ever show or play. An SVG is not one: opened by itself it is a document that can run scripts. */
const INERT = /^(?:image\/(?!svg)|video\/|audio\/)/;

/**
 * How a doc's file is served. Opened by itself it runs nothing, whoever stored it, and one that isn't a picture, a video
 * or a sound is saved rather than shown.
 */
export const uploadHeaders = (contentType: string): Record<string, string> => ({
  'content-security-policy': 'sandbox',
  ...(INERT.test(contentType) ? {} : { 'content-disposition': 'attachment' }),
});

/** Every text that may name an upload, by where it is: the tabs as they are, and the deleted tabs. */
function namedIn(store: DocStore, files: WorkspaceDirectory): { live: string; deleted: string } {
  const live: string[] = [];
  const withDrawings = (blocks: ReturnType<DocStore['doc']>['blocks']) => {
    const text = JSON.stringify(blocks);
    const ids = drawingIds(blocks);
    const charts = Object.values(store.manifest.visuals ?? {}).filter(item => ids.has(item?.id));
    return [text, ...charts.map(item => item.code), ...charts.map(item => item.draft?.code)].join('\n');
  };
  for (const tab of store.tabIds()) live.push(withDrawings(store.doc(tab).blocks));
  // Comments and the artifact's own record keep what they name.
  for (const name of ['comments.json', '.artifact.json']) {
    try {
      live.push(fs.readFileSync(files.resolve(name), 'utf8'));
    } catch {}
  }
  const deleted: string[] = [];
  for (const tab of store.deletedTabIds()) {
    try {
      deleted.push(withDrawings(store.deletedSnapshot(tab).blocks));
    } catch {}
  }
  return { live: live.join('\n'), deleted: deleted.join('\n') };
}

const useOf = (id: string, named: { live: string; deleted: string }): FileUse => (named.live.includes(id) ? 'in' : named.deleted.includes(id) ? 'deleted-tab' : 'none');

/** The doc's files, newest first (those added before the doc kept track last). */
export function listFiles(store: DocStore, files: WorkspaceDirectory): DocFile[] {
  const records = readRecords(store);
  const named = namedIn(store, files);
  const out: DocFile[] = [];
  for (const [id, name] of storedUploads(files)) {
    let bytes = 0;
    try {
      bytes = fs.statSync(files.resolve(path.join('_blobs', name))).size;
    } catch {
      continue;
    }
    const record = records.get(id);
    const at = record ? Date.parse(record.at) : 0;
    out.push({
      id,
      contentType: name === id ? 'application/octet-stream' : mimeOf(name).split(';')[0]!.trim(),
      bytes,
      by: record?.by ?? null,
      addedAt: record?.at ?? null,
      use: useOf(id, named),
      settlesAt: at ? at + SETTLE_MS : 0,
    });
  }
  return out.sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? ''));
}

/**
 * Deletes upload `id` for everyone, or says why not: the doc still names it, someone else added it (only the owner
 * may delete anyone's), or it was added too lately.
 */
export function deleteUpload(store: DocStore, files: WorkspaceDirectory, id: string, viewer: { id: string; owner: boolean }, now = Date.now()): { ok: true } | { ok: false; code: DeleteRefusal } {
  const name = BLOB_ID.test(id) ? storedUploads(files).get(id) : undefined;
  if (!name) return { ok: false, code: 'absent' };
  if (useOf(id, namedIn(store, files)) === 'in') return { ok: false, code: 'in_use' };
  const records = readRecords(store);
  const record = records.get(id);
  if (!viewer.owner && record?.by !== viewer.id) return { ok: false, code: 'not_uploader' };
  if (record && Date.parse(record.at) + SETTLE_MS > now) return { ok: false, code: 'too_new' };
  const file = files.resolve(path.join('_blobs', name));
  if (name === id) fs.rmSync(`${file}.json`, { force: true });
  fs.rmSync(file, { force: true });
  if (records.delete(id)) writeRecords(store, files, records);
  return { ok: true };
}
