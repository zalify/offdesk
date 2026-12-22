/**
 * Keyboard chords as menus show, announce and match them. Pure.
 *
 * A chord is written once, platform-neutral ({ mod: true, shift: true, key: 'K' }), and read on the platform at hand:
 * `mod` is ⌘ on Apple and Ctrl elsewhere.
 */

/** True on Apple platforms, where `mod` is ⌘ and chords are shown with symbols. */
export function onApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

/** A key combination, platform-neutral. */
export interface KeyChord {
  /**
   * A letter or digit, a punctuation character, `+`, a function key (`F1`…) or a key as `KeyboardEvent.key` names it
   * (`Enter`, `Escape`, `Tab`, `Backspace`, `Delete`, `ArrowUp`, `PageDown`, `Space`…).
   */
  key: string;
  /** The platform's command key: ⌘ on Apple, Ctrl elsewhere. */
  mod?: boolean;
  /** The Control key itself (on Apple, in addition to ⌘). */
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

/** A chord with its modifiers as the keyboard reports them on one platform. */
export interface HeldChord {
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** The fields of a keydown a chord is matched against. */
export interface ChordPress {
  key: string;
  code?: string;
  keyCode?: number;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** `getModifierState('AltGraph')`. */
  altGraph?: boolean;
}

interface KeyWords {
  /** Shown in a menu or tooltip, elsewhere and on Apple. */
  shown: [string, string];
  /** Read out by a screen reader, elsewhere and on Apple. */
  said: [string, string];
  /** As `aria-keyshortcuts` spells it. */
  aria: string;
}

const both = (word: string): [string, string] => [word, word];

const NAMED_KEYS: Readonly<Record<string, KeyWords>> = {
  space: { shown: both('Space'), said: both('Space'), aria: 'Space' },
  enter: { shown: ['Enter', '↵'], said: both('Enter'), aria: 'Enter' },
  escape: { shown: both('Esc'), said: both('Esc'), aria: 'Escape' },
  tab: { shown: both('Tab'), said: both('Tab'), aria: 'Tab' },
  backspace: { shown: ['Backspace', '⌫'], said: ['Backspace', 'Delete'], aria: 'Backspace' },
  delete: { shown: ['Delete', '⌦'], said: both('Delete'), aria: 'Delete' },
  insert: { shown: both('Insert'), said: both('Insert'), aria: 'Insert' },
  home: { shown: both('Home'), said: both('Home'), aria: 'Home' },
  end: { shown: both('End'), said: both('End'), aria: 'End' },
  pageup: { shown: both('Page Up'), said: both('Page Up'), aria: 'PageUp' },
  pagedown: { shown: both('Page Down'), said: both('Page Down'), aria: 'PageDown' },
  arrowup: { shown: both('↑'), said: both('Up'), aria: 'ArrowUp' },
  arrowdown: { shown: both('↓'), said: both('Down'), aria: 'ArrowDown' },
  arrowleft: { shown: both('←'), said: both('Left'), aria: 'ArrowLeft' },
  arrowright: { shown: both('→'), said: both('Right'), aria: 'ArrowRight' },
};

/** Modifier words, in the order they are written: shown elsewhere, shown on Apple, said elsewhere, said on Apple, aria. */
const MODIFIERS: readonly { held: keyof Omit<HeldChord, 'key'>; other: string; apple: string; saidApple: string; aria: string }[] = [
  { held: 'ctrl', other: 'Ctrl', apple: '⌃', saidApple: 'Control', aria: 'Control' },
  { held: 'alt', other: 'Alt', apple: '⌥', saidApple: 'Option', aria: 'Alt' },
  { held: 'shift', other: 'Shift', apple: '⇧', saidApple: 'Shift', aria: 'Shift' },
  { held: 'meta', other: 'Ctrl', apple: '⌘', saidApple: 'Command', aria: 'Meta' },
];

/** The physical key of each punctuation character on a US layout. */
const PUNCTUATION_CODES: Readonly<Record<string, string>> = {
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  ';': 'Semicolon',
  "'": 'Quote',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  '-': 'Minus',
  '=': 'Equal',
  '`': 'Backquote',
};

const LATIN_KEY = /^[a-z0-9]$/i;
const FUNCTION_KEY = /^F([1-9]|1\d|2[0-4])$/;

/** The key's id in {@link NAMED_KEYS}, or undefined for a character or function key. */
function namedKey(key: string): string | undefined {
  const id = key === ' ' ? 'space' : key.toLowerCase();
  return Object.hasOwn(NAMED_KEYS, id) ? id : undefined;
}

/** The chord with its modifiers as they are held on this platform. */
export function holdChord(chord: KeyChord, apple: boolean): HeldChord {
  return {
    key: chord.key === ' ' ? 'Space' : chord.key,
    meta: apple && chord.mod === true,
    ctrl: chord.ctrl === true || (!apple && chord.mod === true),
    alt: chord.alt === true,
    shift: chord.shift === true,
  };
}

function keyWord(key: string, pick: 'shown' | 'said', apple: boolean): string {
  const named = namedKey(key);
  if (named !== undefined) return NAMED_KEYS[named]![pick][apple ? 1 : 0];
  return key.length === 1 ? key.toUpperCase() : key;
}

/** The chord as a menu row or tooltip shows it: "⇧⌘K" on Apple, "Ctrl+Shift+K" elsewhere. */
export function chordLabel(chord: KeyChord, apple: boolean): string {
  const held = holdChord(chord, apple);
  const key = keyWord(held.key, 'shown', apple);
  if (apple) return MODIFIERS.filter((m) => held[m.held]).map((m) => m.apple).join('') + key;
  const words = [...new Set(MODIFIERS.filter((m) => held[m.held]).map((m) => m.other))];
  return [...words, key].join('+');
}

/** The chord in words, for a screen reader: "Shift+Command+K" on Apple, "Ctrl+Shift+K" elsewhere. */
export function chordSpoken(chord: KeyChord, apple: boolean): string {
  const held = holdChord(chord, apple);
  const words = [...new Set(MODIFIERS.filter((m) => held[m.held]).map((m) => (apple ? m.saidApple : m.other)))];
  return [...words, keyWord(held.key, 'said', apple)].join('+');
}

/** The chord as `aria-keyshortcuts` takes it: "Meta+Shift+K" on Apple, "Control+Shift+K" elsewhere. */
export function chordAriaKeys(chord: KeyChord, apple: boolean): string {
  const held = holdChord(chord, apple);
  const named = namedKey(held.key);
  const key = named !== undefined ? NAMED_KEYS[named]!.aria : held.key === '+' ? 'Plus' : keyWord(held.key, 'shown', false);
  return [...MODIFIERS.filter((m) => held[m.held]).map((m) => m.aria), key].join('+');
}

/** Reads an `aria-keyshortcuts` value written by {@link chordAriaKeys} back into a held chord; null when it isn't one. */
export function parseAriaKeys(text: string): HeldChord | null {
  const parts = text.trim().split('+');
  const last = parts.pop();
  if (last === undefined || last === '' || /\s/.test(text.trim())) return null;
  const held: HeldChord = { key: last === 'Plus' ? '+' : last, meta: false, ctrl: false, alt: false, shift: false };
  for (const part of parts) {
    const modifier = MODIFIERS.find((m) => m.aria === part);
    if (modifier === undefined) return null;
    held[modifier.held] = true;
  }
  return held;
}

/**
 * Whether an open menu can act on the chord itself: it holds ⌘, Ctrl or Alt, or is a function key. Chords that end in
 * Enter or Space (the menu's own activation), paste, and Control+Option on Apple (the AltGr of some layouts) are left to
 * the page.
 */
export function menuTakesChord(held: HeldChord, apple: boolean): boolean {
  const named = namedKey(held.key);
  if (named === 'enter' || named === 'space') return false;
  if (!held.meta && !held.ctrl && !held.alt) return FUNCTION_KEY.test(held.key);
  if (apple && held.ctrl && held.alt) return false;
  const paste = held.key.toLowerCase() === 'v' && !held.alt;
  return !paste;
}

/** The Latin letter or digit on the physical key pressed, lower-cased; '' when it isn't one. */
function physicalLatin(press: ChordPress): string {
  const code = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(press.code ?? '');
  if (code) return (code[1] ?? code[2] ?? '').toLowerCase();
  const keyCode = press.keyCode ?? 0;
  if ((keyCode >= 65 && keyCode <= 90) || (keyCode >= 48 && keyCode <= 57)) return String.fromCharCode(keyCode).toLowerCase();
  return '';
}

/**
 * Whether a keydown is the held chord. The modifiers must be the same. A letter or digit is taken as typed, so a
 * remapped Latin layout keeps its letters; a non-Latin character falls back to the physical key, except under AltGr.
 * A punctuation chord also matches its physical key when the layout puts another character there. `+` takes `=` too.
 */
export function chordMatchesPress(held: HeldChord, press: ChordPress): boolean {
  if (press.metaKey !== held.meta || press.ctrlKey !== held.ctrl || press.altKey !== held.alt) return false;
  // AltGr reports Control and Alt while it types a character: that is text, not a chord.
  if (press.altGraph === true && press.ctrlKey && press.altKey && press.key.length === 1) return false;
  const typed = press.key;
  const want = held.key;

  if (want === '+') return (typed === '+' || typed === '=' || press.code === 'NumpadAdd') && (press.shiftKey || !held.shift);

  if (LATIN_KEY.test(want)) {
    if (press.shiftKey !== held.shift) return false;
    if (typed.toLowerCase() === want.toLowerCase()) return true;
    if (LATIN_KEY.test(typed) || (press.altGraph === true && !press.altKey)) return false;
    return physicalLatin(press) === want.toLowerCase();
  }

  if (want.length > 1) {
    const named = namedKey(want);
    const pressedNamed = namedKey(typed);
    const same = named !== undefined ? pressedNamed === named : typed.toLowerCase() === want.toLowerCase();
    return same && press.shiftKey === held.shift;
  }

  const code = PUNCTUATION_CODES[want];
  if (typed === want) {
    if (press.shiftKey === held.shift) return true;
    // A layout that needs Shift to type the character still means the plain chord.
    return !held.shift && (code === undefined || press.code !== code);
  }
  if (code === undefined || press.code !== code || press.shiftKey !== held.shift || LATIN_KEY.test(typed)) return false;
  // Another character on the same physical key: Shift or Option made it, or the layout has something else there.
  return held.shift || press.altKey || !/^[ -~]$/.test(typed);
}

/**
 * Whether a keydown edits the text of the field it lands in: it moves the caret, deletes, uses the clipboard or
 * undoes (with or without ⌘ / Ctrl), or types a character with Option.
 */
export function editsText(press: ChordPress): boolean {
  if (/^(Arrow|Home$|End$|Backspace$|Delete$)/.test(press.key)) return true;
  if (press.altKey) return !press.metaKey;
  const letter = physicalLatin(press);
  return press.shiftKey ? letter === 'v' || letter === 'z' : ['a', 'c', 'v', 'x', 'y', 'z'].includes(letter);
}

/** Symbols shortcut text is written with, and their spoken names: elsewhere, on Apple. */
const SHORTCUT_SYMBOLS: Readonly<Record<string, [string, string]>> = {
  '⌘': ['Ctrl', 'Command'],
  '⌃': ['Ctrl', 'Control'],
  '⌥': ['Alt', 'Option'],
  '⇧': both('Shift'),
  '↵': both('Enter'),
  '⏎': both('Enter'),
  '⌫': ['Backspace', 'Delete'],
  '⌦': both('Delete'),
  '⎋': both('Esc'),
  '⇥': both('Tab'),
  '↑': both('Up'),
  '↓': both('Down'),
  '←': both('Left'),
  '→': both('Right'),
};

/**
 * Shortcut text written with symbols ("⇧⌘Z", "⌘↵") in words for a screen reader ("Shift+Command+Z"); text that is
 * already words ("Ctrl+Shift+Z") comes back as it is.
 */
export function spokenShortcut(text: string, apple: boolean): string {
  const words: string[] = [];
  let rest = '';
  for (const char of text) {
    const symbol = SHORTCUT_SYMBOLS[char];
    if (symbol === undefined) {
      rest += char;
      continue;
    }
    if (rest !== '') words.push(rest);
    rest = '';
    words.push(symbol[apple ? 1 : 0]);
  }
  if (rest !== '') words.push(rest);
  return words.map((word) => word.replace(/^\+|\+$/g, '')).filter((word) => word !== '').join('+');
}
