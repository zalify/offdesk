/**
 * Tab and Shift+Tab while typing outside a list: four spaces at the start of
 * the caret's line, or up to four taken away. The edit goes through the
 * browser, so undo while typing takes it back.
 */

const INDENT = '    ';
/** How many of the first four characters are spaces (plain or no-break), counting from the start. */
const leadingSpaces = (text: string): number => {
  let count = 0;
  while (count < INDENT.length && (text[count] === ' ' || text[count] === '\u00a0')) count++;
  return count;
};
const BLOCKS = 'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,td,th';

/** Where the caret's line starts: the first text after the last line break before the caret; null on a line with no text before it. */
export function caretLineStart(root: HTMLElement, node: Node, offset: number): { text: Text; at: number } | null {
  const doc = root.ownerDocument;
  const holder = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const block = holder?.closest(BLOCKS);
  const scope = block && root.contains(block) ? block : root;
  const caret = doc.createRange();
  caret.setStart(node, offset);
  const walker = doc.createTreeWalker(scope, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let start: { text: Text; at: number } | null = null;
  let lineOpen = true;
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    if (caret.comparePoint(current, 0) > 0) break;
    if (current.nodeName === 'BR') {
      start = null;
      lineOpen = true;
      continue;
    }
    if (current.nodeType !== Node.TEXT_NODE) continue;
    const text = current as Text;
    const limit = text === node ? offset : text.data.length;
    const newline = text.data.lastIndexOf('\n', limit - 1);
    if (newline >= 0) {
      start = { text, at: newline + 1 };
      lineOpen = false;
    } else if (lineOpen) {
      start = { text, at: 0 };
      lineOpen = false;
    }
  }
  return start;
}

/** Indents the caret's line in `root` (outdents with `outdent`); returns whether the text changed. */
export function indentCaretLine(root: HTMLElement, outdent: boolean): boolean {
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return false;
  const { startContainer: node, startOffset: offset } = range;
  const line = caretLineStart(root, node, offset);
  if (outdent) {
    const spaces = line ? leadingSpaces(line.text.data.slice(line.at)) : 0;
    if (!line || spaces === 0) return false;
    selection.setBaseAndExtent(line.text, line.at, line.text, line.at + spaces);
    doc.execCommand('delete');
    if (node.isConnected) selection.collapse(node, node === line.text ? Math.max(line.at, offset - spaces) : offset);
    return true;
  }
  if (line) selection.collapse(line.text, line.at);
  else selection.collapse(node, offset);
  const length = node.nodeType === Node.TEXT_NODE ? (node as Text).data.length : 0;
  doc.execCommand('insertText', false, INDENT);
  if (line && node.isConnected) {
    const grown = node.nodeType === Node.TEXT_NODE ? (node as Text).data.length - length : 0;
    selection.collapse(node, offset + grown);
  }
  return true;
}
