import { uiText } from '../i18n/labels.ts';
/** The words of a group of things picked on the picture together. */

export const SELECTION = uiText('Selection');
export const MOVE = uiText('Move');
export const REMOVE = uiText('Remove');
export const COMMENT_ON_THESE = uiText('Comment on these elements');
export const NOTHING_SELECTED = uiText('Nothing selected');
export const UPDATING_SELECTION = uiText('Updating the selection');
export const CANT_MOVE_THESE = uiText('These can\u2019t be moved here. Ask the agent to move them.');
export const CANT_DUPLICATE_ONE = uiText('One of these can\u2019t be duplicated here. Ask the agent to duplicate it.');
export const CANT_HIDE_ONE = uiText('One of these can\u2019t be hidden here. Ask the agent to hide it.');
export const SAVE_FAILED_UNDONE = uiText('That change couldn\u2019t be saved, so it was undone.');
export const SELECT_ALL = uiText('Select all');
export const ALIGN = uiText('Align items');
export const alignRefused = (reason: string): string => uiText('Align items. {0}', reason);

export const selectedCount = (n: number): string => n === 1 ? uiText('1 object selected') : uiText('{0} objects selected', n);
export const movedCount = (n: number): string => n === 1 ? uiText('1 object moved') : uiText('{0} objects moved', n);
export const resizedCount = (n: number): string => n === 1 ? uiText('1 object resized') : uiText('{0} objects resized', n);
export const duplicatedCount = (n: number): string => n === 1 ? uiText('1 object duplicated') : uiText('{0} objects duplicated', n);
export const hiddenCount = (n: number): string => n === 1 ? uiText('1 layer hidden') : uiText('{0} layers hidden', n);
export const deletedCount = (n: number): string => n === 1 ? uiText('1 object deleted') : uiText('{0} objects deleted', n);
export const hiddenDeleted = (hidden: number, deleted: number): string => uiText('{0} hidden, {1} deleted', hidden, deleted);
/** The menu's name says "objects" for one as well. */
export const objectActions = (n: number): string => uiText('Actions for {0} objects', n);
