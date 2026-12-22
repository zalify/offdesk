/**
 * Rich text between the model and a contentEditable element: runs are
 * written as the subset's inline tags, and whatever the browser produced
 * while typing (b/strong, i/em, u, font/span colors, links, line breaks,
 * stray divs) is read back into normalized runs and blocks.
 */

import {
  cleanMarks,
  cleanWordsLook,
  countMarks,
  isSafeHref,
  linkedHtml,
  LIMITS,
  LIST_LEVELS,
  normalizeRuns,
  parseColor,
  runsLength,
  sliceRuns,
  WORDS_LOOK_PROPERTIES,
  formatStyle,
  type ListNode,
  type Marks,
  type Run,
  type TextBlock,
  type TextNode,
  type WordsLook,
  type WordsLookProperty,
} from '@openartifactsai/slides-core';

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML of runs (marks nested href › color › b › i › u, `\n` as `<br>`). */
export function runsToHtml(runs: readonly Run[]): string {
  let html = linkedHtml(runs, (run) => {
    const m = run.marks;
    if (m?.math) {
      const style = m.color ? ` style="color:${escape(m.color)}"` : '';
      return `<span data-words="math"${style}>${escape(run.text)}</span>`;
    }
    let inner = escape(run.text).replace(/\n/g, '<br>');
    if (m?.sup) inner = `<sup>${inner}</sup>`;
    else if (m?.sub) inner = `<sub>${inner}</sub>`;
    if (m?.u) inner = `<u>${inner}</u>`;
    if (m?.i) inner = `<i>${inner}</i>`;
    if (m?.b) inner = `<b>${inner}</b>`;
    if (m?.look) inner = wordsSpan(m.look, inner);
    const span = [m?.color ? `color:${escape(m.color)}` : '', m?.regular && !m.b ? 'font-weight:400' : ''].filter(Boolean);
    if (span.length) inner = `<span style="${span.join(';')}">${inner}</span>`;
    return inner;
  });
  // A trailing break needs a second one to show the empty line.
  if (runs.length && runs[runs.length - 1]!.text.endsWith('\n')) html += '<br>';
  return html || '<br>';
}

/** `<span data-words>` around `inner`: the look is shown by its style and kept whole in the attribute. */
function wordsSpan(look: WordsLook, inner: string): string {
  const style = WORDS_LOOK_PROPERTIES.filter((property) => look[property]).map((property) => `${property}:${look[property]}`).join(';');
  return `<span data-words="${escape(JSON.stringify(look))}" style="${escape(style)}">${inner}</span>`;
}

/** The look a `<span data-words>` in the editable text gives its words. */
function wordsLookOf(el: HTMLElement): WordsLook | undefined {
  const kept = el.getAttribute('data-words');
  if (kept) {
    try {
      const look = cleanWordsLook(JSON.parse(kept) as WordsLook);
      if (look) return look;
    } catch {
      // Fall back to the style.
    }
  }
  const look: WordsLook = {};
  for (const property of WORDS_LOOK_PROPERTIES) {
    const value = el.style.getPropertyValue(property).trim();
    if (value) look[property] = value;
  }
  return cleanWordsLook(look);
}

/** HTML of the items of a list. */
export function itemsToHtml(list: ListNode): string {
  // Nested items are typed into flat, each with its level (Tab / Shift+Tab move it).
  const attrs = typedItemAttributes(list, list.items.map(item => item.level ?? 0));
  return list.items.map((item, i) => {
    const { level, value, style } = attrs[i]!;
    const index = value == null ? '' : ` value="${value}"`;
    const indent = level ? ` data-level="${level}"` : '';
    return `<li${indent}${index}${style ? ` style="${escape(style)}"` : ''}>${runsToHtml(item.runs)}</li>`;
  }).join('') || '<li><br></li>';
}

