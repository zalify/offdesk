import { uiText } from '../i18n/labels.ts';
/** The properties panel and tab name. */
export const PROPERTIES = uiText('Properties');
export const SHOW_PANEL = uiText('Show the properties panel');
export const HIDE_PANEL = uiText('Hide the properties panel');
export const ON_SCREEN_NOW = uiText('On screen now');
export const sceneOf = (number: number, total: number): string => uiText('Scene {0} of {1}', number, total);
export const PREVIOUS_SCENE = uiText('Previous scene');
export const NEXT_SCENE = uiText('Next scene');
export const SCENE = uiText('Scene');
export const NAME = uiText('Name');
export const RESET_NAME = uiText('Reset Name');
export const LENGTH = uiText('Length');
export const RESET_LENGTH = uiText('Reset length');
export const SPEED = uiText('Speed');
export const SECONDS_UNIT = 's';
export const HALF_SPEED_MARK = '½×';
export const DOUBLE_SPEED_MARK = '2×';
export const HALF_SPEED = uiText('Half speed, twice as long');
export const DOUBLE_SPEED = uiText('Double speed, half as long');
export const CANT_GO_SLOWER = uiText('This scene can\u2019t go slower');
export const CANT_GO_FASTER = uiText('This scene can\u2019t go faster');
export const RENAME_SCENE = uiText('Rename\u2026');
export const renameSceneTitle = (name: string): string => uiText('Rename \u201c{0}\u201d', name);
export const RENAME = uiText('Rename');
export const CHANGE_LENGTH = uiText('Change length\u2026');
export const sceneLengthTitle = (name: string): string => uiText('Length of \u201c{0}\u201d', name);
export const SET_LENGTH = uiText('Set length');
export const CANCEL = uiText('Cancel');

export const RESET_ALL = uiText('Reset all changes');
export const resetAllTip = (agent: string): string => uiText('Takes back every change people made to this animation, so it is as {0} last made it', agent);
export const ALL_RESET = uiText('All changes reset');
export const ALL_BROUGHT_BACK = uiText('All changes brought back');
export const UNDO_CANT_RUN = uiText('Undo can\u2019t run right now. Try again in a moment.');

export const SAVE_REFUSED = uiText('Your change could not be saved. Try again in a moment.');
export const LATER_RECORD = uiText('This animation was changed by a newer version of the page, so this page leaves those changes as they are.');
