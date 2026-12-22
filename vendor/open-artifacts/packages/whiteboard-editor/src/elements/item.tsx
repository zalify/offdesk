/**
 * What every element view puts on its root node: the attributes that make
 * it an item of the list of board items (its spoken description and its
 * place in reading order) and the hooks tools find it by
 * (`data-wb-id`, `data-wb-type`, `data-wb-locked`).
 */

import type { BoardElement, ElementId } from '@openartifactsai/whiteboard-core';
import { itemDetails } from '../lib/color-key.ts';
import { boardListItemProps, describeElement, type BoardListItemProps } from './describe.ts';
import { embedItemName } from './embed.ts';
import { useEmbedStops } from './embed-control.ts';
import { useBoardDerived } from './hooks.ts';
import { useElementView } from './view-state.ts';
import { useCurrentItemHints } from '../state/item-hints.ts';

/** The root attributes of an element view. */
export interface ElementItemProps extends BoardListItemProps {
  id: string;
  tabIndex: -1;
  'aria-description'?: string;
  'data-wb-id': ElementId;
  'data-wb-type': BoardElement['type'];
  'data-wb-locked'?: true;
  /** Set while the element is being dragged (it casts a lifted shadow). */
  'data-wb-lifted'?: true;
  /** Set while the element rises: drawn over the rest. */
  'data-wb-rising'?: true;
  /** Set while a stylus's eraser has swept the element (it is hidden until the eraser lifts). */
  'data-wb-erasing'?: true;
}

/** The DOM id of an element's view (the board list owns it by this id). */
export function elementDomId(id: ElementId): string {
  return `wb-${id}`;
}

/** The root attributes of an element view (see the module comment). */
export function useItemProps(element: BoardElement): ElementItemProps {
  const label = useBoardDerived((state, measures) => {
    const current = state.byId.get(element.id);
    return current ? describeElement(current, state.byId, measures) : '';
  }, element.id);
  const details = useBoardDerived(state => itemDetails(state.board.content.elements, element.id), element.id);
  // An embed that is not running normally says so after its name.
  const embed = useEmbedStops((state) => (element.type === 'html' ? state.shown.get(element.id) : undefined));
  const pos = useElementView((state) => state.reading.get(element.id));
  const size = useElementView((state) => state.readingSize);
  const lifted = useElementView((state) => state.lifted.has(element.id));
  const rising = useElementView((state) => state.rising.has(element.id));
  const erasing = useElementView((state) => state.erasing.has(element.id));
  const hints = useCurrentItemHints((state) => (state.id === element.id ? state.describedBy : undefined));
  return {
    ...boardListItemProps(embedItemName(label, embed), pos, size, hints),
    id: elementDomId(element.id),
    ...(details && { 'aria-description': details }),
    tabIndex: -1,
    'data-wb-id': element.id,
    'data-wb-type': element.type,
    ...(element.locked ? { 'data-wb-locked': true as const } : {}),
    ...(lifted ? { 'data-wb-lifted': true as const } : {}),
    ...(rising ? { 'data-wb-rising': true as const } : {}),
    ...(erasing ? { 'data-wb-erasing': true as const } : {}),
  };
}
