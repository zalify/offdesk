import { uiLocale } from '@openartifactsai/editor-kit/language';
import { uiFormat, uiText } from '../i18n/locale.ts';
/**
 * The notice an export shows when artboards that fill the window are taller
 * than what they show: their frame is exported whole, so the file ends with
 * blank space.
 */

/** Blank space below the content, px, from which an export mentions it. */
export const BLANK_TAIL_NOTICE = 400;

/** An artboard exported with blank space below its content. */
export interface BlankTail {
  name: string;
  /** px of frame below the content. */
  tail: number;
}

/** Whether an artboard's export would end with blank space worth a notice. */
export function blankTail(frameHeight: number, contentBottom: number): number | null {
  const tail = frameHeight - contentBottom;
  return contentBottom > 0 && tail >= BLANK_TAIL_NOTICE ? tail : null;
}

/** A length rounded to the nearest 10 px. */
const about = (px: number): number => Math.round(px / 10) * 10;

/** The notice for artboards that end with blank space; `null` when none does. */
export function blankTailNotice(tails: readonly BlankTail[]): string | null {
  if (!tails.length) return null;
  if (tails.length === 1) return `“${tails[0]!.name}”’s frame is about ${about(tails[0]!.tail)} px taller than its content, so the file ends with that much blank space.`;
  const px = about(Math.max(...tails.map((item) => item.tail)));
  const who = tails.length > 3 ? uiFormat`${tails.length} artboards` : new Intl.ListFormat('en', { style: 'narrow', type: 'conjunction' }).format(tails.map((item) => `\u201c${item.name}\u201d`));
  return `${who} have frames taller than their content (by up to about ${px} px), so each ends with blank space in the file.`;
}

/** Names joined as the editor's language joins a list ("A, B and C"). */
const fontList = (names: readonly string[]): string => new Intl.ListFormat(uiLocale('en'), { style: 'long', type: 'conjunction' }).format(names);

/** How many fonts a note names before it counts the rest. */
const NAMED_FONTS = 4;

/** The note for fonts a picture could not draw in, so a stand-in font took over some text. */
export function fontSubstitutionNote(families: readonly string[]): string {
  if (!families.length) return uiText('Some text in this export may be in a substitute font: one of the design\u2019s web fonts could not be used.');
  const named = families.length > NAMED_FONTS ? families.slice(0, NAMED_FONTS - 1) : families;
  const rest = families.length - named.length;
  const list = rest ? [...named, rest === 1 ? uiText('1 other font') : uiFormat`${rest} other fonts`] : named;
  return uiFormat`Couldn\u2019t fully use ${fontList(list)}, so some text may appear in a substitute font.`;
}

/** The note for web fonts a file could not carry: their text keeps its look only online. */
export function fontsLeftOutNote(families: readonly string[]): string {
  if (!families.length) return uiText('Some web fonts couldn\u2019t be included in the file. Text in them shows as designed only while online.');
  return families.length === 1
    ? uiFormat`The font ${families[0]} couldn\u2019t be included in the file. Its text keeps that typeface only while online.`
    : uiFormat`The fonts ${fontList(families)} couldn\u2019t be included in the file. Their text keeps those typefaces only while online.`;
}

/**
 * The toast that sums up what an export could not do as asked: the first
 * note, how many more the Details dialog lists and, when some are about
 * fonts, how many.
 */
export function exportNotesTitle(notes: readonly string[], fontNotes = 0): string | null {
  if (!notes.length) return null;
  const more = notes.length - 1;
  if (!more) return uiFormat`Export notes: ${notes[0]}`;
  if (fontNotes < 1) return uiFormat`Export notes: ${notes[0]} (+${more} more)`;
  return more === 1
    ? uiFormat`Export notes: ${notes[0]} (+${more} more, about fonts)`
    : uiFormat`Export notes: ${notes[0]} (+${more} more, ${Math.min(fontNotes, more)} about fonts)`;
}
