/**
 * On a site, how an artifact's media files were made: the records a site keeps itself in the artifact's
 * `_blobs/media-provenance.json` (`MEDIA_PROVENANCE_FILE`, the file a computer's daemon keeps), for the files a page's
 * or an editor's `media` call stored. The viewer's browser made the files (or had the site's own source make them)
 * and stored each as an upload; it then hands the records here (`FRAME_SITE_MEDIA_ROUTES.keep`, the type server's
 * `_api/media/keep`), and the server keeps each one for a file the artifact holds: checked as any record is
 * (`mediaProvenanceOf`: known fields, cut to length, key-looking text taken out), with `by`, `maker` and `at` its own.
 *
 * Read back by `media.provenance(ref)` on the site. The frame core and the type server share it.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import {
  MEDIA_BLOB_REF,
  MEDIA_MAX_LINES,
  MEDIA_PROVENANCE_FILE,
  MEDIA_PROVENANCE_MAX_RECORDS,
  mediaProvenanceOf,
  type MediaProvenance,
  type MediaProvenanceFile,
} from '@openartifactsai/protocol';

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The file of an artifact folder. */
export const mediaProvenancePath = (root: string): string => join(root, ...MEDIA_PROVENANCE_FILE.split('/'));

/** The records of an artifact folder (a missing or broken file reads as none; a broken record is left out). */
export function readMediaProvenance(root: string): MediaProvenanceFile {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(mediaProvenancePath(root), 'utf8'));
  } catch {
    /* none yet */
  }
  const files: Record<string, MediaProvenance> = {};
  if (isRecord(raw) && isRecord(raw.files)) {
    for (const [ref, value] of Object.entries(raw.files)) {
      if (!isRecord(value)) continue;
      const by = value.by === 'agent' || value.by === 'page' || value.by === 'editor' ? value.by : 'agent';
      const record = mediaProvenanceOf(value, by, typeof value.at === 'string' ? value.at : '');
      if (!('problem' in record)) files[ref] = record;
    }
  }
  return { v: 1, files };
}

/** `provenance(ref)`'s answer. */
export function mediaProvenanceAnswer(root: string, ref: string): { provenance: MediaProvenance | null } | { error: { code: string; message: string } } {
  if (!ref || ref.length > 300) return { error: { code: 'invalid_request', message: 'ref: a file the artifact keeps (/_blob/<id>).' } };
  return { provenance: readMediaProvenance(root).files[ref] ?? null };
}

/**
 * Keeps the records a call's files were stored with (`{records: [{ref, record}]}`), each for a file the artifact holds
 * (`holds`); a record already kept for a reference is replaced (the same bytes made again). Answers how many were
 * kept, or why the body was refused.
 */
export function keepSiteMediaProvenance(root: string, body: unknown, by: 'page' | 'editor', holds: (id: string) => boolean, now: () => number = Date.now): { kept: number } | { problem: string } {
  const records = isRecord(body) ? body.records : undefined;
  if (!Array.isArray(records) || !records.length || records.length > MEDIA_MAX_LINES) return { problem: `records: 1 to ${MEDIA_MAX_LINES} of {ref, record}.` };
  const at = new Date(now()).toISOString();
  const kept: Array<[string, MediaProvenance]> = [];
  for (const entry of records) {
    const ref = isRecord(entry) && typeof entry.ref === 'string' ? entry.ref : '';
    const id = MEDIA_BLOB_REF.exec(ref)?.[1];
    if (!id) return { problem: 'records[].ref: a file the artifact keeps (/_blob/<id>).' };
    if (!holds(id)) return { problem: `records[].ref: the artifact holds no ${ref}.` };
    const record = mediaProvenanceOf((entry as Record<string, unknown>).record, by, at, { maker: 'source' });
    if ('problem' in record) return { problem: `records[].record: ${record.problem}` };
    kept.push([ref, record]);
  }
  const file = readMediaProvenance(root);
  for (const [ref, record] of kept) {
    delete file.files[ref];
    file.files[ref] = record;
  }
  const refs = Object.keys(file.files);
  for (const old of refs.slice(0, Math.max(0, refs.length - MEDIA_PROVENANCE_MAX_RECORDS))) delete file.files[old];
  const path = mediaProvenancePath(root);
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(temp, `${JSON.stringify(file, null, 2)}\n`);
  renameSync(temp, path);
  return { kept: kept.length };
}
