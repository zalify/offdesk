/**
 * The whole artifact folder as one .zip (`archive <dir> [--out file.zip]`),
 * to back it up, move it to another computer or send it to someone:
 * unzipped anywhere, it opens again with `open <folder>`. Node built-ins only.
 *
 * What goes in the zip and how it is written (`archiveKeeps`, `archiveEntries`, `writeZip`, `sendArchive`) is in
 * `@openartifactsai/server-sdk/zip`, shared with frame-host and the daemon, and re-exported here; the import of an
 * artifact archive, which knows the artifact types, stays here.
 */

import { existsSync, statSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  archiveFileName,
  archiveKeeps,
  checkZip,
  foldedName,
  isUnixRegularFile,
  unpackZipFile,
  writeArchive,
  writeNewFile,
  ZipError,
  zipEntries,
  ZipRefusal,
  type CheckedZipFile,
  type ZipEntry,
} from '@openartifactsai/server-sdk/zip';
import { HttpError } from './http.ts';
import { MAX_FILE_BYTES } from './store.ts';

export {
  archiveEntries,
  archiveFileName,
  archiveKeeps,
  ArchiveTooLarge,
  attachmentHeader,
  crc32,
  sendArchive,
  writeArchive,
  writeZip,
  type ArchiveEntry,
} from '@openartifactsai/server-sdk/zip';

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

/**
 * `archive <dir> [--out file.zip | folder]`: by default the zip goes beside
 * the artifact folder (in its parent), named by {@link archiveFileName};
 * `--out` an existing folder puts it there under that name.
 */
export async function archiveCommand(root: string, out: string | undefined): Promise<{ file: string; folder: string; files: number; bytes: number }> {
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`${root} is not a folder.`);
  const where = out ? resolve(out) : dirname(resolve(root));
  const target = existsSync(where) && statSync(where).isDirectory() ? join(where, archiveFileName(root)) : where;
  const { file, files, bytes } = await writeArchive(root, target);
  return { file, folder: basename(resolve(root)), files, bytes };
}

/* -------------------------------------------------------------------------- */
/* Import                                                                     */
/* -------------------------------------------------------------------------- */

/** Caps on what an imported archive may unpack to. */
export interface ImportLimits {
  /** Maximum zip entries, including folders. Default 65 535 (what a plain zip holds). */
  maxFiles?: number;
  /** Unpacked bytes of all files together, at most. Default 4 GiB. */
  maxBytes?: number;
  /** Unpacked bytes of any one file, at most; when given it replaces the per-folder defaults ({@link importFileLimit}). */
  maxFileBytes?: number;
}

/** An archive unpacked into an artifact folder. */
export interface ImportedArchive {
  /** The artifact folder (`dest`, resolved). */
  root: string;
  /** Its type, detected from the unpacked folder. */
  type: string;
  files: number;
  bytes: number;
}

/** Largest upload under `_blobs/`, as the type server takes one (the most any type takes: a design's on this computer). */
const IMPORT_MAX_BLOB_BYTES = 200 * 1024 * 1024;
/** Largest other file outside `project/` (history, comments, a sheet's imported workbook of up to 50 MB, a db document). */
const IMPORT_MAX_OTHER_BYTES = 64 * 1024 * 1024;

/**
 * The most one imported file may unpack to: a `project/` file what a page may write ({@link MAX_FILE_BYTES},
 * 16 MB), an upload under `_blobs/` what the server takes (up to 200 MB), anything else 64 MB.
 */
export function importFileLimit(path: string): number {
  if (path.startsWith('project/')) return MAX_FILE_BYTES;
  if (path.startsWith('_blobs/')) return IMPORT_MAX_BLOB_BYTES;
  return IMPORT_MAX_OTHER_BYTES;
}

/** What {@link checkZip} calls the zip in its messages. */
const ARCHIVE_NOUN = 'an artifact archive';

