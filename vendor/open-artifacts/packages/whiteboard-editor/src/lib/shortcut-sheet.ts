/**
 * The board's keyboard shortcuts sheet (⌘/): General, Tools, Text, While
 * typing, Objects and View, each row a key the board answers now. A
 * view-only board lists what still works there. With single-key shortcuts
 * off, a key that is one character alone leaves the sheet (the board does
 * not take it then), and so does a row with nothing left to show.
 */

import { uiText } from '../i18n/locale.ts';
import { isSingleKey, type HelpChord } from '@openartifactsai/editor-kit';
import { chordLabel } from '@openartifactsai/ui/key-chord';
import { READ_ONLY_TOOLS, TOOL_SHORTCUTS, type ToolShortcut } from './tools.ts';

export const KEYBOARD_SHORTCUTS = uiText('Keyboard shortcuts');
export const SINGLE_KEY_SHORTCUTS = uiText('Single-key shortcuts');
export const HELP_CHORD: HelpChord = { mod: true, key: '/' };

/** What the board offers now, which decides the rows and their keys. */
export interface SheetOffer {
  editable: boolean;
  /** Comments can be placed (C, or ⌥⌘M with single keys off). */
  comments: boolean;
  singleKeys: boolean;
  /** The browser's own zoom has ⌘+, ⌘− and ⌘0. */
  browserZooms: boolean;
  apple: boolean;
}

/** A row before it is shown: its chords, and where it works when no key does it. */
export interface SheetEntry {
  label: string;
  keys: readonly HelpChord[];
  where?: string;
}

export interface SheetSection {
  name: string;
  rows: readonly SheetEntry[];
}

/** A row as the sheet shows it. */
export interface ShownRow {
  label: string;
  where?: string;
  keys: string[];
}

export interface ShownSection {
  title: string;
  rows: ShownRow[];
}

const row = (label: string, ...keys: HelpChord[]): SheetEntry => ({ label, keys });
const key = (name: string, more: Omit<HelpChord, 'key'> = {}): HelpChord => ({ key: name, ...more });
const mod = (name: string, more: Omit<HelpChord, 'key' | 'mod'> = {}): HelpChord => ({ key: name, mod: true, ...more });

/** A tool shortcut (`V`, `shift+T`) as a chord. */
function toolChord(shortcut: ToolShortcut): HelpChord {
  const [first, second] = shortcut.key.split('+');
  return second === undefined ? key(first!.toUpperCase()) : key(second.toUpperCase(), { shift: true });
}

/** One row per tool name, its keys in the order they are tried. */
function toolRows(editable: boolean): SheetEntry[] {
  const byLabel = new Map<string, HelpChord[]>();
  for (const shortcut of TOOL_SHORTCUTS) {
    if (!editable && !READ_ONLY_TOOLS.includes(shortcut.tool)) continue;
    byLabel.set(shortcut.label, [...(byLabel.get(shortcut.label) ?? []), toolChord(shortcut)]);
  }
  return [...byLabel].map(([label, keys]) => ({ label, keys }));
}

