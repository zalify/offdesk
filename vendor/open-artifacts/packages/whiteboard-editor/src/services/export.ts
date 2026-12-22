/**
 * Downloads of the whole board: a PNG picture, an animated GIF and an MP4
 * video (while the board has flowing arrows) and the board file (JSON).
 *
 * The Shell's Share panel lists these formats in its Export tab. The board
 * reports availability and progress, and saves the requested file through
 * the host's downloads capability or a browser download. While it works it
 * shows an `Exporting …` notice; a file the host saved (no download shows in
 * the browser) is named with the folder it went to. A file the host did not
 * save is left with the person in the "Export ready" dialog, unless the host
 * does not let them download here, which is all that is said then. Exports
 * are named after the host's own name for the board (`lib/export-title.ts`).
 */

import { uiText } from '../i18n/locale.ts';
import { assertMayExport, DOWNLOADS_WITHHELD_MESSAGE, deliveryNote, handOverExport, saveExport, useExportNotes, type SavedFile, type SaveRefusal } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { PAGE_CARD_TOP_LEVEL, boardPages, hasFlowingArrow, pageAncestors, pageContent, pagePicture, type BoardElement, type ColorScheme, type PageId } from '@openartifactsai/whiteboard-core';
import { boardPngFilename, EXPORT_MAX_PX, exportFrameFor } from '../export/frame.ts';
import type { PageCardFace } from '../export/paint.ts';
import { exportBoardFile, type BoardFileDownload } from '../export/board-file.ts';
import { BOARD_FILE_IMAGE_MAX_SCALE } from '../export/file-budget.ts';
import { exportBoardGif } from '../export/gif.ts';
import { FLOW_GIF_MAX_PX, FLOW_VIDEO_MAX_PX } from '../export/flow-frames.ts';
import { canEncodeBoardVideo, exportBoardMp4 } from '../export/mp4.ts';
import { exportBoardPng } from '../export/png.ts';
import { embedDrawable, shootEmbed } from '../elements/embed-control.ts';
import { boardPictureNotes, pictureNotesTitle, planEmbedShots } from '../lib/embed-shots.ts';
import { exportTitleOf, hostNameAfter, type HostName } from '../lib/export-title.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { usePresence } from '../state/presence.ts';
import { useTheme } from '../state/theme.ts';
import { paintLooksForExport } from './drawing-looks.ts';
import { boardExportFormats, exportingTitle, pageFitsInBoardFile, savedNotice, TOO_MANY_TO_SEND, type VideoSupport } from './export-formats.ts';
import { maybeSession } from './session.ts';
import { onShellCommand, setShellReport } from './shell.ts';

/** Hosts cap a single download at 16 MB. */
const MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
/** Smallest longest edge a picture shrinks to when it is over the download cap. */
const MIN_RETRY_PX = 512;
/** How long a plain download's object URL is kept, ms. */
const OBJECT_URL_LIFETIME_MS = 30_000;

/** The formats this board exports. */
type ExportFormat = 'png' | 'gif' | 'mp4' | 'json';
const EXPORT_FORMATS: readonly string[] = ['png', 'gif', 'mp4', 'json'] satisfies readonly ExportFormat[];
/** The formats that only a board with flowing arrows has. */
const FLOW_FORMATS: readonly string[] = ['gif', 'mp4'] satisfies readonly ExportFormat[];

/** Options of {@link renderBoardPng}. */
export interface RenderBoardPngOptions {
  /** Color scheme of the picture (default: the board's current one). */
  scheme?: ColorScheme;
  /** Draw note authors and face sticker colors and initials (default: yes). */
  showAuthors?: boolean;
  /** Longest edge, pixels (default 4096). */
  maxPx?: number;
  /** Largest file; bigger pictures are drawn again smaller (default 16 MB). */
  maxBytes?: number;
  /** The title in the picture's title bar (default: the board's). */
  title?: string;
}

/** An export is running (one at a time). */
let busy = false;
/** How many web embeds the last board picture left blank. */
let blankEmbeds = 0;

