/**
 * Safe preservation of slide markup that the editor cannot display on canvas.
 *
 * Benign unrecognized elements (such as `<canvas>`, `<audio>`, `<object>`, or
 * third-party tags) are stored inertly inside `data-not-shown` so saving an
 * edited slide never destroys the author's original content. Executable tags
 * (`<script>`, `<style>`, `<link>`) are never preserved as active content.
 */

import type { HtmlElement, HtmlNode } from '@openartifactsai/dc/html';
import { boxPaints, type Slide, type SlideNode } from './model.ts';

const ACTIVE_TAGS = new Set(['script', 'style', 'link']);
const PLACEHOLDER_TAGS = new Set([
  'iframe', 'canvas', 'object', 'embed', 'audio', 'video', 'img', 'svg',
  'noscript', 'template', 'x-embed', 'x-shape', 'x-icon', 'x-connector',
]);
const WORDLESS_TAGS = new Set([
  'script', 'style', 'template', 'noscript', 'noembed', 'noframes', 'title',
  'iframe', 'canvas', 'object', 'audio', 'video', 'dialog', 'x-embed',
]);
const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

export const NOT_SHOWN_DIAGNOSTIC =
  "data-not-shown holds markup that Slides can't show. Write it in this format, then delete the attribute and its empty <script>";

function hasActiveMarkup(node: HtmlNode): boolean {
  if (node.type !== 'element') return false;
  if (ACTIVE_TAGS.has(node.tag.toLowerCase())) return true;
  for (const attr of node.attrs) {
    if (attr.name.toLowerCase().startsWith('on')) return true;
  }
  return node.children.some(hasActiveMarkup);
}

function hasVisibleText(node: HtmlNode): boolean {
  if (node.type === 'text') return node.value.trim() !== '';
  if (node.type !== 'element') return false;
  if (WORDLESS_TAGS.has(node.tag.toLowerCase())) return false;
  return node.children.some(hasVisibleText);
}

/** Filters a raw `data-not-shown` payload, rejecting active tags or inline event handlers. */
export function safeKeptMarkup(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 * 1024) return undefined;
  if (/<\/?(?:script|style|link)\b/i.test(trimmed)) return undefined;
  if (/\son[a-z]+\s*=/i.test(trimmed)) return undefined;
  return trimmed;
}

/** True when an element may be preserved inertly inside `data-not-shown`. */
export function isSafeToKeep(node: HtmlNode, allowWithText = false): boolean {
  if (hasActiveMarkup(node)) return false;
  if (allowWithText) return true;
  return node.type === 'element' && PLACEHOLDER_TAGS.has(node.tag.toLowerCase()) && !hasVisibleText(node);
}

function escapeRaw(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

/** Serializes an HTML node into a compact inert markup snippet. */
export function serializeKeptNode(node: HtmlNode): string {
  if (node.type === 'text') return escapeRaw(node.value);
  if (node.type !== 'element') return '';
  const tag = node.tag.toLowerCase();
  const attrs = node.attrs
    .map((a) => (a.value === null ? ` ${a.name}` : ` ${a.name}="${escapeRaw(a.value)}"`))
    .join('');
  if (VOID_HTML_TAGS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${node.children.map(serializeKeptNode).join('')}</${tag}>`;
}

/** Encodes a `data-not-shown` attribute value so HTML parsers never execute or misread it. */
export function formatNotShownAttr(value: string | undefined): string {
  if (!value) return '';
  const encoded = value.replace(/[&<>"'\x00-\x1f\ufffc-\uffff]/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return ` data-not-shown="${encoded}"`;
}

/** Extracts raw attribute strings from an element for hidden/placeholder sizing. */
export function placeholderDimensions(el: HtmlElement): { width?: number; height?: number; alt?: string } | undefined {
  const tag = el.tag.toLowerCase();
  const map = new Map(el.attrs.map((a) => [a.name.toLowerCase(), a.value ?? '']));
  if (map.has('hidden') || map.get('type') === 'hidden') return undefined;
  if (
    ['script', 'style', 'template', 'noscript', 'noembed', 'noframes', 'title', 'link', 'meta', 'base', 'datalist', 'map', 'area', 'param', 'source', 'track'].includes(tag)
  ) {
    return undefined;
  }
  if (tag === 'audio' && !map.has('controls')) return undefined;
  const parsePx = (raw: string | undefined): number | undefined => {
    const m = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/i.exec(raw ?? '');
    return m ? Math.round(Number(m[1])) : undefined;
  };
  const width = parsePx(map.get('width'));
  const height = parsePx(map.get('height'));
  const alt = map.get('alt') || map.get('aria-label') || map.get('title') || undefined;
  return {
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(alt !== undefined ? { alt } : {}),
  };
}

/** Lists every inert `data-not-shown` payload carried by a slide and its nodes. */
export function slideNotShownParts(slide: Slide): string[] {
  const parts: string[] = slide.notShown ? [slide.notShown] : [];
  const visit = (node: SlideNode): void => {
    if (node.notShown) parts.push(node.notShown);
    if (node.kind === 'image' && node.unloaded) parts.push(`<img src="${escapeRaw(node.unloaded)}">`);
    if (node.kind === 'box') {
      for (const child of node.children) visit(child);
    }
  };
  for (const child of slide.children) visit(child);
  return parts;
}

/** True when a node exists solely as an undisplayed placeholder with no visible paint or media. */
export function hasNoVisibleContent(node: SlideNode): boolean {
  if (node.kind === 'image') {
    return node.notShown !== undefined && !node.src && !node.video;
  }
  if (node.kind === 'box') {
    return node.children.length > 0 && !boxPaints(node.style) && node.children.every(hasNoVisibleContent);
  }
  return false;
}