function typedItemAttributes(list: ListNode, levels: number[]) {
  const counters: number[] = [];
  const start = list.start ?? (list.reversed ? levels.filter(n => !n).length : 1);
  const mixed = levels.some(n => n > 0);
  return levels.map(level => {
    const ordered = (list.levelTags?.[level] ?? list.tag) === 'ol';
    const number = counters[level] ?? (level ? 1 : start);
    counters.length = level + 1;
    counters[level] = number + (!level && list.reversed ? -1 : 1);
    const value = mixed && ordered ? number : null;
    const gap = list.levelMargins?.[level];
    const color = list.markerColors?.[level];
    const css: string[] = [];
    if (level) {
      const nested = list.levels?.[level];
      const fallback = ordered ? (level === 1 ? 'lower-alpha' : 'lower-roman') : (level === 1 ? 'circle' : 'square');
      css.push(`--open-artifacts-level:${level}`, formatStyle({ 'list-style-type': fallback, ...nested }));
    }
    if (color) css.push(`--open-artifacts-marker:${color}`);
    if (gap) css.push(`--open-artifacts-item-top:${gap.top}px;--open-artifacts-item-bottom:${gap.bottom}px`);
    return { value, level, style: css.join(';') };
  });
}

export function refreshListItems(element: HTMLElement, list: ListNode): void {
  const lines = [...element.children].filter((el): el is HTMLLIElement => el.tagName === 'LI');
  const attrs = typedItemAttributes(list, lines.map(itemLevel));
  lines.forEach((line, index) => {
    const { style, value } = attrs[index]!;
    if (style !== (line.getAttribute('style') ?? '')) {
      if (style) line.setAttribute('style', style);
      else line.removeAttribute('style');
    }
    if (value === null) line.removeAttribute('value');
    else if (line.value !== value || !line.hasAttribute('value')) line.value = value;
  });
}

/** The nesting level an item element carries (0–8). */
export function itemLevel(li: Element): number {
  const level = Number(li.getAttribute('data-level') ?? '0');
  return Number.isInteger(level) ? Math.max(0, Math.min(LIST_LEVELS - 1, level)) : 0;
}

/** The branch following the last selected parent travels with it. No level ever clips independently. */
export function shiftedList(levels: number[], first: number, last: number, by: 1 | -1, styled: boolean): number[] {
  const base = levels[last];
  if (first < 0 || base === undefined || first > last) return levels;
  if (styled && by === 1 && (first === 0 || levels[first - 1]! < levels[first]!)) return levels;
  while (last + 1 < levels.length && levels[last + 1]! > base) last++;
  const moved = levels.map((level, index) => index >= first && index <= last ? level + by : level);
  return moved.some(level => level < 0 || level >= LIST_LEVELS) ? levels : moved;
}

function beforeContent(item: HTMLElement, node: Node, at: number): boolean {
  if (!item.contains(node)) return false;
  const range = document.createRange();
  range.selectNodeContents(item);
  range.setEnd(node, at);
  return !range.toString().replace(/\u200b/g, '') && !range.cloneContents().querySelector('br');
}

export function startsNestedItem(list: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection?.isCollapsed || !selection.anchorNode) return false;
  const item = selection.anchorNode.parentElement?.closest('li') ?? (selection.anchorNode instanceof HTMLLIElement ? selection.anchorNode : null);
  return !!item && list.contains(item) && itemLevel(item) > 0 && beforeContent(item, selection.anchorNode, selection.anchorOffset);
}

/** The editor keeps its items flat so a move keeps the caret and selection intact. */
export function indentItems(list: HTMLElement, by: 1 | -1, styled = false): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const items = Array.from(list.children).filter((item): item is HTMLLIElement => item instanceof HTMLLIElement);
  const hits = items.filter(item => range.intersectsNode(item) && (range.collapsed || !beforeContent(item, range.endContainer, range.endOffset)));
  if (!hits.length) return false;
  const levels = items.map(itemLevel);
  const moved = shiftedList(levels, items.indexOf(hits[0]!), items.indexOf(hits.at(-1)!), by, styled);
  if (moved === levels) return false;
  setListLevels(list, moved);
  return true;
}

export function setListLevels(list: HTMLElement, levels: readonly number[]): void {
  Array.from(list.children).forEach((item, i) => {
    const level = levels[i];
    if (!level) item.removeAttribute('data-level');
    else item.setAttribute('data-level', String(level));
  });
}