const refuse = (message: string): HttpError => new HttpError(400, 'invalid_archive', message);
const tooLarge = (message: string): HttpError => new HttpError(413, 'too_large', message);

/** A {@link ZipRefusal} as the {@link HttpError} an import throws: 400 `invalid_archive` or 413 `too_large`; anything else as it is. */
function httpRefusal(error: unknown): unknown {
  if (!(error instanceof ZipRefusal)) return error;
  // A message that opens with the noun opens a sentence here.
  const message = error.message.startsWith(ARCHIVE_NOUN) ? `A${error.message.slice(1)}` : error.message;
  return error.code === 'too_large' ? tooLarge(message) : refuse(message);
}

/**
 * What only an artifact archive demands of a file, beyond {@link checkZip}: made on a Unix host with a regular-file
 * mode (as {@link writeZip} writes every entry), and a path the export would carry, as written and folded.
 */
function artifactFile(entry: ZipEntry, path: string): string | null {
  const shown = JSON.stringify(entry.name);
  if (!isUnixRegularFile(entry)) return `${shown} is missing the Unix attributes of a regular file.`;
  if (!archiveKeeps(path) || !archiveKeeps(foldedName(path))) return `${shown} is not part of an artifact archive (the agent channel, a dot file, a temp file or junk).`;
  return null;
}

/**
 * Every entry checked, before a byte is unpacked: the count the directory declares against `maxFiles` first, then
 * {@link checkZip} (names, kinds, duplicates, one top folder, local headers and the declared sizes) with
 * {@link artifactFile} as its `accept`.
 */
function checkArchive(bytes: Uint8Array, limits: Required<Omit<ImportLimits, 'maxFileBytes'>> & { maxFileBytes?: number }): CheckedZipFile[] {
  let declared = 0;
  try {
    declared = zipEntries(bytes).declared;
  } catch (error) {
    if (!(error instanceof ZipError)) throw error;
  }
  if (declared > limits.maxFiles) throw tooLarge(`The archive holds ${declared} entries, more than ${limits.maxFiles}.`);
  try {
    return checkZip(bytes, {
      noun: ARCHIVE_NOUN,
      maxFiles: limits.maxFiles,
      maxBytes: limits.maxBytes,
      maxFileBytes: limits.maxFileBytes ?? IMPORT_MAX_OTHER_BYTES,
      ...(limits.maxFileBytes === undefined ? { fileLimit: importFileLimit } : {}),
      folders: true,
      accept: artifactFile,
    }).files;
  } catch (error) {
    throw httpRefusal(error);
  }
}

/** `.artifact.json` with `id` in place of the archive's: the shape the daemon writes (`{type, id, release}`), other fields kept. */
/** The `.artifact.json` type of an unpacked folder when it is one of `accepted`, else null. */
async function markerTypeOf(root: string, accepted: readonly string[] | undefined, inspect?: (marker: Record<string, unknown> | null) => void | Promise<void>): Promise<string | null> {
  if (!accepted?.length && !inspect) return null;
  let parsed: Record<string, unknown> | null = null;
  try {
    const value = JSON.parse(await readFile(join(root, '.artifact.json'), 'utf8')) as unknown;
    if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>;
  } catch {
    /* none, or not JSON */
  }
  await inspect?.(parsed);
  return typeof parsed?.type === 'string' && accepted?.includes(parsed.type) ? parsed.type : null;
}

async function stampId(root: string, type: string, id: string): Promise<void> {
  const file = join(root, '.artifact.json');
  let marker: Record<string, unknown> = { type, id, release: null };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) marker = { ...(parsed as Record<string, unknown>), id };
  } catch {
    /* none, or not JSON: a fresh marker */
  }
  await rm(file, { force: true });
  await writeNewFile(file, Buffer.from(`${JSON.stringify(marker, null, 2)}\n`), 0o644);
}

