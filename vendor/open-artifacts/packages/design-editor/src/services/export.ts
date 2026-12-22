/**
 * Exports requested by the global frame shell. Formats include PNG at 1× / 2×
 * (or at a screen width, full length), JPEG at 1× / 2×, PDF (one page per
 * artboard at its own size; a Flow artboard — `print: "flow"` — laid out at
 * its paper's width and cut into paper pages; every page with a selectable
 * text layer, its web links and an outline bookmark per artboard), the
 * artboard's HTML with what it uses as a .zip or as one self-contained file,
 * a frameless HTML page for Figma's capture extension, every artboard of the
 * page as one PDF or a .zip of PNGs, and the entire project as .zip files
 * (split when it is large) with an index and a README.
 *
 * Each export renders the artboard in a hidden frame at the requested size.
 * Preview-width PNGs use the width selected in the focused view.
 *
 * Packing (PNG re-compression, PDF assembly, zip) runs in the export Worker
 * (`@openartifactsai/wasm-export`), so only rendering each artboard happens
 * on the page's thread.
 *
 * The Shell's Export tab runs the same exports ({@link runJob}); the formats
 * it lists come from `lib/export-formats.ts`.
 */

import { finishAnimations } from '../lib/reduced-motion.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { SUPPORT_SCRIPT_TAG, supportScriptTag, escapeAttribute, escapeText, type BoardBoot } from '@openartifactsai/dc';
import { boardsOnPage, pageOf, serializeCanvas, type BoardEntry } from '@openartifactsai/design-core';
import { announce, assertMayExport, saveFile } from '@openartifactsai/editor-kit';
import { beginExport, exportSignal, finishExport, progress, reading, writing } from '../state/export-progress.ts';
export { exportBusy } from '../state/export-progress.ts';
import { toast } from '@openartifactsai/ui';
import { contentBottom, groupLines, maxCaptureScale } from '@openartifactsai/export-kit';
import { buildPdf, optimizePng, packZip, PT_PER_PX, type PdfPage, type ZipEntry } from '@openartifactsai/wasm-export';
import { ExportFonts } from '../lib/export-fonts.ts';
import { blankTail, blankTailNotice, exportNotesTitle, fontsLeftOutNote, fontSubstitutionNote, type BlankTail } from '../lib/export-notices.ts';
import { FAILED, INCOMPLETE, keptInProjectZip, runsCodeInFolder, leftOutNotice, OVER_LIMIT, planZipParts, PREPARING, preparingPart, PROJECT_ZIP_LIMITS, projectReadme, readmeName, savedAll, savedSome, UNREADABLE, WAITING, zipPartName, type LeftOut } from '../lib/project-zip.ts';
import { exportStem, fileName, pngNames } from '../lib/export-names.ts';
import type { ExportJob } from '../lib/export-formats.ts';
import { assetName, blobRefs, canvasIndexHtml, dataUrl, exportReadme, relativePath, rewriteRefs, standaloneCanvas, standaloneDocument, TEXT_FILE, type ExportedBoard } from '../lib/export-html.ts';
import { componentFiles, dirOf, frameDocument } from '../lib/frame.ts';
import { flowPages, flowPaper, type PageSlice } from '../lib/pagination.ts';
import { readUploadFiles, SKIP_REASONS, type ReadUpload } from '../lib/upload-reader.ts';
import { pageBookmark, pageLinks, pageRuns } from '../lib/pdf-text.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { useExportNotes } from '../state/export-notes.ts';
import { captureFigmaHtml, captureLimits, pageImage } from './capture.ts';
import { documentBackground, documentBands, documentHeight, documentKeepBlocks, documentLinks, documentWords } from './print.ts';
import { artifactPath, projectPath, session } from './session.ts';
import { unfoldPage } from '../lib/unfold-page.ts';

/* --------------------------------- sizes ---------------------------------- */

/** One PNG size of an artboard. */
export interface ScaleOption {
  scale: number;
  width: number;
  height: number;
  fits: boolean;
}

/** The PNG sizes of an artboard (1× and 2×), and whether each can be captured. */
export function pngOptions(width: number, height: number): ScaleOption[] {
  const max = maxCaptureScale(width, height, captureLimits());
  return [1, 2].map((scale) => ({ scale, width: Math.round(width * scale), height: Math.round(height * scale), fits: scale <= max + 1e-9 }));
}

/** Artboards of a page in canvas position order (rows, top to bottom, then left to right). */
export function pageArtboards(page: string | null): string[] {
  return inCanvasOrder(boardsOnPage(useDocument.getState().canvas, page));
}

/** Artboards in canvas position order: rows, top to bottom, then left to right. */
function inCanvasOrder(paths: string[]): string[] {
  const { boards } = useDocument.getState().canvas;
  return paths.sort((a, b) => boards[a]!.y - boards[b]!.y || boards[a]!.x - boards[b]!.x);
}

/** The page an artboard is on. */
export function pageOfBoard(path: string): string | null {
  const { canvas } = useDocument.getState();
  const entry = canvas.boards[path];
  return entry ? pageOf(canvas, entry) : null;
}

/* ------------------------------ hidden frames ------------------------------ */

/** Absolute URLs the frame document needs (as BoardFrame). */
const urls = () => ({ runtime: new URL('support.js', location.href).toString(), project: new URL('project/', location.href).toString() });

const BOOT_TIMEOUT = 15000;

/**
 * Renders an artboard in a hidden frame of `width` × `height` and runs
 * `capture` on its document once it settled. `fullLength` unfolds the page
 * (see {@link unfoldPage}) and grows the frame to its full height first.
 */
