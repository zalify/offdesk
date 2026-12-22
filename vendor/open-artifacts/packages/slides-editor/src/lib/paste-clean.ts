import { uiText } from '../i18n/locale.ts';

/**
 * Pastes from other apps, tidied before the editor reads them: placeholder
 * characters go, chat-app emoji pictures turn back into emoji, the picture a
 * word processor adds beside copied text is dropped, pictures carried inline
 * as data come out as files, and a paste with nothing usable is refused.
 */

/** What a paste carries. */
export interface PasteContent {
  text: string;
  html: string;
  files: File[];
}

/** A tidied paste, or `'nothing'` when it brings nothing to add. */
export type CleanPaste = PasteContent | 'nothing';

export const NOTHING_TO_PASTE = uiText('That app didn\u2019t share anything to paste. Try a screenshot instead.');
export const ONLY_TEXT_PASTED = uiText('Only the text was pasted. Copy images on their own to add them.');

const MAX_HTML = 40_000_000;
const MAX_PICTURES = 20;
/** Smallest inline picture kept: bytes on its own, bytes beside words, and width beside words. */
const MIN_PICTURE = { alone: 100, besideWords: 2048, width: 48 };
/** Picture types kept when a paste carries them inline as base64 data. */
const INLINE_SUBTYPES = ['png', 'jpeg', 'gif', 'webp'];
const WORD_PROCESSOR = 'urn:schemas-microsoft-com:office:';
const ANY_IMG = /<img\b[^<>]*>/gi;
/** Object replacement characters, and the placeholder chat apps put for an embed. */
const PLACEHOLDERS = /\ufffc|(?<=data-lfile-embed="[^"<>]{1,80}">)\[embed: [^\]<]{1,80}\]/g;
const SKIN_TONE = ':skin-tone-';

const isSpace = (char: string | undefined): boolean => char !== undefined && char !== '' && char.trim() === '';
const visible = (text: string): boolean => /[^\s\p{Cf}]/u.test(text);
const isPicture = (file: File): boolean => file.type.startsWith('image/');

