/**
 * Where find was opened from, and the way back: the selected text the
 * field starts with, the button of the menu find was picked in, and the
 * caret of a text box saved when find opens and put back when it closes.
 */

import { findPrefill } from './find-text.ts';

/** Marks the board's own bars and panels: a selection there does not fill the field. */
const CHROME_SELECTOR = '[data-wb-chrome]';

/**
 * The selected text find starts with (see {@link findPrefill}): the
 * selection in a text area, in an embedded page of the same origin, or on
 * the page; none from a one-line field or from the board's chrome.
 */
export function selectedTextForFind(doc: Document): string {
  try {
    const active = doc.activeElement;
    if (active?.tagName === 'IFRAME') {
      const inner = (active as HTMLIFrameElement).contentDocument;
      return inner === null ? '' : selectedTextForFind(inner);
    }
    if (active?.tagName === 'INPUT' || active?.closest(CHROME_SELECTOR) != null) return '';
    if (active?.tagName === 'TEXTAREA') {
      const area = active as HTMLTextAreaElement;
      return findPrefill(area.value.slice(area.selectionStart, area.selectionEnd));
    }
    return findPrefill(doc.getSelection()?.toString() ?? '');
  } catch {
    return '';
  }
}

/**
 * The element focus goes back to: for an item of a menu, the button that
 * opened the menu (through menus opened from menus), since the menu is
 * gone by then; any other element is its own.
 */
export function focusHome(element: Element): Element {
  const passed = new Set<Element>();
  let home = element;
  for (;;) {
    const menu = home.closest('[role="menu"]');
    if (menu === null) return home;
    const opener = element.ownerDocument.getElementById(menu.getAttribute('aria-labelledby') ?? '');
    if (opener === null || passed.has(menu)) return element;
    passed.add(menu);
    home = opener;
  }
}

/** A place in a text box: the child indexes down to its node, the offset there, and how many characters come before it. */
interface TextPlace {
  steps: number[];
  offset: number;
  charsBefore: number;
}

/** A selection saved in a text box, and the box's text (spaces aside) it was saved over. */
export interface SavedTextSelection {
  anchor: TextPlace;
  focus: TextPlace;
  solidText: string;
}

const solidTextOf = (box: Node): string => (box.textContent ?? '').replace(/\s+/g, '');

function charsUpTo(box: Node, node: Node, offset: number): number {
  const span = box.ownerDocument!.createRange();
  span.setStart(box, 0);
  span.setEnd(node, offset);
  return span.toString().length;
}

function placeOf(box: Node, node: Node, offset: number): TextPlace {
  const steps: number[] = [];
  for (let child = node; child !== box && child.parentNode !== null; child = child.parentNode) steps.push([...child.parentNode.childNodes].indexOf(child as ChildNode));
  return { steps: steps.reverse(), offset, charsBefore: charsUpTo(box, node, offset) };
}

/** Where a saved place is now: the same node when it still holds the same text before it, else counted out by characters. */
function findPlace(box: Node, place: TextPlace): [Node, number] {
  const node = place.steps.reduce<Node | undefined>((parent, index) => parent?.childNodes[index], box);
  if (node !== undefined) {
    const room = node.nodeType === Node.TEXT_NODE ? (node.nodeValue ?? '').length : node.childNodes.length;
    if (place.offset <= room && charsUpTo(box, node, place.offset) === place.charsBefore) return [node, place.offset];
  }
  const texts = box.ownerDocument!.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let left = place.charsBefore;
  for (let text = texts.nextNode(); text !== null; text = texts.nextNode()) {
    const length = (text.nodeValue ?? '').length;
    if (left <= length) return [text, left];
    left -= length;
  }
  return [box, box.childNodes.length];
}

/** The selection in a text box, when it is all inside it. */
export function saveTextSelection(box: HTMLElement): SavedTextSelection | null {
  const selection = box.ownerDocument.getSelection();
  const { anchorNode, focusNode } = selection ?? {};
  if (!selection || !anchorNode || !focusNode || !box.contains(anchorNode) || !box.contains(focusNode)) return null;
  return { anchor: placeOf(box, anchorNode, selection.anchorOffset), focus: placeOf(box, focusNode, selection.focusOffset), solidText: solidTextOf(box) };
}

/** Puts a saved selection back in a text box, when the box holds the same text it was saved over. */
export function restoreTextSelection(box: HTMLElement, saved: SavedTextSelection): void {
  if (solidTextOf(box) !== saved.solidText) return;
  const [anchorNode, anchorOffset] = findPlace(box, saved.anchor);
  const [focusNode, focusOffset] = findPlace(box, saved.focus);
  box.ownerDocument.getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
}
