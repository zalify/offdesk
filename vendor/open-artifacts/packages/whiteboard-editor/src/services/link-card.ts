/**
 * Board links: opening them and their hover card.
 *
 * - A click on a link (`[data-wb-link]`: a link in text, a link card, a
 *   linked picture's corner) opens it after {@link LINK_OPEN_DELAY_MS}
 *   (a link to an element of this board takes the view there instead of
 *   opening a tab)
 *   unless a double click follows; Mod-click, a click on an open arrow
 *   (`[data-wb-opens]`) and a viewer's click open at once. A link the
 *   board does not open shows its card instead.
 * - Resting the pointer on a link shows its card ({@link useLinkCard});
 *   it stays while the pointer is on the link or the card, and hides when
 *   the link moves, on scroll, wheel or resize.
 * - While typing, the caret resting in a link shows its card; Tab moves
 *   into it and out again, Escape hides it.
 * - A link opened from the text being typed resumes the typing when the
 *   window gets focus back.
 */

import { uiText } from '../i18n/locale.ts';
import { isElementLocked, type ElementId, type PageId } from '@openartifactsai/whiteboard-core';
import { writeClipboardText } from '@openartifactsai/editor-kit';
import { ShellNoAnswerError } from '@openartifactsai/runtime';
import { useAreaPick } from '../collab/area-pick.ts';
import { boardLinkElement, boardLinkPage, boardLinkTarget, boardPageUrl, elementPageUrl, groupPageUrl, openBoardLink } from '../elements/links.ts';
import { LINK_CHORD_EVENT, caretLinkChip, editableRootOf, placeCaretAfter } from '../elements/rich-dom.ts';
import {
  LINK_CARD_COOLDOWN_MS,
  LINK_CARD_HIDE_MS,
  LINK_OPEN_DELAY_MS,
  linkBlock,
  linkBoxMoved,
  linkCardShowDelay,
  linkClickAction,
  pressIsClick,
  type ScreenBox,
} from '../lib/link-card.ts';
import { COPY_LINK_REFUSAL, linkPlaceOf } from '../lib/link-place.ts';
import { isApplePlatform } from '../lib/tools.ts';
import { useBoard } from '../state/board.ts';
import { useLinkCard } from '../state/link-card.ts';
import { useSelection, type TextEditTarget } from '../state/selection.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import type { PointerSample } from '../tools/gesture.ts';
import { pressKind } from '../tools/pen-input.ts';
import { canEditBoard } from './actions.ts';
import { announce, fail, notify } from './announce.ts';
import { clipboardMoved } from './copy-picture.ts';
import { goToElement, goToPage, MISSING_LINK_TARGET_MESSAGE } from './navigation.ts';
import { maybeSession } from './session.ts';

/** The same link opening twice within this long (ms) is one open (a ghost click). */
const SAME_OPEN_MS = 700;
/** The window must lose focus this soon (ms) after a link opened for typing to resume on return. */
const LEAVE_WINDOW_MS = 1000;

/** Selector of the card's root. */
export const LINK_CARD_SELECTOR = '[data-wb-link-card]';

/** Told when a link was copied. */
export const LINK_COPIED_MESSAGE = uiText('Link copied');

/** Told when copying the address fails. */
export const LINK_COPY_FAILED_MESSAGE = uiText('The link couldn\u2019t be copied. Try again.');

/** What a failed copy of a link to a place on this board says: try again, or reload first when the Shell did not answer. */
export const PLACE_COPY_FAILED_MESSAGES = {
  again: uiText('Couldn\u2019t copy the link. Try again in a moment.'),
  refresh: uiText('Couldn\u2019t copy the link. Refresh the page, then try again.'),
} as const;

/** How long the same failure is not said again, ms. */
const PLACE_COPY_FAILED_QUIET_MS = 6000;

/** The failure said last, and when. */
let placeCopyFailure: { kind: keyof typeof PLACE_COPY_FAILED_MESSAGES; at: number } | undefined;

