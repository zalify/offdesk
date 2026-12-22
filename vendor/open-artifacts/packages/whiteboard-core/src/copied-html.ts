/**
 * Copied lines as HTML for other apps: paragraphs, section titles and
 * lists (nested, numbered as on the board) with styled words and links.
 * Tables are written beside the rest of the clipboard code.
 */

import type { CopiedLine, CopiedRun } from './copied-lines.ts';

/** Escapes text for HTML content and double-quoted attributes. */
export function escapeClipboardHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `inner` in a tag when it shows anything and `on` holds; otherwise `inner` as it is. */
function wrapped(tag: string, on: boolean | undefined, inner: string, attributes = ''): string {
  return on === true && inner !== '' ? `<${tag}${attributes}>${inner}</${tag}>` : inner;
}

/** An address as an `href` attribute value: braces and angle brackets percent-encoded, then escaped. */
function hrefAttribute(href: string): string {
  return escapeClipboardHtml(href.replace(/[{}<>]/g, (char) => encodeURIComponent(char)));
}

/**
 * Styled runs as HTML: bold outside italic outside underline outside
 * strikethrough, each run on its own; runs linking to one address share
 * one `<a>`. `text` turns a run's words into HTML (escaping by default).
 */
export function copiedRunsHtml(runs: readonly CopiedRun[], text: (words: string) => string = escapeClipboardHtml): string {
  let html = '';
  for (let at = 0; at < runs.length; ) {
    const href = runs[at]?.href;
    let end = at + 1;
    while (href !== undefined && end < runs.length && runs[end]?.href === href) end += 1;
    const styled = runs
      .slice(at, end)
      .map((run) => wrapped('b', run.bold, wrapped('i', run.italic, wrapped('u', run.underline, wrapped('s', run.strike, text(run.text))))))
      .join('');
    html += href === undefined ? styled : wrapped('a', true, styled, ` href="${hrefAttribute(href)}"`);
    at = end;
  }
  return html;
}

/** An open list while writing: its tag, the level of its items, the number its next item takes. */
interface OpenList {
  tag: 'ul' | 'ol';
  level: number;
  next: number;
}

/**
 * Copied lines as HTML. Paragraphs and section titles (`<h2>`) stand on
 * their own, with a `<p><br></p>` for each blank line between words. List
 * items go into `<ul>` / `<ol>`: deeper items into a list inside the item
 * before them, a numbered list starting past 1 with `start`, an item off
 * the count with `value`. Empty when nothing shows.
 */
export function copiedLinesHtml(lines: readonly CopiedLine[]): string {
  const words = (line: CopiedLine): string => line.runs.map((run) => run.text).join('');
  const lastWithWords = lines.map((line) => words(line).trim() !== '').lastIndexOf(true);
  const open: OpenList[] = [];
  let html = '';
  const closeTo = (depth: number): void => {
    for (let list = open.pop(); list !== undefined; list = open.length > depth ? open.pop() : undefined) html += `</li></${list.tag}>`;
  };
  lines.forEach((line, index) => {
    if (line.list === undefined) {
      if (open.length > 0) closeTo(0);
      const tag = line.heading === true ? 'h2' : 'p';
      if (words(line).trim() !== '') html += `<${tag}>${copiedRunsHtml(line.runs)}</${tag}>`;
      else if (html !== '' && index < lastWithWords) html += '<p><br></p>';
      return;
    }
    const tag = line.list === 'bullet' ? 'ul' : 'ol';
    const depth = open.filter((list) => list.level < line.level).length + 1;
    const keep = open[depth - 1]?.tag === tag ? depth : depth - 1;
    if (open.length > keep) closeTo(keep);
    let list = open[depth - 1];
    if (list !== undefined && open.length === depth) {
      html += '</li>';
      list.level = line.level;
    } else {
      const first = line.n ?? 1;
      html += tag === 'ol' && first !== 1 ? `<ol start="${first}">` : `<${tag}>`;
      list = { tag, level: line.level, next: first };
      open.push(list);
    }
    html += line.n !== undefined && line.n !== list.next ? `<li value="${line.n}">` : '<li>';
    html += copiedRunsHtml(line.runs);
    list.next = (line.n ?? list.next) + 1;
  });
  closeTo(0);
  return html;
}