/**
 * Unpacks an artifact archive (what `sendArchive` writes) into `dest`, which must not exist yet.
 * `id`, when given, is written into the folder's `.artifact.json` in place of the archive's. `markerTypes` names types
 * this server does not run that the caller takes (a hosted site's `page`): a folder whose `.artifact.json` says one is
 * that type; anything else unknown is still refused. `inspectMarker` sees the unpacked `.artifact.json` (or null) first
 * and may refuse it by throwing (a site checks a published type's `typeUid`); what it throws is thrown as it is.
 *
 * All entries must share one top folder, whose name is dropped. Folder entries must declare zero bytes and
 * count toward the entry limit. The importer skips them and creates directories only as it writes files.
 * Files need a Unix regular-file mode and a path the export would carry ({@link archiveKeeps}).
 *
 * The importer rejects encrypted entries, absolute paths, `..`, backslashes, NULs, duplicate file names
 * (ignoring case and Unicode normalization) and file/folder conflicts. It checks the declared sizes against
 * `limits` before inflating any file and verifies each file against its declared size. A temporary folder
 * beside `dest` becomes `dest` only once every file is written and the type is known. On failure the importer
 * removes the temporary folder. Refusals are
 * {@link HttpError}s: 400 `invalid_archive` or `not_artifact`, 409 `exists`, 413 `too_large`.
 */
export async function importArchive(
  bytes: Uint8Array,
  dest: string,
  options: { id?: string; limits?: ImportLimits; markerTypes?: readonly string[]; inspectMarker?: (marker: Record<string, unknown> | null) => void | Promise<void> } = {},
): Promise<ImportedArchive> {
  const root = resolve(dest);
  const limits = { maxFiles: options.limits?.maxFiles ?? MAX_ENTRIES, maxBytes: options.limits?.maxBytes ?? MAX_BYTES, ...(options.limits?.maxFileBytes !== undefined ? { maxFileBytes: options.limits.maxFileBytes } : {}) };
  const exists = async (): Promise<boolean> => lstat(root).then(() => true, () => false);
  if (await exists()) throw new HttpError(409, 'exists', `${root} exists already.`);
  if (options.id !== undefined && (typeof options.id !== 'string' || !options.id)) throw new HttpError(400, 'invalid', 'id must be a non-empty string.');
  const entries = checkArchive(bytes, limits);

  await mkdir(dirname(root), { recursive: true });
  const temp = join(dirname(root), `.${basename(root)}.${randomBytes(6).toString('hex')}.import.tmp`);
  await mkdir(temp);
  try {
    let total = 0;
    for (const item of entries) {
      const data = await unpackZipFile(bytes, item);
      total += data.length;
      if (total > limits.maxBytes) throw tooLarge(`The archive unpacks to more than ${limits.maxBytes} bytes.`);
      const file = resolve(temp, ...item.path.split('/'));
      if (!file.startsWith(temp + sep)) throw refuse(`${item.path} would land outside the artifact folder.`);
      await mkdir(dirname(file), { recursive: true });
      await writeNewFile(file, data, item.mode);
    }
    // Loaded here: server.ts imports this module, and modules the sheets and docs types load import it too.
    const { detectType } = await import('./server.ts');
    // A type this server does not run, that the caller does (a page): named by the archive's `.artifact.json` alone,
    // and looked at first, so a page whose db/ holds a built-in type's collection is still the page it says it is.
    const type = (await markerTypeOf(temp, options.markerTypes, options.inspectMarker)) ?? (await detectType(temp));
    if (!type) throw new HttpError(400, 'not_artifact', 'The archive is not an artifact: it holds no known type\'s marker file.');
    if (options.id !== undefined) await stampId(temp, type, options.id);
    if (await exists()) throw new HttpError(409, 'exists', `${root} exists already.`);
    await rename(temp, root);
    return { root, type, files: entries.length, bytes: total };
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    if (error instanceof HttpError) throw error;
    if (error instanceof ZipRefusal) throw httpRefusal(error);
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'ENOTDIR') throw refuse('The archive\'s paths collide with one another.');
    throw error;
  }
}
