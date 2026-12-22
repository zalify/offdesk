/** Commands on the selected words take part in the browser's typing history. */
import { normalizeRuns, runsLength, sliceRuns, type Marks, type SlideNode, type StyleMap, textSubject } from '@openartifactsai/slides-core';
import { copyAppearance, type CopiedStyle } from './copied-style.ts';
import { readRuns, runsToHtml } from './richtext.ts';
import { stepFontSize } from './text-keys.ts';

export function wordAppearance(node: SlideNode, selection: Range): CopiedStyle {
  const copied = copyAppearance(textSubject(node));
  const start = selection.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  if (!element) return copied;
  const css = getComputedStyle(element);
  const scale = Number(css.getPropertyValue('--open-artifacts-fit')) || 1;
  const size = Math.max(1, Math.round(parseFloat(css.fontSize) / scale * 100) / 100);
  const style: StyleMap = {
    ...copied.style,
    'font-size': `${size}px`,
    'font-weight': css.fontWeight,
    'font-style': css.fontStyle,
    'letter-spacing': css.letterSpacing,
    'text-transform': css.textTransform,
    color: css.color,
  };
  if (['underline', 'line-through'].includes(css.textDecorationLine)) style['text-decoration'] = css.textDecorationLine;
  return { ...copied, style, family: 'text' };
}

/** Keep selection boundaries through inline wrappers. The offsets here count text nodes only. */
function selectCharacters(root: HTMLElement, offset: number, length: number): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let start = 0;
  const range = document.createRange();
  let begun = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = start + (node.nodeValue?.length ?? 0);
    if (!begun && offset < end) {
      range.setStart(node, offset - start);
      begun = true;
    }
    if (begun && offset + length <= end) {
      range.setEnd(node, offset + length - start);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      return;
    }
    start = end;
  }
}

export function changeWords(root: HTMLElement, range: Range | null, fn: (marks?: Marks) => Marks): boolean {
  if (!range || range.collapsed || !root.contains(range.commonAncestorContainer)) return false;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const offset = before.toString().length;
  const chars = range.toString().length;
  // A cloned range omits its enclosing link or style span. Work from the full
  // paragraph, with marks, so that even a selection exactly inside a link keeps it.
  const container = range.commonAncestorContainer;
  const block = (container instanceof Element ? container : container.parentElement)?.closest<HTMLElement>('p,h1,h2,h3,li,td,th,pre');
  const whole = block && root.contains(block) ? block : root;
  let html: string;
  const writing = range.cloneRange();
  if (!whole.querySelector('p,h1,h2,h3,li,td,th,pre')) {
    const prefix = document.createRange();
    prefix.selectNodeContents(whole);
    prefix.setEnd(range.startContainer, range.startOffset);
    const count = (piece: Range) => piece.toString().replace(/\u200b/g, '').length + piece.cloneContents().querySelectorAll('br').length;
    const start = count(prefix);
    const end = start + count(range);
    const runs = readRuns(whole);
    if (end > runsLength(runs) || start === end) return false;
    const middle = sliceRuns(runs, start, end).map((run) => ({ text: run.text, marks: fn(run.marks) }));
    html = runsToHtml(normalizeRuns([...sliceRuns(runs, 0, start), ...middle, ...sliceRuns(runs, end, Infinity)]));
    writing.selectNodeContents(whole);
  } else {
    const part = document.createElement('div');
    part.append(range.cloneContents());
    const blocks = [...part.querySelectorAll<HTMLElement>('li,h1,h2,h3,p')];
    if (!blocks.length) return false;
    for (const item of blocks) {
      const runs = readRuns(item);
      if (runs.length) item.innerHTML = runsToHtml(runs.map((run) => ({ text: run.text, marks: fn(run.marks) })));
    }
    if (part.textContent?.replace(/\u00a0/g, ' ') !== range.toString().replace(/\u00a0/g, ' ')) return false;
    html = part.innerHTML;
  }
  root.focus({ preventScroll: true });
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(writing);
  if (!document.execCommand('insertHTML', false, html)) return false;
  selectCharacters(root, offset, chars);
  return true;
}

export function sizeWords(root: HTMLElement, range: Range | null, value: { size: number } | { step: 1 | -1 }): boolean {
  const fallback = Number.parseFloat(getComputedStyle(root).fontSize) || 32;
  return changeWords(root, range, (marks) => {
    const size = Number.parseFloat(marks?.look?.['font-size'] ?? '') || fallback;
    const next = 'size' in value ? value.size : stepFontSize(size, value.step);
    return { ...marks, look: { ...marks?.look, 'font-size': `${next}px` } };
  });
}
