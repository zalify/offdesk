/**
 * The design's keyboard shortcuts sheet (⌘/): General, Tools, Text,
 * Objects and View, each row a key this editor really has. With nothing to
 * edit (view only) it lists what still works: copying, finding, commenting
 * and the view.
 */

import { uiText } from '../i18n/locale.ts';
import { isApplePlatform, sheetGroups, type HelpGroup, type HelpRow, type ShownGroup } from '@openartifactsai/editor-kit';
import { chordLabel, type KeyChord } from '@openartifactsai/ui/key-chord';

export const ENTER_KEY = isApplePlatform() ? uiText('Return') : uiText('Enter');
export const KEYBOARD_SHORTCUTS = uiText('Keyboard shortcuts');
export const SINGLE_KEY_SHORTCUTS = uiText('Single-key shortcuts');
export const HELP_CHORD: KeyChord = { mod: true, key: '/' };
/** ⌥⌘M (Ctrl+Alt+M elsewhere): comment mode on or off, whether single-key shortcuts are on or off. */
export const COMMENT_CHORD: KeyChord = { mod: true, alt: true, key: 'M' };

/** What the canvas offers now, which decides some rows. */
export interface SheetOffer {
  editable: boolean;
  /** Comments can be placed (C, or ⌥⌘M). */
  comments: boolean;
  /** The page has two or more artboards to step through (N, ⇧N). */
  steps: boolean;
  /** The Table tool is in the toolbar. */
  tables: boolean;
}

const row = (label: string, ...keys: KeyChord[]): HelpRow => ({ label, keys });
const key = (name: string, more: Omit<KeyChord, 'key'> = {}): KeyChord => ({ key: name, ...more });
const mod = (name: string, more: Omit<KeyChord, 'key' | 'mod'> = {}): KeyChord => ({ key: name, mod: true, ...more });