/** A copy of a link to a place that has not finished: another press waits for it. */
let placeCopyRunning = false;

/** Says a copy of a link to a place failed, as an error, unless the same was said just now. */
function sayPlaceCopyFailed(error: unknown): void {
  const kind = error instanceof ShellNoAnswerError ? 'refresh' : 'again';
  const now = Date.now();
  if (placeCopyFailure !== undefined && placeCopyFailure.kind === kind && now - placeCopyFailure.at < PLACE_COPY_FAILED_QUIET_MS) return;
  placeCopyFailure = { kind, at: now };
  fail(PLACE_COPY_FAILED_MESSAGES[kind]);
}

/* ------------------------------------------------------------------------ */
/* Finding links                                                            */
/* ------------------------------------------------------------------------ */

/** The board link at a DOM node (not a link in the text being typed). */
export function boardLinkNode(node: EventTarget | null): HTMLElement | null {
  if (typeof Element === 'undefined' || !(node instanceof Element)) return null;
  return node.closest<HTMLElement>('[data-wb-link]');
}

function inCard(node: EventTarget | null): boolean {
  return typeof Element !== 'undefined' && node instanceof Element && node.closest(LINK_CARD_SELECTOR) !== null;
}

function boxOf(node: Element): ScreenBox {
  const rect = node.getBoundingClientRect();
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

/** Links in words (notes, shapes, texts) can be edited from their card. */
function wordsLinkEditable(node: HTMLElement, id: ElementId | null): boolean {
  const element = id === null ? undefined : useBoard.getState().byId.get(id);
  if (!element || !canEditBoard() || isElementLocked(element) || !node.matches('.wb-text-link')) return false;
  return element.type === 'note' || element.type === 'shape' || element.type === 'text';
}

/** Overlays and tools that own the pointer keep links from opening. */
function pointerTaken(): boolean {
  return useTool.getState().commentMode || effectiveTool() !== 'select' || useAreaPick.getState().rect !== null;
}

/* ------------------------------------------------------------------------ */
/* Opening                                                                  */
/* ------------------------------------------------------------------------ */

let pendingOpen: ReturnType<typeof setTimeout> | undefined;
let lastOpen: { url: string; at: number } | null = null;
let lastOpenedAt: number | null = null;
let stopResume: (() => void) | null = null;

/** Drops a click's delayed open (a double click came instead). */
export function cancelPendingLinkOpen(): void {
  clearTimeout(pendingOpen);
  pendingOpen = undefined;
}

/** Puts typing back into `target` once the window gets focus back after the link took it. */
function resumeTypingOnReturn(target: TextEditTarget): void {
  stopResume?.();
  let left = false;
  const onBlur = (): void => {
    left = true;
  };
  const onFocus = (): void => {
    stop();
    if (!left || useSelection.getState().editing !== null || !canEditBoard() || !useBoard.getState().byId.has(target.id)) return;
    useSelection.getState().select([target.id]);
    useSelection.getState().edit(target);
  };
  const timer = setTimeout(() => {
    if (!left) stop();
  }, LEAVE_WINDOW_MS);
  const stop = (): void => {
    clearTimeout(timer);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('focus', onFocus);
    if (stopResume === stop) stopResume = null;
  };
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  stopResume = stop;
}

/** True (and remembered) when `key` opened a moment ago: a ghost click opens nothing more. */
function openedJustNow(key: string): boolean {
  const now = performance.now();
  if (lastOpen !== null && lastOpen.url === key && now - lastOpen.at < SAME_OPEN_MS) return true;
  lastOpen = { url: key, at: now };
  lastOpenedAt = now;
  return false;
}

/** Follows a link to an element of this board: the view goes there (or says it is gone). */
function followElementLink(id: ElementId): boolean {
  cancelPendingLinkOpen();
  if (openedJustNow(`element:${id}`)) return true;
  hideLinkCard();
  if (!goToElement(id)) {
    announce(MISSING_LINK_TARGET_MESSAGE);
    notify(MISSING_LINK_TARGET_MESSAGE);
  }
  return true;
}

/** Said when an address opens a place that is no longer on the board. */
export const PLACE_GONE_MESSAGE = uiText('Couldn\u2019t find what this link points to. It may have changed or been deleted.');

/** Said when a link opens a page that was deleted. */
export const PAGE_LINK_GONE_MESSAGE = uiText('The page this links to was deleted.');

function followPageLink(page: PageId): boolean {
  cancelPendingLinkOpen();
  if (openedJustNow(`page:${page}`)) return true;
  hideLinkCard();
  if (!goToPage(page)) {
    announce(PAGE_LINK_GONE_MESSAGE);
    notify(PAGE_LINK_GONE_MESSAGE);
  }
  return true;
}

/**
 * Opens a board link, at most once for one click (a ghost click opens
 * nothing more): a link to an element of this board takes the view there,
 * any other opens in a new tab. `resume` is the text being typed it was
 * opened from. Returns `false` for a link the board does not open.
 */
export function openLink(href: string, resume?: TextEditTarget | null): boolean {
  const element = boardLinkElement(href);
  if (element !== undefined) return followElementLink(element);
  const page = boardLinkPage(href);
  if (page !== undefined) return followPageLink(page);
  const target = boardLinkTarget(href);
  if (target === undefined || linkBlock(href, target) !== undefined) return false;
  cancelPendingLinkOpen();
  if (openedJustNow(target)) return true;
  hideLinkCard();
  openBoardLink(target);
  if (resume) resumeTypingOnReturn(resume);
  return true;
}

/**
 * A click released on the board (from the Select tool's press): opens the
 * link under it as the module comment says. `down` is where the press
 * started, `up` where it ended.
 */
export function clickBoardLink(down: PointerSample, up: PointerSample): void {
  const link = boardLinkNode(down.node);
  if (!link || pointerTaken()) return;
  const moved = Math.hypot(up.screen.x - down.screen.x, up.screen.y - down.screen.y);
  if (!pressIsClick({ pointerType: pressKind(down.event), ms: up.event.timeStamp - down.event.timeStamp, moved })) return;
  const action = linkClickAction(down.event, isApplePlatform());
  if (action === 'none') return;
  const href = link.dataset.wbLink ?? '';
  if (linkBlock(href, boardLinkTarget(href)) !== undefined) {
    showLinkCard(link, 'board');
    return;
  }
  if (action === 'now' || !canEditBoard() || down.node?.closest('[data-wb-opens]')) {
    openLink(href);
    return;
  }
  cancelPendingLinkOpen();
  pendingOpen = setTimeout(() => {
    pendingOpen = undefined;
    if (link.isConnected) openLink(href);
  }, LINK_OPEN_DELAY_MS);
}

/* ------------------------------------------------------------------------ */
/* The card                                                                 */
/* ------------------------------------------------------------------------ */

/** The link the card is shown for. */
let anchor: HTMLElement | null = null;
let serial = 0;
let watchFrame = 0;

/** Hides the card. */
export function hideLinkCard(): void {
  anchor = null;
  cancelAnimationFrame(watchFrame);
  watchFrame = 0;
  if (useLinkCard.getState().card !== null) useLinkCard.setState({ card: null });
}

/** Hides the card when its link moves or goes away. */
function watchAnchor(): void {
  cancelAnimationFrame(watchFrame);
  watchFrame = requestAnimationFrame(() => {
    const card = useLinkCard.getState().card;
    if (card === null || anchor === null) return;
    if (!anchor.isConnected || linkBoxMoved(card.anchor, boxOf(anchor))) return hideLinkCard();
    watchAnchor();
  });
}

/** Shows the card for a link on the board or a chip in the text being typed. */
function showLinkCard(node: HTMLElement, origin: 'board' | 'editor'): void {
  const href = (origin === 'board' ? node.dataset.wbLink : node.dataset.href) ?? '';
  const target = boardLinkTarget(href);
  const blocked = linkBlock(href, target);
  const element = boardLinkElement(href);
  const editing = useSelection.getState().editing;
  const id = origin === 'editor' ? (editing?.id ?? null) : (node.closest<HTMLElement>('[data-wb-id]')?.dataset.wbId ?? null);
  anchor = node;
  serial += 1;
  useLinkCard.setState({
    card: {
      href: target ?? href,
      target: blocked === undefined ? target : undefined,
      blocked,
      ...(element !== undefined ? { element } : {}),
      anchor: boxOf(node),
      origin,
      id,
      editable: origin === 'editor' ? editing !== null : wordsLinkEditable(node, id),
      serial,
    },
  });
  watchAnchor();
}

/** True while the card shows for the link the caret is in. */
export function linkCardFromEditor(): boolean {
  return useLinkCard.getState().card?.origin === 'editor';
}

/** The card's controls, in order. */
function cardControls(): HTMLElement[] {
  const card = document.querySelector(LINK_CARD_SELECTOR);
  return card ? [...card.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')] : [];
}

/** Tab from the text being typed: focus goes to the card's first control. Returns whether it did. */
export function focusLinkCard(): boolean {
  const [first] = cardControls();
  if (!first || !linkCardFromEditor()) return false;
  first.focus();
  return true;
}

/** Focus in the text a chip is in, the caret right after it. */
function caretAfter(chip: HTMLElement | null): void {
  const root = chip ? editableRootOf(chip) : null;
  if (!chip || !root) return;
  root.focus({ preventScroll: true });
  placeCaretAfter(chip);
}

/** Puts focus back in the text the card's link is in, the caret right after the link. */
export function returnToLinkText(): void {
  caretAfter(anchor);
}

/** Tab within the card: off either end, focus goes back to the text being typed. Returns whether it moved focus. */
export function tabOutOfLinkCard(from: Element, backwards: boolean): boolean {
  if (!linkCardFromEditor()) return false;
  const controls = cardControls();
  const index = controls.findIndex((control) => control === from || control.contains(from));
  if (backwards ? index > 0 : index < controls.length - 1) return false;
  returnToLinkText();
  return true;
}

/** What a copied link points at in this board, when it does. */
type CopiedPlace = { element: ElementId } | { group: string } | { page: PageId };

/**
 * Copies `text` (or, in the Shell, has the Shell copy the link it gives out to that place); says so, or that it failed.
 * A link to a place on the board (`toast`) fails as an error; a card's own address as a plain notice.
 */
async function copyLink(text: string, place: CopiedPlace | undefined, toast: boolean): Promise<boolean> {
  if (toast && placeCopyRunning) return false;
  const shell = maybeSession()?.shell;
  if (toast) placeCopyRunning = true;
  clipboardMoved();
  try {
    if (place !== undefined && shell?.artifactId) {
      // The Shell copies the link it gives out for this board (an invite link when it is shared) and says so.
      if ('element' in place) shell.copyElementLink(place.element);
      else if ('group' in place) shell.copyGroupLink(place.group);
      else shell.copyBoardPageLink(place.page);
      return true;
    }
    await writeClipboardText(text, shell);
    announce(LINK_COPIED_MESSAGE);
    if (toast) notify(LINK_COPIED_MESSAGE);
    return true;
  } catch (error) {
    if (toast) {
      sayPlaceCopyFailed(error);
    } else {
      announce(LINK_COPY_FAILED_MESSAGE);
      notify(LINK_COPY_FAILED_MESSAGE);
    }
    return false;
  } finally {
    if (toast) placeCopyRunning = false;
  }
}

/** Copies the card's address; says so (or that it failed). Resolves to whether it copied. */
export async function copyLinkAddress(): Promise<boolean> {
  const card = useLinkCard.getState().card;
  if (card === null) return false;
  return copyLink(card.element !== undefined ? elementPageUrl(card.element) : card.href, card.element === undefined ? undefined : { element: card.element }, false);
}

/** Copies a link that opens this board at element `id` (Copy link to item). Resolves to whether it copied. */
export async function copyElementLink(id: ElementId): Promise<boolean> {
  return copyLink(elementPageUrl(id), { element: id }, true);
}

/** Copies a link that shows group `group` of this board (Copy link to group). Resolves to whether it copied. */
export async function copyGroupLink(group: string): Promise<boolean> {
  return copyLink(groupPageUrl(group), { group }, true);
}

/**
 * Copies the link to what is selected: one section, item or whole group
 * (⌥⌘L, or the menu's Copy link row). Says why not otherwise.
 */
export async function copySelectionLink(ids: Iterable<ElementId> = useSelection.getState().ids): Promise<boolean> {
  const place = linkPlaceOf(useBoard.getState().board.content.elements, ids);
  if (place === undefined) {
    announce(COPY_LINK_REFUSAL);
    notify(COPY_LINK_REFUSAL);
    return false;
  }
  return place.kind === 'group' ? copyGroupLink(place.group) : copyElementLink(place.id);
}

/** Copies a link that opens this board at page `id` (Copy link to page). Resolves to whether it copied. */
export async function copyPageLink(id: PageId): Promise<boolean> {
  return copyLink(boardPageUrl(id), { page: id }, true);
}

/** Opens the card's link (focus goes back to the text it was typed in, if any). */
export function openCardLink(): void {
  const card = useLinkCard.getState().card;
  if (card?.target === undefined) return;
  const resume = card.origin === 'editor' ? useSelection.getState().editing : null;
  if (card.origin === 'editor') returnToLinkText();
  openLink(card.target, resume);
}

/** Waits a few frames for `find` to give something, then hands it to `then`. */
function whenFound<T>(find: () => T | null, then: (found: T) => void, frames = 30): void {
  const found = find();
  if (found !== null) return then(found);
  if (frames > 0) requestAnimationFrame(() => whenFound(find, then, frames - 1));
}

/** Edit link: opens the typing bar's link field on the card's link (starting to type into its words first). */
export function editCardLink(): void {
  const card = useLinkCard.getState().card;
  const chip = anchor;
  if (card === null || !card.editable || chip === null) return;
  hideLinkCard();
  const openField = (): void => {
    whenFound(
      () => document.querySelector('[data-wb-format-bar]'),
      () => document.dispatchEvent(new CustomEvent(LINK_CHORD_EVENT)),
    );
  };
  if (card.origin === 'editor') {
    caretAfter(chip);
    openField();
    return;
  }
  const id = card.id;
  const view = id === null ? null : chip.closest<HTMLElement>('[data-wb-id]');
  if (id === null || view === null) return;
  const nth = [...view.querySelectorAll('[data-wb-link]')].indexOf(chip);
  const href = chip.dataset.wbLink ?? '';
  useSelection.getState().select([id]);
  useSelection.getState().edit({ kind: 'element', id });
  whenFound(
    () => {
      const root = document.querySelector<HTMLElement>(`[data-wb-id="${CSS.escape(id)}"] [contenteditable="true"]`);
      const chips = root ? [...root.querySelectorAll<HTMLElement>('a[data-href]')] : [];
      return chips[nth]?.dataset.href === href ? chips[nth]! : (chips.find((each) => each.dataset.href === href) ?? null);
    },
    (found) => {
      caretAfter(found);
      openField();
    },
  );
}

/* ------------------------------------------------------------------------ */
/* Wiring                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * Runs `show` after `ms`, later still while a click's open is pending or
 * a link opened less than {@link LINK_CARD_COOLDOWN_MS} ago. Returns a
 * function that cancels it.
 */
function showAfter(ms: number, show: () => void): () => void {
  const tick = (): void => {
    const wait = lastOpenedAt === null ? 0 : lastOpenedAt + LINK_CARD_COOLDOWN_MS - performance.now();
    if (pendingOpen !== undefined || wait > 0) timer = setTimeout(tick, Math.max(wait, 50));
    else show();
  };
  let timer = setTimeout(tick, ms);
  return () => clearTimeout(timer);
}

/** Starts showing link cards (hover, caret) and hiding them; returns a function that stops. */
export function installLinkCards(): () => void {
  let cancelShow = (): void => {};
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let hovered: HTMLElement | null = null;
  let caretChip: HTMLElement | null = null;
  let cancelCaret = (): void => {};

  const later = (show: () => void): void => {
    cancelShow();
    cancelShow = showAfter(linkCardShowDelay(performance.now(), lastOpenedAt), show);
  };
  const hideSoon = (): void => {
    if (hideTimer === undefined) hideTimer = setTimeout(() => {
      hideTimer = undefined;
      if (useLinkCard.getState().card?.origin === 'board') hideLinkCard();
    }, LINK_CARD_HIDE_MS);
  };
  const keep = (): void => {
    clearTimeout(hideTimer);
    hideTimer = undefined;
  };

  const onMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || event.buttons !== 0) return;
    if (inCard(event.target)) return keep();
    const link = pointerTaken() ? null : boardLinkNode(event.target);
    if (link !== hovered) {
      hovered = link;
      cancelShow();
      if (link !== null && link !== anchor) later(() => {
        if (hovered === link && link.isConnected && !pointerTaken()) showLinkCard(link, 'board');
      });
    }
    if (link !== null && link === anchor) keep();
    else if (link === null && useLinkCard.getState().card?.origin === 'board') hideSoon();
  };
  const onLeave = (): void => {
    hovered = null;
    cancelShow();
    if (useLinkCard.getState().card?.origin === 'board') hideSoon();
  };
  const onDown = (event: PointerEvent): void => {
    if (inCard(event.target)) return;
    cancelShow();
    hovered = null;
    caretChip = null;
    hideLinkCard();
  };
  const onCaret = (): void => {
    const chip = useSelection.getState().editing !== null ? caretLinkChip(document) : null;
    if (chip === caretChip) return;
    caretChip = chip;
    cancelCaret();
    if (chip !== null) {
      cancelCaret = showAfter(linkCardShowDelay(performance.now(), lastOpenedAt), () => {
        if (caretChip === chip && chip.isConnected) showLinkCard(chip, 'editor');
      });
    } else if (linkCardFromEditor() && !inCard(document.activeElement)) hideLinkCard();
  };
  const onDoubleClick = (): void => cancelPendingLinkOpen();
  const onViewChange = (): void => hideLinkCard();

  document.addEventListener('pointermove', onMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onLeave);
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('selectionchange', onCaret);
  document.addEventListener('dblclick', onDoubleClick, true);
  window.addEventListener('scroll', onViewChange, true);
  window.addEventListener('wheel', onViewChange, { capture: true, passive: true });
  window.addEventListener('resize', onViewChange);
  const stopSelection = useSelection.subscribe((state, previous) => {
    const card = useLinkCard.getState().card;
    if (card === null) return;
    if (card.origin === 'editor' && state.editing === null && previous.editing !== null) return hideLinkCard();
    // Selecting a linked picture hides its card.
    const picture = card.id !== null && state.ids !== previous.ids && state.ids.includes(card.id) ? useBoard.getState().byId.get(card.id) : undefined;
    if (picture?.type === 'image') hideLinkCard();
  });
  return () => {
    cancelShow();
    clearTimeout(hideTimer);
    cancelCaret();
    cancelPendingLinkOpen();
    stopResume?.();
    stopSelection();
    document.removeEventListener('pointermove', onMove);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('selectionchange', onCaret);
    document.removeEventListener('dblclick', onDoubleClick, true);
    window.removeEventListener('scroll', onViewChange, true);
    window.removeEventListener('wheel', onViewChange, { capture: true });
    window.removeEventListener('resize', onViewChange);
    hideLinkCard();
  };
}
