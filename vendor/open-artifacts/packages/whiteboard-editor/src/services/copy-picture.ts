/**
 * The picture that follows a copy of board items onto the clipboard (what
 * it shows: `lib/copy-picture.ts`). The copy event writes the words and the
 * board's HTML at once; the picture is drawn after and written as a second
 * clipboard item (PNG, an `<img>` HTML and, beside a picture of the whole
 * copy, the words again), through the Shell where the browser refuses the
 * page. It is dropped when anything is copied in the meantime, when it
 * comes too late ({@link pictureCopyWindowMs}), or when the host does not
 * let this person export from the artifact.
 *
 * A picture that stands for its items carries only a mark this page keeps,
 * so pasting it here gives back the very items ({@link markedCopyItems}).
 */

import { assertMayExport, canWriteClipboard, writeClipboard } from '@openartifactsai/editor-kit';
import { encodeClipboardUtf8, type BoardElement, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import { copiedPictureAlt, copiedPictureHtml, itemsPictureHasPaper, pictureCopyWindowMs, type CopiedPicture } from '../lib/copy-picture.ts';
import { maybeSession } from './session.ts';

/** A picture to put on the clipboard after a copy. */
export interface PictureCopy {
  picture: CopiedPicture;
  /** The copy's words. */
  words: string;
  /** The payload attributes of the copy's HTML, carried by the picture's HTML unless it stands alone. */
  payload: string;
  /** The items copied, given back when the picture is pasted here (only when it stands alone). */
  items: readonly BoardElement[];
  alone: boolean;
  keepsWords: boolean;
  measures?: ElementMeasures;
}

/** The attribute marking a picture that stands for its items; the board's own clipboard prefix keeps pastes from tidying it. */
const MARK_ATTRIBUTE = 'data-open-artifacts-copy';

/** How long a picture of a whole copy waits for the one before it, ms. */
const PREVIOUS_PICTURE_WAIT_MS = 4000;

/** Counts copies made in this page: a picture is written only while it is the last. */
let generation = 0;
/** The picture of a whole copy being drawn: the next one waits for it. */
let previousItemsPicture: Promise<unknown> = Promise.resolve();
/** The mark of the last copy whose picture stands alone, and its items. */
let marked: { mark: string; items: readonly BoardElement[] } | undefined;

/** Something else went on the clipboard (a copy, a cut, a copied link): a picture still being drawn is dropped. */
export function clipboardMoved(): void {
  generation += 1;
}

/** The items of this page's own copy when clipboard `html` is its picture standing alone. */
export function markedCopyItems(html: string): readonly BoardElement[] | undefined {
  return marked !== undefined && html.includes(marked.mark) ? marked.items : undefined;
}

/** Draws the picture: lazily, since it pulls in the exporter. */
async function drawPicture(copy: PictureCopy): Promise<Blob | null> {
  const [{ drawPictureCopy, drawItemsCopy }, { copiedItemsFrame }, { paintLooksForExport }] = await Promise.all([
    import('../export/copy-pictures.ts'),
    import('../export/frame.ts'),
    import('./drawing-looks.ts'),
  ]);
  const { picture } = copy;
  if (picture.kind === 'image') {
    const painted = await paintLooksForExport([picture.image], 'light', 2);
    try {
      return await drawPictureCopy(picture.image, painted.looks);
    } finally {
      painted.release();
    }
  }
  const frame = copiedItemsFrame(picture.elements, copy.measures);
  if (frame === undefined) return null;
  const [{ pageCardResolver }, painted] = await Promise.all([import('./export.ts'), paintLooksForExport(picture.elements, 'light', frame.scale)]);
  try {
    return await drawItemsCopy({
      elements: picture.elements,
      ...(copy.measures ? { measures: copy.measures } : {}),
      frame,
      paper: itemsPictureHasPaper(picture.elements, copy.words),
      looks: painted.looks,
      pageCard: pageCardResolver('light'),
    });
  } finally {
    painted.release();
  }
}

/** Safari writes the clipboard only once the copy event is over. */
function writesAfterTheEvent(): boolean {
  return typeof navigator !== 'undefined' && (navigator.vendor ?? '').startsWith('Apple');
}

/**
 * Remembers what this copy's picture stands for (nothing when it is not
 * one that stands alone) and, when there is a picture, starts drawing it
 * and writing it to the clipboard. Call it in the copy event, right after
 * writing the copy's words.
 */
export function copyPictureLater(copy: PictureCopy | undefined): void {
  marked = copy?.alone ? { mark: `${MARK_ATTRIBUTE}="${Math.random().toString(36).slice(2)}"`, items: copy.items } : undefined;
  if (copy === undefined || typeof document === 'undefined') return;
  const shell = maybeSession()?.shell;
  if (!canWriteClipboard(shell)) return;
  const attributes = marked?.mark ?? copy.payload;
  const made = generation;
  const startedAt = Date.now();
  const stillWanted = (): boolean => generation === made && Date.now() - startedAt < pictureCopyWindowMs(document.hasFocus(), copy.keepsWords);
  const before = copy.keepsWords ? previousItemsPicture : undefined;
  const content = (async (): Promise<{ png: Blob; html: string } | null> => {
    await assertMayExport(maybeSession()?.downloads);
    await before;
    if (!stillWanted()) return null;
    const png = await drawPicture(copy);
    if (png === null || !stillWanted()) return null;
    const base64 = encodeClipboardUtf8(new Uint8Array(await png.arrayBuffer()));
    const html = copiedPictureHtml(attributes, copiedPictureAlt(copy.picture, copy.words), png.type, base64);
    return stillWanted() ? { png, html } : null;
  })().catch(() => null);
  if (copy.keepsWords) previousItemsPicture = Promise.race([content, new Promise((resolve) => setTimeout(resolve, PREVIOUS_PICTURE_WAIT_MS))]);
  const flavor = (make: (drawn: { png: Blob; html: string }) => Blob): Promise<Blob> =>
    content.then((drawn) => (drawn === null ? Promise.reject(new Error('Nothing to copy.')) : make(drawn)));
  const items: Record<string, Promise<Blob>> = {
    'image/png': flavor((drawn) => drawn.png),
    'text/html': flavor((drawn) => new Blob([drawn.html], { type: 'text/html' })),
  };
  if (copy.keepsWords && copy.words.trim() !== '') items['text/plain'] = flavor(() => new Blob([copy.words], { type: 'text/plain' }));
  // A refused write stops reading the formats; they reject unread then.
  for (const item of Object.values(items)) item.catch(() => undefined);
  const write = (): void => void writeClipboard(items, shell).catch(() => undefined);
  if (writesAfterTheEvent()) setTimeout(write);
  else write();
}
