/**
 * The styling the toolbar's menus and the keys share: each one said aloud when it is done, and refused, with the reason
 * said, while the doc is in Suggesting (these changes can't be suggested yet).
 */
import { announce } from '@openartifactsai/editor-kit';
import type { Command, EditorState } from 'prosemirror-state';
import { suggestingNow } from '../suggest/mode.ts';
import {
  type Align,
  type Shift,
  type Space,
  BODY_POINTS,
  alignAt,
  nextSize,
  setAlign,
  setFontSize,
  setLineSpacing,
  shiftAt,
  shiftRefused,
  shownSize,
  spaceOn,
  stepParagraphIndent,
  toggleShift,
  toggleSpace,
} from './text-styles.ts';

/** Why each kind of change waits for Editing. */
export const WHILE_SUGGESTING = {
  size: 'Switch to Editing to change font size.',
  font: 'Switch to Editing to change the font.',
  shift: 'Switch to Editing to change superscript or subscript.',
  spacing: 'Switch to Editing to change line spacing.',
  indent: 'Switch to Editing to change indent.',
  alignOrIndent: 'Switch to Editing to change alignment or indent.',
} as const;

export const SHIFT_IN_CODE = 'Code can’t be superscript or subscript.';

export const SHIFT_WORDS: Record<Shift, { name: string; on: string; off: string }> = {
  super: { name: 'Superscript', on: 'Superscript on', off: 'Superscript off' },
  sub: { name: 'Subscript', on: 'Subscript on', off: 'Subscript off' },
};

export const SPACING_WORDS: Record<number, { row: string; said: string }> = {
  100: { row: 'Single', said: 'Line spacing single' },
  115: { row: '1.15', said: 'Line spacing 1.15' },
  150: { row: '1.5', said: 'Line spacing 1.5' },
  200: { row: 'Double', said: 'Line spacing double' },
};

export const SPACE_WORDS: Record<Space, { row: string; added: string; removed: string }> = {
  spaceBefore: { row: 'Space before paragraph', added: 'Space before added', removed: 'Space before removed' },
  spaceAfter: { row: 'Space after paragraph', added: 'Space after added', removed: 'Space after removed' },
};

export const ALIGN_WORDS: Record<Align, { row: string; chord: string }> = {
  left: { row: 'Align left', chord: 'Mod-Shift-l' },
  center: { row: 'Align center', chord: 'Mod-Shift-e' },
  right: { row: 'Align right', chord: 'Mod-Shift-r' },
  justify: { row: 'Justify', chord: 'Mod-Shift-j' },
};

export const suggesting = (): boolean => suggestingNow();

/** Runs `command` when editing and says `said` once done; while suggesting it does nothing but say why. */
function guarded(refusal: string, command: Command, said: (before: EditorState) => string | null): Command {
  return (state, dispatch, view) => {
    if (suggesting()) {
      if (!command(state, undefined, view)) return false;
      if (dispatch) announce(refusal);
      return !!dispatch;
    }
    const words = said(state);
    const done = command(state, dispatch, view);
    if (done && dispatch && words) announce(words);
    return done;
  };
}

export const shiftCommand =
  (shift: Shift): Command =>
  (state, dispatch, view) => {
    if (!suggesting() && shiftRefused(state)) {
      if (dispatch) announce(SHIFT_IN_CODE);
      return !!dispatch;
    }
    return guarded(WHILE_SUGGESTING.shift, toggleShift(shift), before => (shiftAt(before) === shift ? SHIFT_WORDS[shift].off : SHIFT_WORDS[shift].on))(
      state,
      dispatch,
      view,
    );
  };

export const sizeCommand = (size: number | null): Command => guarded(WHILE_SUGGESTING.size, setFontSize(size), () => (size === null ? null : `${size} pt`));

export const stepSizeCommand =
  (direction: 1 | -1): Command =>
  (state, dispatch, view) => {
    const now = view ? shownSize(view) : BODY_POINTS;
    return sizeCommand(nextSize(now, direction))(state, dispatch, view);
  };

export const spacingCommand = (spacing: number): Command =>
  guarded(WHILE_SUGGESTING.spacing, setLineSpacing(spacing), () => SPACING_WORDS[spacing]?.said ?? null);

export const spaceCommand = (key: Space): Command =>
  guarded(WHILE_SUGGESTING.spacing, toggleSpace(key), before => (spaceOn(before, key) ? SPACE_WORDS[key].removed : SPACE_WORDS[key].added));

export const alignCommand = (align: Align): Command =>
  guarded(WHILE_SUGGESTING.alignOrIndent, setAlign(align), before =>
    alignAt(before) === align ? null : align === 'left' && alignAt(before) !== 'left' ? 'Alignment removed' : ALIGN_WORDS[align].row,
  );

export const paragraphIndentCommand = (direction: 1 | -1): Command =>
  guarded(WHILE_SUGGESTING.indent, stepParagraphIndent(direction), () => (direction > 0 ? 'Indent increased' : 'Indent decreased'));

/** The keys, for the editor's keymap. */
export const STYLE_KEYS: Record<string, Command> = {
  'Mod-.': shiftCommand('super'),
  'Mod-,': shiftCommand('sub'),
  'Mod-Shift-.': stepSizeCommand(1),
  'Mod-Shift-,': stepSizeCommand(-1),
  ...Object.fromEntries((Object.keys(ALIGN_WORDS) as Align[]).map(align => [ALIGN_WORDS[align].chord, alignCommand(align)])),
};