/** The groups the board lists, in the order shown. */
export function boardHelpGroups(offer: SheetOffer): SheetSection[] {
  const comment = offer.comments ? [row(uiText('Comment'), offer.singleKeys ? key('C') : mod('M', { alt: true }))] : [];
  const nextPart = row(uiText('Go to the next part of the page'), key('F6'));
  const previousPart = row(uiText('Go to the previous part of the page'), key('F6', { shift: true }));
  const menu = row(uiText('Open the right-click menu'), key('F10', { shift: true }));
  const leave = row(uiText('Leave the item and clear the selection'), key('Escape'));
  const help = row(KEYBOARD_SHORTCUTS, HELP_CHORD);
  const copyLink = row(uiText('Copy link'), mod('L', { alt: true }));
  const tools: SheetSection = { name: uiText('Tools'), rows: toolRows(offer.editable) };
  const boardZoom = !offer.browserZooms;
  const view: SheetSection = {
    name: uiText('View'),
    rows: [
      row(uiText('Zoom in'), ...(boardZoom ? [mod('+')] : [])),
      row(uiText('Zoom out'), ...(boardZoom ? [mod('-')] : [])),
      row(uiText('Fit the board'), key('1', { shift: true })),
      row(uiText('Zoom to selection'), key('2', { shift: true })),
      row(uiText('Zoom to 100%'), ...(boardZoom ? [mod('0')] : []), key('0', { shift: true })),
      row(uiText('Hold, then click or drag to zoom'), key('Z')),
      row(uiText('Hold to move the view'), key('Space')),
      { label: uiText('Center view here'), keys: [], where: uiText('Right-click') },
      row(uiText('Next page'), key('PageDown')),
      row(uiText('Previous page'), key('PageUp')),
    ],
  };
  if (!offer.editable) {
    return [
      { name: uiText('General'), rows: [row(uiText('Copy'), mod('C')), row(uiText('Select all'), mod('A')), row(uiText('Find'), mod('F')), ...comment, copyLink, nextPart, previousPart, menu, leave, help] },
      tools,
      view,
    ];
  }
  const toEnd = offer.apple ? { alt: true } : { shift: true };
  return [
    {
      name: uiText('General'),
      rows: [
        row(uiText('Undo'), mod('Z')),
        row(uiText('Redo'), mod('Z', { shift: true })),
        row(uiText('Cut'), mod('X')),
        row(uiText('Copy'), mod('C')),
        row(uiText('Paste'), mod('V')),
        row('Delete', key('Backspace')),
        row(uiText('Select all'), mod('A')),
        row(uiText('Find'), mod('F')),
        ...comment,
        copyLink,
        nextPart,
        previousPart,
        help,
      ],
    },
    tools,
    {
      name: uiText('Text'),
      rows: [
        row(uiText('Bold'), mod('B')),
        row(uiText('Italic'), mod('I')),
        row(uiText('Underline'), mod('U')),
        row(uiText('Strikethrough'), mod('X', { shift: true })),
        row(uiText('Link'), mod('U', { shift: true })),
        row(uiText('Bulleted list'), mod('8', { shift: true })),
        row(uiText('Numbered list'), mod('7', { shift: true })),
        row(uiText('Bigger text'), mod('.', { shift: true })),
        row(uiText('Smaller text'), mod(',', { shift: true })),
      ],
    },
    {
      name: uiText('While typing'),
      rows: [
        row(uiText('Link'), mod('K')),
        row(uiText('New line in a sticky note, shape, or text'), key('Enter')),
        row(uiText('Indent'), key('Tab')),
        row(uiText('Add the next sticky note, shape, or text'), mod('Enter')),
        row(uiText('Finish typing'), key('Escape')),
      ],
    },
    {
      name: uiText('Objects'),
      rows: [
        row(uiText('Edit or open what is selected'), key('Enter')),
        menu,
        leave,
        row(uiText('Duplicate'), mod('D')),
        row(uiText('Group'), mod('G')),
        row(uiText('Ungroup'), mod('G', { shift: true })),
        row(uiText('Lock or unlock'), mod('L', { shift: true })),
        row(uiText('Bring to front'), key(']'), mod(']', toEnd)),
        row(uiText('Send to back'), key('['), mod('[', toEnd)),
        row(uiText('Bring forward'), mod(']')),
        row(uiText('Send backward'), mod('[')),
        row(uiText('Move a little'), key('ArrowRight')),
        row(uiText('Move more'), key('ArrowRight', { shift: true })),
        row(uiText('Resize'), mod('ArrowRight')),
        row(uiText('Rotate'), key('ArrowRight', { alt: true })),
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

/** The groups as the sheet shows them: single keys left out while they are off, then rows and groups left empty. */
export function shownGroups(offer: SheetOffer): ShownSection[] {
  return boardHelpGroups(offer)
    .map((group) => ({
      title: group.name,
      rows: group.rows
        .map((each): ShownRow => {
          const keys = each.keys.filter((chord) => offer.singleKeys || !isSingleKey(chord)).map((chord) => chordLabel(chord, offer.apple));
          return each.where === undefined ? { label: each.label, keys } : { label: each.label, where: each.where, keys };
        })
        .filter((each) => each.keys.length > 0 || each.where !== undefined),
    }))
    .filter((group) => group.rows.length > 0);
}

/** A key press, as the help key is told apart. */
export interface HelpPress {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * ⌘/ (Ctrl+/ elsewhere). Where the layout needs ⇧ to type /, ⇧ may be
 * held, unless the key is one the board reads with ⇧ (the list keys ⇧⌘7
 * and ⇧⌘8, the layer keys on [ and ]).
 */
export function isHelpPress(press: HelpPress, apple: boolean): boolean {
  if (press.key !== '/' || press.altKey) return false;
  if (apple ? !press.metaKey : !press.ctrlKey || press.metaKey) return false;
  return !press.shiftKey || !/^(Slash|Digit7|Digit8|BracketLeft|BracketRight)$/.test(press.code);
}