async function withBoard<T>(path: string, size: { width: number; height: number; fullLength?: boolean }, capture: (doc: Document, width: number, height: number) => Promise<T>): Promise<T> {
  const source = useDocument.getState().boards[path]?.source;
  if (source == null) throw new Error(uiText('The artboard has not loaded.'));
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  // In the viewport (browsers pause frames far off screen), but invisible.
  Object.assign(iframe.style, { position: 'fixed', left: '0', top: '0', width: `${size.width}px`, height: `${size.height}px`, border: '0', opacity: '0', pointerEvents: 'none', zIndex: '-1' });
  try {
    exportSignal()?.throwIfAborted();
    await reading(new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(uiText('The artboard took too long to render.'))), BOOT_TIMEOUT);
      const signal = exportSignal();
      const abandon = () => clearTimeout(timer);
      signal?.addEventListener('abort', abandon, { once: true });
      const boot: BoardBoot = {
        path,
        source,
        mode: 'play',
        props: useView.getState().overrides[path] ?? {},
        load: async (target) => useDocument.getState().boards[target]?.source ?? session().artifact.readText(artifactPath(target)),
        report: (event) => {
          if (event.type !== 'booted') return;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abandon);
          resolve();
        },
      };
      iframe.__dcBoot = boot;
      iframe.srcdoc = frameDocument(path, source, urls());
      document.body.appendChild(iframe);
    }));
    const doc = iframe.contentDocument!;
    await reading(settle(doc));
    let height = size.height;
    if (size.fullLength) {
      unfoldPage(doc);
      await reading(settle(doc));
      height = Math.max(size.height, Math.ceil(doc.documentElement.scrollHeight));
      iframe.style.height = `${height}px`;
      await reading(settle(doc));
      height = Math.max(height, Math.ceil(doc.documentElement.scrollHeight));
      iframe.style.height = `${height}px`;
    }
    return await capture(doc, size.width, height);
  } finally {
    iframe.remove();
  }
}

/** Waits for fonts, images and two frames of rendering. */
async function settle(doc: Document): Promise<void> {
  const view = doc.defaultView!;
  await Promise.race([
    Promise.all([
      doc.fonts?.ready,
      ...[...doc.images]
        .filter((image) => !image.complete)
        .map(
          (image) =>
            new Promise((resolve) => {
              image.addEventListener('load', resolve, { once: true });
              image.addEventListener('error', resolve, { once: true });
            }),
        ),
    ]),
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
  finishAnimations(doc);
  await new Promise((resolve) => view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 60));
}

/* ---------------------------------- files ---------------------------------- */

const entryOf = (path: string): BoardEntry => {
  const entry = useDocument.getState().canvas.boards[path];
  if (!entry) throw new Error(uiText('This artboard is no longer on the canvas.'));
  return entry;
};

const boardBase = (path: string) => path.replace(/^.*\//, '').replace(/(?:\.dc)?\.html?$/i, '');
const boardName = (path: string): string => useDocument.getState().canvas.boards[path]?.title || boardBase(path);
const boardStem = (path: string): string => exportStem(boardName(path), { fallback: boardBase(path) });

/** Hands a file to the host, or the browser, to save. */
async function save(name: string, data: Blob): Promise<void> {
  const saved = await writing(() => saveFile(session().downloads, name, data, 10_000));
  const where = saved.to === 'host' ? { description: saved.savedTo } : {};
  if (drewSmaller) toast.add({ title: uiFormat`Saved \u201c${name}\u201d smaller than the size asked for: this browser can\u2019t draw it that large.`, ...where });
  else if (saved.to === 'host') toast.add({ title: uiFormat`Exported ${name}`, ...where });
}

const blobOf = (bytes: Uint8Array, type: string) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type });

/* --------------------------------- exports --------------------------------- */

/** Font families an export's pictures had to leave out (see `pageImage`). */
const lostFonts = new Set<string>();
const noteLostFonts = (families: string[]): void => families.forEach((family) => lostFonts.add(family));

/** Whether a picture of this export came out smaller than asked (the browser would not draw it that large). */
let drewSmaller = false;
const noteSmaller = (): void => {
  drewSmaller = true;
};

/** Web fonts a file of this export could not carry. */
const leftOutFonts = new Set<string>();

/** Things an export could not do as asked, shown once it is saved (a line each, no repeats). */
const notes = new Set<string>();
const note = (text: string): void => {
  notes.add(text);
};

/** Artboards that fill the window saved with blank space below their content (see lib/export-notices.ts). */
const tails: BlankTail[] = [];

/**
 * Notes an artboard captured `height` px tall when it fills the window and
 * its frame, exported at its own height, reaches well below its content. A
 * Flow artboard is cut to its content and a frameless one has no frame.
 */
function noteTail(path: string, doc: Document, height: number): void {
  const entry = entryOf(path);
  if (entry.expand !== 'fill' || entry.print === 'flow' || entry.frameless || height > entry.h) return;
  const tail = blankTail(height, contentBottom(doc));
  if (tail !== null) tails.push({ name: boardName(path), tail });
}

/** One toast for what an export could not do as asked; its Details lists every note. */
function showExportNotes(list: readonly string[], fontNotes: number): void {
  const title = exportNotesTitle(list, fontNotes);
  if (title === null) return;
  toast.add({ title, actionProps: { children: uiText('Details'), onClick: () => useExportNotes.getState().show(list) } });
}

/** What became of an export. */
export type ExportOutcome = { state: 'done' } | { state: 'declined' } | { state: 'busy' } | { state: 'failed'; reason: string };

