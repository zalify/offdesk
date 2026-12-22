/**
 * What Keyboard shortcuts lists, group by group: the keys the editor takes.
 * With single-key shortcuts off, keys of one character are left out, and
 * rows left with no key go.
 */

import { uiText } from '../i18n/locale.ts';
import { chordLabel, type KeyChord } from '@openartifactsai/ui';

/** A key of a row: a chord, or words shown as they are (`1–9`). */
export type ListedKey = KeyChord | { text: string; single: boolean };

export interface ShortcutRow {
  label: string;
  keys: ListedKey[];
}

export interface ShortcutGroup {
  name: string;
  rows: ShortcutRow[];
}

/** The groups in the order the list shows them. */
export const GROUP_ORDER = [uiText('General'), uiText('Tools'), uiText('Text'), uiText('While typing'), uiText('Objects'), uiText('View')] as const;

/** A key of one character, Shift allowed: what single-key shortcuts turn on and off. */
export function isSingleCharacter(key: ListedKey): boolean {
  if ('text' in key) return key.single;
  return !key.mod && !key.ctrl && !key.alt && [...key.key].length === 1;
}

const k = (key: string, more: Omit<KeyChord, 'key'> = {}): KeyChord => ({ key, ...more });
const mod = (key: string, more: Omit<KeyChord, 'key' | 'mod'> = {}): KeyChord => ({ key, mod: true, ...more });

export interface ShortcutListInput {
  readOnly: boolean;
  /** Comments can be written here. */
  comments: boolean;
  singleKeys: boolean;
  apple: boolean;
}

/** The drawing tools, as the Tools group lists them. */
const TOOL_ROWS: ShortcutRow[] = [
  { label: uiText('Text'), keys: [k('T')] },
  { label: uiText('Rectangle'), keys: [k('R')] },
  { label: uiText('Rounded rectangle'), keys: [k('R', { shift: true })] },
  { label: uiText('Ellipse'), keys: [k('O')] },
  { label: uiText('Diamond (decision)'), keys: [k('D')] },
  { label: uiText('Line'), keys: [k('L')] },
  { label: uiText('Connector'), keys: [k('L', { shift: true })] },
];

