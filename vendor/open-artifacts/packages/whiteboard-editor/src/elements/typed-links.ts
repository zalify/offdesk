/**
 * Web addresses typed into rich text become links once they are complete:
 * on a space typed after one, on Return, or right after pasting an address
 * on its own. Undoing such a link leaves the caret where the typing
 * stopped; redoing it puts the caret back after the link.
 */

/** Longer addresses are left as typed. */
const LONGEST_ADDRESS = 2048;

/** Full-width punctuation: never part of an address, and it ends one. */
const WIDE_PUNCTUATION = /[\u3001\u3002\u3008-\u3011\u3014\u3015\uff01\uff0c\uff0e\uff1a\uff1b\uff1f\uff3b\uff3d]/;

/** Marks that end a sentence or a quote: not part of an address they follow. */
const CLOSING_MARKS = `.,;:!?"'\u201c\u201d\u2019\u00bb\u203a\u2026\u060c\u061b\u061f`;

const TRAILING_MARKS = new RegExp(`(?:[${CLOSING_MARKS}]|${WIDE_PUNCTUATION.source})+$`);

/** What may follow a finished address: closing marks or brackets, then a space or the end. */
const ADDRESS_ENDS = new RegExp(`^[${CLOSING_MARKS})\\]\\uff09]*(?:\\s|$)`);

/** Characters an address may start right after (besides the start of a word). */
const OPENING_MARKS = new Set(['(', '[', '"', "'", '\u00ab']);

const SPACES = new Set([' ', '\u00a0', '\u3000']);

const tally = (text: string, marks: string): number => [...text].filter((char) => marks.includes(char)).length;

