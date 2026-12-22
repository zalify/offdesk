/**
 * Links to the board's pages on the open page: a card of a page
 * (`look: "page"`, linking to `#page-<id>`) put there from the page list, by
 * dragging a page out of the list, or from a mention; and one link shown
 * another way (words, a mention or a card).
 */

import { uiText } from '../i18n/locale.ts';
import {
  PAGE_CARD_SIZE,
  boardPageAnchor,
  boardPages,
  createElementId,
  elementBounds,
  isElementLocked,
  pageLinkMarkup,
  pastePlacementOffset,
  placeBeside,
  replaceLinkTo,
  tableCellValue,
  type BoardElement,
  type ElementId,
  type LinkElement,
  type PageId,
  type PageLinkLook,
} from '@openartifactsai/whiteboard-core';
import { focusBoardHome } from '../elements/embed-control.ts';
import { screenToBoard } from '../lib/camera.ts';
import { updateElements, useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { addElements, canEditBoard, editContent } from './actions.ts';
import { addedMessage, announce, LINK_EDIT_MESSAGES, LOCK_MESSAGES, refuse } from './announce.ts';
import { pasteStep } from './clipboard.ts';
import { viewCenter } from './navigation.ts';
import { setTableCellText } from './table-edits.ts';

/** A card of page `page` with its top left at (x, y). */
export function pageCard(page: PageId, x = 0, y = 0): LinkElement {
  return { type: 'link', id: createElementId(), x: Math.round(x), y: Math.round(y), href: boardPageAnchor(page), look: 'page' };
}

/** Where a card goes beside `element`, clear of the rest of the open page. */
function cardBeside(page: PageId, element: BoardElement): LinkElement {
  const measures = currentMeasures();
  const box = elementBounds(element, measures) ?? { x: 0, y: 0, w: 0, h: 0 };
  const others = useBoard.getState().board.content.elements.flatMap((each) => {
    const bounds = each.id === element.id ? undefined : elementBounds(each, measures);
    return bounds === undefined ? [] : [{ ...bounds, section: each.type === 'container' }];
  });
  const { x, y } = placeBeside(box, PAGE_CARD_SIZE, others);
  return pageCard(page, x, y);
}

/**
 * Puts a card of `page` on the open page and selects it: beside the item
 * `beside` (where the page was mentioned), centred on `at` (a point on
 * screen, where a page was dropped), else in the middle of the view, clear
 * of what is there. Returns whether it was added.
 */
export function addPageCard(page: PageId, at?: { x: number; y: number }, beside?: ElementId): boolean {
  const surface = typeof document === 'undefined' ? null : document.querySelector('.wb-surface');
  const near = beside === undefined ? undefined : useBoard.getState().byId.get(beside);
  let card: LinkElement;
  if (near !== undefined) {
    card = cardBeside(page, near);
  } else if (at !== undefined && surface !== null) {
    const box = surface.getBoundingClientRect();
    const point = screenToBoard(useCamera.getState().camera, { x: at.x - box.left, y: at.y - box.top });
    card = pageCard(page, point.x - PAGE_CARD_SIZE.w / 2, point.y - PAGE_CARD_SIZE.h / 2);
  } else {
    const placed = pageCard(page);
    const { dx, dy } = pastePlacementOffset([placed], useBoard.getState().board.content.elements, viewCenter(), pasteStep(useCamera.getState().camera.zoom), currentMeasures());
    card = { ...placed, x: Math.round(dx), y: Math.round(dy) };
  }
  return putCard(card);
}

/** Adds `card` to the open page and selects it. */
function putCard(card: LinkElement): boolean {
  if (!addElements([card], uiText('Paste link'))) return false;
  announce(addedMessage('link'));
  return true;
}

/** The text of an item that can hold links to pages: an arrow's label, the words of a note, shape, section or text. */
function textOf(element: BoardElement): string | undefined {
  if (element.type === 'arrow') return element.label;
  const holdsWords = element.type === 'note' || element.type === 'shape' || element.type === 'container' || element.type === 'text';
  return holdsWords ? element.text : undefined;
}

/** `element` with `text` as its text. */
function withText(element: BoardElement, text: string): BoardElement {
  if (element.type === 'arrow') return { ...element, label: text };
  return 'text' in element && typeof element.text === 'string' ? { ...element, text } : element;
}

/**
 * Shows the link to a page at `anchor` (its words in an item's text, or a
 * card) as `look`: words or a mention are rewritten in place; a card takes
 * the place of a text that is only that link, or goes beside the item; a
 * card shown as words or a mention becomes a text item there.
 */
export function showPageLinkAs(anchor: HTMLElement, look: PageLinkLook): void {
  const view = anchor.closest<HTMLElement>('[data-wb-id]');
  const id = view?.dataset.wbId as ElementId | undefined;
  const page = anchor.dataset.wbPage as PageId | undefined;
  const element = id === undefined ? undefined : useBoard.getState().byId.get(id);
  const listed = page === undefined ? undefined : boardPages(useBoard.getState().whole.content).find((each) => each.id === page);
  if (!canEditBoard() || view === null || element === undefined || listed === undefined) return;
  if (isElementLocked(element)) {
    refuse(LOCK_MESSAGES.why);
    return;
  }
  const href = boardPageAnchor(listed.id);
  const stored = anchor.dataset.wbLink ?? href;
  if (element.type !== 'link' && look !== 'card') {
    const cell = element.type === 'table' ? anchor.closest<HTMLElement>('[data-wb-row][data-wb-col]') : null;
    const at = cell === null ? undefined : { row: cell.dataset.wbRow ?? '', col: cell.dataset.wbCol ?? '' };
    const text = element.type === 'table' ? (at === undefined ? undefined : tableCellValue(element, at.row, at.col)) : textOf(element);
    const words = cell ?? view;
    const nth = [...words.querySelectorAll<HTMLElement>('[data-wb-link]')].filter((each) => each.dataset.wbLink === stored).indexOf(anchor);
    const next = text === undefined ? undefined : replaceLinkTo(text, stored, Math.max(nth, 0), pageLinkMarkup(listed.name, href, look));
    const changed =
      next === undefined || next === text
        ? false
        : element.type === 'table'
          ? at !== undefined && setTableCellText(element.id, at.row, at.col, next)
          : updateElements([element.id], (each) => withText(each, next), { label: uiText('Link') });
    announce(changed ? LINK_EDIT_MESSAGES.changed : LINK_EDIT_MESSAGES.kept);
    return;
  }
  if (element.type === 'arrow') return;
  const place = { id: element.id, x: Math.round(element.x), y: Math.round(element.y), ...(element.groups !== undefined ? { groups: element.groups } : {}) };
  if (look !== 'card') {
    const words: BoardElement = { type: 'text', ...place, text: pageLinkMarkup(listed.name, href, look), size: 'body', color: 'ink' };
    editContent((content) => ({ ...content, elements: content.elements.map((each) => (each.id === element.id ? words : each)) }), { label: uiText('Link') });
    return;
  }
  if (element.type === 'link') return;
  const onlyLink = element.type === 'text' && /^\[[^\][]+\]\(([^)\s[]+)\)$/.exec(element.text.trim())?.[1] === stored;
  if (onlyLink) {
    const card: BoardElement = { ...pageCard(listed.id), ...place };
    editContent((content) => ({ ...content, elements: content.elements.map((each) => (each.id === element.id ? card : each)) }), { label: uiText('Link') });
    return;
  }
  addElements([cardBeside(listed.id, element)], uiText('Link'), { select: false });
}

/**
 * Ends the edit of the item a mention was typed in, then puts a card of
 * `page` beside it; where the item was, when it held only the mention and
 * went away as the edit ended.
 */
export function addMentionedPageCard(page: PageId, beside: ElementId): boolean {
  const before = useBoard.getState().byId.get(beside);
  // Leaving the editor ends the edit at once: its text is written, and a text left blank goes away.
  const active = typeof document === 'undefined' ? null : document.activeElement;
  if (active instanceof HTMLElement && active.isContentEditable) active.blur();
  if (useSelection.getState().editing !== null) useSelection.getState().edit(null);
  focusBoardHome();
  if (useBoard.getState().byId.has(beside) || before === undefined || before.type === 'arrow') return addPageCard(page, undefined, beside);
  return putCard(pageCard(page, before.x, before.y));
}
