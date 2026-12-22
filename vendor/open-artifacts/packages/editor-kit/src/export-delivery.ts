/**
 * An export the host did not save. A refusal that is the person's lot (the host does not let them download here) is
 * said and nothing more; any other leaves the file with the person: the "Export ready" dialog lists it
 * ({@link useExportDelivery}), to download again or drag out of the window. The words each case gets live here too.
 * No DOM until a function that saves is called.
 */

import { uiFormat, uiLocale, uiText } from './language.ts';
import { create } from 'zustand';
import { type DownloadsCapability } from '@openartifactsai/runtime';
import { assertMayExport, browserDownload, saveFile, type SavedFile } from './downloads.ts';

/** Said when the host does not let this person download from the artifact. It is not a failure. */
export const DOWNLOADS_WITHHELD_MESSAGE = uiText('Downloads aren\u2019t available to you for this artifact.');

const DRAG_INSTEAD = uiText('Drag the file out of this window onto your desktop or a folder instead (Chrome or Edge; may not work in the desktop app).');

/** The words of the "Export ready" dialog and of what it says when a file is downloaded from it. */
export const DELIVERY_WORDS = {
  /** The dialog's title for `count` files. */
  title: (count: number): string => (count === 1 ? uiText('Export ready') : uiFormat`${count} exports ready`),
  /** A file's size on its row. */
  size: (bytes: number): string => `${Math.max(1, Math.round(bytes / 1024))} KB`,
  download: uiText('Download'),
  downloading: uiText('Downloading\u2026'),
  dragOut: uiText('Drag out\u2026'),
  dragTip: uiText('Drag this out of the window onto your desktop or a folder (Chrome or Edge; may not work in the desktop app).'),
  dragInstead: DRAG_INSTEAD,
  /** The file was handed to the browser because the host has no save of its own. */
  saveFromHere: uiText('If the download didn\u2019t start, save it from here.'),
  notSaved: uiText('The save didn\u2019t go through. Try Download again'),
  tooLargeHere: uiText('This file is too large to download here'),
  /** After a browser download from the dialog, which cannot tell whether it started. */
  noDownloadStarted: uiFormat`If no download started: ${DRAG_INSTEAD}`,
  /** The host would not take a file this large; `bytes` are shown in MB, rounded up to a tenth. */
  hostTooLarge: (name: string, bytes: number): string => uiFormat`This host wouldn\u2019t save ${name} at ${(Math.ceil((bytes / 1_048_576) * 10) / 10).toLocaleString(uiLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })} MB.`,
} as const;

/** Why the host did not save a file. */
export type SaveRefusal =
  /** The host does not let this person download here. */
  | 'withheld'
  /** The host keeps no save of its own: the browser downloads the file. */
  | 'no_host_save'
  /** The host would not take a file this large. */
  | 'too_large'
  | 'rejected_extension'
  | 'extension_not_enabled'
  | 'host_unavailable'
  /** The save did not go through; asking again may work. */
  | 'not_saved';

/** A cancellation is final for this attempt. It leaves earlier offers alone. */
export function downloadCancelled(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  if ('name' in error && error.name === 'AbortError') return true;
  return 'code' in error && (error.code === 'declined' || error.code === 'aborted');
}

/** Host replies may cross frames or come from an older server. */
export function saveRefusal(error: unknown): SaveRefusal {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'not_saved';
  switch (error.code) {
    case 'not_granted':
    case 'not_writer':
      return 'withheld';
    case 'unsupported':
      return 'no_host_save';
    case 'invalid':
      return 'too_large';
    case 'host_unavailable':
    case 'rejected_extension':
    case 'extension_not_enabled':
    case 'too_large':
      return error.code;
    default:
      return 'not_saved';
  }
}

