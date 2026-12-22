import { uiText } from '../i18n/labels.ts';
export const TITLES = uiText('Titles');
export const ADD_TITLE = uiText('Add title');
export const TITLE_NEEDS_SCENE = uiText('You can add a title once this scene plays.');
export const titleNumber = (number: number): string => uiText('Title {0}', number);
export const deleteTitleNumber = (number: number): string => uiText('Delete title {0}', number);
export const SIZE = uiText('Size');
export const COLOR = uiText('Color');
export const BACKGROUND = uiText('Background');
export const X = 'X';
export const Y = 'Y';

/** What each ink is called; a color the film writes by value is called by its value. */
export const INK_NAMES: Readonly<Record<string, string>> = {
  ground: uiText('Base color'),
  main: uiText('Main color'),
  second: uiText('Second color'),
  accent: uiText('Accent color'),
  '#ffffff': uiText('White'),
  '#000000': uiText('Black'),
};

export const moveTitle = (words: string): string => uiText('{0}, move title', words);
export const MOVE_TITLE_HINT = uiText('Drag or use the arrow keys to move. Click to edit. Press Delete to remove.');
export const MOVE_TITLE_KEYS_HINT = uiText('Use the arrow keys to move, Enter to edit, and Delete to remove.');
export const TITLE_ADDED = uiText('Title added');
export const TITLE_DELETED = uiText('Title deleted');
export const TITLE_CHANGED = uiText('Title changed');
export const titlePlace = (x: number, y: number): string => uiText('Title at {0}% across, {1}% down', x, y);
export const NO_ROOM_FOR_TITLE = uiText('No room for another title. Delete one first.');
export const TITLE_SCENE_GONE = uiText('A title\u2019s scene is gone, so the title no longer shows.');
/** The undo history's name for a title change. */
export const TITLE_UNDO = uiText('Title');

export const titleTimes = (words: string, from: string, to: string): string => uiText('{0}, {1} to {2}', words, from, to);
export const titleStart = (words: string): string => uiText('Start of {0}', words);
export const titleEnd = (words: string): string => uiText('End of {0}', words);
export const STARTS_AT = uiText('Starts at');
export const ENDS_AT = uiText('Ends at');
export const MOVE_TO_PLAYHEAD = uiText('Move to playhead');
export const MOVE_TO_SCENE_BEFORE = uiText('Move to scene before');
export const MOVE_TO_SCENE_AFTER = uiText('Move to scene after');
export const spokenSeconds = (seconds: number): string => uiText('{0} seconds', Math.round(seconds * 10) / 10);