/** HTML of a text box's blocks. */
export function blocksToHtml(blocks: readonly TextBlock[]): string {
  if (blocks.length === 0) return '<p><br></p>';
  return blocks
    .map((block) => (block.kind === 'text' ? `<${block.tag}>${runsToHtml(block.runs)}</${block.tag}>` : `<${block.tag} style="${escape(formatStyle(block.style))}"${block.reversed ? ' reversed' : ''}${block.start !== undefined ? ` start="${block.start}"` : ''}>${itemsToHtml(block)}</${block.tag}>`))
    .join('');
}

const BLOCK_TAGS = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);

/** The marks an element adds. */
function marksOf(el: HTMLElement, marks: Marks): Marks {
  const next: Marks = { ...marks };
  if (el.tagName === 'SPAN' && el.hasAttribute('data-words')) {
    if (el.getAttribute('data-words') === 'math') {
      next.math = true;
      const color = el.style.color ? parseColor(el.style.color) : undefined;
      if (color) next.color = color;
      return next;
    }
    const look = wordsLookOf(el);
    if (look) next.look = { ...next.look, ...look };
    const color = el.style.color ? parseColor(el.style.color) : undefined;
    if (color) next.color = color;
    if (/underline/.test(el.style.textDecorationLine || '')) next.u = true;
    return next;
  }
  switch (el.tagName) {
    case 'SUP':
      next.sup = true;
      delete next.sub;
      break;
    case 'SUB':
      next.sub = true;
      delete next.sup;
      break;
    case 'S':
    case 'STRIKE':
    case 'DEL':
      next.look = { ...next.look, 'text-decoration-line': 'line-through' };
      break;
    case 'B':
    case 'STRONG':
      next.b = true;
      delete next.regular;
      if (next.look) next.look = withoutLook(next.look, 'font-weight');
      break;
    case 'I':
    case 'EM':
      next.i = true;
      if (next.look) next.look = withoutLook(next.look, 'font-style');
      break;
    case 'U':
      next.u = true;
      break;
    case 'A': {
      const href = el.getAttribute('href') ?? '';
      if (isSafeHref(href)) next.href = href.trim();
      break;
    }
    case 'FONT': {
      const color = parseColor(el.getAttribute('color') ?? '');
      if (color) next.color = color;
      break;
    }
  }
  const style = el.style;
  if (style) {
    if (style.color) {
      const color = parseColor(style.color);
      if (color) next.color = color;
    }
    const weight = style.fontWeight;
    if (weight === 'bold' || Number(weight) >= 600) {
      next.b = true;
      delete next.regular;
    } else if (weight === 'normal' || Number(weight) === 400) {
      next.regular = true;
      delete next.b;
    } else if (weight && Number(weight) < 600) delete next.b;
    if (style.fontStyle === 'italic') next.i = true;
    else if (style.fontStyle === 'normal') delete next.i;
    const decoration = style.textDecoration || style.textDecorationLine || '';
    if (/underline/.test(decoration)) next.u = true;
    if (/line-through/.test(decoration)) next.look = { ...next.look, 'text-decoration-line': 'line-through' };
    if (style.backgroundColor && style.backgroundColor !== 'transparent' && style.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      const bg = parseColor(style.backgroundColor);
      if (bg) next.look = { ...next.look, background: bg };
    }
  }
  return next;
}

/** A look without one property, or `undefined` when nothing is left. */
function withoutLook(look: WordsLook, property: WordsLookProperty): WordsLook | undefined {
  const rest = { ...look };
  delete rest[property];
  return cleanWordsLook(rest);
}