/** The web embeds' pages drawn for a board picture at `scale`, and how many stay blank (see `lib/embed-shots.ts`). */
async function shootEmbeds(elements: readonly BoardElement[], scale: number): Promise<{ shots: Map<string, HTMLCanvasElement>; blank: number }> {
  const { asks, embeds } = planEmbedShots(elements, scale, embedDrawable);
  const shots = new Map<string, HTMLCanvasElement>();
  await Promise.all(
    asks.map(async ({ id, width, height }) => {
      const pixels = await shootEmbed(id, width, height).catch(() => null);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (pixels === null || ctx === null) return;
      [canvas.width, canvas.height] = [pixels.width, pixels.height];
      ctx.putImageData(pixels, 0, 0);
      shots.set(id, canvas);
    }),
  );
  return { shots, blank: embeds - shots.size };
}
/** The notice that a page is too big to send, while it shows. */
let tooManyToast: string | undefined;

/** True when the board has nothing to export. */
function boardIsEmpty(): boolean {
  return useBoard.getState().board.content.elements.length === 0;
}

/** True when the board has an arrow whose dashes flow: only then is there a GIF to make. */
function boardFlows(): boolean {
  return hasFlowingArrow(useBoard.getState().board.content.elements);
}

/**
 * Display names by person id, for face sticker initials: note authors,
 * people on the board now, and the viewer.
 */
export function faceNameResolver(): (personId: string) => string | undefined {
  const names = new Map<string, string>();
  for (const element of useBoard.getState().board.content.elements)
    if (element.type === 'note' && element.authorId !== undefined && element.author !== undefined) names.set(element.authorId, element.author);
  for (const peer of usePresence.getState().peers.values()) names.set(peer.id, peer.name);
  const session = maybeSession();
  if (session) {
    names.set(session.viewer.id, session.viewer.name);
    names.set(session.peerId, session.viewer.name);
  }
  return (personId) => names.get(personId);
}

/** What a card of one of the board's pages shows in a picture of the board, by page (`undefined`: deleted). */
export function pageCardResolver(scheme: ColorScheme): (page: PageId) => PageCardFace | undefined {
  const content = useBoard.getState().whole.content;
  const pages = boardPages(content);
  return (page) => {
    const listed = pages.find((each) => each.id === page);
    if (listed === undefined) return undefined;
    const above = pageAncestors(pages, page).reverse().map((each) => each.name).join(' / ');
    return { title: listed.name, subtitle: above !== '' ? above : PAGE_CARD_TOP_LEVEL, picture: pagePicture(pageContent(content, page).elements, scheme) };
  };
}

/**
 * Renders the whole board as a PNG in the board's current color scheme;
 * `undefined` for an empty board. Drawings in textured looks are painted
 * first (`paintLooksForExport`; those that take too long draw as written). A
 * picture over `maxBytes` is drawn again at three quarters the size until
 * it fits (or gets small).
 */
export async function renderBoardPng(options: RenderBoardPngOptions = {}): Promise<Blob | undefined> {
  const { board } = useBoard.getState();
  if (board.content.elements.length === 0) return undefined;
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const input = {
    elements: board.content.elements,
    title: options.title ?? board.title,
    measures: currentMeasures(),
    scheme: options.scheme ?? useTheme.getState().scheme,
    showAuthors: options.showAuthors ?? true,
    faceName: faceNameResolver(),
    pageCard: pageCardResolver(options.scheme ?? useTheme.getState().scheme),
  };
  const frame = exportFrameFor(input.elements, input.measures, options.maxPx ?? EXPORT_MAX_PX);
  const { shots, blank } = await shootEmbeds(input.elements, frame?.scale ?? 1);
  blankEmbeds = blank;
  const painted = await paintLooksForExport(input.elements, input.scheme, frame?.scale ?? 1);
  try {
    let maxPx = options.maxPx;
    for (;;) {
      const { blob } = await exportBoardPng({ ...input, looks: painted.looks, embedShots: shots, ...(maxPx !== undefined ? { maxPx } : {}) });
      const next = Math.floor((maxPx ?? 4096) * 0.75);
      if (blob.size <= maxBytes || next < MIN_RETRY_PX) return blob;
      maxPx = next;
    }
  } finally {
    painted.release();
    for (const canvas of shots.values()) canvas.width = 0;
  }
}

