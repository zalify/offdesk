/**
 * Named parts of an imported component. A child of `<x-import>` written with
 * `dc-slot="icon"` is handed to the component as its `icon` prop instead of
 * being part of `children`; a bare `<sc-if>` / `<sc-for>` around such a child
 * fills the same prop.
 */

import { attributeValue, type HtmlElement, type HtmlNode } from './html.ts';

export const SLOT_ATTRIBUTE = 'dc-slot';

/** Prop names a slot can't take: React's own, the import's, and event handlers. */
const RESERVED = new Set(['children', 'key', 'ref', 'style', 'class', 'className', 'component', 'dangerouslySetInnerHTML']);
const PROTOTYPE_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));

const isStructure = (element: HtmlElement): boolean => element.tag === 'sc-if' || element.tag === 'sc-for';

/** The prop a slot name fills, in camelCase; `''` when the name can't be a prop. */
export function slotProp(name: string): string {
  const prop = name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
  if (!/^[A-Za-z]\w*$/.test(prop) || RESERVED.has(prop) || /^on[A-Z]/.test(prop) || PROTOTYPE_NAMES.has(prop)) return '';
  return prop;
}

/** The prop a child of an import fills, or `''` for plain content. */
export function slotOf(node: HtmlNode | null | undefined): string {
  if (!node || node.type !== 'element') return '';
  const name = attributeValue(node, SLOT_ATTRIBUTE);
  if (name) return slotProp(name);
  if (!isStructure(node)) return '';
  for (const child of node.children) {
    const inner = slotOf(child);
    if (inner) return inner;
  }
  return '';
}

/** True when something inside the import (at any depth) names a slot. */
export function hasSlots(element: HtmlElement): boolean {
  return element.children.some((child) => child.type === 'element' && (attributeValue(child, SLOT_ATTRIBUTE) !== undefined || hasSlots(child)));
}

const isBlank = (node: HtmlNode): boolean => node.type === 'comment' || (node.type === 'text' && !/\S/.test(node.value));

const elementNear = (nodes: readonly HtmlNode[], from: number, step: 1 | -1): HtmlElement | null => {
  for (let i = from + step; i >= 0 && i < nodes.length; i += step) {
    const node = nodes[i]!;
    if (node.type === 'element') return node;
  }
  return null;
};

/**
 * Splits an import's children into its plain content (under `''`) and its named
 * parts. Spacing between two children of the same part stays with that part;
 * the content's own spacing at either end goes once there are named parts.
 */
export function splitSlots(element: HtmlElement): Map<string, HtmlNode[]> {
  const parts = new Map<string, HtmlNode[]>([['', []]]);
  if (!hasSlots(element)) {
    parts.set('', [...element.children]);
    return parts;
  }
  const nodes = element.children;
  nodes.forEach((node, index) => {
    let name = '';
    if (node.type === 'element') name = slotOf(node);
    else if (isBlank(node)) {
      const before = slotOf(elementNear(nodes, index, -1));
      if (before && before === slotOf(elementNear(nodes, index, 1))) name = before;
    }
    const list = parts.get(name) ?? [];
    list.push(node);
    parts.set(name, list);
  });
  const content = parts.get('')!;
  if (parts.size > 1) {
    while (content.length && isBlank(content[0]!)) content.shift();
    while (content.length && isBlank(content[content.length - 1]!)) content.pop();
  }
  return parts;
}

/** The elements of a part that carry its `dc-slot` (looking through `sc-if` / `sc-for`). */
export function slotElements(nodes: readonly HtmlNode[]): HtmlElement[] {
  const found: HtmlElement[] = [];
  const visit = (node: HtmlNode): void => {
    if (node.type !== 'element') return;
    if (attributeValue(node, SLOT_ATTRIBUTE)) found.push(node);
    else if (isStructure(node)) node.children.forEach(visit);
  };
  nodes.forEach(visit);
  return found;
}

/** The kebab-case name the author wrote, for messages. */
export const slotLabel = (prop: string): string => prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
