/**
 * The key hint read after the item a keyboard user is on: which keys do what
 * to it right now. One hint names the main key (edit, open, play, use, place
 * with the armed tool, comment); further ones add the item's extra keys
 * (unlock, resize, curve an arrow or move its bends, its menu). Hints the viewer has
 * already acted on stop being said: the edit key once used, the way off the
 * board once taken.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import type { EmbedShown } from '../elements/embed.ts';
import type { ToolName } from './tools.ts';

/** A hint said after an item. */
export type ItemHintKey =
  | 'edit'
  | 'label'
  | 'open'
  | 'openRead'
  | 'play'
  | 'playRead'
  | 'layers'
  | 'restart'
  | 'starting'
  | 'use'
  | 'useRead'
  | 'again'
  | 'turn'
  | 'unlock'
  | 'bend'
  | 'legs'
  | 'resize'
  | 'more'
  | 'connect'
  | 'aim'
  | 'move'
  | PlacementHint
  | 'read'
  | 'comment'
  | 'sketch';

/** What an item is to its main key: its type, or a video picture or an item that links somewhere. */
export type ItemHintKind = string;

/** Where the viewer and the item stand when the main hint is chosen. */
export interface ItemHintState {
  commenting: boolean;
  readOnly: boolean;
  /** Choosing a place or an item for an arrow end, a move or a connection. */
  aiming: boolean;
  /** The arrow tool can start an arrow from this item. */
  takesArrows: boolean;
  locked: boolean;
  tool: ToolName;
  /** Its words can be edited here. */
  editable: boolean;
  editHintUsed: boolean;
  leaveHintUsed: boolean;
  turnKeyUsed: boolean;
  /** An arrow with an end that is not attached to an item. */
  freeEnd: boolean;
  /** How an embed is showing, for embeds. */
  embed?: EmbedShown | undefined;
  /** The selection turns with the turn keys. */
  turns: boolean;
  /** The item is in a group the selection would step into. */
  goesIn: boolean;
  /** A drawing whose layers the main key picks. */
  layers: boolean;
}

/** The tools that place an item with the main key. */
export type PlacementHint = 'block' | 'section' | 'note' | 'table' | 'sticker';

export function placementHint(tool: ToolName): PlacementHint | undefined {
  if (tool === 'text' || tool === 'shape') return 'block';
  if (tool === 'container') return 'section';
  if (tool === 'note' || tool === 'table' || tool === 'sticker') return tool;
  return undefined;
}

/** The hint for a read-only item: open, play or just how to leave. */
function readHint(kind: ItemHintKind): ItemHintKey {
  return kind === 'link' ? 'openRead' : kind === 'video' ? 'playRead' : 'read';
}

function embedHint(embed: EmbedShown, readOnly: boolean): ItemHintKey {
  if (embed === 'off') return 'again';
  if (embed === 'hung' || embed === 'stopped') return 'restart';
  if (embed === 'starting') return 'starting';
  return readOnly ? 'useRead' : 'use';
}

/** The main hint for the item the viewer is on, or none once the viewer knows it. */
export function itemHintKey(kind: ItemHintKind, state: ItemHintState): ItemHintKey | undefined {
  if (state.commenting) return 'comment';
  if (state.aiming) return 'aim';
  if (!state.readOnly) {
    if (state.tool === 'arrow' && state.takesArrows) return 'connect';
    const placing = placementHint(state.tool);
    if (placing) return placing;
  }
  const known = state.leaveHintUsed;
  if (state.goesIn) {
    if (known) return undefined;
    return state.readOnly || state.locked || (kind === 'arrow' && !state.freeEnd) ? 'read' : 'move';
  }
  if (state.embed !== undefined) return embedHint(state.embed, state.readOnly);
  if (state.readOnly) return known ? undefined : readHint(kind);
  if (state.locked) {
    if (state.editable && !state.editHintUsed) return 'label';
    return known ? undefined : readHint(kind);
  }
  if (kind === 'arrow' && !state.freeEnd) {
    if (!state.editHintUsed) return 'label';
    return known ? undefined : 'read';
  }
  if (state.editable && !state.editHintUsed) return 'edit';
  if (!known) {
    if (kind === 'link') return 'open';
    if (kind === 'video') return 'play';
    if (state.layers) return 'layers';
  }
  if (state.turns && kind !== 'link' && kind !== 'video' && !(known && state.turnKeyUsed)) return 'turn';
  return known ? undefined : 'move';
}

