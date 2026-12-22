import { uiText } from '../i18n/labels.ts';
export const STAGE_TITLE = uiText('Animation');
export const PREVIEW_STAGE_TITLE = uiText('Animation preview');
export const LOAD_TOO_SLOW = uiText('The animation took too long to load.');
export const STAGE_NAVIGATED = uiText('The animation\u2019s code left its stage while it loaded.');
export const STAGE_VERSION_MISMATCH = uiText('The player and the stage do not match. Reload the page.');
export const NO_FILM_ON_STAGE = 'no film on the stage';
export const STAGE_GONE = 'the stage was taken down';
export const ANOTHER_FILM_LOADED = 'the stage loaded another film';
export const frameTimedOut = (t: number, seconds: number): string =>
  uiText('Frame {0} s did not render within {1} s (is this tab in the background?).', t.toFixed(3), seconds);
export const SOUND_FAILED = uiText('The animation\u2019s sound could not be prepared, so it plays silent.');
export const endedLinesNotice = (agent: string, count: number, words: string): string =>
  count === 1 ? uiText('{0} rewrote a line, so the \u201c{1}\u201d typed by hand no longer shows.', agent, words) : uiText('{0} rewrote {1} lines, so the text typed by hand no longer shows.', agent, count);
export const askToPutBack = (agent: string): string => uiText('Ask {0} to put it back', agent);
export const undid = (label: string): string => uiText('Undid: {0}', label);
export const redid = (label: string): string => uiText('Redid: {0}', label);
export const NOTHING_TO_UNDO = uiText('Nothing to undo');
export const NOTHING_TO_REDO = uiText('Nothing to redo');
export const UNDO = uiText('Undo');
export const REDO = uiText('Redo');