/** One file of the "Export ready" dialog. */
export interface DeliveredFile {
  name: string;
  data: Blob;
  /** Why the host did not save it, the last time it was asked. */
  refusal: SaveRefusal;
  /** What the export could not do as asked, shown under the file. */
  warning?: string;
  /** List only pending downloads. By default all files in a batch remain available for another download. */
  removeOnSave?: boolean;
}

/** What the dialog says about its last file: a first line, and a second one with another way to get the file. */
export interface DeliveryNote {
  lead: string;
  hint?: string;
}

/** What the dialog says about its last file. Only suggest dragging where it is available. */
export function deliveryNote(file: DeliveredFile | null, touch: boolean): DeliveryNote | undefined {
  if (file === null) return undefined;
  const advice = (lead: string): DeliveryNote => touch ? { lead } : { lead, hint: DRAG_INSTEAD };
  switch (file.refusal) {
    case 'withheld': return { lead: DOWNLOADS_WITHHELD_MESSAGE };
    case 'no_host_save': return { lead: DELIVERY_WORDS.saveFromHere };
    case 'host_unavailable': return { lead: uiText('This app can\u2019t save files. Open this page in a web browser or on a computer, then try again.') };
    case 'not_saved': return advice(DELIVERY_WORDS.notSaved);
    case 'too_large': return advice(DELIVERY_WORDS.hostTooLarge(file.name, file.data.size));
    case 'rejected_extension':
    case 'extension_not_enabled': {
      const suffix = /\.[^.\\/]+$/.exec(file.name)?.[0];
      const kind = suffix ? uiFormat`${suffix} files` : uiText('this file type');
      return advice(file.refusal === 'rejected_extension' ? uiFormat`This host can\u2019t save ${kind}.` : uiFormat`This host can\u2019t save ${kind} yet.`);
    }
  }
}

/** Why a row's Download is off, if a repeat request would fail. */
export function downloadBlocked(file: DeliveredFile, hostSaves: boolean): string | undefined {
  if (file.refusal === 'withheld') return DOWNLOADS_WITHHELD_MESSAGE;
  if (!hostSaves || file.refusal === 'not_saved' || file.refusal === 'no_host_save') return undefined;
  return deliveryNote(file, true)?.lead;
}

export function canDragOut(file: DeliveredFile, hostRefused: boolean): boolean {
  return !hostRefused && file.refusal !== 'withheld' && file.refusal !== 'host_unavailable';
}

export function downloadFailedWords(refusal: Exclude<SaveRefusal, 'withheld' | 'no_host_save'>): string {
  switch (refusal) {
    case 'too_large': return DELIVERY_WORDS.tooLargeHere;
    case 'not_saved': return DELIVERY_WORDS.notSaved;
    case 'host_unavailable': return uiText('This app can\u2019t save files.');
    default: return uiText('This host can\u2019t save this file type.');
  }
}

/** The `DownloadURL` drag data that lets Chrome and Edge save a dragged file: `<type>:<name>:<url>`. */
export function dragDownloadData(type: string, name: string, url: string): string {
  return `${type || 'application/octet-stream'}:${name}:${url}`;
}

/** How a Download from the dialog went. */
export type DeliveryAnswer = 'saved' | SaveRefusal;

/** The "Export ready" dialog. */
export interface ExportDeliveryState {
  files: readonly DeliveredFile[];
  open: boolean;
  /** Show a Details action instead of interrupting an edit. */
  deferred: boolean;
  /** The file the dialog speaks of: the last handed over, or the last the host refused again. */
  last: DeliveredFile | null;
  /** The host's last answer to this person was a withheld download: nothing is offered for dragging out. */
  hostRefused: boolean;
  /** Opens the dialog with `file`; while it is open, the file joins the list in place of one of the same name. */
  handOver(file: DeliveredFile, defer?: boolean): void;
  /**
   * After a Download from the dialog: a saved file is done (the dialog closes when it was the only one), a withheld
   * one closes the dialog, any other refusal becomes the file's reason.
   */
  answered(file: DeliveredFile, answer: DeliveryAnswer): void;
  setOpen(open: boolean): void;
  /** The dialog is gone: a closed one forgets its files. */
  settled(): void;
  /** Keeps the host's last answer (`null`: it saved the file). A host with no save says nothing about the person. */
  heardHost(refusal: SaveRefusal | null, name?: string): void;
}