/**
 * Renders the board's flowing arrows as an animated GIF in the board's
 * current color scheme (framed and painted like {@link renderBoardPng},
 * longest edge 2048 px); `undefined` for a board without flowing arrows.
 * A GIF over `maxBytes` is drawn again at three quarters the size until it
 * fits (or gets small, when the last try is kept whatever its size).
 */
export async function renderBoardGif(options: RenderBoardPngOptions = {}): Promise<Blob | undefined> {
  const { board } = useBoard.getState();
  if (!hasFlowingArrow(board.content.elements)) return undefined;
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const input = {
    elements: board.content.elements,
    title: options.title ?? board.title,
    measures: currentMeasures(),
    scheme: options.scheme ?? useTheme.getState().scheme,
    showAuthors: options.showAuthors ?? true,
    faceName: faceNameResolver(),
    pageCard: pageCardResolver(options.scheme ?? useTheme.getState().scheme),
  };
  let maxPx = options.maxPx ?? FLOW_GIF_MAX_PX;
  const frame = exportFrameFor(input.elements, input.measures, maxPx);
  const painted = await paintLooksForExport(input.elements, input.scheme, frame?.scale ?? 1);
  try {
    for (;;) {
      const next = Math.floor(maxPx * 0.75);
      const last = next < MIN_RETRY_PX;
      const { blob } = await exportBoardGif({ ...input, looks: painted.looks, maxPx, ...(last ? {} : { maxBytes }) });
      if (blob) return blob;
      maxPx = next;
    }
  } finally {
    painted.release();
  }
}

/**
 * Renders the board's flowing arrows as a silent MP4 video in the board's
 * current color scheme (framed and painted like {@link renderBoardPng},
 * longest edge 1920 px): 12 loops of the flow, 6 seconds; `undefined` for
 * a board without flowing arrows. A video over `maxBytes` is made once more
 * at three quarters the size, and that one is kept whatever its size.
 * Rejects with the encoder's message when the browser cannot make it.
 */
export async function renderBoardMp4(options: RenderBoardPngOptions = {}): Promise<Blob | undefined> {
  const { board } = useBoard.getState();
  if (!hasFlowingArrow(board.content.elements)) return undefined;
  const maxBytes = options.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const input = {
    elements: board.content.elements,
    title: options.title ?? board.title,
    measures: currentMeasures(),
    scheme: options.scheme ?? useTheme.getState().scheme,
    showAuthors: options.showAuthors ?? true,
    faceName: faceNameResolver(),
    pageCard: pageCardResolver(options.scheme ?? useTheme.getState().scheme),
  };
  const maxPx = options.maxPx ?? FLOW_VIDEO_MAX_PX;
  const frame = exportFrameFor(input.elements, input.measures, maxPx);
  const painted = await paintLooksForExport(input.elements, input.scheme, frame?.scale ?? 1);
  try {
    const { blob } = await exportBoardMp4({ ...input, looks: painted.looks, maxPx });
    if (blob.size <= maxBytes) return blob;
    return (await exportBoardMp4({ ...input, looks: painted.looks, maxPx: Math.floor(maxPx * 0.75) })).blob;
  } finally {
    painted.release();
  }
}

/** Keeps a drawing's texture in both the preview and its embedded picture. */
export async function renderBoardFile(title?: string): Promise<BoardFileDownload> {
  const { board, page } = useBoard.getState();
  const measures = currentMeasures();
  const painted = await paintLooksForExport(board.content.elements, 'light', BOARD_FILE_IMAGE_MAX_SCALE);
  try {
    return await exportBoardFile({ board: title === undefined ? board : { ...board, title }, page, measures, looks: painted.looks });
  } finally {
    painted.release();
  }
}

