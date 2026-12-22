import { uiText } from '../i18n/locale.ts';
/**
 * Link addresses typed and never saved. One left behind (focus moved away
 * before Enter) waits for the same words: picking them and adding a link
 * again brings it back. A field closed on purpose forgets it.
 */

/** How many unsaved addresses one editor remembers; the oldest goes first. */
const REMEMBERED = 8;

/** Characters that do not tell two spots in the text apart: spacing and the Markdown marks around words. */
const MARKS = new Set(['*', '_', '`', '~', '#', '>', '+', '-']);

function bare(text: string): string {
  let out = '';
  for (const char of text) if (!MARKS.has(char) && char.trim() !== '') out += char;
  return out;
}

/** Where the words are: the text before them and the words, both without spacing or marks. */
export function linkDraftKey(before: string, words: string): string {
  return `${bare(before)}\n${bare(words)}`;
}

/** How the link field closed. */
export type LinkFieldEnd = 'saved' | 'cancelled' | 'left';

export const LINK_NOT_SAVED = uiText('The link address was not saved.');
export const LINK_KEPT = uiText('The link address was not saved. It is kept for these words.');

export class LinkDrafts {
  private readonly kept = new Map<string, string>();

  /** The address left unsaved for these words, if any. */
  get(key: string): string | undefined {
    return this.kept.get(key);
  }

  /**
   * Settles the field: `typed` is what was typed in it (null for nothing new), `key` where its words are (null when
   * unknown), `editorThere` whether the text is still on the page. Returns what to tell the person, or null.
   */
  close(end: LinkFieldEnd, key: string | null, typed: string | null, editorThere: boolean): string | null {
    if (key !== null) {
      this.kept.delete(key);
      if (end === 'left' && typed !== null) {
        this.kept.set(key, typed);
        for (const old of this.kept.keys()) if (this.kept.size > REMEMBERED) this.kept.delete(old);
      }
    }
    if (typed === null || end === 'saved') return null;
    return end === 'left' && key !== null && editorThere ? LINK_KEPT : LINK_NOT_SAVED;
  }
}