const startsAddress = (text: string): boolean => /^https?:\/\/[^\s/?#]/i.test(text);

/** The web address `text` ends with: where it starts and the address without trailing punctuation. */
export function webAddressAtEnd(text: string): { start: number; href: string } | null {
  const from = Math.max(0, text.length - LONGEST_ADDRESS - 1);
  const tail = text.slice(from);
  if (from > 0 && !/\s/.test(tail)) return null;
  const word = /\S*$/.exec(tail)?.[0] ?? '';
  const at = [...word.matchAll(/https?:\/\//gi)]
    .map((match) => match.index)
    .find((index) => {
      const before = word.charAt(index - 1);
      return startsAddress(word.slice(index)) && (index === 0 || OPENING_MARKS.has(before) || (before.codePointAt(0) ?? 0) > 0x24f);
    });
  if (at === undefined) return null;
  let href = word.slice(at).replace(TRAILING_MARKS, '');
  while (/[)\]\uff09]$/.test(href) && tally(href, ')]\uff09') > tally(href, '([\uff08')) href = href.slice(0, -1).replace(TRAILING_MARKS, '');
  const start = text.length - word.length + at;
  const lead = text.slice(0, start);
  const leadEnd = [...lead].pop() ?? '';
  const joinsWord = leadEnd === '\uff08' || /\p{L}|\p{N}/u.test(leadEnd);
  if (joinsWord && [...href].some((char) => (char.codePointAt(0) ?? 0) > 0x7f)) return null;
  return startsAddress(href) && !WIDE_PUNCTUATION.test(href) ? { start, href } : null;
}

const isText = (node: Node | null | undefined): node is Text => node?.nodeType === Node.TEXT_NODE;

/** The address that ends `typedAfter` characters before the caret, in plain text of `root`. */
function addressBeforeCaret(root: HTMLElement, typedAfter: number): { range: Range; href: string } | null {
  const selection = root.ownerDocument.getSelection();
  const node = selection?.anchorNode;
  if (!selection?.isCollapsed || !isText(node) || !root.contains(node) || node.parentElement?.closest('a, code')) return null;
  const caret = selection.anchorOffset;
  const end = caret - typedAfter;
  const rest = node.data.slice(end);
  if (end <= 0 || node.data.slice(end, caret).trim() !== '' || !(ADDRESS_ENDS.test(rest) || WIDE_PUNCTUATION.test(rest.charAt(0)))) return null;
  const found = webAddressAtEnd(node.data.slice(0, end));
  if (found === null) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(node, found.start);
  range.setEnd(node, found.start + found.href.length);
  return { range, href: found.href };
}

/** A caret `chars` characters past `link` (empty spacers not counted). */
function caretPast(root: HTMLElement, link: Element, chars: number): Range {
  const caret = root.ownerDocument.createRange();
  caret.setStartAfter(link);
  const after = (node: Node) => !link.contains(node) && (link.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (after(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
  let left = chars;
  while (left > 0) {
    const node = walker.nextNode();
    if (!isText(node)) break;
    const spacers = node.data.length - node.data.replace(/^\u200b+/, '').length;
    const step = Math.min(left, node.length - spacers);
    caret.setStart(node, spacers + step);
    left -= step;
  }
  caret.collapse(true);
  return caret;
}

/**
 * The link a redo brought back: the last one the selection covers, or, for
 * a caret, the one with `href` as its words that the caret is in or right after.
 */
function linkRedoneAt(root: HTMLElement, range: Range, href: string): Element | undefined {
  if (!range.collapsed) return [...root.querySelectorAll('a')].filter((anchor) => range.intersectsNode(anchor) && anchor.textContent !== '').at(-1);
  const { startContainer: at, startOffset: offset } = range;
  const before = isText(at) ? (offset === 0 ? at.previousSibling : at.parentElement?.closest('a')) : at.childNodes[offset - 1];
  return before instanceof Element && before.tagName === 'A' && root.contains(before) && before.textContent === href ? before : undefined;
}

const select = (selection: Selection, range: Range): void => {
  selection.removeAllRanges();
  selection.addRange(range);
};

/**
 * Turns finished web addresses typed or pasted into `root` into links.
 * `link` links the selected address (or leaves it when it cannot).
 * Returns a function that stops.
 */
export function linkTypedAddresses(root: HTMLElement, link: (href: string) => void): () => void {
  const doc = root.ownerDocument;
  let typing = false;
  let last: { href: string; typedAfter: number; past: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const linkBeforeCaret = (typedAfter: number): void => {
    const found = addressBeforeCaret(root, typedAfter);
    const selection = doc.getSelection();
    if (found === null || !selection) return;
    const caret = selection.getRangeAt(0).cloneRange();
    const past = selection.anchorOffset - found.range.endOffset;
    const before = new Set(root.querySelectorAll('a'));
    select(selection, found.range);
    last = { href: found.href, typedAfter, past };
    link(found.href);
    const made = [...root.querySelectorAll('a')].filter((anchor) => !before.has(anchor)).at(-1);
    if (made === undefined) return select(selection, caret);
    const after = caretPast(root, made, past);
    // Return leaves the caret where the link put it when there is no text after the link yet.
    if (typedAfter === 0 && !isText(after.startContainer) && selection.isCollapsed) return;
    select(selection, after);
  };

  const onInput = (event: Event): void => {
    const input = event instanceof InputEvent ? event : null;
    const kind = input?.inputType ?? '';
    if (typing && kind === 'insertText' && input?.isComposing === false && SPACES.has(input.data ?? '')) timer = setTimeout(() => linkBeforeCaret(1));
    typing = kind === 'insertText' || kind === 'insertCompositionText';
    const selection = doc.getSelection();
    if (!kind.startsWith('history') || last === null || !selection || selection.rangeCount === 0) return;
    const relinked = kind === 'historyRedo' ? linkRedoneAt(root, selection.getRangeAt(0), last.href) : undefined;
    if (relinked !== undefined) return select(selection, caretPast(root, relinked, last.past));
    if (selection.toString() !== last.href) return;
    selection.collapseToEnd();
    const { anchorNode: node, anchorOffset: offset } = selection;
    if (!isText(node)) return;
    const word = /^\S*/.exec(node.data.slice(offset))?.[0].length ?? 0;
    selection.collapse(node, Math.min(offset + word + last.typedAfter, node.length));
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (/^(?:Arrow|Home|End|Page)/.test(event.key)) typing = false;
    const plainReturn = event.key === 'Enter' && !event.isComposing && event.keyCode !== 229 && !event.metaKey && !event.ctrlKey && !event.altKey;
    if (plainReturn && typing) linkBeforeCaret(0);
  };

  const onPointerDown = (): void => {
    typing = false;
  };

  const onPaste = (event: ClipboardEvent): void => {
    const pasted = event.clipboardData?.getData('text/plain') ?? '';
    if (doc.getSelection()?.isCollapsed !== true || webAddressAtEnd(pasted.trim())?.start !== 0) return;
    timer = setTimeout(() => linkBeforeCaret(pasted.length - pasted.trimEnd().length));
  };

  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('pointerdown', onPointerDown, true);
  root.addEventListener('paste', onPaste, true);
  return () => {
    clearTimeout(timer);
    root.removeEventListener('input', onInput);
    root.removeEventListener('keydown', onKeyDown, true);
    root.removeEventListener('pointerdown', onPointerDown, true);
    root.removeEventListener('paste', onPaste, true);
  };
}

/** Whether `text` is one web address and nothing else. */
export function isBareWebAddress(text: string): boolean {
  return /^https?:\/\/./i.test(text) && !/\s/.test(text);
}
