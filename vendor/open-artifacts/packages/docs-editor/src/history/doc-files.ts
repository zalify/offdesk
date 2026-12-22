/** The panel's Files: the doc's uploads as the server lists them, their words, and which of them may be deleted. */

import { IMAGE_TYPES } from '../images/geometry.ts';

/** `in`: a tab shows it; `deleted-tab`: only a deleted tab does; `none`: nothing does. */
export type FileUse = 'in' | 'deleted-tab' | 'none';

export interface DocFile {
  id: string;
  contentType: string;
  bytes: number | null;
  by: string | null;
  addedAt: string | null;
  use: FileUse;
  /** From when it may be deleted (server time, ms); 0 when it is not held back. */
  settlesAt: number;
}

export interface FilesListing {
  files: DocFile[];
  charts?: boolean;
  /** Who is asking, and whether they may delete anyone's file (else only their own). */
  viewer: string;
  owner: boolean;
  /** Whether this person may change the doc at all (else the list is only to look at). */
  edit: boolean;
  /** The server's clock less the page's when the list was read. */
  ahead: number;
}

export const FILES_WORDS = {
  notIn: 'Not in this document',
  inDoc: 'In this document',
  onlyYours: 'You can only delete files you added.',
  othersOpen: 'Anyone who can edit can still open these files.',
  deleteAll: 'Delete all',
  deleteSome: (n: number) => `Delete ${n} files`,
  deleteForEveryone: 'Delete for everyone',
  tooNew: 'Files added in the last 10 minutes can’t be deleted yet.',
  confirmOne: 'Delete file?',
  confirmMany: (n: number) => `Delete ${n} files?`,
  explainOne: 'This deletes it for everyone and can’t be undone. Earlier versions and deleted tabs that used it will show a placeholder.',
  explainMany: 'This deletes them for everyone and can’t be undone. Earlier versions and deleted tabs that used them will show a placeholder.',
  exceptData: 'Files that a chart or widget could use aren’t included.',
  explainData: 'This deletes it for everyone and can’t be undone. Charts, widgets, earlier versions, and deleted tabs that use it will lose it.',
  toDelete: 'Files to delete',
  deleting: 'Deleting…',
  deletingNth: (nth: number, n: number) => `Deleting ${nth} of ${n}…`,
  deletedOne: 'File deleted',
  deletedMany: (n: number) => `${n} files deleted`,
  empty: 'Images, videos, and other files added to this document will appear here.',
  failed: 'Couldn’t load files.',
  unavailable: 'Files aren’t available here.',
  loading: 'Loading files',
  inDeletedTab: 'Used in a deleted tab',
} as const;

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

/** Why some files were left, by what stopped the run. */
export const FILES_LEFT = {
  inUse: (n: number) => (n === 1 ? `${n} file may be in use, so it wasn’t deleted.` : `${n} files may be in use, so they weren’t deleted.`),
  notYours: (n: number) => `Couldn’t delete ${files(n)}. You can only delete files you added.`,
  unsaved: (n: number) => `Your latest changes aren’t saved yet, so ${files(n)} ${n === 1 ? 'wasn’t' : 'weren’t'} deleted. Try again in a moment.`,
  left: (n: number) => `Deleting stopped. ${files(n)} ${n === 1 ? 'wasn’t' : 'weren’t'} deleted.`,
  refused: (n: number) => `Couldn’t delete ${files(n)}. Refresh the page to check that you can still edit.`,
  failed: (n: number) => `Couldn’t delete ${files(n)}. Try again.`,
} as const;

export type FileKind = 'image' | 'video' | 'spreadsheet' | 'data' | 'document' | 'file';

export function fileKind(contentType: string): FileKind {
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type === 'text/csv' || type.includes('spreadsheet')) return 'spreadsheet';
  if (type === 'application/json') return 'data';
  if (type.includes('wordprocessingml') || type === 'application/pdf' || type === 'text/plain' || type === 'text/markdown') return 'document';
  return 'file';
}

export const KIND_WORDS: Record<FileKind, string> = { image: 'Image', video: 'Video', spreadsheet: 'Spreadsheet', data: 'Data file', document: 'Document', file: 'File' };

/** "12 KB" below a megabyte (never "0 KB"), else "1.4 MB" (whole megabytes from 10). */
export function sizeWords(bytes: number, locale?: string): string {
  if (bytes < 999_500) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.max(1, bytes / 1000))} KB`;
  const mb = bytes / 1_000_000;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: mb < 9.95 ? 1 : 0 }).format(mb)} MB`;
}

/** The first line of a row: its kind, and its size when known. */
export function fileLine(file: DocFile, locale?: string): string {
  const kind = KIND_WORDS[fileKind(file.contentType)];
  return file.bytes === null ? kind : `${kind} · ${sizeWords(file.bytes, locale)}`;
}

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** "Added 3:04 PM [by Ada]", "Added yesterday", "Added Monday", "Added Mar 5" (with the year when not this one). */
export function addedWords(at: string | null, who: string | null, now: Date = new Date(), locale?: string): string | null {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const by = who ? ` by ${who}` : '';
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return `Added ${date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}${by}`;
  if (days === 1) return `Added yesterday${by}`;
  const day =
    days < 7
      ? date.toLocaleDateString(locale, { weekday: 'long' })
      : date.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  return `Added ${day}${by}`;
}