/** The groups of the list, in display order, without the keys single-key shortcuts leave out. */
export function shortcutGroups({ readOnly, comments, singleKeys, apple }: ShortcutListInput): ShortcutGroup[] {
  // Off Apple platforms ⌥⌘ is taken: Shift with the command key moves to the front or back.
  const layerEnd = (key: string): KeyChord => mod(key, apple ? { alt: true } : { shift: true });
  const view: ShortcutGroup = {
    name: uiText('View'),
    rows: [
      { label: uiText('Next slide'), keys: [k('PageDown'), k('ArrowRight'), k('ArrowDown')] },
      { label: uiText('Previous slide'), keys: [k('PageUp'), k('ArrowLeft'), k('ArrowUp')] },
      { label: uiText('First and last slides'), keys: [k('Home'), k('End')] },
      { label: uiText('Extend a slide selection'), keys: [k('ArrowDown', { shift: true }), k('ArrowUp', { shift: true })] },
      { label: uiText('Go to slide 1 to 9'), keys: singleKeys ? [{ text: '1\u20139', single: true }] : [] },
      { label: uiText('Present'), keys: [mod('Enter')] },
      { label: uiText('Present from the beginning'), keys: [mod('Enter', { shift: true })] },
      { label: uiText('Canvas'), keys: [mod('0', { shift: true })] },
      { label: uiText('Zoom in'), keys: [mod('+')] },
      { label: uiText('Zoom out'), keys: [mod('-')] },
      { label: uiText('Zoom to fit'), keys: [mod('0')] },
      { label: uiText('Zoom to 100%'), keys: [k('0', { shift: true })] },
      { label: uiText('Zoom to selection'), keys: [k('2', { shift: true })] },
      { label: uiText('Hold to move the view'), keys: [k('Space')] },
      { label: uiText('Show or hide panels'), keys: [mod('\\')] },
    ],
  };
  const general: ShortcutRow[] = [
    { label: uiText('Find'), keys: [mod('F')] },
    ...(!readOnly ? [{ label: uiText('Find and replace'), keys: [mod('H', { shift: apple })] }] : []),
    ...(comments ? [{ label: uiText('Comment'), keys: [k('C')] }] : []),
    { label: uiText('Copy link to slide'), keys: [mod('L', { alt: true })] },
    { label: uiText('Keyboard shortcuts'), keys: [mod('/')] },
  ];
  const groups: ShortcutGroup[] = readOnly
    ? [{ name: uiText('General'), rows: general }, view]
    : [
        {
          name: uiText('General'),
          rows: [
            { label: uiText('Undo'), keys: [mod('Z')] },
            { label: uiText('Redo'), keys: [mod('Z', { shift: true })] },
            { label: uiText('Cut'), keys: [mod('X')] },
            { label: uiText('Copy'), keys: [mod('C')] },
            { label: uiText('Paste'), keys: [mod('V')] },
            { label: uiText('Delete'), keys: [k('Backspace')] },
            { label: uiText('Select all'), keys: [mod('A')] },
            ...general,
          ],
        },
        { name: uiText('Tools'), rows: [{ label: uiText('New slide'), keys: [{ key: 'M', ctrl: true }] }, ...TOOL_ROWS] },
        view,
        {
          name: uiText('Text'),
          rows: [
            { label: uiText('Bold'), keys: [mod('B')] },
            { label: uiText('Italic'), keys: [mod('I')] },
            { label: uiText('Underline'), keys: [mod('U')] },
            { label: uiText('Strikethrough'), keys: [mod('X', { shift: true })] },
            { label: uiText('Link'), keys: [mod('K')] },
            { label: uiText('Bulleted list'), keys: [mod('8', { shift: true })] },
            { label: uiText('Numbered list'), keys: [mod('7', { shift: true })] },
            { label: uiText('Bigger text'), keys: [mod('.', { shift: true })] },
            { label: uiText('Smaller text'), keys: [mod(',', { shift: true })] },
          ],
        },
        {
          name: uiText('While typing'),
          rows: [
            { label: uiText('Align text left'), keys: [mod('L', { shift: true })] },
            { label: uiText('Center text'), keys: [mod('E', { shift: true })] },
            { label: uiText('Align text right'), keys: [mod('R', { shift: true })] },
            { label: uiText('Change list level'), keys: [k('Tab'), k('Tab', { shift: true })] },
            { label: uiText('Move between cells'), keys: [k('Tab'), k('Tab', { shift: true })] },
          ],
        },
        {
          name: uiText('Objects'),
          rows: [
            { label: uiText('Edit or open what is selected'), keys: [k('Enter')] },
            { label: uiText('Duplicate'), keys: [mod('D')] },
            { label: uiText('Group'), keys: [mod('G')] },
            { label: uiText('Ungroup'), keys: [mod('G', { shift: true })] },
            { label: uiText('Lock or unlock'), keys: [mod('L', { shift: true })] },
            { label: uiText('Bring to front'), keys: [k(']'), layerEnd(']')] },
            { label: uiText('Send to back'), keys: [k('['), layerEnd('[')] },
            { label: uiText('Bring forward'), keys: [mod(']')] },
            { label: uiText('Send backward'), keys: [mod('[')] },
            { label: uiText('Copy properties'), keys: [mod('C', { alt: true })] },
            { label: uiText('Paste properties'), keys: [mod('V', { alt: true })] },
            { label: uiText('Scale'), keys: [k('K')] },
            { label: uiText('Move a little'), keys: [k('ArrowRight')] },
            { label: uiText('Move more'), keys: [k('ArrowRight', { shift: true })] },
            { label: uiText('Align left'), keys: [k('A', { alt: true })] },
            { label: uiText('Align horizontal centers'), keys: [k('H', { alt: true })] },
            { label: uiText('Align right'), keys: [k('D', { alt: true })] },
            { label: uiText('Align top'), keys: [k('W', { alt: true })] },
            { label: uiText('Align vertical centers'), keys: [k('V', { alt: true })] },
            { label: uiText('Align bottom'), keys: [k('S', { alt: true })] },
          ],
        },
      ];
  const rank = (name: string): number => {
    const at = (GROUP_ORDER as readonly string[]).indexOf(name);
    return at < 0 ? GROUP_ORDER.length : at;
  };
  return [...groups]
    .sort((a, b) => rank(a.name) - rank(b.name))
    .map((group) => ({
      name: group.name,
      rows: group.rows.map((row) => ({ ...row, keys: row.keys.filter((key) => singleKeys || !isSingleCharacter(key)) })).filter((row) => row.keys.length > 0),
    }))
    .filter((group) => group.rows.length > 0);
}

/** A key as the sheet shows it. */
export function keyText(key: ListedKey, apple: boolean): string {
  return 'text' in key ? key.text : chordLabel(key, apple);
}