/** The attributes of one tag, lower-cased names. */
function attributesOf(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out.set(match[1]!.toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return out;
}

const ENTITIES = new Map([
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&apos;', "'"],
  ['&amp;', '&'],
]);

function decodeEntities(value: string): string {
  return value.replace(/&[#\w]{2,4};/g, (entity) => ENTITIES.get(entity) ?? entity);
}

const isCodePoint = (part: string): boolean => (part.length === 4 || part.length === 5) && [...part].every((char) => '0123456789abcdef'.includes(char));
const isEmojiPart = (char: string): boolean => /\p{Extended_Pictographic}/u.test(char) || /\p{Emoji_Component}/u.test(char);

/** The emoji a chat app's emoji picture stands for: its file is named by code points (`…/1f44d-1f3fd@2x.png`). */
function emojiOfPicture(tag: string): string | undefined {
  for (let end = tag.indexOf('.png"'); end >= 0; end = tag.indexOf('.png"', end + 1)) {
    let stem = tag.slice(0, end);
    if (stem.at(-3) === '@' && stem.at(-1) === 'x' && '0123456789'.includes(stem.at(-2)!)) stem = stem.slice(0, -3);
    const slash = stem.lastIndexOf('/');
    const parts = stem.slice(slash + 1).split('-');
    if (slash < 0 || parts.length > 12 || !parts.every(isCodePoint)) continue;
    const emoji = String.fromCodePoint(...parts.map((code) => Number.parseInt(code, 16)));
    return [...emoji].every(isEmojiPart) ? emoji : undefined;
  }
  return undefined;
}

/** The emoji name (`:thumbsup:`, maybe with `:skin-tone-3:`) starting at `at`, or undefined. */
function emojiNameAt(text: string, at: number): string | undefined {
  if (text[at] !== ':') return undefined;
  let end = at + 1;
  while (end < text.length && text[end] !== '"' && text[end] !== ':' && !isSpace(text[end])) end++;
  const length = end - at - 1;
  if (length < 1 || length > 80 || text[end] !== ':') return undefined;
  end++;
  const tone = end + SKIN_TONE.length;
  if (text.startsWith(SKIN_TONE, end) && '0123456789'.includes(text[tone] ?? 'x') && text[tone + 1] === ':') end = tone + 2;
  return text.slice(at, end);
}

/** `text` with each emoji name a picture stood for put back as the emoji. */
function swapEmojiNames(text: string, byName: ReadonlyMap<string, string>): string {
  if (byName.size === 0) return text;
  let out = '';
  for (let at = 0; at < text.length; ) {
    const name = emojiNameAt(text, at);
    out += name === undefined ? text[at] : (byName.get(name) ?? name);
    at += name === undefined ? 1 : name.length;
  }
  return out;
}

/** The emoji name a chat app wrote on its emoji picture. */
function statedEmojiName(tag: string): string | undefined {
  const attribute = 'data-stringify-emoji="';
  for (let at = tag.indexOf(attribute); at >= 0; at = tag.indexOf(attribute, at + 1)) {
    const name = emojiNameAt(tag, at + attribute.length);
    if (name !== undefined && tag[at + attribute.length + name.length] === '"') return name;
  }
  return undefined;
}

/** Each short `<img …>` tag (up to 1000 characters inside) replaced by what `swap` makes of it. */
function swapPictureTags(html: string, swap: (tag: string) => string): string {
  let out = '';
  let from = 0;
  for (let at = html.indexOf('<img ', from); at >= 0; at = html.indexOf('<img ', at + 1)) {
    if (at < from) continue;
    const close = html.indexOf('>', at + 5);
    const inside = close < 0 ? '' : html.slice(at + 5, close);
    if (inside === '' || inside.length > 1000 || inside.includes('<')) continue;
    out += html.slice(from, at) + swap(html.slice(at, close + 1));
    from = close + 1;
  }
  return out + html.slice(from);
}

/** A whole paste that is one web address. */
const isLoneLink = (value: string): boolean => {
  const scheme = ['http://', 'https://'].find((start) => value.startsWith(start));
  return scheme !== undefined && value.length > scheme.length && ![...value].some(isSpace);
};

/** A picture carried inline as base64 data: its type and the data, or undefined. */
function inlinePicture(src: string): { type: string; subtype: string; data: string } | undefined {
  const head = 'data:image/';
  const marker = src.indexOf(';base64,');
  const subtype = src.slice(head.length, marker);
  if (!src.startsWith(head) || marker < 0 || !INLINE_SUBTYPES.includes(subtype)) return undefined;
  return { type: `image/${subtype}`, subtype, data: src.slice(marker + ';base64,'.length) };
}

/** A style that hides what it is on (`display: none`, `visibility: hidden`). */
function hidesIt(style: string): boolean {
  const lower = style.toLowerCase();
  return [['display:', 'none'], ['visibility:', 'hidden']].some(([property, value]) => {
    for (let at = lower.indexOf(property!); at >= 0; at = lower.indexOf(property!, at + 1)) {
      if (lower.slice(at + property!.length).trimStart().startsWith(value!)) return true;
    }
    return false;
  });
}

/** Base64 as bytes, or null when it is not base64. */
function base64Bytes(data: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** A rich paste that carries nothing: an empty document span, a clip service stub or a design-tool marker. */
function carriesNothing(html: string): boolean {
  if (html.includes('data-clipservice-') || html.includes('(figmeta)')) return true;
  const mark = 'docs-internal-guid-';
  for (let at = html.indexOf(mark); at >= 0; at = html.indexOf(mark, at + 1)) {
    let quote = at + mark.length;
    while (quote < html.length && quote - at - mark.length <= 60 && /[\w-]/.test(html[quote]!)) quote++;
    const idLength = quote - at - mark.length;
    const close = html.indexOf('>', quote);
    if (idLength < 1 || idLength > 60 || html[quote] !== '"' || close < 0) continue;
    const between = html.slice(quote + 1, close);
    const after = html.slice(close + 1);
    if (between.length <= 1000 && !between.includes('<') && (after.startsWith('<span>&nbsp;</span>') || after.startsWith('<span>\u00a0</span>'))) return true;
  }
  return false;
}

/** `html` with the data of every inline `src="data:…"` taken out (the attribute stays, empty). */
function withoutInlineSources(html: string): string {
  const lower = html.toLowerCase();
  let out = '';
  let from = 0;
  for (let at = lower.indexOf('src'); at >= 0; at = lower.indexOf('src', Math.max(at + 1, from))) {
    let start = at + 3;
    while (isSpace(html[start])) start++;
    if (html[start] !== '=') continue;
    start++;
    while (isSpace(html[start])) start++;
    if (html[start] !== '"' && html[start] !== "'") continue;
    start++;
    if (!lower.startsWith('data:', start)) continue;
    let end = start;
    while (end < html.length && html[end] !== '"' && html[end] !== "'") end++;
    out += html.slice(from, start);
    from = end;
  }
  return out + html.slice(from);
}

/** True when the copied text only names the copied files (or is a lone link, or the HTML is one picture). */
export function textNamesFiles(files: readonly File[], text: string, html: string): boolean {
  const value = text.trim();
  if (value === '' || isLoneLink(value) || /^\s*(<meta[^>]*>\s*)?<img [^<>]*>\s*$/i.test(html)) return true;
  const names = new Set(files.map((file) => file.name));
  return value.split(/\r\n|\r|\n/).every((line) => names.has(line.trim()));
}

/** Pictures carried in the HTML as data, as files (none when they are tiny, hidden or responsive). */
export function picturesInHtml(html: string, besideWords: boolean): File[] {
  const pictures: File[] = [];
  for (const [tag] of html.matchAll(ANY_IMG)) {
    const said = attributesOf(tag);
    const picture = inlinePicture(said.get('src') ?? '');
    // Responsive or lazy pictures, hidden ones, and (beside words) narrow ones are decoration.
    const skipped = said.has('srcset') || said.has('data-src') || hidesIt(said.get('style') ?? '');
    const narrow = besideWords && Number.parseInt(said.get('width') ?? '', 10) < MIN_PICTURE.width;
    const bytes = picture && !skipped && !narrow ? base64Bytes(picture.data) : null;
    if (!picture || !bytes || bytes.length < (besideWords ? MIN_PICTURE.besideWords : MIN_PICTURE.alone)) continue;
    pictures.push(new File([bytes], `image.${picture.subtype}`, { type: picture.type }));
    if (pictures.length === MAX_PICTURES) break;
  }
  return pictures;
}

/** The alt text of the first picture in the HTML, if it has one. */
export function pictureAltIn(html: string): string {
  for (const [tag] of html.matchAll(ANY_IMG)) {
    const alt = attributesOf(tag).get('alt')?.trim();
    if (alt) return alt;
  }
  return '';
}

/** Tidies a paste from another app. `plain`: the person asked for plain text. Our own clipboard passes as is. */
export function cleanPaste(content: PasteContent, plain = false): CleanPaste {
  if (content.html.length > MAX_HTML || content.html.includes('data-open-artifacts-clipboard')) return content;
  const emojiByName = new Map<string, string>();
  let html = swapPictureTags(content.html.replace(PLACEHOLDERS, ''), (tag) => {
    const name = statedEmojiName(tag);
    const emoji = emojiOfPicture(tag);
    if (name === undefined || emoji === undefined) return tag;
    emojiByName.set(name, emoji);
    return emoji;
  });
  const text = swapEmojiNames(content.text.replaceAll('\ufffc', ''), emojiByName);
  const hasText = visible(text);
  let files =
    hasText && html !== '' && !textNamesFiles(content.files, text, html) && (html.includes(WORD_PROCESSOR) || !/<img[\s>]/i.test(html))
      ? content.files.filter((file) => !isPicture(file))
      : content.files;
  if (files.length === 0 && html.includes('data:image/') && !plain) {
    files = picturesInHtml(html, hasText);
    html = withoutInlineSources(html);
  }
  if (hasText) return { text, html, files };
  if (files.length > 0) {
    const alt = pictureAltIn(content.html);
    return { text: '', html: alt === '' ? '<img>' : `<img alt="${alt.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">`, files };
  }
  return carriesNothing(html) || (content.html.includes('data:image') && !plain) ? 'nothing' : content;
}

/** The note a tidied paste shows: nothing to paste, or (while typing) that only its words went in. */
export function pasteNote(before: PasteContent, after: CleanPaste, inText: boolean): string | undefined {
  if (after === 'nothing') return NOTHING_TO_PASTE;
  return inText && before.files.length === 0 && after.files.length > 0 && after.text !== '' ? ONLY_TEXT_PASTED : undefined;
}