/** Whether this person may delete the file at all: nothing shows it, and it is theirs unless they may delete anyone's. */
export const mayDelete = (file: DocFile, listing: Pick<FilesListing, 'viewer' | 'owner' | 'edit'>): boolean => listing.edit && file.use !== 'in' && (listing.owner || file.by === listing.viewer);

export function mayFeedChart(file: DocFile, listing: FilesListing): boolean {
  const mime = file.contentType.toLowerCase().split(';')[0]!.trim();
  return !!listing.charts && !IMAGE_TYPES.has(mime) && !mime.startsWith('video/');
}

/** Data files can still be removed individually after the reader has seen the warning. */
export function bulkChoice(listing: FilesListing, now = Date.now()): { ready: DocFile[]; skippedData: boolean } {
  const eligible = listing.files.filter(file => mayDelete(file, listing) && settled(file, listing, now));
  const ready = eligible.filter(file => !mayFeedChart(file, listing));
  return { ready, skippedData: ready.length !== eligible.length };
}

/** Whether the file has waited long enough since it was added. */
export const settled = (file: DocFile, listing: Pick<FilesListing, 'ahead'>, now = Date.now()): boolean => now + listing.ahead >= file.settlesAt;

/** A row's delete button: none, waiting out the minutes after it was added, ready, or held while a delete runs. */
export type BinState = 'later' | 'ready' | 'busy' | undefined;

export function binState(file: DocFile, listing: FilesListing, busy: boolean, now = Date.now()): BinState {
  if (!mayDelete(file, listing)) return undefined;
  if (!settled(file, listing, now)) return 'later';
  return busy ? 'busy' : 'ready';
}

/** The two sections: what nothing in the tabs shows (first), and what they do. */
export function fileSections(list: readonly DocFile[]): { notIn: DocFile[]; inDoc: DocFile[] } {
  return { notIn: list.filter(file => file.use !== 'in'), inDoc: list.filter(file => file.use === 'in') };
}

/** When the next held-back file may be deleted (page time), or null. */
export function nextSettle(listing: FilesListing, now = Date.now()): number | null {
  const times = listing.files.filter(file => file.use !== 'in' && !settled(file, listing, now)).map(file => file.settlesAt - listing.ahead);
  return times.length ? Math.min(...times) : null;
}

/** What the server said about one delete. */
export type DeleteVerdict = 'deleted' | 'absent' | 'in_use' | 'not_uploader' | 'unsaved' | 'refused' | 'failed';

/** How a run of deletes went, and what the page says about it. */
export interface DeleteTally {
  deleted: number;
  absent: number;
  inUse: number;
  notYours: number;
  /** What stopped the run early, if anything; the files after it were not tried. */
  stopped: 'unsaved' | 'left' | 'refused' | 'failed' | null;
  total: number;
}

export function deleteToasts(tally: DeleteTally): Array<{ title: string; type: 'success' | 'error' | 'info' }> {
  const out: Array<{ title: string; type: 'success' | 'error' | 'info' }> = [];
  const left = tally.total - tally.deleted - tally.absent - tally.inUse - tally.notYours;
  if (tally.inUse > 0) out.push({ title: FILES_LEFT.inUse(tally.inUse), type: 'info' });
  if (tally.notYours > 0) out.push({ title: FILES_LEFT.notYours(tally.notYours), type: 'error' });
  if (left > 0) out.push({ title: FILES_LEFT[tally.stopped ?? 'failed'](left), type: 'error' });
  if (tally.deleted > 0) out.push({ title: tally.deleted === 1 ? FILES_WORDS.deletedOne : FILES_WORDS.deletedMany(tally.deleted), type: 'success' });
  return out;
}

/** The server's refusal codes, as the run counts them. */
export function verdictOf(code: string | null): DeleteVerdict {
  if (code === null) return 'deleted';
  if (code === 'absent' || code === 'in_use' || code === 'not_uploader') return code;
  // Added again by someone meanwhile: still too new, so held back like a file in use.
  if (code === 'too_new') return 'in_use';
  if (code === 'not_writer' || code === 'not_your_session') return 'refused';
  return 'failed';
}

/** The listing as the server answers it (`read project`, payload `{kind: 'files'}`). */
export function readListing(answer: Record<string, unknown>, pageNow = Date.now()): FilesListing {
  const list = Array.isArray(answer.files) ? answer.files : [];
  const out: DocFile[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== 'string') continue;
    const use = item.use === 'in' || item.use === 'deleted-tab' ? item.use : 'none';
    out.push({
      id: item.id,
      contentType: typeof item.contentType === 'string' ? item.contentType : 'application/octet-stream',
      bytes: typeof item.bytes === 'number' ? item.bytes : null,
      by: typeof item.by === 'string' ? item.by : null,
      addedAt: typeof item.addedAt === 'string' ? item.addedAt : null,
      use,
      settlesAt: typeof item.settlesAt === 'number' ? item.settlesAt : 0,
    });
  }
  return {
    files: out,
    charts: answer.charts === true,
    viewer: typeof answer.viewer === 'string' ? answer.viewer : '',
    owner: answer.owner === true,
    edit: answer.edit === true,
    ahead: typeof answer.now === 'number' ? answer.now - pageNow : 0,
  };
}