/**
 * Runs one export at a time, reporting failures. The progress notice reads
 * `Exporting {label}…` unless `title` says otherwise; `work` can change it.
 */
async function run(label: string, work: (status: (title: string) => void) => Promise<void>, title = uiFormat`Exporting ${label}\u2026`): Promise<ExportOutcome> {
  const owner = beginExport(title);
  if (!owner) return { state: 'busy' };
  const previous = document.activeElement;
  const restoreFocus = () => {
    if (document.activeElement?.closest('[data-export-progress]') && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  };
  lostFonts.clear();
  leftOutFonts.clear();
  notes.clear();
  tails.length = 0;
  drewSmaller = false;
  try {
    await reading(assertMayExport(session().downloads));
    await reading(new Promise(resolve => setTimeout(resolve, 40)));
    await work(progress);
    owner.signal.throwIfAborted();
    const tail = blankTailNotice(tails);
    const fontNotes = [
      ...(lostFonts.size ? [fontSubstitutionNote([...lostFonts])] : []),
      ...(leftOutFonts.size ? [fontsLeftOutNote([...leftOutFonts])] : []),
    ];
    const list = [...new Set([...fontNotes, ...(tail ? [tail] : []), ...notes])];
    // The title counts the notes about fonts among those after the first.
    showExportNotes(list, list.slice(1).filter((note) => fontNotes.includes(note)).length);
    return { state: 'done' };
  } catch (error) {
    if (owner.signal.aborted) {
      announce(uiText('Export cancelled'));
      toast.add({ title: uiText('Export cancelled') });
      return { state: 'declined' };
    }
    const reason = error instanceof Error ? error.message : String(error);
    return { state: 'failed', reason };
  } finally {
    restoreFocus();
    finishExport(owner);
  }
}

/** Runs an export the Shell's Export tab asked for. */
export function runJob(job: ExportJob): Promise<ExportOutcome> {
  switch (job.kind) {
    case 'png':
      return exportPng(job.path, job.scale, job.width);
    case 'pngAll':
      return exportAllPng(job.page);
    case 'jpeg':
      return exportJpeg(job.path, job.scale);
    case 'pdf':
      return exportPdf(job.path);
    case 'pdfAll':
      return exportAllPdf(job.page);
    case 'html':
      return exportHtmlZip(job.path);
    case 'single':
      return exportSingleHtml(job.path);
    case 'figma':
      return exportFigmaHtml(job.path);
    case 'standalone':
      return exportStandalonePage(job.page);
    case 'figmaPage':
      return exportFigmaPage(job.page);
    case 'site':
      return exportCanvasZip();
  }
}

/** The artboard as a PNG at its own size (`scale` 1 or 2), or at `width` wide and full length. */
export function exportPng(path: string, scale: number, width?: number): Promise<ExportOutcome> {
  return run('PNG', async () => {
    const entry = entryOf(path);
    const size = width ? { width, height: entry.h, fullLength: true } : { width: entry.w, height: entry.h };
    const blob = await withBoard(path, size, (doc, w, h) => {
      noteTail(path, doc, h);
      return pageImage(doc, w, h, { scale, onSkippedFonts: noteLostFonts, onSmaller: noteSmaller });
    });
    const suffix = width ? ` ${width}w` : '';
    await save(fileName(`${boardStem(path)}${suffix}${scale > 1 ? `@${scale}x` : ''}`, 'png'), blobOf(await optimizePng(blob), 'image/png'));
  });
}

/** The artboard as a JPEG at its own size (`scale` 1 or 2), on white. */
export function exportJpeg(path: string, scale: number): Promise<ExportOutcome> {
  return run('JPEG', async () => {
    const entry = entryOf(path);
    const blob = await withBoard(path, { width: entry.w, height: entry.h }, (doc, w, h) => {
      noteTail(path, doc, h);
      return pageImage(doc, w, h, { scale, type: 'image/jpeg', onSkippedFonts: noteLostFonts, onSmaller: noteSmaller });
    });
    await save(fileName(`${boardStem(path)}${scale > 1 ? `@${scale}x` : ''}`, 'jpg'), blob);
  });
}

/**
 * How much of a Flow artboard laid out `frame` px tall goes into its pages:
 * down to where its content ends, so blank space below it (a full-height
 * wrapper, a large bottom padding) adds no empty pages.
 */
function flowHeight(doc: Document, frame: number): number {
  const full = Math.max(frame, documentHeight(doc));
  const bottom = contentBottom(doc);
  return bottom > 0 ? Math.min(full, bottom) : full;
}

/** Most pages one PDF holds. */
const MAX_PDF_PAGES = 2000;

/**
 * PDF pages of artboards. A fixed artboard is one page at its size; a Flow
 * artboard is laid out at its paper's width, full length, and cut into
 * paper pages between lines (lib/pagination.ts). Every page carries the
 * words it shows as invisible text, its web links, and its artboard's first
 * page a bookmark.
 */
async function pdfPages(paths: readonly string[]): Promise<PdfPage[]> {
  const pages: PdfPage[] = [];
  for (const [index, path] of paths.entries()) {
    progress(uiText('Preparing to print'), index, paths.length);
    if (pages.length >= MAX_PDF_PAGES) break;
    const entry = entryOf(path);
    const title = boardName(path);
    const paper = flowPaper(entry);
    const width = paper?.width ?? entry.w;
    const pageHeight = paper?.height ?? entry.h;
    const scale = Math.min(2, maxCaptureScale(width, pageHeight, captureLimits()));
    const out = await withBoard(path, { width, height: paper ? paper.height : entry.h, fullLength: Boolean(paper) }, async (doc, w, h) => {
      if (!paper) noteTail(path, doc, h);
      const lines = groupLines(documentWords(doc));
      const links = documentLinks(doc);
      const slices: PageSlice[] = paper
        ? flowPages({ contentHeight: flowHeight(doc, h), bands: documentBands(doc), blocks: documentKeepBlocks(doc) }, paper.height)
        : [{ top: 0, bottom: entry.h, offset: 0 }];
      const background = paper ? documentBackground(doc) : '#ffffff';
      const made: PdfPage[] = [];
      for (const [index, slice] of slices.entries()) {
        let drawnAt = scale;
        exportSignal()?.throwIfAborted();
        const jpeg = await pageImage(doc, w, pageHeight, {
          scale,
          type: 'image/jpeg',
          top: slice.top - slice.offset,
          background,
          onSkippedFonts: noteLostFonts,
          onSmaller: (smaller) => {
            drawnAt = smaller;
            noteSmaller();
          },
          ...(paper ? { slice: true, keep: { from: slice.offset, to: slice.offset + slice.bottom - slice.top } } : {}),
        });
        const bookmark = pageBookmark(title, index);
        made.push({
          jpeg,
          pixelWidth: Math.max(1, Math.round(w * drawnAt)),
          pixelHeight: Math.max(1, Math.round(pageHeight * drawnAt)),
          width: w * PT_PER_PX,
          height: pageHeight * PT_PER_PX,
          text: pageRuns(lines, slice, w, PT_PER_PX),
          links: pageLinks(links, slice, w, PT_PER_PX),
          ...(bookmark ? { bookmark } : {}),
        });
      }
      return made;
    });
    pages.push(...out.slice(0, MAX_PDF_PAGES - pages.length));
  }
  return pages;
}

/** The artboard as a PDF: one page at its size, or paper pages for a Flow artboard. */
export function exportPdf(path: string): Promise<ExportOutcome> {
  return run('PDF', async () => {
    const name = boardName(path);
    await save(fileName(boardStem(path), 'pdf'), blobOf(await buildPdf(await pdfPages([path]), { title: name }), 'application/pdf'));
  });
}

/** Every artboard of the page as one PDF, in canvas position order. */
export function exportAllPdf(page: string | null): Promise<ExportOutcome> {
  return run('PDF', async () => {
    const paths = pageArtboards(page);
    if (!paths.length) throw new Error(uiText('This page has no artboards.'));
    const title = pageTitle(page);
    await save(fileName(pageStem(page), 'pdf'), blobOf(await buildPdf(await pdfPages(paths), { title }), 'application/pdf'));
  });
}

/** The given artboards as one PDF, in canvas position order. */
export function exportSelectedPdf(paths: readonly string[]): Promise<ExportOutcome> {
  return run('PDF', async () => {
    const { canvas, title } = useDocument.getState();
    const placed = inCanvasOrder(paths.filter((path) => canvas.boards[path] && !canvas.boards[path].frameless));
    if (!placed.length) throw new Error(uiText('Select two or more artboards to export only those.'));
    const name = title || 'Design';
    await save(fileName(`${exportStem(name)}-selection`, 'pdf'), blobOf(await buildPdf(await pdfPages(placed), { title: name }), 'application/pdf'));
  });
}

/** Every artboard of the page as PNGs (2× where it fits) in a .zip. */
export function exportAllPng(page: string | null): Promise<ExportOutcome> {
  return run('PNGs', async () => {
    const paths = pageArtboards(page);
    if (!paths.length) throw new Error(uiText('This page has no artboards.'));
    const entries: ZipEntry[] = [];
    const entryName = pngNames();
    for (const [index, path] of paths.entries()) {
      progress(uiText('Exporting PNGs\u2026'), index, paths.length);
      const entry = entryOf(path);
      const scale = maxCaptureScale(entry.w, entry.h, captureLimits()) >= 2 ? 2 : 1;
      const blob = await withBoard(path, { width: entry.w, height: entry.h }, (doc, w, h) => {
        noteTail(path, doc, h);
        return pageImage(doc, w, h, { scale, onSkippedFonts: noteLostFonts, onSmaller: noteSmaller });
      });
      entries.push({ name: entryName(boardName(path), boardBase(path)), data: blob });
    }
    await save(fileName(`${pageStem(page)}-png`, 'zip'), blobOf(await packZip(entries, { optimizePng: true }), 'application/zip'));
  });
}

function pageStem(page: string | null): string {
  const { canvas, title } = useDocument.getState();
  return exportStem(title, { detail: canvas.pages.length > 1 ? canvas.pages.find(p => p.id === page)?.name : undefined });
}

function pageTitle(page: string | null): string {
  const { canvas, title } = useDocument.getState();
  const name = canvas.pages.find((p) => p.id === page)?.name;
  return canvas.pages.length > 1 && name ? `${title || 'Design'} - ${name}` : title || name || 'Design';
}

/* ---------------------------------- HTML ----------------------------------- */

/** Every project file (not the index), as project paths. */
async function projectFiles(): Promise<string[]> {
  const listing = await reading(session().artifact.list());
  return Object.keys(listing)
    .map(projectPath)
    .filter((file): file is string => file !== null && file !== 'canvas.json');
}

/** A project file's current content: an artboard as edited here, other text as text, the rest as bytes. */
async function readProjectFile(file: string): Promise<Uint8Array | string> {
  const { artifact } = session();
  const source = useDocument.getState().boards[file]?.source;
  if (source != null) return source;
  return TEXT_FILE.test(file) || file.endsWith('.svg') ? artifact.readText(artifactPath(file)) : artifact.readBytes(artifactPath(file));
}

/**
 * The artboard and what it uses: artboards it imports (by component name),
 * styles, scripts, images by base name, following what
 * those use in turn.
 */
async function usedFiles(path: string): Promise<Map<string, Uint8Array | string>> {
  const files = await projectFiles();
  const entries = new Map<string, Uint8Array | string>();
  const queue = [path];
  while (queue.length) {
    const file = queue.shift()!;
    if (entries.has(file)) continue;
    let data: Uint8Array | string;
    try {
      data = await reading(readProjectFile(file));
    } catch {
      exportSignal()?.throwIfAborted();
      continue;
    }
    entries.set(file, data);
    if (typeof data !== 'string') continue;
    if (file.endsWith('.dc.html')) {
      for (const component of componentFiles(data)) queue.push(dirOf(file) + component);
    }
    for (const other of files) {
      if (!other.endsWith('.dc.html') && !entries.has(other) && data.includes(other.replace(/^.*\//, ''))) queue.push(other);
    }
  }
  return entries;
}

/** The board runtime's code. */
const runtimeCode = (): Promise<string> =>
  fetch(urls().runtime, { signal: exportSignal() }).then((response) => (response.ok ? response.text() : Promise.reject(new Error(uiText('The board runtime could not be read.')))));

/**
 * A `fetch` for reading uploads one at a time against a byte budget: an
 * upload the server says is larger than what is left is not downloaded at
 * all, and one whose size isn't given is cut off as soon as it passes what
 * is left. Either way its address and type go into `overLimit`, and the read
 * fails, so the upload is never held in memory. The budget only shrinks by
 * uploads read to the end, so reads must not overlap.
 */
export function budgetedRequest(budget: number, overLimit: Map<string, string | null>, request: typeof fetch = fetch): typeof fetch {
  let left = budget;
  return async (input, init) => {
    const response = await request(input, init);
    if (!response.ok) return response;
    const url = input instanceof Request ? input.url : String(input);
    const type = response.headers.get('content-type');
    const stop = (): Error => {
      overLimit.set(url, type);
      return new Error(uiText('The upload is larger than what is left of the export\u2019s limit.'));
    };
    const length = Number(response.headers.get('content-length') ?? NaN);
    if (Number.isFinite(length) && length > left) {
      await response.body?.cancel().catch(() => {});
      throw stop();
    }
    const reader = response.body?.getReader();
    if (!reader) return response;
    let used = 0;
    const counted = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          left -= used;
          controller.close();
          return;
        }
        used += value.byteLength;
        if (used > left) {
          await reader.cancel().catch(() => {});
          controller.error(stop());
          return;
        }
        controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    });
    return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

/**
 * Uploads (`/_blob/…`) the text files name, read from the host; `missing`
 * lists those that could not be read. With a `budget` (bytes), they are read
 * one at a time and those that don't fit in what is left are not loaded:
 * they are listed in `overLimit` with their type.
 */
async function readUploads(
  files: ReadonlyMap<string, Uint8Array | string>,
  budget?: number,
): Promise<{ found: Map<string, ReadUpload>; missing: { ref: string; usedIn: string[]; why: string }[]; overLimit: { ref: string; type: string | null }[] }> {
  const usedIn = new Map<string, string[]>();
  for (const [name, data] of files) {
    if (typeof data !== 'string') continue;
    for (const ref of blobRefs(data)) usedIn.set(ref, [...(usedIn.get(ref) ?? []), name]);
  }
  const refs = [...usedIn.keys()];
  const tooLarge = new Map<string, string | null>();
  const signal = exportSignal();
  signal?.throwIfAborted();
  const request: typeof fetch = (input, init) => fetch(input, { ...init, signal: signal && init?.signal ? AbortSignal.any([signal, init.signal]) : signal ?? init?.signal });
  const read = await reading(readUploadFiles(
    refs.map((ref) => new URL(ref, location.href).href),
    budget === undefined ? { request } : { request: budgetedRequest(budget, tooLarge, request), concurrency: 1 },
  ));
  const found = new Map<string, ReadUpload>();
  const missing: { ref: string; usedIn: string[]; why: string }[] = [];
  const overLimit: { ref: string; type: string | null }[] = [];
  for (const ref of refs) {
    const url = new URL(ref, location.href).href;
    const upload = read.found.get(url);
    if (upload) found.set(ref, upload);
    else if (tooLarge.has(url)) overLimit.push({ ref, type: tooLarge.get(url)! });
    else missing.push({ ref, usedIn: usedIn.get(ref)!, why: SKIP_REASONS[read.skipped.get(url) ?? 'unreadable'] });
  }
  return { found, missing, overLimit };
}

/**
 * Files for a folder export: uploads copied under `assets/` and every text
 * file's references to them rewritten to relative paths.
 */
function withAssets(files: ReadonlyMap<string, Uint8Array | string>, uploads: Map<string, ReadUpload>): ZipEntry[] {
  const names = new Map([...uploads].map(([ref, upload]) => [ref, assetName(ref, upload.type)]));
  const entries: ZipEntry[] = [];
  for (const [name, original] of files) {
    if ([...names.values()].includes(name)) continue;
    const tag = typeof original === 'string' && name.endsWith('.dc.html') && supportScriptTag(original);
    const data = tag && typeof original === 'string' ? original.replace(tag, SUPPORT_SCRIPT_TAG) : original;
    if (typeof data !== 'string' || !names.size) {
      entries.push({ name, data });
      continue;
    }
    const refs = new Map([...names].map(([ref, asset]) => [ref, relativePath(dirOf(name), asset)]));
    entries.push({ name, data: rewriteRefs(data, refs) });
  }
  for (const [ref, upload] of uploads) entries.push({ name: names.get(ref)!, data: upload.data });
  return entries;
}

/** A free name for a file the export adds, next to the project's own. */
function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
    if (!taken.has(next)) return next;
  }
}

/** An artboard as the README and index describe it. */
function exportedBoard(path: string): ExportedBoard {
  const { canvas } = useDocument.getState();
  const entry = canvas.boards[path];
  const page = entry ? pageOf(canvas, entry) : null;
  return { path, title: boardName(path), width: entry?.w ?? 0, height: entry?.h ?? 0, page: canvas.pages.find((p) => p.id === page)?.name ?? '' };
}

/**
 * The artboard's source with what it uses (artboards it imports, styles,
 * scripts, images, uploads under `assets/`), the board runtime and a
 * README, as a .zip. Served from a folder, `{name}.dc.html` runs as it does
 * here.
 */
export function exportHtmlZip(path: string): Promise<ExportOutcome> {
  return run('HTML', async () => {
    const files = await usedFiles(path);
    const uploads = await readUploads(files);
    const zipped = withAssets(files, uploads.found);
    const taken = new Set(zipped.map((entry) => entry.name));
    const runtime = await runtimeCode();
    const folders = [...new Set([...files.keys()].filter(file => file.endsWith('.dc.html')).map(dirOf))];
    for (const folder of folders) if (!taken.has(folder + 'support.js')) zipped.push({ name: folder + 'support.js', data: runtime });
    zipped.push({
      name: freeName('README.md', taken),
      data: exportReadme({
        title: boardName(path),
        boards: [exportedBoard(path)],
        resources: [...files.keys()].filter((file) => file !== path),
        assets: uploads.found.size,
        missing: uploads.missing,
        runtimes: folders,
      }),
    });
    await save(fileName(boardStem(path), 'zip'), blobOf(await packZip(zipped), 'application/zip'));
  });
}

/**
 * The artboard as ONE .html file that runs offline: the runtime inlined,
 * linked styles and scripts inlined, images, fonts and uploads as data URLs,
 * imported artboards served to the runtime from the page itself.
 */
export function exportSingleHtml(path: string): Promise<ExportOutcome> {
  return run('HTML', async () => {
    const fonts = new ExportFonts();
    const html = await withFontNotices(await standaloneBoard(path, await runtimeCode(), fonts), fonts);
    await save(fileName(boardName(path), 'html', { fallback: boardBase(path) }), new Blob([html], { type: 'text/html' }));
  });
}

async function withFontNotices(html: string, fonts: ExportFonts): Promise<string> {
  const notice = await fonts.notice();
  for (const family of fonts.missing) leftOutFonts.add(family);
  if (!notice) return html;
  toast.add({ title: uiText('Fonts embedded'), description: uiText('Please check their licenses before redistributing.') });
  return html.replace(/<!doctype html>/i, tag => tag + '\n' + notice);
}

async function standaloneBoard(path: string, runtime: string, fonts: ExportFonts): Promise<string> {
  const files = await usedFiles(path);
  const points = new Set<number>();
  for (const data of files.values()) if (typeof data === 'string') for (const char of data) points.add(char.codePointAt(0)!);
  for (const [file, data] of files) if (typeof data === 'string' && /\.(?:html|css)$/i.test(file)) files.set(file, await fonts.inline(data, points));
  const source = files.get(path);
  if (typeof source !== 'string') throw new Error(uiFormat`Could not read ${path}.`);
  const uploads = await readUploads(files);
  const urls = new Map([...uploads.found].map(([ref, upload]) => [ref, dataUrl(assetName(ref, upload.type), upload.data)]));
  files.delete(path);
  if (uploads.missing.length) toast.add({ title: uiText('Some uploads could not be included'), description: uploads.missing.map(m => m.ref).join(', ') });
  const { html, warnings } = standaloneDocument({ path, source, files, uploads: urls, runtime });
  warnings.forEach(note);
  return html;
}

/** Interactive artboards share one offline runtime, and links stay inside their frame. */
export function exportStandalonePage(page: string | null): Promise<ExportOutcome> {
  return run('HTML', async () => {
    const paths = pageArtboards(page);
    if (!paths.length) throw new Error(uiText('This page has no artboards.'));
    const title = pageTitle(page);
    const fonts = new ExportFonts();
    const runtime = await runtimeCode();
    let html: string;
    if (paths.length === 1) html = await standaloneBoard(paths[0]!, runtime, fonts);
    else {
      const boards = [];
      const marker = `/*runtime-${crypto.randomUUID()}*/`;
      for (const [index, path] of paths.entries()) {
        progress(uiText('Exporting HTML\u2026'), index, paths.length);
        boards.push({ ...exportedBoard(path), html: await standaloneBoard(path, marker, fonts) });
      }
      html = standaloneCanvas(title, boards, marker, runtime);
    }
    await save(fileName(pageStem(page), 'html'), new Blob([await withFontNotices(html, fonts)], { type: 'text/html' }));
  });
}

/** Text files read as text (and checked to be UTF-8); the rest are copied as bytes. */
const READ_AS_TEXT = (file: string): boolean => TEXT_FILE.test(file) || file.endsWith('.svg');

/** How long to wait between two zips of one export, so the browser saves each. */
const BETWEEN_ZIPS = 1200;

/**
 * The entire project as .zip files: every project file but hidden ones
 * (artboards as edited here, `canvas.json` among them), uploads under
 * `assets/`, the board runtime next to every artboard folder, an
 * `index.html` linking every artboard page by page, and a README. A project
 * too large for one zip is split (see lib/project-zip.ts); files past what
 * the browser can hold are left out and listed in the README.
 */
export function exportCanvasZip(): Promise<ExportOutcome> {
  return run(
    'project',
    (status) =>
      projectZips(status).catch((error: unknown) => {
        // What went wrong inside says nothing a person can act on; an empty canvas does.
        throw error instanceof Error && error.message === NO_ARTBOARDS ? error : new Error(FAILED);
      }),
    PREPARING,
  );
}

const NO_ARTBOARDS = uiText('This canvas has no artboards.');

/** The project's zips, saved one after another; `status` updates the progress notice. */
async function projectZips(status: (title: string) => void): Promise<void> {
  const { canvas, trash, boards } = useDocument.getState();
  let listing: Record<string, { size: number }> = {};
  let complete = true;
  try {
    listing = await reading(session().artifact.list());
  } catch {
    exportSignal()?.throwIfAborted();
    complete = false;
  }
  const sizes = new Map<string, number>();
  for (const [path, entry] of Object.entries(listing)) {
    const file = projectPath(path);
    if (file !== null) sizes.set(file, entry.size);
  }
  const loaded = Object.keys(boards).filter((path) => boards[path]?.source != null && path in canvas.boards);
  const names = [...new Set([...(sizes.has('canvas.json') || !complete ? ['canvas.json'] : []), ...sizes.keys(), ...loaded])].filter((file) => keptInProjectZip(file) && !trash.includes(file));
  if (!names.includes('canvas.json') && !useDocument.getState().canvasError) names.push('canvas.json');
  if (!names.some((file) => file in canvas.boards)) throw new Error(NO_ARTBOARDS);
  const pages = canvas.pages.length ? canvas.pages.map((p) => p.id) : [null];
  const ordered = pages.flatMap((page) => pageArtboards(page)).filter((path) => names.includes(path));
  const others = names.filter((file) => !(file in canvas.boards)).sort((a, b) => (a === 'canvas.json' ? -1 : b === 'canvas.json' ? 1 : a.localeCompare(b)));

  // Read the files in order, leaving out what would take the export past its limit.
  const files = new Map<string, Uint8Array | string>();
  const leftOut: LeftOut[] = [];
  const notUtf8: string[] = [];
  let total = 0;
  const filesToRead = [...ordered, ...others];
  for (const [index, file] of filesToRead.entries()) {
    progress(PREPARING, index, filesToRead.length);
    const source = file === 'canvas.json' && !useDocument.getState().canvasError ? serializeCanvas(canvas) : boards[file]?.source;
    const known = source != null ? new TextEncoder().encode(source).length : sizes.get(file);
    if (known !== undefined && total + known > PROJECT_ZIP_LIMITS.totalBytes) {
      leftOut.push({ path: file, why: OVER_LIMIT });
      continue;
    }
    let data: Uint8Array | string;
    try {
      data = source ?? (await reading(session().artifact.readBytes(artifactPath(file))));
    } catch {
      exportSignal()?.throwIfAborted();
      if (sizes.has(file)) leftOut.push({ path: file, why: UNREADABLE });
      continue;
    }
    if (typeof data !== 'string' && READ_AS_TEXT(file)) {
      try {
        data = new TextDecoder('utf-8', { fatal: true }).decode(data);
      } catch {
        notUtf8.push(file);
      }
    }
    const size = typeof data === 'string' ? new TextEncoder().encode(data).length : data.length;
    if (total + size > PROJECT_ZIP_LIMITS.totalBytes) {
      leftOut.push({ path: file, why: OVER_LIMIT });
      continue;
    }
    total += size;
    files.set(file, data);
  }

  // Uploads are read against what the files left of the limit, so one too
  // large for it is left out before it is downloaded, not after.
  const uploads = await readUploads(files, PROJECT_ZIP_LIMITS.totalBytes - total);
  for (const { ref, type } of uploads.overLimit) leftOut.push({ path: assetName(ref, type), why: OVER_LIMIT });
  const found = new Map<string, ReadUpload>();
  for (const [ref, upload] of uploads.found) {
    if (total + upload.data.length > PROJECT_ZIP_LIMITS.totalBytes) {
      leftOut.push({ path: assetName(ref, upload.type), why: OVER_LIMIT });
      continue;
    }
    total += upload.data.length;
    found.set(ref, upload);
  }
  // The canvas keeps its upload addresses: they are how the editor finds them.
  const canvasFile = files.get('canvas.json');
  files.delete('canvas.json');
  const zipped = withAssets(files, found);
  if (canvasFile !== undefined) zipped.unshift({ name: 'canvas.json', data: canvasFile });
  const taken = new Set(zipped.map((entry) => entry.name));
  const renamed: string[] = [];
  for (const entry of zipped) {
    if (!runsCodeInFolder(entry.name)) continue;
    taken.delete(entry.name);
    entry.name = freeName(`${entry.name}.txt`, taken);
    taken.add(entry.name);
    renamed.push(entry.name);
  }
  const runtime = await runtimeCode();
  const folders = [...new Set([...files.keys()].filter((file) => file.endsWith('.dc.html')).map(dirOf))].sort();
  for (const folder of folders) {
    const name = `${folder}support.js`;
    if (taken.has(name)) continue;
    zipped.push({ name, data: runtime });
    taken.add(name);
  }
  const exported = ordered.filter((path) => files.has(path)).map(exportedBoard);
  const title = useDocument.getState().title || canvas.title || 'Design';
  const index = freeName('index.html', taken);
  taken.add(index);
  zipped.push({ name: index, data: canvasIndexHtml(title, exported) });

  const byName = new Map(zipped.map((entry) => [entry.name, entry]));
  const sizeOf = (data: ZipEntry['data']): number => (typeof data === 'string' ? new TextEncoder().encode(data).length : data instanceof Blob ? data.size : data.length);
  const plan = planZipParts(zipped.map((entry) => ({ name: entry.name, size: sizeOf(entry.data) })));
  leftOut.push(...plan.leftOut);
  const packed = new Set(plan.parts.flat());
  const parts = plan.parts.length;
  const pageNames = new Map(canvas.pages.map((p) => [p.id, p.name]));
  const readmePages = pages
    .map((page) => ({ name: page === null ? 'Page 1' : pageNames.get(page) || 'Untitled page', boards: exported.filter((board) => packed.has(board.path) && pageOfBoard(board.path) === page).map((board) => ({ path: board.path, title: canvas.boards[board.path]?.title })) }))
    .filter((page) => page.boards.length);
  const base = exportStem(title);
  let saved = 0;
  for (const [i, names] of plan.parts.entries()) {
    const part = i + 1;
    if (parts > 1) status(preparingPart(part, parts));
    const readme = projectReadme({
      title,
      part,
      parts,
      pages: readmePages,
      files: others.filter((file) => packed.has(file)),
      index: packed.has(index) ? index : null,
      assets: [...found].some(([ref, upload]) => packed.has(assetName(ref, upload.type))),
      runtimes: folders.filter((folder) => packed.has(`${folder}support.js`)),
      notUtf8,
      renamed: renamed.filter((name) => packed.has(name)),
      missing: uploads.missing,
      leftOut,
      complete,
    });
    const entries = [...names.map((name) => byName.get(name)!), { name: freeName(readmeName(part, parts), taken), data: readme }];
    try {
      await save(zipPartName(base, part, parts), blobOf(await packZip(entries), 'application/zip'));
    } catch (error) {
      if (exportSignal()?.aborted || !saved) throw error;
      note(savedSome(saved, parts));
      return;
    }
    saved++;
    if (part < parts) {
      status(WAITING);
      await reading(new Promise((resolve) => setTimeout(resolve, BETWEEN_ZIPS)));
    }
  }
  if (leftOut.length) note(leftOutNotice(leftOut.length, parts));
  if (!complete) note(INCOMPLETE);
  if (parts > 1) note(savedAll(parts));
}

/** Flatten an artboard for Figma while its DOM and computed styles are available. */
async function figmaBoard(path: string, fonts: ExportFonts) {
  const entry = entryOf(path);
  return withBoard(path, { width: entry.w, height: entry.h, fullLength: entry.expand === 'fill' || entry.print === 'flow' }, async (doc, width, height) => {
    const points = new Set(Array.from(doc.body.textContent ?? '', char => char.codePointAt(0)!));
    const styles = [];
    for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')) {
      if (link.href.startsWith('https://fonts.googleapis.com/css')) styles.push(await fonts.inline(link.outerHTML, points));
    }
    const parts = [];
    for (const child of doc.body.children) {
      if (!/^(script|style|template|noscript)$/i.test(child.localName)) parts.push(await captureFigmaHtml(child));
    }
    return { path, entry, title: boardName(path), width, height, top: entry.y, styles, background: documentBackground(doc), html: parts.join('\n') };
  });
}

