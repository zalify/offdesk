import { paintFindRanges } from '@openartifactsai/editor-kit';
import { FIND_LIMIT, type FindMatch } from '../lib/find.ts';
import type { DisplayRun } from '../lib/find-source.ts';
import { continuesLine, searchText, spaceMode, WordLine, wordPositions, type SpaceMode } from '../lib/find-text.ts';

interface LiveRun extends DisplayRun { node: Text }

const skip = 'script,style,template,noscript,[hidden],defs,title,desc,metadata,symbol,textarea,input,iframe,[data-dc-placeholder]';

/** Index the same text nodes for matching and highlighting. Ignore the UI around a board. */
function visibleLines(root: Element, board: boolean): LiveRun[][] {
  const rows: LiveRun[][] = [];
  // Selection indexes a repeated layer among all of its DOM siblings,
  // including copies hidden by their own styles or by a parent.
  const instances = new WeakMap<Element, number>();
  if (board) {
    const seen = new Map<string, number>();
    for (const element of root.querySelectorAll('[data-dc-tpl]')) {
      const stamp = element.getAttribute('data-dc-tpl')!;
      const index = seen.get(stamp) ?? 0;
      instances.set(element, index);
      seen.set(stamp, index + 1);
    }
  }
  let row: LiveRun[] = [];
  function flush() {
    if (row.length) rows.push(row);
    row = [];
  }
  function visit(element: Element, tid: number, instance: number, spacing: SpaceMode) {
    const stamp = element.getAttribute('data-dc-tpl');
    if (board && stamp !== null) {
      tid = Number(stamp);
      instance = instances.get(element) ?? 0;
    }
    let ordinal = 0;
    for (const child of element.childNodes) {
      if (child.nodeType === 3) {
        if (!board || tid >= 0) row.push({ tid, instance, spacing, ordinal: ordinal++, value: child.textContent ?? '', node: child as Text });
      } else if (child.nodeType === 1) {
        const el = child as Element;
        if (el.matches(skip) || (!board && el.localName === 'button')) continue;
        const style = el.ownerDocument.defaultView?.getComputedStyle(el);
        if (style?.display === 'none' || style?.visibility === 'hidden' ||
            (style?.opacity === '0' && !el.getAnimations().some(a => a.playState === 'running'))) continue;
        const boundary = el.localName === 'br' || (style?.display
          ? !style.display.startsWith('inline') && style.display !== 'contents' : !continuesLine(el.localName.toLowerCase()));
        if (boundary) flush();
        visit(el, tid, instance, board ? spaceMode(style?.whiteSpace, spacing) : 'normal');
        if (boundary) flush();
      }
    }
  }
  visit(root, -1, 0, 'normal');
  flush();
  return rows;
}

/** Fall back to stored text until the document has rendered its template. */
export function displayedWords(frame: HTMLIFrameElement | null): DisplayRun[][] | undefined {
  try {
    const body = frame?.contentDocument?.body;
    if (body?.querySelector('[data-dc-tpl]')) {
      return visibleLines(body, true).map(row => row.map(({ tid, instance, value, ordinal, spacing }) => ({ tid, instance, value, ordinal, spacing })));
    }
  } catch {
    // A cross-origin frame can't supply live text.
  }
}

/** Derive live ranges on each paint: an artboard can remount between a search and its reveal. */
export function paintWords(
  doc: Document, board: string | null, query: string, matchCase: boolean, relaxed: boolean, current: FindMatch | undefined,
): Range | undefined {
  const normal: Range[] = [], strong: Range[] = [];
  const needle = searchText(query);
  if (!needle || !doc.defaultView?.CSS?.highlights) {
    paintFindRanges(doc, normal, strong);
    return;
  }
  function scan(root: Element, label?: string, note?: string) {
    const counts = new Map<number, number>();
    for (const row of visibleLines(root, !!board)) {
      if (normal.length + strong.length >= FIND_LIMIT) return;
      const line = new WordLine<LiveRun>();
      for (const part of row) line.append(part.value, part, 0, part.spacing);
      const term = line.needle(query, needle);
      for (const at of wordPositions(line.text, term, matchCase, relaxed, FIND_LIMIT - normal.length - strong.length)) {
        const spans = line.spans(at, term.length);
        if (!spans.length) continue;
        const first = spans[0]!, last = spans.at(-1)!;
        const tid = first.owner.tid;
        const active = board ? current?.kind === 'element' && current.board === board && current.tid === tid :
          current?.kind === 'name' ? current.board === label : current?.kind === 'note' && current.note === note;
        const occurrence = counts.get(tid) ?? 0;
        counts.set(tid, occurrence + 1);
        const range = doc.createRange();
        range.setStart(first.owner.node, first.from);
        range.setEnd(last.owner.node, last.to);
        (active && occurrence === current?.occurrence ? strong : normal).push(range);
      }
    }
  }
  if (board) {
    if (doc.body) scan(doc.body);
  } else {
    const canvas = doc.querySelector('[data-canvas-surface]');
    for (const el of canvas?.querySelectorAll<HTMLElement>('[data-board-name], [data-note]') ?? []) {
      scan(el, el.dataset.boardName, el.dataset.note);
    }
  }
  paintFindRanges(doc, normal, strong);
  return strong[0];
}
