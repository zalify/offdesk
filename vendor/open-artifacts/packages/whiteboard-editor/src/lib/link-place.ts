/**
 * What "Copy link" on a selection points at: one section, one item or one
 * whole group. Anything else (several loose items, two groups) has no link.
 */

import { uiText } from '../i18n/locale.ts';
import { selectionGroupCells, type BoardElement, type ElementId } from '@openartifactsai/whiteboard-core';

/** The place a selection's link opens. */
export type LinkPlace = { kind: 'section' | 'item'; id: ElementId } | { kind: 'group'; group: string };

/** The menu row that copies a link to each kind of place. */
export const COPY_LINK_LABELS: Readonly<Record<LinkPlace['kind'], string>> = {
  section: uiText('Copy link to section'),
  group: uiText('Copy link to group'),
  item: uiText('Copy link to item'),
};

/** Said when the selection has no single place to link to. */
export const COPY_LINK_REFUSAL = uiText('Select one item or group to copy a link to it.');

/** The place the link to selection `ids` opens, if it has one. */
export function linkPlaceOf(elements: readonly BoardElement[], ids: Iterable<ElementId>): LinkPlace | undefined {
  const cells = selectionGroupCells(elements, new Set(ids));
  const only = cells.length === 1 ? cells[0] : undefined;
  const id = only?.ids[0];
  if (only === undefined || id === undefined) return undefined;
  if (only.group !== undefined) return { kind: 'group', group: only.group };
  return { kind: elements.find((element) => element.id === id)?.type === 'container' ? 'section' : 'item', id };
}
