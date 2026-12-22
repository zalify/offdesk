/** Edit mode's words for the person (pure: no DOM). */

import { uiFormat, uiText } from '../i18n/locale.ts';

export const REFUSE_FROM_DATA =
  uiText('This comes from the data, so it can\u2019t be edited. You can delete it, or ask the agent to change what it shows.');
export const REFUSE_PAGE_WRITTEN = uiText('The page writes this, so it can\u2019t be edited. You can delete it, or ask the agent to change it.');
export const REFUSE_CUT = uiText('What the page writes can\u2019t be cut. You can delete it, or ask the agent to move it.');
export const CHAPTER_NEEDS_WORDS = uiText('A chapter needs words. Ask the agent to delete the chapter.');

/** Words that can't be emptied: the selector they sit in and why. */
export const LABEL_REQUIRED_REFUSALS: readonly (readonly [selector: string, refusal: string])[] = [
  ['thead', uiText('A column needs a heading. Ask the agent to delete the column.')],
  ['[role="tab"]', uiText('A tab needs a label. Ask the agent to delete the tab.')],
  ['summary', uiText('A section needs a label. Ask the agent to delete the section.')],
  ['button', uiText('A button needs a label. Ask the agent to delete the button.')],
];

/** Why emptied words can't go, from what they sit in (`within(selector)`: the words are inside it). */
export function emptiedRefusal(within: (selector: string) => boolean): string | null {
  return LABEL_REQUIRED_REFUSALS.find(([selector]) => within(selector))?.[1] ?? null;
}

/** Why typing into a written value is refused. */
export const uneditableRefusalFor = (fromData: boolean): string => (fromData ? REFUSE_FROM_DATA : REFUSE_PAGE_WRITTEN);

/** The hover label of an atom inside words: what it is, or null for words. */
export function describeUneditableKind(atom: { written: boolean; fromData: boolean; control: boolean }): string | null {
  if (atom.written) return atom.fromData ? uiText('From the data') : uiText('Written by the page');
  return atom.control ? uiText('Part of the page\u2019s controls') : null;
}

export const CLICK_IN_TEXT_FIRST = uiText('Click in the text first.');
export const LINK_CANT_HOLD_WRITTEN = uiText('A link can\u2019t include what the page writes.');
export const SELECT_TEXT_FIRST = uiText('Select some text first.');
export const LINK_URL_HINT = uiText('Enter a web address like https://example.com');

export const EDIT_GROUP_LABEL = uiText('Page, editing');
export const DRAG_TO_MOVE = uiText('Drag to move');
export const MORE_ACTIONS = uiText('More actions');
export const MOVE_CARD_EARLIER = uiText('Move card earlier');
export const MOVE_CARD_LATER = uiText('Move card later');
export const DELETE_CARD = uiText('Delete card');
export const DELETE_LABEL = uiText('Delete');
export const SELECTION_ACTIONS = uiText('Selection actions');
export const BOLD_LABEL = uiText('Bold');
export const ITALIC_LABEL = uiText('Italic');
export const LINK_LABEL = uiText('Link');
export const LINK_URL_LABEL = uiText('Link URL');
export const OPEN_LINK_LABEL = uiText('Open link');
export const REMOVE_LINK_LABEL = uiText('Remove link');
export const REMOVE_LINK_TIP = uiText('Remove the link');
export const CANCEL_LINK_LABEL = uiText('Cancel link');
export const CANCEL_LINK_TIP = uiText('Cancel (Esc)');
export const EDIT_PILL_LABEL = uiText('Edit');
export const EDIT_PILL_TITLE = uiText('Edit the page');
export const SOURCE_INSPECT_LABEL = uiText('See where this comes from');

/** "Revenue card moved earlier." and the like, for the live region. */
export const cardMovedMessage = (name: string, how: 'moved' | 'earlier' | 'later' | 'deleted'): string =>
  how === 'moved' ? uiFormat`${name} moved.` : how === 'deleted' ? uiFormat`${name} deleted.` : uiFormat`${name} moved ${how}.`;

/** "Bold (⌘B)". */
export const withShortcut = (name: string, shortcut: string): string => `${name} (${shortcut})`;
