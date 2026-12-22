import { uiText } from '../i18n/labels.ts';
export const TEXT = uiText('Text');
export const textNumber = (number: number): string => uiText('Text {0}', number);
export const resetText = (number: number): string => uiText('Reset Text {0}', number);
export const WORDS_ON_SCREEN = uiText('Words on screen');
export const MORE_TEXT = uiText('More text');
export const ELSEWHERE_IN_SCENE = uiText('Elsewhere in this scene');
export const NOT_ON_SCREEN = uiText('Changes not on screen now');
export const fieldlessHint = (agent: string): string =>
  uiText('Some words on the picture have no field here. The animation sets them itself. Ask {0} to change them.', agent);
export const fieldlessNote = (agent: string): string => uiText('The animation sets this text itself. Ask {0} to change it.', agent);
export const changeWords = (words: string): string => uiText('{0}, change', words);
export const noTextHere = (agent: string): string => uiText('No text here can be changed. Ask {0} instead.', agent);
export const FINISH_COMMENTING = uiText('Leave comment mode to change text.');
export const PAUSE_TO_CHANGE_TEXT = uiText('Pause to change text');
export const LINE_GONE = uiText('That text is no longer in the animation, so your change wasn\u2019t kept.');
export const TOO_MUCH_TEXT = uiText('You\u2019ve changed too much text to save more. Reset some of it and try again.');
export const TEXT_CHANGED = uiText('Text changed');
export const TEXT_RESET = uiText('Text reset');
export const TEXT_CHANGE = uiText('Text change');
export const TEXT_CHANGE_UNDONE = uiText('Text change undone');
export const TEXT_CHANGE_REDONE = uiText('Text change redone');
/** Undo's name for a change to a duplicate's words. */
export const WORDS_STEP = uiText('Words');
export const TEXT_ON_PICTURE = uiText('Text on the picture');