const closed = { open: false, deferred: false, last: null, files: [] };

export const useExportDelivery = create<ExportDeliveryState>()((set, get) => ({
  ...closed,
  hostRefused: false,
  handOver: (file, defer = false) => {
    const { files, open, deferred, hostRefused } = get();
    if (hostRefused || file.refusal === 'withheld') return;
    const keep = open || deferred ? files.filter((item) => item.name !== file.name) : [];
    set({ open: open || !defer, deferred: !open && defer, files: [...keep, file], last: file });
  },
  answered: (file, answer) => {
    const { files } = get();
    if (!files.includes(file)) return;
    if (answer === 'withheld') return set({ ...closed, hostRefused: true });
    if (answer === 'saved') {
      if (files.length === 1) return set({ open: false });
      if (!file.removeOnSave) {
        if (get().last === file) set({ last: null });
        return;
      }
      const remaining = files.filter((item) => item !== file);
      return set({ files: remaining, last: remaining.at(-1) ?? null });
    }
    const refused: DeliveredFile = { ...file, refusal: answer };
    set({ last: refused, files: files.map((each) => (each === file ? refused : each)) });
  },
  setOpen: (open) => set({ open, deferred: false }),
  settled: () => {
    if (!get().open && !get().deferred) set(closed);
  },
  heardHost: (refusal, name) => {
    if (refusal === 'withheld') return set({ ...closed, hostRefused: true });
    if (refusal === 'no_host_save') return;
    const state = get();
    if (refusal === null && state.deferred && name !== undefined) {
      const files = state.files.filter((item) => item.name !== name);
      set({ hostRefused: false, deferred: files.length > 0, files, last: files.at(-1) ?? null });
    } else set({ hostRefused: false });
  },
}));

/** A host save: the file saved, or why not. */
export type HostSaveAnswer = { saved: SavedFile } | { refusal: SaveRefusal | 'cancelled' };

/**
 * Saves `data` as {@link saveFile} does, telling a refusal by its kind instead of rejecting, and keeps the host's
 * answer for the dialog.
 */
export async function saveExport(downloads: DownloadsCapability | null | undefined, name: string, data: Blob, keepMs?: number): Promise<HostSaveAnswer> {
  try {
    if (downloads?.allowed === false) {
      useExportDelivery.getState().heardHost('withheld');
      return { refusal: 'withheld' };
    }
    await assertMayExport(downloads);
    const saved = await saveFile(downloads, name, data, keepMs);
    useExportDelivery.getState().heardHost(null, name);
    return { saved };
  } catch (error) {
    if (downloadCancelled(error)) return { refusal: 'cancelled' };
    const reason = saveRefusal(error);
    // A managed download must never fall through to an unguarded browser link.
    const refusal = reason === 'no_host_save' && downloads?.browser ? 'host_unavailable' : reason;
    useExportDelivery.getState().heardHost(refusal);
    return { refusal };
  }
}

/**
 * Leaves a file the host did not save with the person: a host with no save of its own gets the browser to download
 * it first; either way the "Export ready" dialog opens with it. A withheld file is not handed over: the person is
 * told {@link DOWNLOADS_WITHHELD_MESSAGE} instead.
 */
export function handOverExport(file: DeliveredFile & { refusal: Exclude<SaveRefusal, 'withheld'> }, keepMs?: number, defer = false): void {
  if (useExportDelivery.getState().hostRefused) return;
  if (file.refusal === 'no_host_save') browserDownload(file.name, file.data, keepMs);
  useExportDelivery.getState().handOver(file, defer);
}
