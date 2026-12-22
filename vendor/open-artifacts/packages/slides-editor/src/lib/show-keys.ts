import { uiText } from '../i18n/locale.ts';

/**
 * Keys while presenting beyond the arrows: a slide number then Enter jumps
 * to it, Backspace or Shift+Space goes back, and (with single-key shortcuts
 * on) N / P step, B or . blacks the screen and W or , whitens it.
 */

export type BlankScreen = 'black' | 'white' | 'end';

/** What a key does in a show; null leaves it to the other keys. */
export type ShowKeyAction = { step: 1 | -1 } | { blank: 'black' | 'white' } | { slide: number } | 'digit' | null;

/** The fields of a keydown read here. */
export interface ShowKey {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

const LETTERS: Record<string, ShowKeyAction> = { n: { step: 1 }, p: { step: -1 }, b: { blank: 'black' }, '.': { blank: 'black' }, w: { blank: 'white' }, ',': { blank: 'white' } };

/**
 * A reader of show keys. Digits typed since the show last moved make a
 * number; Enter goes to the first playable slide numbered at least that.
 * `numbers`: each playable slide's number in the deck; `at`: where the show
 * is (moving on forgets the digits).
 */
export function showKeyReader(): (event: ShowKey, numbers: readonly number[], at: string, singleKeys: boolean) => ShowKeyAction {
  let typed = '';
  let typedAt = '';
  return (event, numbers, at, singleKeys) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.key === 'Shift') return null;
    const digits = typedAt === at ? typed : '';
    typed = '';
    typedAt = at;
    if (/^\d$/.test(event.key) && singleKeys) {
      typed = digits + event.key;
      return 'digit';
    }
    if (event.key === 'Enter' && digits !== '') {
      // The slide numbered as typed, or the next one shown; past the last, the last.
      const wanted = Number(digits);
      let slide = numbers.length - 1;
      for (let i = numbers.length - 1; i >= 0; i--) if (numbers[i]! >= wanted) slide = i;
      return { slide };
    }
    const back = event.key === 'Backspace' || (event.shiftKey && event.key === ' ');
    if (back) return { step: -1 };
    return singleKeys ? (LETTERS[event.key.toLowerCase()] ?? null) : null;
  };
}

/** What a screen reader hears when a blank screen shows. */
export function blankScreenWords(blank: BlankScreen): string {
  return blank === 'black' ? uiText('Black screen') : blank === 'white' ? uiText('White screen') : uiText('End of presentation');
}

/** The words on the end screen. */
export const END_OF_SHOW = uiText('End of presentation. Click to exit.');
