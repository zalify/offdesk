/**
 * What a paste from another app brings, tidied before the board or a
 * text field reads it: chat apps' emoji pictures back to emoji, their
 * placeholders gone, pictures inlined in the HTML turned into files, a
 * picture's file name or address not pasted as words, and clipboards
 * that carry nothing usable (a document's empty selection, a design
 * tool's private data) refused.
 */

import { clipboardTextIsFileNames, decodeHtmlEntities, htmlPieces, htmlWithTablesAsLines, lonePictureHtml, ownClipboardHtml } from '@openartifactsai/whiteboard-core';
import { isImageFile } from './media.ts';

/** The flavors of a paste. */
export interface PastedFlavors {
  text: string;
  html: string;
  files: readonly File[];
}

/** Clipboard HTML this long is left as it is. */
export const TIDY_HTML_LIMIT = 40_000_000;
/** At most this many pictures are taken out of pasted HTML. */
export const INLINE_PICTURE_LIMIT = 20;
/** An inlined picture smaller than this (bytes) is not taken: alone, and beside words (an icon, a bullet). */
const SMALLEST_PICTURE = { alone: 100, besideWords: 2048 } as const;
/** An inlined picture narrower than this (its `width`) is not taken beside words. */
const NARROWEST_PICTURE_BESIDE_WORDS = 48;

/** The words a pasted picture was described with, by its file. */
const pictureWords = new WeakMap<File, string>();

/** The description that came with a pasted picture, if any. */
export function pastedPictureAlt(file: File): string | undefined {
  return pictureWords.get(file);
}

/** Whether pasted text holds something to read (not only spaces and invisible format characters). */
export function hasPastedWords(text: string): boolean {
  for (const char of text) if (char.trim() !== '' && !/\p{Cf}/u.test(char)) return true;
  return false;
}