/** What is known of the host's own name for the board (see `lib/export-title.ts`). */
let hostName: HostName | null = null;

/** Asks the host what it calls the board now; a host that cannot say leaves what was known. */
async function askHostName(): Promise<void> {
  const artifact = maybeSession()?.artifact;
  if (!artifact) return;
  try {
    hostName = hostNameAfter(hostName, await artifact.title());
  } catch {
    // The board's own title names the export.
  }
}

/** The title the next export is named after. */
function exportTitle(): string {
  const next = exportTitleOf(hostName, useBoard.getState().board.title);
  hostName = next.known;
  return next.title;
}

/** Builds a format's file: its name and bytes; `undefined` for an empty board. */
async function produce(format: ExportFormat): Promise<{ name: string; data: Blob } | undefined> {
  const { board } = useBoard.getState();
  if (board.content.elements.length === 0) return undefined;
  const title = exportTitle();
  if (format === 'png') {
    const data = await renderBoardPng({ title });
    return data ? { name: boardPngFilename(title), data } : undefined;
  }
  if (format === 'gif') {
    const data = await renderBoardGif({ title });
    return data ? { name: boardPngFilename(title, 'gif'), data } : undefined;
  }
  if (format === 'mp4') {
    const data = await renderBoardMp4({ title });
    return data ? { name: boardPngFilename(title, 'mp4'), data } : undefined;
  }
  const { name, data } = await renderBoardFile(title);
  return { name, data };
}

/** Says that a file is saved: the host's save shows no download in the browser (see `savedNotice`). */
export function sayExportSaved(name: string, saved: SavedFile): void {
  const notice = savedNotice(name, saved);
  if (notice) toast.add(notice);
}

/** The notice listing what the last board picture left out, while it shows. */
let notesToast: string | undefined;

/** Takes down the notice of the last picture's notes. */
function closeExportNotes(): void {
  if (notesToast !== undefined) toast.close(notesToast);
  notesToast = undefined;
}

/** One notice for what an export left out, in place of the last one; it stays, and its Details lists every note. */
function showExportNotes(notes: readonly string[]): void {
  closeExportNotes();
  const title = pictureNotesTitle([...new Set(notes)]);
  if (title === undefined) return;
  notesToast = toast.add({ title, timeout: 0, actionProps: { children: uiText('Details'), onClick: () => useExportNotes.getState().show(notes) } });
}

/**
 * A file the host did not save. Not this person's to download: said, and the Shell hears it was declined. Anything
 * else: the file goes to the "Export ready" dialog with what the picture left out under it, and the Shell hears it
 * was declined too, so it does not report a failure over the dialog.
 */
function deliverRefused(request: string, file: { name: string; data: Blob }, refusal: SaveRefusal, notes: readonly string[]): void {
  const shell = maybeSession()?.shell;
  if (refusal === 'withheld') {
    toast.add({ title: DOWNLOADS_WITHHELD_MESSAGE });
    shell?.exportState(request, 'declined', DOWNLOADS_WITHHELD_MESSAGE);
    return;
  }
  const delivered = { ...file, refusal, ...(notes.length > 0 ? { warning: [...new Set(notes)].join(' ') } : {}) };
  handOverExport(delivered, OBJECT_URL_LIFETIME_MS);
  shell?.exportState(request, 'declined', deliveryNote(delivered, false)?.lead);
}

