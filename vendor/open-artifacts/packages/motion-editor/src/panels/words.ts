import { uiText } from '../i18n/labels.ts';
export const CLOSE_PANEL = uiText('Close panel');
/** The Properties and Theme tabs together, as the side panel and its tab list are named. */
export const PROPERTIES_AND_THEME_TITLE = uiText('Properties and Theme');
export const panelOpened = (title: string): string => uiText('{0} opened', title);
export const panelClosed = (title: string): string => uiText('{0} closed', title);
export const UNDO_OR_REDO = uiText('Undo or redo');
export const RESIZE_SHEET = uiText('Resize panel');