export function designHelpGroups(offer: SheetOffer, apple: boolean): HelpGroup[] {
  const shared: HelpRow[] = [
    row(uiText('Find'), mod('F')),
    ...(offer.editable ? [row(uiText('Find and replace'), mod('H', { shift: apple }))] : []),
    ...(offer.comments ? [row(uiText('Comment'), key('C'), COMMENT_CHORD)] : []),
    row(uiText('Copy link'), mod('L', { alt: true })),
    row(uiText('Copy as PNG'), mod('C', { shift: true })),
    row(KEYBOARD_SHORTCUTS, HELP_CHORD),
  ];
  const view: HelpGroup = {
    name: uiText('View'),
    rows: [
      row(uiText('Play'), mod('Enter')),
      row(uiText('Layout guides'), key('G', { shift: true })),
      row(uiText('Zoom in'), mod('+')),
      row(uiText('Zoom out'), mod('-')),
      row(uiText('Fit artboards'), key('1', { shift: true })),
      row(uiText('Zoom to selection'), key('2', { shift: true })),
      row(uiText('Zoom to 100%'), mod('0'), key('0', { shift: true })),
      row(uiText('Hold to move the view'), key('Space')),
      ...(offer.steps ? [row(uiText('Next artboard'), key('N')), row(uiText('Previous artboard'), key('N', { shift: true }))] : []),
      row(uiText('Show or hide panels'), mod('\\')),
    ],
  };
  if (!offer.editable) return [{ name: uiText('General'), rows: [row(uiText('Copy'), mod('C')), ...shared] }, view];
  return [
    {
      name: uiText('General'),
      rows: [
        row(uiText('Undo'), mod('Z')),
        row(uiText('Redo'), mod('Z', { shift: true })),
        row(uiText('Cut'), mod('X')),
        row(uiText('Copy'), mod('C')),
        row(uiText('Paste'), mod('V')),
        row(uiText('Delete'), key('Backspace')),
        row(uiText('Select all'), mod('A')),
        ...shared,
        row(uiText('Ask the agent'), mod('Enter', { shift: true })),
      ],
    },
    {
      name: uiText('Tools'),
      rows: [
        row(uiText('Select'), key('V')),
        row(uiText('Hand'), key('H')),
        row(uiText('Text'), key('T')),
        row(uiText('Artboard'), key('A'), key('B')),
        row(uiText('Note'), key('S')),
        row(uiText('Section'), key('S', { shift: true })),
        row(uiText('Pencil'), key('P')),
        row(uiText('Pen'), key('P', { shift: true })),
        row(uiText('Rectangle'), key('R')),
        row(uiText('Ellipse'), key('O')),
        row(uiText('Line'), key('L')),
        row(uiText('Arrow'), key('L', { shift: true })),
        ...(offer.tables ? [row(uiText('Table'), key('T', { shift: true }))] : []),
        row(uiText('Image'), key('I', { shift: true })),
      ],
    },
    {
      name: uiText('Text'),
      rows: [row(uiText('Bold'), mod('B')), row(uiText('Italic'), mod('I')), row(uiText('Underline'), mod('U')), row(uiText('Strikethrough'), mod('X', { shift: true })), row(uiText('Link'), mod('K'))],
    },
    {
      name: uiText('Objects'),
      rows: [
        row(uiText('Duplicate'), mod('D')),
        row(uiText('Group'), mod('G')),
        row(uiText('Ungroup'), mod('G', { shift: true })),
        row(uiText('Lock or unlock'), mod('L'), mod('L', { shift: true })),
        row(uiText('Bring to front'), key(']'), mod(']', { alt: true })),
        row(uiText('Send to back'), key('['), mod('[', { alt: true })),
        row(uiText('Bring forward'), mod(']')),
        row(uiText('Send backward'), mod('[')),
        row(uiText('Copy properties'), mod('C', { alt: true })),
        row(uiText('Paste properties'), mod('V', { alt: true })),
        row(uiText('Scale'), key('K'), mod('K')),
        row(uiText('Move a little'), key('ArrowRight')),
        row(uiText('Move more'), key('ArrowRight', { shift: true })),
        row(uiText('Move an item reached by keyboard'), key('ArrowRight', { alt: true })),
        row(uiText('Move it further'), key('ArrowRight', { alt: true, shift: true })),
        row(uiText('Wrap in flex'), key('A', { shift: true })),
        row(uiText('Flip horizontal'), key('H', { shift: true })),
        row(uiText('Flip vertical'), key('V', { shift: true })),
        row(uiText('Swap fill and border'), key('X', { shift: true })),
        row(uiText('Remove fill'), key('X')),
        row(uiText('Align left'), key('A', { alt: true })),
        row(uiText('Align horizontal centers'), key('H', { alt: true })),
        row(uiText('Align right'), key('D', { alt: true })),
        row(uiText('Align top'), key('W', { alt: true })),
        row(uiText('Align vertical centers'), key('V', { alt: true })),
        row(uiText('Align bottom'), key('S', { alt: true })),
      ],
    },
    view,
  ];
}

/** The rows as the sheet shows them, single keys left out while they are off. */
export const shownGroups = (offer: SheetOffer, singleKeys: boolean, apple: boolean): ShownGroup[] =>
  sheetGroups(designHelpGroups(offer, apple), singleKeys, (chord) => chordLabel(chord, apple));

/** A key press that is one character alone (no ⌘, Ctrl or Alt; Shift may be held), which single-key shortcuts off leaves alone. */
export function isCharacterPress(press: { key: string; meta: boolean; ctrl?: boolean; alt: boolean }): boolean {
  return [...press.key].length === 1 && press.key !== ' ' && !press.meta && !press.ctrl && !press.alt;
}

/** The press of {@link COMMENT_CHORD}. Read by the key's place too, since ⌥ turns M into another character on a Mac. */
export function isCommentChord(press: { key: string; code?: string; meta: boolean; shift: boolean; alt: boolean }): boolean {
  if (!press.meta || !press.alt || press.shift) return false;
  return press.code === 'KeyM' || press.key.toLowerCase() === 'm';
}

/** What the Comment button's tip names: C while single keys work, else the chord. */
export const commentKeyLabel = (singleKeys: boolean, apple: boolean): string => (singleKeys ? 'C' : chordLabel(COMMENT_CHORD, apple));

/** ⌘/ (Ctrl+/ elsewhere): the shortcuts sheet. */
export const isHelpPress = (press: { key: string; meta: boolean; alt: boolean }): boolean => press.meta && !press.alt && press.key === '/';
