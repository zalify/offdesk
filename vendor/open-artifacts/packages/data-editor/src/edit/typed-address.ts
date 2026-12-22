import { linkAttributesFor, applyLinkAttributes, MAX_LINK_LENGTH, normalizeHttpUrl } from './runs.ts';

const separators = /[\u3002\uff64\u3001\uff0c\uff0e\uff01\uff1f\uff1a\uff1b\u300c\u300d\u300e\u300f\u3010\u3011\u300a\u300b\u3008\u3009\u3014\u3015\uff3b\uff3d]/u;
const endings = /[.,;:!?"'\u201d\u201c\u2019\u00bb\u203a\u2026\u060c\u061b\u061f]/u;
const closing: Readonly<Record<string, string>> = { ')': '(', ']': '[', '\uff09': '\uff08' };

/** A final web address, leaving quotes, punctuation and unmatched brackets outside. */
export function lastAddress(input: string): { at: number; value: string } | null {
  const word = input.split(/\s/u).at(-1);
  if (!word) return null;
  const offset = word.search(/https?:\/\//i);
  if (offset < 0) return null;
  const left = word.charAt(offset - 1);
  if (left && !/[(\["'\u00ab]/u.test(left) && left.charCodeAt(0) < 0x250) return null;
  let value = word.slice(offset);
  if (value.length > MAX_LINK_LENGTH + 32) return null;
  while (value) {
    const char = value.at(-1)!;
    const open = closing[char];
    if (open && value.split(char).length <= value.split(open).length) break;
    if (!open && !endings.test(char) && !separators.test(char)) break;
    value = value.slice(0, -1);
  }
  if (separators.test(value) || !normalizeHttpUrl(value)) return null;
  if (/[\p{Number}\p{Letter}\uff08]/u.test(left) && /[^\x00-\x7f]/u.test(value)) return null;
  return { at: input.length - word.length + offset, value };
}

export function wrapAddress(words: Element, selection: Selection, trailing: number, undo: () => void): boolean {
  const source = selection.anchorNode;
  if (!selection.isCollapsed || !(source instanceof Text) || !words.contains(source) || source.parentElement?.closest('a, button, [role="tab"], label, summary')) return false;
  const stop = selection.anchorOffset - trailing;
  const url = lastAddress(source.data.slice(0, stop));
  if (!url || stop <= 0) return false;
  undo();
  const after = source.splitText(url.at + url.value.length);
  const text = source.splitText(url.at);
  const anchor = words.ownerDocument.createElement('a');
  applyLinkAttributes(anchor, linkAttributesFor(url.value));
  text.replaceWith(anchor);
  anchor.append(text);
  selection.collapse(after, stop + trailing - url.at - url.value.length);
  return true;
}

/** When a link displays its URL, keep it in sync with edits made inside the address. */
export function followAddress(words: Element, selection: Selection): () => void {
  const origin = selection.anchorNode;
  const link = (origin instanceof Element ? origin : origin?.parentElement)?.closest('a');
  if (!link || !words.contains(link) || !link.textContent || !selection.isCollapsed) return () => {};
  const before = link.textContent;
  if (link.getAttribute('href') !== before || lastAddress(before)?.at !== 0) return () => {};
  return () => {
    const now = link.textContent;
    if (!now || !link.contains(selection.anchorNode) || now === before || !selection.rangeCount) return;
    const tail = selection.getRangeAt(0).cloneRange();
    tail.setEnd(link, link.childNodes.length);
    if (!tail.toString()) return;
    const url = lastAddress(now);
    if (url?.at !== 0) return;
    if (new URL(before).hostname.includes('.') && !new URL(url.value).hostname.includes('.')) return;
    link.setAttribute('href', url.value);
  };
}
