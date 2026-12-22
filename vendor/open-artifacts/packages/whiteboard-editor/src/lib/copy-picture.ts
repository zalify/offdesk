/**
 * The picture a copy of board items also puts on the clipboard, for apps
 * that take pictures rather than words: the one picture copied, or the
 * whole copy when it is mostly drawn (arrows, pictures, pen strokes, empty
 * shapes, stickers). The board's words stay the copy's first flavor; the
 * picture follows a moment later (see `services/copy-picture.ts`).
 */

import { escapeClipboardHtml, isSvgBase64DataUrl, isUploadedBlobSource, ridesHost, type BoardElement, type ElementId, type ImageElement } from '@openartifactsai/whiteboard-core';

/** What the picture shows. */
export type CopiedPicture =
  /** The one picture copied, as its own file shows it. */
  | { kind: 'image'; image: ImageElement }
  /** Everything copied, drawn as the board draws it. */
  | { kind: 'items'; elements: readonly BoardElement[] };

/** What a copy carries: its items, and the picture of them when there is one. */
export interface CopyWithPicture {
  /** The items on the clipboard (a lone cropped picture kept in the board goes without the stickers on it). */
  items: BoardElement[];
  picture?: CopiedPicture;
  /**
   * The picture stands for the items: its HTML carries only a mark this page knows, so a paste here gives the items
   * back and a paste anywhere else the picture. Set when a cropped picture kept in the board is among them.
   */
  alone: boolean;
  /** The copy's words stay on the clipboard beside the picture (a lone picture's do not). */
  keepsWords: boolean;
}

/** A picture whose crop is drawn from a file kept in the board itself, not from an upload. */
function croppedInBoard(element: BoardElement): element is ImageElement {
  return element.type === 'image' && element.crop !== undefined && !isUploadedBlobSource(element.src);
}

/**
 * The one picture in `copied` when everything else just rides along with
 * it: stickers and highlights that were not picked themselves and, for a drawing,
 * texts in one of its groups and arrows in one of its groups or not
 * picked themselves. `undefined` when the copy is more than a picture.
 */
export function lonePicture(copied: readonly BoardElement[], picked: ReadonlySet<ElementId>): ImageElement | undefined {
  const picture = copied.find((element): element is ImageElement => element.type === 'image');
  if (picture === undefined) return undefined;
  const drawing = isSvgBase64DataUrl(picture.src);
  const ownGroups = new Set(picture.groups ?? []);
  const inItsGroup = (element: BoardElement): boolean => (element.groups ?? []).some((group) => ownGroups.has(group));
  const ridesAlong = (element: BoardElement): boolean => {
    if (ridesHost(element)) return !picked.has(element.id);
    if (!drawing) return false;
    if (element.type === 'text') return inItsGroup(element);
    return element.type === 'arrow' && (inItsGroup(element) || !picked.has(element.id));
  };
  return copied.every((element) => element === picture || ridesAlong(element)) ? picture : undefined;
}

/** Whether a copy is mostly drawn: it has an arrow, a picture, a pen stroke (not a highlight) or a shape without words, or is all stickers and highlights. */
export function mostlyDrawn(copied: readonly BoardElement[]): boolean {
  const drawn = (element: BoardElement): boolean =>
    element.type === 'arrow' || element.type === 'image' || (element.type === 'stroke' && !ridesHost(element)) || (element.type === 'shape' && element.text.trim() === '');
  return copied.some(drawn) || copied.every(ridesHost);
}

/**
 * What copying (or cutting, `cut`) the items `copied` carries, the
 * selection being `picked`. A lone picture is drawn as its file, unless
 * it is a cropped picture kept in the board and either a video or cut
 * with more than itself; a mostly drawn copy is drawn whole, unless a cut
 * takes a cropped picture kept in the board.
 */
export function copyWithPicture(copied: readonly BoardElement[], picked: ReadonlySet<ElementId>, cut: boolean): CopyWithPicture {
  const picture = lonePicture(copied, picked);
  if (picture !== undefined) {
    const kept = croppedInBoard(picture);
    const bare = kept && !cut && copied.every((element) => element.type !== 'text' && element.type !== 'arrow');
    const drawn = !kept || (picture.video === undefined && !(cut && copied.length > 1));
    return { items: bare ? [picture] : [...copied], ...(drawn ? { picture: { kind: 'image', image: picture } } : {}), alone: drawn && kept, keepsWords: false };
  }
  const anyKept = copied.some(croppedInBoard);
  if (!mostlyDrawn(copied) || (anyKept && cut)) return { items: [...copied], alone: false, keepsWords: false };
  return { items: [...copied], picture: { kind: 'items', elements: copied }, alone: anyKept, keepsWords: true };
}

/** Whether a picture of all the copied items goes on paper: when they have words or anything but shapes and stickers. Else it is see-through. */
export function itemsPictureHasPaper(elements: readonly BoardElement[], words: string): boolean {
  return words !== '' || elements.some((element) => element.type !== 'shape' && element.type !== 'sticker');
}

/** The picture's text for apps that read it: a lone picture's description and the copy's words, one per line. */
export function copiedPictureAlt(picture: CopiedPicture, words: string): string {
  if (picture.kind === 'items') return words;
  return [picture.image.alt, words].filter((part): part is string => part !== undefined && part !== '').join('\n');
}

/** How long after the copy its picture may still land, ms: 2 s once the page has lost the focus, 4 s beside the words, else as long as it takes. */
export function pictureCopyWindowMs(focused: boolean, keepsWords: boolean): number {
  if (!focused) return 2000;
  return keepsWords ? 4000 : Number.POSITIVE_INFINITY;
}

/** The HTML flavor that goes with the picture: an `<img>` with `attributes` (the copy's payload, or the mark of a picture that stands alone). */
export function copiedPictureHtml(attributes: string, alt: string, type: string, base64: string): string {
  return `<img ${attributes} alt="${escapeClipboardHtml(alt)}" src="data:${escapeClipboardHtml(type)};base64,${base64}">`;
}