/** The emoji a chat app's emoji picture stands for, read from its image file name (`1f44d-1f3fb.png`). */
function emojiOfPictureAddress(src: string): string | undefined {
  const file = src.split(/[/?#]/).filter((part) => part !== '').find((part) => part.endsWith('.png'));
  const stem = file?.slice(0, -'.png'.length).replace(/@\dx$/, '');
  if (stem === undefined) return undefined;
  const parts = stem.split('-');
  if (parts.length > 12 || parts.some((part) => !/^[\da-f]{4,5}$/.test(part))) return undefined;
  const emoji = String.fromCodePoint(...parts.map((part) => Number.parseInt(part, 16)));
  const allEmoji = [...emoji].every((char) => /\p{Extended_Pictographic}/u.test(char) || /\p{Emoji_Component}/u.test(char));
  return allEmoji ? emoji : undefined;
}

/** A chat emoji's short name with its optional skin tone (`:thumbsup::skin-tone-2:`). */
function isEmojiName(name: string): boolean {
  const [base, tone, ...rest] = name.split('::');
  if (rest.length > 0 || base === undefined || !base.startsWith(':') || base.length < 3 || base.length > 82) return false;
  const inner = base.replace(/^:|:$/g, '');
  if (!base.endsWith(':') && tone === undefined) return false;
  if (inner === '' || /[\s":]/.test(inner)) return false;
  return tone === undefined || /^skin-tone-\d:$/.test(tone);
}

/** HTML with chat placeholders gone and emoji pictures replaced by their emoji; the emoji by short name. */
function withoutChatClutter(html: string): { html: string; emoji: Map<string, string> } {
  const emoji = new Map<string, string>();
  let out = '';
  let at = 0;
  let afterFileEmbed = false;
  for (const piece of htmlPieces(html)) {
    if (piece === undefined) break;
    if ('tag' in piece) {
      const { tag } = piece;
      const name = tag.attributes.get('data-stringify-emoji');
      const char = tag.name === 'img' && name !== undefined && isEmojiName(name) ? emojiOfPictureAddress(tag.attributes.get('src') ?? '') : undefined;
      out += html.slice(at, tag.from) + (char ?? html.slice(tag.from, tag.to));
      if (char !== undefined && name !== undefined) emoji.set(name, char);
      afterFileEmbed = !tag.closing && tag.attributes.has('data-lfile-embed');
      at = tag.to;
      continue;
    }
    if ('text' in piece && afterFileEmbed && /^\[embed: [^\]<]{1,80}\]/.test(piece.text)) {
      out += html.slice(at, piece.from);
      at = piece.from + (piece.text.indexOf(']') + 1);
    }
    afterFileEmbed = false;
  }
  return { html: (out + html.slice(at)).replaceAll('\ufffc', ''), emoji };
}

/** Pictures written into pasted HTML as `data:` addresses, as files (hidden, lazy and responsive ones skipped). */
function picturesInHtml(html: string, besideWords: boolean): File[] {
  const files: File[] = [];
  for (const piece of htmlPieces(html)) {
    if (piece === undefined) return [];
    if (!('tag' in piece) || piece.tag.name !== 'img' || piece.tag.closing) continue;
    const { attributes } = piece.tag;
    const src = attributes.get('src') ?? '';
    const head = /^data:image\/(png|jpeg|gif|webp);base64,/.exec(src);
    const style = (attributes.get('style') ?? '').toLowerCase().replace(/\s+/g, '');
    if (head === null || attributes.has('srcset') || attributes.has('data-src') || style.includes('display:none') || style.includes('visibility:hidden')) continue;
    if (besideWords && Number.parseInt(attributes.get('width') ?? '', 10) < NARROWEST_PICTURE_BESIDE_WORDS) continue;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(src.slice(head[0].length)), (char) => char.charCodeAt(0));
    } catch {
      continue;
    }
    if (bytes.length < (besideWords ? SMALLEST_PICTURE.besideWords : SMALLEST_PICTURE.alone)) continue;
    const format = head[1] ?? 'png';
    const file = new File([bytes], `image.${format}`, { type: `image/${format}` });
    const alt = pastedAlt(attributes.get('alt'));
    if (alt !== '') pictureWords.set(file, alt);
    files.push(file);
    if (files.length === INLINE_PICTURE_LIMIT) break;
  }
  return files;
}

/** A pasted description made fit to keep: entities read, one line, no control characters, at most 500 characters. */
function pastedAlt(value: string | undefined): string {
  return [...decodeHtmlEntities((value ?? '').slice(0, 4000)).replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, 500).join('');
}

/** The description of the one picture pasted HTML holds alone, else `""`. */
function lonePictureAlt(html: string): string {
  if (!lonePictureHtml(html) || ownClipboardHtml(html)) return '';
  for (const piece of htmlPieces(html)) if (piece !== undefined && 'tag' in piece && piece.tag.name === 'img') return pastedAlt(piece.tag.attributes.get('alt'));
  return '';
}

/** Clipboards from apps that share nothing usable: a document's empty selection, a clipping service, a design tool's private data. */
function sharesNothing(html: string): boolean {
  if (html.includes('data-clipservice-') || html.includes('(figmeta)')) return true;
  const marker = 'docs-internal-guid-';
  const at = html.indexOf(marker);
  if (at < 0) return false;
  // The document's wrapper (id="docs-internal-guid-…") holding one empty span.
  const rest = html.slice(at + marker.length);
  const quote = rest.indexOf('"');
  if (quote < 1 || quote > 60 || !/^[\w-]+$/.test(rest.slice(0, quote))) return false;
  const close = rest.indexOf('>', quote);
  if (close < 0 || close - quote > 1001 || rest.slice(quote + 1, close).includes('<')) return false;
  const inside = rest.slice(close + 1);
  return inside.startsWith('<span>&nbsp;</span>') || inside.startsWith('<span>\u00a0</span>');
}

/**
 * A paste tidied: the same flavors when there is nothing to change,
 * `"nothing"` when the clipboard carries nothing usable (the paste is
 * refused), else new flavors. `plain` is a paste as plain text (no
 * pictures are taken out of the HTML then); `inText`, a paste into a text
 * (tables among the words become lines of tab-separated cells).
 */
export function tidyPaste(pasted: PastedFlavors, plain: boolean, inText = false): PastedFlavors | 'nothing' {
  if (pasted.html.length > TIDY_HTML_LIMIT || ownClipboardHtml(pasted.html)) return pasted;
  const { html: cleanHtml, emoji } = withoutChatClutter(pasted.html);
  let html = cleanHtml;
  const text = pasted.text.replaceAll('\ufffc', '').replace(/:[^\s":]+:(?::skin-tone-\d:)?/g, (name) => emoji.get(name) ?? name);
  const words = hasPastedWords(text);
  const fromOffice = html.includes('urn:schemas-microsoft-com:office:');
  const showsPictures = /<img(?:\s|>)/i.test(html);
  let files = words && html !== '' && !clipboardTextIsFileNames(pasted.files, text, html) && (fromOffice || !showsPictures) ? pasted.files.filter((file) => !isImageFile(file)) : pasted.files;
  if (files.length === 0 && html.includes('data:image/') && !plain) {
    files = picturesInHtml(html, words);
    html = html.replace(/(\bsrc\s*=\s*["'])data:[^"']*/gi, '$1');
  }
  const pictures = files.filter(isImageFile);
  const alt = lonePictureAlt(pasted.html);
  if (pictures.length === 1 && pictures[0] !== undefined && alt !== '') pictureWords.set(pictures[0], alt);
  if (words) return { text, html: inText && !plain ? htmlWithTablesAsLines(text, html) : html, files };
  if (files.length > 0) {
    return { text: '', html: alt === '' ? '<img>' : `<img alt="${alt.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">`, files };
  }
  return sharesNothing(html) || (pasted.html.includes('data:image') && !plain) ? 'nothing' : pasted;
}
