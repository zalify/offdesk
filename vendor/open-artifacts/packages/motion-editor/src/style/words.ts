import { uiText } from '../i18n/labels.ts';
/** The theme tab's name. */
export const THEME_LABEL = uiText('Theme');

export const FINDING_STYLE = uiText('Finding this animation\u2019s colors and fonts\u2026');
export const NOTHING_TO_STYLE = (agent: string): string => uiText('Nothing here can be changed in Theme. Ask {0} instead.', agent);
export const FILM_STOPPED = (agent: string): string => uiText('The animation has stopped with an error. Ask {0} to fix it.', agent);
export const NO_ANIMATION_YET = uiText('There is no animation to style yet.');

export const FONT_SECTION = uiText('Font');
export const SAME_AS_BODY = uiText('Same as Body');
export const SEARCH_FONTS = uiText('Search fonts');
export const NO_FONTS_MATCH = uiText('No fonts match.');
export const MORE_GOOGLE_FONTS = uiText('More from Google Fonts');

export const FONT_UNDO_LABEL = uiText('Font');
export const PALETTE_UNDO_LABEL = uiText('Palette');

export const CANNOT_SAVE = uiText('That change couldn\u2019t be saved. This page can\u2019t change the animation right now.');
export const CANNOT_UNDO = uiText('That change can no longer be undone.');
export const CANNOT_REDO = uiText('That change can no longer be redone.');
export const TOO_MANY_FILES = (agent: string): string =>
  uiText('This animation has too many files to save that change. Ask {0} to remove the ones it no longer uses.', agent);
export const LATER_RECORD = uiText('This animation\u2019s style was set by a newer version of this page, so it can\u2019t be changed here.');

export const lacksLetters = (count: number, names: string): string =>
  count === 1
    ? uiText('{0} lacks some of this animation\u2019s letters, so the original font is shown.', names)
    : uiText('{0} lack some of this animation\u2019s letters, so the original fonts are shown.', names);
