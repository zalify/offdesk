import type { EditingMode } from '../state/transitions.ts';
import type { KeyPress } from '../state/event-reducer.ts';
import { dropLastGrapheme } from '../chips/people-list.ts';
export const BLANK_AND_FORMULA_ENTRY_MODES = ['', '=A1'].map(
  (text): EditingMode => ({
    kind: 'editing',
    text,
    textAtStart: '',
    typingIn: 'cell',
  }),
);
