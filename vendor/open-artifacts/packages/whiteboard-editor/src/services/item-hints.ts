/**
 * Which key hints are said for the item the keyboard is on (`lib/item-hints.ts`
 * has the words): the main hint, then the item's extra keys while it is
 * selected with Select (unlock, resize, move an elbow arrow's legs, the menu
 * that moves an arrow's ends or connects an item; while aiming, the aim's own
 * hint instead). Tab and Home / End say them after the item's description;
 * the item the viewer is on is also described by them, through
 * `useCurrentItemHints`.
 */

import {
  arrowBow,
  arrowEndIds,
  expandSelectionToGroups,
  groupSelectionFor,
  isElementLocked,
  isFramedBoxElement,
  isRotatableElement,
  rotatableSelection,
  type BoardElement,
  type ElementId,
} from '@openartifactsai/whiteboard-core';
import { useEmbedStops } from '../elements/embed-control.ts';
import { itemHintId, itemHintKey, itemHintTexts, type ItemHintKey } from '../lib/item-hints.ts';
import { canResizeByKeys, hasKeyBentLegs } from '../selection/key-shape.ts';
import { useBoard } from '../state/board.ts';
import { useCurrentItemHints, useUsedHints } from '../state/item-hints.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { aimHintId, aimHintTexts } from '../lib/aim.ts';
import { useAim } from '../state/aim.ts';
import { canEditBoard } from './actions.ts';
import { aimHintFor, currentAim } from './aim.ts';
import { picksLayers } from './drawing-layers.ts';
import { picksScreenParts } from './screen-parts.ts';
import { editTargetFor } from './keyboard.ts';

/** Whether a move of the selection could step into the group around `element`. */
function stepsIntoGroup(elements: readonly BoardElement[], element: BoardElement, selected: ReadonlySet<ElementId>): boolean {
  const alone = new Set([element.id]);
  return expandSelectionToGroups(elements, alone, selected).size > 1 && groupSelectionFor(elements, element.id, selected).size > 1;
}

/** What the main key does to `element` and which extra keys it has, as hint keys in the order they are said. */
export function itemHintKeys(element: BoardElement): ItemHintKey[] {
  const { elements } = useBoard.getState().board.content;
  const selected = new Set(useSelection.getState().ids);
  const { tool, commentMode } = useTool.getState();
  const used = useUsedHints.getState();
  const readOnly = !canEditBoard();
  const locked = isElementLocked(element);
  const aiming = currentAim() !== null;
  const turnables = rotatableSelection(elements, selected);
  const kind = element.type === 'image' && element.video !== undefined ? 'video' : element.type === 'link' || (element.type === 'image' && element.href !== undefined) ? 'link' : element.type;
  const main = itemHintKey(kind, {
    commenting: commentMode,
    readOnly,
    aiming,
    takesArrows: isFramedBoxElement(element),
    locked,
    tool,
    // An item's words can be edited unless it is locked.
    editable: !locked && editTargetFor(element) !== undefined,
    editHintUsed: used.edit,
    leaveHintUsed: used.leave,
    turnKeyUsed: used.turn,
    freeEnd: element.type === 'arrow' && arrowEndIds(element).length < 2,
    embed: element.type === 'html' ? useEmbedStops.getState().shown.get(element.id) : undefined,
    turns: (element.type === 'arrow' || isRotatableElement(element)) && turnables.upright.length === 0 && turnables.items.length > 0,
    goesIn: stepsIntoGroup(elements, element, selected),
    layers: picksLayers(element) || picksScreenParts(element),
  });
  const keys: ItemHintKey[] = main === undefined ? [] : [main];
  if (locked && !readOnly && !commentMode && !aiming) keys.push('unlock');
  if (element.type === 'image' && element.sketchWords !== undefined && !readOnly && !commentMode && tool === 'select' && !aiming) keys.push('sketch');
  if (readOnly || commentMode || aiming || tool !== 'select' || !selected.has(element.id)) return keys;
  if (!used.resize && canResizeByKeys()) keys.push('resize');
  if (element.type === 'arrow' && !used.leave && arrowBow(element) !== undefined) keys.push('bend');
  else if (element.type === 'arrow' && hasKeyBentLegs(element)) keys.push('legs');
  if (!used.menu && selected.size === 1) keys.push('more');
  return keys;
}

/** The words of `keys`, as said after an item. */
export function itemHintWords(keys: readonly ItemHintKey[]): string {
  const texts = itemHintTexts();
  return keys.map((key) => texts[key]).join(' ');
}

/** The ids of the hidden hint texts `keys` are described by. */
function describedBy(keys: readonly ItemHintKey[]): string | undefined {
  return keys.length === 0 ? undefined : keys.map(itemHintId).join(' ');
}

/** While aiming, the hint of the item the keyboard is on: its id and words (none when the aim says nothing there). */
function aimingHint(id: ElementId): { id: string; words: string } | null | undefined {
  const aim = currentAim();
  if (aim === null) return undefined;
  const hint = aimHintFor(aim, id);
  if (hint === undefined) return null;
  return hint === 'aim' ? { id: itemHintId('aim'), words: itemHintTexts().aim } : { id: aimHintId(hint), words: aimHintTexts()[hint] };
}

/** The hint ids and words of `element` for the item the keyboard is on. */
function currentHints(element: BoardElement | undefined): { describedBy: string | undefined; words: string } {
  const aiming = element === undefined ? undefined : aimingHint(element.id);
  if (aiming !== undefined) return { describedBy: aiming?.id, words: aiming?.words ?? '' };
  const keys = element === undefined ? [] : itemHintKeys(element);
  return { describedBy: describedBy(keys), words: itemHintWords(keys) };
}

/** Makes `id` the item the keyboard is on and returns the words of its hints. */
export function hintsForCurrentItem(id: ElementId): string {
  const hints = currentHints(useBoard.getState().byId.get(id));
  useCurrentItemHints.setState({ id, describedBy: hints.describedBy });
  return hints.words;
}

/** Keeps the current item's hints up to date while the selection, tool, board and used hints change. */
export function installItemHints(): () => void {
  const refresh = (): void => {
    const { id } = useCurrentItemHints.getState();
    if (id === null) return;
    const element = useBoard.getState().byId.get(id);
    // While aiming the keyboard goes to items it has not selected.
    if (element === undefined || (currentAim() === null && !useSelection.getState().ids.includes(id))) {
      useCurrentItemHints.setState({ id: null, describedBy: undefined });
      return;
    }
    const next = currentHints(element).describedBy;
    if (next !== useCurrentItemHints.getState().describedBy) useCurrentItemHints.setState({ describedBy: next });
  };
  const stops = [useSelection.subscribe(refresh), useTool.subscribe(refresh), useBoard.subscribe(refresh), useUsedHints.subscribe(refresh), useEmbedStops.subscribe(refresh), useAim.subscribe(refresh)];
  return () => {
    for (const stop of stops) stop();
  };
}