async function saveFigma(title: string, paths: string[]): Promise<void> {
  if (!paths.length) throw new Error(uiText('This page has no artboards.'));
  const boards = [];
  const fonts = new ExportFonts();
  for (const [index, path] of paths.entries()) {
    progress(uiText('Exporting for Figma\u2026'), index, paths.length);
    boards.push(await figmaBoard(path, fonts));
  }
  const placed = boards.sort((a, b) => a.entry.y - b.entry.y || a.entry.x - b.entry.x);
  const left = Math.min(...boards.map(b => b.entry.x));
  const top = placed[0]!.entry.y;
  const sections = [];
  for (const [index, board] of placed.entries()) {
    for (const above of placed.slice(0, index)) {
      if (above.entry.y >= board.entry.y || above.entry.x >= board.entry.x + board.width || board.entry.x >= above.entry.x + above.width) continue;
      const gap = Math.max(80, board.entry.y - above.entry.y - above.entry.h);
      board.top = Math.max(board.top, above.top + above.height + gap);
    }
    const x = board.entry.x - left + 64, y = board.top - top + 92;
    const label = escapeAttribute(board.title);
    sections.push(`<p style="position:absolute;margin:0;left:${x}px;top:${y - 28}px">${escapeText(board.title)}</p>
<section class="artboard" data-file="${escapeAttribute(board.path)}" aria-label="${label}" style="position:absolute;overflow:hidden;left:${x}px;top:${y}px;width:${board.width}px;height:${board.height}px;background:${escapeAttribute(board.background)}">${board.html}</section>`);
  }
  const styles = [...new Set(boards.flatMap(b => b.styles))].join('\n');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeText(title)}</title>${styles}<body style="margin:0;background:#f5f4ef;font:14px system-ui">${sections.join('\n')}</body></html>`;
  await save(fileName(title, 'figma.html'), new Blob([await withFontNotices(html, fonts)], { type: 'text/html' }));
}

export function exportFigmaHtml(path: string): Promise<ExportOutcome> {
  return run('HTML', () => saveFigma(boardName(path), [path]));
}

export function exportFigmaPage(page: string | null): Promise<ExportOutcome> {
  return run('HTML', () => saveFigma(pageTitle(page), pageArtboards(page)));
}