/** Reads the runs of an element; nested blocks become line breaks. */
export function readRuns(root: Node): Run[] {
  const runs: Run[] = [];
  const push = (text: string, marks: Marks): void => {
    if (text) runs.push({ text, ...(cleanMarks(marks) ? { marks: cleanMarks(marks)! } : {}) });
  };
  const newline = (): void => {
    const last = runs[runs.length - 1];
    if (last && !last.text.endsWith('\n')) runs.push({ text: '\n' });
  };
  const walk = (node: Node, marks: Marks): void => {
    node.childNodes.forEach((child, i) => {
      if (child.nodeType === Node.TEXT_NODE) {
        // Collapse the editor's non-breaking spaces into plain ones.
        push((child.textContent ?? '').replace(/ /g, ' ').replace(/​/g, ''), marks);
        return;
      }
      if (!(child instanceof HTMLElement)) return;
      if (child.tagName === 'BR') {
        // The browser's placeholder break at the very end of a block is not a line.
        const isLast = i === node.childNodes.length - 1;
        if (!(isLast && node !== root && BLOCK_TAGS.has((node as HTMLElement).tagName))) runs.push({ text: '\n' });
        else if (isLast && node === root && runs.length && !runs[runs.length - 1]!.text.endsWith('\n')) {
          // A trailing <br> in the root is the placeholder too.
        }
        return;
      }
      if (BLOCK_TAGS.has(child.tagName)) {
        newline();
        walk(child, marksOf(child, marks));
        newline();
        return;
      }
      walk(child, marksOf(child, marks));
    });
  };
  walk(root, {});
  let out = normalizeRuns(runs);
  // Drop the line breaks that only separated blocks at the edges.
  while (out.length && out[0]!.text.startsWith('\n')) out = normalizeRuns([{ ...out[0]!, text: out[0]!.text.slice(1) }, ...out.slice(1)]);
  while (out.length && out[out.length - 1]!.text.endsWith('\n')) {
    const last = out[out.length - 1]!;
    out = normalizeRuns([...out.slice(0, -1), { ...last, text: last.text.slice(0, -1) }]);
  }
  return clampRuns(out);
}

/** Keeps runs within the per-element limits (characters and marks). */
export function clampRuns(runs: Run[]): Run[] {
  let out = runs;
  if (runsLength(out) > LIMITS.textChars) out = sliceRuns(out, 0, LIMITS.textChars);
  while (countMarks(out) > LIMITS.inlineMarks && out.some((r) => r.marks)) {
    // Drop marks from the last marked run until the count fits.
    const i = out.map((r) => Boolean(r.marks)).lastIndexOf(true);
    out = normalizeRuns(out.map((r, j) => (j === i ? { text: r.text } : r)));
  }
  return out;
}

/** Reads list items from a `<ul>` / `<ol>` element. */
export function readItems(el: HTMLElement): ListNode['items'] {
  const items = [...el.children].filter((c) => c.tagName === 'LI').map((li) => {
    const level = itemLevel(li);
    return level ? { runs: readRuns(li as HTMLElement), level } : { runs: readRuns(li as HTMLElement) };
  });
  return items.length ? items : [{ runs: readRuns(el) }];
}

/** Reads a text box's blocks from its element. */
export function readBlocks(el: HTMLElement, previous: readonly TextBlock[]): TextBlock[] {
  const blocks: TextBlock[] = [];
  let loose: Node[] = [];
  const flushLoose = (): void => {
    if (loose.length === 0) return;
    const holder = document.createElement('p');
    for (const node of loose) holder.appendChild(node.cloneNode(true));
    const runs = readRuns(holder);
    if (runs.length || blocks.length === 0) blocks.push({ kind: 'text', tag: 'p', style: {}, runs });
    loose = [];
  };
  el.childNodes.forEach((child) => {
    if (child instanceof HTMLElement && (child.tagName === 'UL' || child.tagName === 'OL')) {
      flushLoose();
      blocks.push({ kind: 'list', tag: child.tagName === 'UL' ? 'ul' : 'ol', style: {}, items: readItems(child) });
      return;
    }
    if (child instanceof HTMLElement && BLOCK_TAGS.has(child.tagName)) {
      flushLoose();
      const tag = /^H[1-3]$/.test(child.tagName) ? (child.tagName.toLowerCase() as TextNode['tag']) : 'p';
      blocks.push({ kind: 'text', tag, style: {}, runs: readRuns(child) });
      return;
    }
    loose.push(child);
  });
  flushLoose();
  // Keep the style of blocks that are still in their place, and a list's markers while its kind stays.
  return blocks.map((block, i) => {
    const before = previous[i];
    if (!before || before.kind !== block.kind) return block;
    if (before.kind === 'list' && block.kind === 'list' && before.tag === block.tag) return { ...before, items: block.items };
    return { ...block, style: before.style } as TextBlock;
  });
}
