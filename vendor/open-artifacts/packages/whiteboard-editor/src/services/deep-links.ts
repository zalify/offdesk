/**
 * Links that open the board at an element or a page: a page opened at
 * `#element=<id>` shows and selects that element once the board is shown
 * (instead of the remembered view or a fit of the whole board), one opened at
 * `#group=<id>` shows and selects that whole group, one opened at
 * `#page-<id>` opens that page of the board, and a later change of the
 * fragment, or the Shell's `goto_element` / `goto_group` / `goto_board_page`
 * command (its own address changed), goes there as a link on the board does
 * (Back returns).
 *
 * An element or group that is not on the board shows the whole board and
 * says so; so does a page that was deleted. (Links on the board itself
 * only ring the element they go to: see `link-card.ts`.)
 */

import { boardPageAnchorId, elementAnchorId, groupAnchorId, type ElementId, type PageId } from '@openartifactsai/whiteboard-core';
import type { ChromeCommand } from '@openartifactsai/runtime';
import { describeElement } from '../elements/describe.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { announce, announceItem, notify } from './announce.ts';
import { PAGE_LINK_GONE_MESSAGE, PLACE_GONE_MESSAGE } from './link-card.ts';
import { fitBoard, goToElement, goToGroup, goToPage } from './navigation.ts';
import { onShellCommand } from './shell.ts';

/** The element the page was opened at (`#element=<id>`), if any. */
export function openedAtElement(): ElementId | undefined {
  return typeof location === 'undefined' ? undefined : elementAnchorId(location.hash);
}

/** The group the page was opened at (`#group=<id>`), if any. */
export function openedAtGroup(): string | undefined {
  return typeof location === 'undefined' ? undefined : groupAnchorId(location.hash);
}

/** The page of the board the page was opened at (`#page-<id>`), if any. */
export function openedAtPage(): PageId | undefined {
  return typeof location === 'undefined' ? undefined : boardPageAnchorId(location.hash);
}

/** Selects the element an address opened at and says what it is. */
function selectOpened(id: ElementId): void {
  const { byId } = useBoard.getState();
  const element = byId.get(id);
  if (element === undefined) return;
  useSelection.getState().select([id]);
  announceItem(describeElement(element, byId, currentMeasures()), '');
}

/** Says what an address points at is not on the board (or the page it opens was deleted). */
function sayMissing(message: string): void {
  announce(message);
  notify(message);
}

/** Starts following links to elements (see the module comment); returns a function that stops. */
export function startElementDeepLinks(): () => void {
  /** An element or a page to show once the board is shown, and whether it is the first view (no glide, nothing to go back to). */
  let pending: { id: string; kind: 'element' | 'group' | 'page'; first: boolean } | undefined;
  const opened = openedAtElement();
  const openedGroup = openedAtGroup();
  const openedPage = openedAtPage();
  if (opened !== undefined) pending = { id: opened, kind: 'element', first: true };
  else if (openedGroup !== undefined) pending = { id: openedGroup, kind: 'group', first: true };
  else if (openedPage !== undefined) pending = { id: openedPage, kind: 'page', first: true };

  const show = (): void => {
    if (pending === undefined || !useBoard.getState().revealed) return;
    const { id, kind, first } = pending;
    pending = undefined;
    if (kind === 'page') {
      if (goToPage(id, first ? { back: false } : {})) return;
      sayMissing(PAGE_LINK_GONE_MESSAGE);
      return;
    }
    const went = kind === 'group' ? goToGroup(id, first ? { glide: false, back: false } : {}) : goToElement(id, first ? { glide: false, back: false } : {});
    if (went) {
      if (kind === 'element') selectOpened(id);
      return;
    }
    if (first) fitBoard();
    sayMissing(PLACE_GONE_MESSAGE);
  };
  const goTo = (kind: 'element' | 'group' | 'page', id: string): void => {
    pending = { id, kind, first: pending?.first ?? false };
    show();
  };

  const stopBoard = useBoard.subscribe((state, previous) => {
    if (state.revealed !== previous.revealed) show();
  });
  const onHashChange = (): void => {
    const id = openedAtElement();
    if (id !== undefined) return goTo('element', id);
    const group = openedAtGroup();
    if (group !== undefined) return goTo('group', group);
    const page = openedAtPage();
    if (page !== undefined) goTo('page', page);
  };
  window.addEventListener('hashchange', onHashChange);
  const stopShell = onShellCommand((command: ChromeCommand) => {
    if (command.cmd === 'goto_element' && elementAnchorId(`#element=${command.id}`) !== undefined) goTo('element', command.id);
    if (command.cmd === 'goto_group' && groupAnchorId(`#group=${command.group}`) !== undefined) goTo('group', command.group);
    if (command.cmd === 'goto_board_page' && boardPageAnchorId(`#page-${command.page}`) !== undefined) goTo('page', command.page);
  });
  show();
  return () => {
    stopBoard();
    stopShell();
    window.removeEventListener('hashchange', onHashChange);
  };
}
