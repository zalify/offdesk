import { uiFormat, uiText } from '../i18n/locale.ts';
/**
 * What a paste from another app holds when it brings no files: pictures
 * written into its HTML as data: URLs, words, or nothing usable at all
 * (an app that put only a marker on the clipboard).
 */

export const PASTE_SAYS = {
  nothing: uiText('That app didn\u2019t share anything to paste. Try a screenshot instead.'),
  textOnly: uiText('Only the text was pasted. Copy images on their own to add them.'),
} as const;

/** At most this many images are placed from one paste or drop; the rest are named in a notice. */
export const MAX_PLACED_IMAGES = 6;

/** The notice when a paste or drop holds more images than are placed. */
export function placedFirstNotice(count: number): string {
  return count === 1 ? uiText('Placing only the first image. Add the rest separately.') : uiFormat`Placing the first ${count} images. Add the rest separately.`;
}

/** HTML larger than this is not looked through. */
const HTML_LIMIT = 40_000_000;
/** Pictures taken from one paste. */
const PICTURE_LIMIT = 20;
/** Smallest picture taken: on its own, and beside words (where small ones are icons, emoji, tracking pixels). */
const LEAST_BYTES = { alone: 100, besideWords: 2048 } as const;
/** Beside words, a picture drawn narrower than this is an icon. */
const LEAST_WIDTH = 48;
/** Markers a clip service or a design tool puts on the clipboard with nothing behind them. */
const BARE_MARKERS = ['data-clipservice-', '(figmeta)'];
/** A document editor's line id, which marks an empty line when all it holds is one blank span. */
const DOCUMENT_LINE = 'docs-internal-guid-';
const BLANK_SPANS = ['<span>&nbsp;</span>', '<span>\u00a0</span>'];
/** Picture formats taken from data: URLs. */
const DATA_FORMATS = new Set(['png', 'jpeg', 'gif', 'webp']);

/** Whether the HTML is only another app's marker: an empty document line, or a marker with nothing behind it. */
function onlyMarker(html: string): boolean {
  if (BARE_MARKERS.some((marker) => html.includes(marker))) return true;
  const at = html.indexOf(DOCUMENT_LINE);
  if (at < 0) return false;
  // The id's quote, then the rest of that tag (no other tag inside), then the blank span.
  const quote = html.indexOf('"', at + DOCUMENT_LINE.length);
  const tagEnd = html.indexOf('>', quote);
  if (quote < 0 || tagEnd < 0 || quote - at > DOCUMENT_LINE.length + 60 || tagEnd - quote > 1001) return false;
  if (html.slice(quote, tagEnd).includes('<')) return false;
  return BLANK_SPANS.some((span) => html.startsWith(span, tagEnd + 1));
}

/** The format of a base64 data: URL of a picture taken from HTML, and where its data starts. */
function dataPicture(src: string): { format: string; start: number } | null {
  const prefix = 'data:image/';
  if (!src.startsWith(prefix)) return null;
  const marker = src.indexOf(';base64,', prefix.length);
  const format = marker < 0 ? '' : src.slice(prefix.length, marker);
  return DATA_FORMATS.has(format) ? { format, start: marker + ';base64,'.length } : null;
}

/** Whether an inline style hides the element. */
function hiddenByStyle(style: string): boolean {
  const flat = style.toLowerCase().replace(/\s+/g, '');
  return flat.includes('display:none') || flat.includes('visibility:hidden');
}

/** A picture found in pasted HTML. */
export interface HtmlPicture {
  type: string;
  name: string;
  bytes: Uint8Array;
  alt: string;
}

const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return found ? (found[2] ?? found[3] ?? found[4] ?? '') : undefined;
};

const decodeBase64 = (text: string): Uint8Array | null => {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
};

/** The visible data: pictures of pasted HTML, in order, at most 20. */
export function htmlPictures(html: string, besideWords: boolean): HtmlPicture[] {
  const found: HtmlPicture[] = [];
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = attribute(tag, 'src') ?? '';
    const picture = dataPicture(src);
    if (!picture) continue;
    if (attribute(tag, 'srcset') !== undefined || attribute(tag, 'data-src') !== undefined) continue;
    if (hiddenByStyle(attribute(tag, 'style') ?? '')) continue;
    if (besideWords && Number.parseInt(attribute(tag, 'width') ?? '', 10) < LEAST_WIDTH) continue;
    const bytes = decodeBase64(src.slice(picture.start));
    if (!bytes || bytes.length < (besideWords ? LEAST_BYTES.besideWords : LEAST_BYTES.alone)) continue;
    found.push({ type: `image/${picture.format}`, name: `image.${picture.format}`, bytes, alt: (attribute(tag, 'alt') ?? '').trim() });
    if (found.length === PICTURE_LIMIT) break;
  }
  return found;
}

/** What to do with a paste that carries no files and is not the editor's own. */
export type PasteVerdict = { kind: 'nothing' } | { kind: 'pictures'; pictures: HtmlPicture[] } | { kind: 'text-only' } | null;

/**
 * Words only, and pictures in the HTML beside them: the words are pasted
 * and the notice says the pictures were not. Pictures alone: they are
 * placed. Neither, from an app that marks the clipboard with nothing
 * behind it: nothing is pasted, and the notice says so. Anything else
 * (null) is pasted as before.
 */
export function pasteVerdict(input: { html: string; text: string }): PasteVerdict {
  const { html } = input;
  if (!html || html.length > HTML_LIMIT) return null;
  const words = input.text.replaceAll('￼', '').trim() !== '';
  if (words) return htmlPictures(html, true).length ? { kind: 'text-only' } : null;
  const pictures = htmlPictures(html, false);
  if (pictures.length) return { kind: 'pictures', pictures };
  return onlyMarker(html) || html.includes('data:image') ? { kind: 'nothing' } : null;
}

/** A picture format browsers cannot draw (HEIC, TIFF), by its type or name; undefined for the rest. */
export function unopenableFormat(file: { type: string; name?: string }): 'HEIC' | 'TIFF' | undefined {
  const type = file.type.toLowerCase();
  const name = (file.name ?? '').toLowerCase();
  return UNDRAWABLE.find((each) => each.types.some((start) => type.startsWith(start)) || each.endings.some((end) => name.endsWith(end)))?.format;
}

/** Picture formats a browser cannot draw: the types they start with and the file endings they have. */
const UNDRAWABLE: readonly { format: 'HEIC' | 'TIFF'; types: string[]; endings: string[] }[] = [
  { format: 'HEIC', types: ['image/heic', 'image/heif'], endings: ['.heic', '.heif'] },
  { format: 'TIFF', types: ['image/tiff'], endings: ['.tif', '.tiff'] },
];

/** The notice for a picture in such a format. */
export const unopenableNotice = (format: string): string => uiFormat`${format} files can\u2019t be opened here. Save as JPEG or PNG and try again.`;