/** Runs a Shell `export_format` request, reporting each step back to the Shell. */
async function runShellExport(request: string, format: string, variant: string | undefined): Promise<void> {
  const shell = maybeSession()?.shell;
  if (!shell) return;
  if (!EXPORT_FORMATS.includes(format) || variant !== undefined || boardIsEmpty() || (FLOW_FORMATS.includes(format) && !boardFlows()) || (format === 'mp4' && videoSupport === 'no')) {
    // Unknown formats, variants, the formats disabled on an empty board, a GIF or video of a board that does not
    // move, and a video in a browser that cannot make one.
    shell.exportState(request, 'unsupported');
    return;
  }
  if (busy) {
    shell.exportState(request, 'busy');
    return;
  }
  if (format === 'json' && !pageFitsInBoardFile(useBoard.getState().board.content.elements)) {
    if (tooManyToast !== undefined) toast.close(tooManyToast);
    tooManyToast = toast.add({ title: TOO_MANY_TO_SEND, timeout: 0 });
    shell.exportState(request, 'declined', TOO_MANY_TO_SEND);
    return;
  }
  busy = true;
  shell.exportState(request, 'started');
  if (format === 'png') closeExportNotes();
  // The Shell closes its panel on the click and says nothing more unless the export fails. A board with large
  // pictures takes seconds to draw, so the board says it is at work; and a file the host saved shows no download in
  // the browser, so the board says where it went.
  const progress = toast.add({ title: exportingTitle(format), timeout: 0 });
  try {
    await assertMayExport(maybeSession()?.downloads);
    await askHostName();
    const file = await produce(format as ExportFormat);
    if (!file) {
      shell.exportState(request, 'declined', FLOW_FORMATS.includes(format) ? uiText('The board has no flowing arrows.') : uiText('The board is empty.'));
      return;
    }
    const notes = format === 'png' ? boardPictureNotes(blankEmbeds, boardPages(useBoard.getState().whole.content).length > 1) : [];
    const answer = await saveExport(maybeSession()?.downloads, file.name, file.data, OBJECT_URL_LIFETIME_MS);
    if ('refusal' in answer) {
      if (answer.refusal === 'cancelled') return shell.exportState(request, 'declined');
      deliverRefused(request, file, answer.refusal, notes);
      return;
    }
    shell.exportState(request, 'done');
    sayExportSaved(file.name, answer.saved);
    if (format === 'png') showExportNotes(notes);
  } catch (error) {
    shell.exportState(request, 'failed', error instanceof Error ? error.message : String(error));
  } finally {
    toast.close(progress);
    busy = false;
  }
}

/** Whether this browser encodes video, once asked; the asking starts when a board first flows. */
let videoSupport: VideoSupport = 'unknown';
let videoProbe: Promise<void> | undefined;

/** Asks the browser once whether it can make a video, then lists the formats again. */
function probeVideo(): void {
  videoProbe ??= canEncodeBoardVideo().then((yes) => {
    videoSupport = yes ? 'yes' : 'no';
    if (reporting) reportFormats();
  });
}

/** The formats are being reported to the Shell. */
let reporting = false;

/**
 * Reports the export formats to the Shell, disabled while the board is
 * empty; the GIF and the video only while it has flowing arrows, the video
 * disabled in a browser that cannot make one.
 */
function reportFormats(): void {
  const empty = boardIsEmpty();
  const flows = boardFlows();
  if (flows) probeVideo();
  setShellReport({ formats: boardExportFormats({ empty, flows, video: videoSupport }), exports: false, hasContent: !empty });
}

/**
 * Offers the board's exports to the Shell: reports the formats (again
 * whenever the board becomes empty or not, and gains or loses its last
 * flowing arrow) and answers `export_format` requests. Returns a stop
 * function.
 */
export function startExport(): () => void {
  reporting = true;
  reportFormats();
  const unsubscribe = useBoard.subscribe((state, previous) => {
    const elements = state.board.content.elements;
    const before = previous.board.content.elements;
    if (elements === before) return;
    if ((elements.length === 0) !== (before.length === 0) || hasFlowingArrow(elements) !== hasFlowingArrow(before)) reportFormats();
  });
  const stopCommands = onShellCommand((command) => {
    if (command.cmd === 'export_format') void runShellExport(command.request, command.format, command.variant);
  });
  return () => {
    reporting = false;
    unsubscribe();
    stopCommands();
    setShellReport({ formats: undefined, exports: undefined, hasContent: undefined });
  };
}
