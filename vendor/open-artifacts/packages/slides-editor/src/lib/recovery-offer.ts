import { uiFormat, uiText } from '../i18n/locale.ts';

/**
 * The offer to restore unsaved edits from an earlier visit: whether a slide it
 * lists has changed since the offer appeared (so that Restore would replace a
 * newer version), and the words the offer says.
 */

/** One slide the offer lists, as it was when the offer appeared. */
export interface OfferedSlide {
  /** The unsaved text (null: deleted in the unsaved edits). */
  text: string | null;
  /** The saved text those edits were made on (null: no file then); absent in older copies. */
  base?: string | null;
  /** Whether the slide was in the deck when the offer appeared. */
  present: boolean;
  /** Its saved text when the offer appeared. */
  seen: string | null;
}

/** That slide now: absent when it is not in the deck. */
export interface SlideNow {
  savedText: string | null;
  /** It has edits here not yet saved. */
  edited: boolean;
}

/**
 * True when restoring would replace a newer version of the slide: it was
 * deleted or edited here since the offer appeared, or its saved text differs
 * from the unsaved edits and from what they were made on.
 */
export function offeredSlideChanged(offered: OfferedSlide, now: SlideNow | undefined): boolean {
  if (!now) return offered.present;
  if (now.edited) return true;
  const published = now.savedText;
  if (published === offered.text) return false;
  return published !== offered.seen || (offered.base !== undefined && published !== offered.base);
}

/** One listed slide for the words: its number (0 when not in the presentation), and whether it changed. */
export interface OfferSlide {
  number: number;
  changed: boolean;
}

/** What the offer says, and what its button that drops the edits is called. */
export interface OfferWords {
  sentence: string;
  discard: string;
}

/** "a", "a and b", "a, b and c". */
function joined(parts: readonly string[]): string {
  return parts.length < 2 ? (parts[0] ?? '') : uiFormat`${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** "slide 3", "slides 2, 5 and a deleted slide", "the outline". */
export function slidesNamed(slides: readonly OfferSlide[]): string {
  const numbers = slides
    .map((s) => s.number)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const gone = slides.length - numbers.length;
  const parts = numbers.map(String);
  if (gone > 0) parts.push(gone === 1 ? uiText('a deleted slide') : uiFormat`${gone} deleted slides`);
  if (parts.length === 0) return uiText('the outline');
  if (gone === 0) return `${numbers.length === 1 ? 'slide' : 'slides'} ${joined(parts)}`;
  return numbers.length === 0 ? joined(parts) : uiFormat`slides ${joined(parts)}`;
}

/**
 * The offer's words. When a listed slide changed since, it warns that
 * Restore replaces the newer version, and the other choice keeps it.
 */
export function offerWords(slides: readonly OfferSlide[], outline: boolean, ago: string): OfferWords {
  const changed = slides.filter((s) => s.changed);
  if (changed.length === 1) {
    const [only] = changed;
    const sentence =
      only!.number > 0
        ? uiFormat`Slide ${only!.number} has changed since your unsaved edits. Restoring them replaces the newer version.`
        : uiText('A slide that is no longer in the presentation has changed since your unsaved edits. Restoring them replaces the newer version.');
    return { sentence, discard: uiText('Keep newer version') };
  }
  if (changed.length > 1) {
    const numbers = changed
      .map((s) => s.number)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    const gone = changed.length - numbers.length;
    const parts = numbers.map(String);
    if (gone > 0) parts.push(gone === 1 ? uiText('one no longer in the presentation') : uiFormat`${gone} no longer in the presentation`);
    const who = numbers.length > 0 ? uiFormat`Slides ${joined(parts)}` : uiText('Slides that are no longer in the presentation');
    return { sentence: uiFormat`${who} have changed since your unsaved edits. Restoring them replaces the newer versions.`, discard: uiText('Keep newer versions') };
  }
  if (slides.length === 1 && !outline) {
    const [only] = slides;
    return { sentence: only!.number > 0 ? uiFormat`Restore your unsaved edits to slide ${only!.number}?` : uiText('Restore a deleted slide with your unsaved edits?'), discard: uiText('Discard') };
  }
  if (outline) {
    const where = slides.length ? uiFormat`${slidesNamed(slides)} and the outline` : uiText('the outline');
    return { sentence: uiFormat`Found unsaved changes to ${where} (title, sections and slide order) from ${ago}. Restore them?`, discard: uiText('Discard') };
  }
  return { sentence: uiFormat`Found unsaved changes to ${slidesNamed(slides)} from ${ago}. Restore them?`, discard: uiText('Discard') };
}
