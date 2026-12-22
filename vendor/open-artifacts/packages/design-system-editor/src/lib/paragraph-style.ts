/** The title and code blocks are readable in the style control, but not convertible. */
export const paragraphStyles = ['Body', 'Heading 1', 'Heading 2', 'Quote'] as const;
export type ParagraphStyle = (typeof paragraphStyles)[number];
export type CurrentStyle = ParagraphStyle | 'Title' | 'Code' | 'Text style';

export function styleAt(element: Element | null): CurrentStyle {
  if (!element) return 'Text style';
  if (element.closest('pre,code')) return 'Code';
  if (element.closest('li,td,th')) return 'Text style';
  if (element.closest('blockquote')) return 'Quote';
  const heading = element.closest<HTMLElement>('h1,h2,h3,h4,h5,h6');
  if (!heading) return 'Body';
  const depth = Number(heading.dataset.level ?? heading.tagName[1]);
  return depth === 1 ? 'Title' : depth === 2 ? 'Heading 1' : depth === 3 ? 'Heading 2' : 'Text style';
}

export function styleSelection(box: HTMLElement, selection: Range, style: ParagraphStyle): void {
  if (!box.contains(selection.commonAncestorContainer)) return;
  box.focus({ preventScroll: true });
  const current = document.getSelection();
  current?.removeAllRanges();
  current?.addRange(selection);
  const tag = { Body: 'p', 'Heading 1': 'h2', 'Heading 2': 'h3', Quote: 'blockquote' }[style];
  document.execCommand('formatBlock', false, tag);
}

const prefixes = new Map([
  ['# ', 'h1'], ['## ', 'h2'], ['### ', 'h3'], ['> ', 'blockquote'],
  ['- ', 'insertUnorderedList'], ['* ', 'insertUnorderedList'], ['1. ', 'insertOrderedList'],
]);

/** The browser stores removing the marker and formatting the paragraph as two edits.
 * Remember their boundary on the affected block, so keyboard history skips only that state. */
export class BlockShortcuts {
  busy = false;
  private edits: { block: Element; marker: string; plain: string; formatted: string }[] = [];

  format(box: HTMLElement, input: InputEvent): void {
    if (input.inputType !== 'insertText' || !/^[ \u00a0]$/.test(input.data ?? '')) return;
    const selection = box.ownerDocument.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) return;
    const caret = selection.getRangeAt(0);
    const element = caret.startContainer instanceof Element ? caret.startContainer : caret.startContainer.parentElement;
    if (!element || !box.contains(element) || element.closest('li,ol,ul,pre,code,a,table,blockquote,h1,h2,h3,h4,h5,h6')) return;
    const line = element.closest('p,div');
    if (!line || !box.contains(line)) return;
    const lead = caret.cloneRange();
    lead.setStart(line, 0);
    const command = prefixes.get(lead.toString().replaceAll('\u00a0', ' '));
    if (!command || lead.cloneContents().querySelector('br,img,input,[contenteditable=false]')) return;
    const block = line === box ? box : line.parentElement ?? box;
    const marker = block.innerHTML;
    this.busy = true;
    try {
      selection.removeAllRanges();
      selection.addRange(lead);
      if (!document.execCommand('delete')) return;
      const plain = block.innerHTML;
      const ok = command.startsWith('insert') ? document.execCommand(command) : document.execCommand('formatBlock', false, command);
      if (!ok) {
        document.execCommand('undo');
        return;
      }
      this.edits = this.edits.filter((edit) => edit.block.isConnected).slice(-15);
      this.edits.push({ block, marker, plain, formatted: block.innerHTML });
    } finally {
      this.busy = false;
    }
  }

  /** True if we suppressed input events and the caller needs to publish the final state. */
  step(redo: boolean): boolean {
    const command = redo ? 'redo' : 'undo';
    const edit = this.edits.findLast(({ block, marker, formatted }) => block.isConnected && block.innerHTML === (redo ? marker : formatted));
    if (!edit) {
      document.execCommand(command);
      return false;
    }
    this.busy = true;
    try {
      if (!document.execCommand(command)) return false;
      if (edit.block.isConnected && edit.block.innerHTML === edit.plain) document.execCommand(command);
      return true;
    } finally {
      this.busy = false;
    }
  }
}