/** The names a hint gives the keys it mentions. */
export interface HintKeyNames {
  /** The key that edits, opens and places. */
  enter: string;
  /** The key held with arrows to resize. */
  mod: string;
  /** The key held with arrows to turn and to move an arrow's bends. */
  alt: string;
}

/** The key names for this computer. */
export function hintKeyNames(apple: boolean = isApplePlatform()): HintKeyNames {
  return apple ? { enter: 'Return', mod: uiText('Command'), alt: uiText('Option') } : { enter: 'Enter', mod: 'Ctrl', alt: 'Alt' };
}

/** The words of every hint with these key names. */
export function itemHintTexts(names: HintKeyNames = hintKeyNames()): Readonly<Record<ItemHintKey, string>> {
  const { enter, mod, alt } = names;
  const leave = uiText('Escape to leave the board.');
  const backToSelect = uiText('Escape to go back to Select.');
  return {
    edit: uiFormat`${enter} to edit, arrow keys to move, ${leave}`,
    label: uiFormat`${enter} to edit, ${leave}`,
    open: uiFormat`${enter} to open, arrow keys to move, ${leave}`,
    openRead: uiFormat`${enter} to open, ${leave}`,
    play: uiFormat`${enter} to play or pause, arrow keys to move, ${leave}`,
    playRead: uiFormat`${enter} to play or pause, ${leave}`,
    layers: uiFormat`${enter} to select a layer, arrow keys to move, ${leave}`,
    restart: uiText('Press Return to run it again.'),
    starting: uiText('Starting\u2026'),
    use: uiFormat`Press ${enter} to use it, then Escape to come back to the board. F2 edits its HTML.`,
    useRead: uiFormat`Press ${enter} to use it, then Escape to come back to the board.`,
    again: uiFormat`It kept taking over the keyboard. Press ${enter} to run it again.`,
    turn: uiFormat`Arrow keys to move, ${alt} with Left or Right to turn, ${leave}`,
    unlock: uiFormat`Press Shift with ${mod} and L to unlock.`,
    bend: uiText('Press Alt or Option with Up or Down to curve it.'),
    legs: uiFormat`${alt} with arrow keys to move its bends.`,
    resize: uiFormat`${mod} with arrow keys to resize.`,
    more: uiText('Shift+F10 opens Item actions.'),
    connect: uiFormat`Press Return to start an arrow here, ${backToSelect}`,
    aim: uiText('Tab for the next item, arrow keys to pick a side or move off it, Return to place, Escape to cancel.'),
    move: uiFormat`Arrow keys to move, ${leave}`,
    section: uiFormat`Press ${enter} to add a section, arrow keys to move, ${backToSelect}`,
    block: uiFormat`Press ${enter} to add a block, arrow keys to move, ${backToSelect}`,
    note: uiFormat`Press ${enter} to add a sticky note, arrow keys to move, ${backToSelect}`,
    table: uiFormat`Press ${enter} to add a table, arrow keys to move, ${backToSelect}`,
    sticker: uiFormat`Press ${enter} to add the sticker, ${backToSelect}`,
    read: leave,
    comment: uiFormat`Press ${enter} to comment, Shift+${enter} for an empty spot, Tab for the next item, Escape to leave comment mode.`,
    sketch: uiText('To change its words, ask the agent.'),
  };
}

/** The DOM id of a hint's hidden text. */
export function itemHintId(key: ItemHintKey): string {
  return `wb-item-hint-${key}`;
}

/** The DOM id of the hidden keys of typing in a note, shape or text. */
export const TYPING_HINT_ID = 'wb-item-hint-typing';

/** The keys of typing in a note, shape or text. */
export function typingHintText(apple: boolean = isApplePlatform()): string {
  const { enter } = hintKeyNames(apple);
  return uiFormat`${enter} starts a new line and Tab indents. Press Escape to finish, or ${apple ? uiText('Command Return') : 'Ctrl+Enter'} to finish and add the next one.`;
}
