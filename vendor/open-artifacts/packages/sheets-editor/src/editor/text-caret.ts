import { dropLastGrapheme, graphemesOf } from '../chips/people-list.ts';

/** The text of a field and what is picked in it. */
export interface TextSelection {
  text: string;
  start: number;
  end: number;
  isBackward?: boolean;
}

/** A key pressed in a field, with what is held with it. */
export interface KeyInText {
  key: string;
  isShiftHeld: boolean;
  isAltHeld: boolean;
  isModifierHeld: boolean;
}

/** `insert` typed over what is picked, with the caret after it. */
export function insertIntoTextSelection({ text, start, end }: TextSelection, insert: string): TextSelection {
  let caret = start + insert.length;
  return {
    text: text.slice(0, start) + insert + text.slice(end),
    start: caret,
    end: caret,
  };
}

/** How far into `line` the caret goes when it keeps `column` characters, without splitting a character. */
function offsetWithinGraphemes(line: string, column: number): number {
  let offset = 0;
  for (let grapheme of graphemesOf(line)) {
    if (offset + grapheme.length > column) break;
    offset += grapheme.length;
  }
  return offset;
}

/** Where the caret at `at` goes for a key that moves it, or null for a key that does not. */
function caretAfterMove(text: string, at: number, { key, isAltHeld, isModifierHeld }: KeyInText, isWholeLine: boolean): number | null {
  let [before, after] = [text.slice(0, at), text.slice(at)];
  let isByWord = isAltHeld || isModifierHeld;
  let lineStart = before.lastIndexOf('\n') + 1;
  let lineEnd = at + (/^.*/.exec(after)?.[0].length ?? 0);
  switch (key) {
    case 'ArrowLeft':
    case 'Backspace':
      if (isWholeLine) return lineStart;
      return isByWord ? before.search(/\S*\s*$/) : dropLastGrapheme(before).length;
    case 'ArrowRight':
    case 'Delete': {
      if (isWholeLine) return lineEnd;
      let [next = ''] = graphemesOf(after);
      return at + (isByWord ? (/^\s*\S*/.exec(after)?.[0].length ?? 0) : next.length);
    }
    case 'Home':
      return isByWord ? 0 : lineStart;
    case 'End':
      return isByWord ? text.length : lineEnd;
    case 'ArrowUp': {
      if (isWholeLine) return 0;
      let lineAboveStart = text.slice(0, Math.max(0, lineStart - 1)).lastIndexOf('\n') + 1;
      let lineAbove = text.slice(lineAboveStart, Math.max(lineAboveStart, lineStart - 1));
      return lineStart === 0 ? 0 : lineAboveStart + offsetWithinGraphemes(lineAbove, at - lineStart);
    }
    case 'ArrowDown': {
      if (isWholeLine) return text.length;
      let [lineBelow = ''] = text.slice(lineEnd + 1).split('\n');
      return lineEnd === text.length ? lineEnd : lineEnd + 1 + offsetWithinGraphemes(lineBelow, at - lineStart);
    }
    default:
      return null;
  }
}

/** What a field holds after a key, worked out without the field, or null when the key does nothing to the text or caret. */
export function textCaretAfterKey(selection: TextSelection, keyPress: KeyInText, isWholeLine = false): TextSelection | null {
  let { text, start, end, isBackward = false } = selection;
  let { key, isShiftHeld, isModifierHeld } = keyPress;
  let isOneCharacter = key.length === String.fromCodePoint(key.codePointAt(0) ?? 0).length;
  if (isOneCharacter && !isModifierHeld) return insertIntoTextSelection(selection, key);
  if (isOneCharacter)
    return key.toLowerCase() === 'a'
      ? {
          text,
          start: 0,
          end: text.length,
        }
      : null;
  let isDelete = key === 'Backspace' || key === 'Delete';
  if (isDelete && start !== end) return insertIntoTextSelection(selection, '');
  let isTowardStart = /^(?:Backspace|Home|Arrow(?:Left|Up))$/.test(key);
  let [anchor, focus] = isBackward ? [end, start] : [start, end];
  let caret = caretAfterMove(text, isShiftHeld ? focus : isTowardStart ? start : end, keyPress, isWholeLine);
  if (caret === null) return null;
  if (isDelete)
    return insertIntoTextSelection(
      {
        text,
        start: Math.min(start, caret),
        end: Math.max(end, caret),
      },
      '',
    );
  if (isShiftHeld)
    return {
      text,
      start: Math.min(anchor, caret),
      end: Math.max(anchor, caret),
      isBackward: caret < anchor,
    };
  let collapsedAt = start !== end && /^Arrow(?:Left|Right)$/.test(key) ? (isTowardStart ? start : end) : caret;
  return {
    text,
    start: collapsedAt,
    end: collapsedAt,
  };
}
