/**
 * Picture slots: a `<div data-picture-slot>` (or `<span>`) an artboard leaves for a photo or a logo, with a short
 * label inside. A single picture pasted while the slot is selected, or dropped on it, takes its place: the slot
 * becomes an `<img>` that keeps the slot's place and size, and fills it (`object-fit: cover`, or `contain` when the
 * slot says `data-picture-slot="contain"`).
 */

import { attributeValue, elementChildren, escapeAttribute, parseStyle, serializeStyle, type HtmlElement, type HtmlNode, type StyleDeclaration } from '@openartifactsai/dc';
import { isElementLocked } from './locks.ts';

export const PICTURE_SLOT_ATTRIBUTE = 'data-picture-slot';

/** What a slot may hold besides its label: plain wrappers and formatting, or a drawn icon. */
const SLOT_CONTENT_TAGS = new Set(['div', 'span', 'small', 'b', 'i', 'em', 'strong', 'br']);
const IMPORT_TAGS = new Set(['dc-import', 'x-import']);
const LABEL_LIMIT = 120;

/** How the slot lays out and paints its label: none of it applies to a picture. */
const LABEL_PROPERTIES = new Set([
  'display',
  'flex-direction',
  'flex-wrap',
  'flex-flow',
  'align-items',
  'align-content',
  'justify-items',
  'justify-content',
  'place-items',
  'place-content',
  'gap',
  'row-gap',
  'column-gap',
  'color',
  'line-height',
  'letter-spacing',
  'white-space',
  'object-fit',
]);
const LABEL_FAMILIES = ['padding', 'background', 'font', 'text-', 'grid-template', 'grid-auto'];
const labelOnly = (property: string): boolean => LABEL_PROPERTIES.has(property) || LABEL_FAMILIES.some((family) => property.startsWith(family));
/** The lines of a drop-zone look (its corners stay rounded). */
const dropZoneLine = (property: string): boolean => (property.startsWith('border') && !property.endsWith('radius')) || property.startsWith('outline');
const PADDING_SIDES = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'];

function hasSlotMark(element: HtmlElement): boolean {
  return element.attrs.some((attr) => attr.name.toLowerCase() === PICTURE_SLOT_ATTRIBUTE);
}

function textOf(node: HtmlNode): string {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return '';
  return node.children.map(textOf).join('');
}

const isPositioned = (element: HtmlElement): boolean => /(^|;)\s*position\s*:\s*(absolute|fixed)/i.test(attributeValue(element, 'style') ?? '');

function descendants(element: HtmlElement): HtmlElement[] {
  const out: HtmlElement[] = [];
  const walk = (node: HtmlElement): void => {
    for (const child of elementChildren(node)) {
      out.push(child);
      walk(child);
    }
  };
  walk(element);
  return out;
}

function insideSvg(element: HtmlElement, slot: HtmlElement): boolean {
  for (let up: HtmlElement | null = element; up && up !== slot; up = up.parent) if (up.tag === 'svg') return true;
  return false;
}

/**
 * Whether a slot can take a picture: a `<div>` or `<span>` marked as a slot that still holds only its short label
 * (wrappers, formatting, a drawn icon), with nothing locked or imported inside, not repeated by a loop and not in a
 * locked element.
 */
export function isFillableSlot(element: HtmlElement): boolean {
  if (!hasSlotMark(element) || !/^(div|span)$/.test(element.tag)) return false;
  const label = textOf(element).trim();
  if (label.length > LABEL_LIMIT) return false;
  for (const inner of descendants(element)) {
    if (IMPORT_TAGS.has(inner.tag) || attributeValue(inner, 'data-locked') !== undefined) return false;
    if (!SLOT_CONTENT_TAGS.has(inner.tag) && !insideSvg(inner, element)) return false;
    if (isPositioned(inner) && !['', label].includes(textOf(inner).trim())) return false;
  }
  for (let up: HtmlElement | null = element; up; up = up.parent) {
    if (up.tag === 'sc-for' || isElementLocked(up)) return false;
  }
  return true;
}

/** The slot an element is or sits in, when it can take a picture. */
export function fillableSlotOf(element: HtmlElement | null | undefined): HtmlElement | null {
  for (let up: HtmlElement | null = element ?? null; up; up = up.parent) {
    if (hasSlotMark(up)) return isFillableSlot(up) ? up : null;
  }
  return null;
}

/**
 * The slot that content put inside `holder` (or next to it, inside its parent) lands in: it is no longer a slot
 * once it holds something other than its label. `null` when there is none, or the content was there already.
 */
export function slotTakenBy(holder: HtmlElement | null, moved: readonly HtmlElement[] = []): HtmlElement | null {
  for (let up = holder; up; up = up.parent) {
    if (!hasSlotMark(up)) continue;
    const from = (element: HtmlElement): boolean => {
      for (let inner: HtmlElement | null = element; inner; inner = inner.parent) if (inner === up) return true;
      return false;
    };
    return moved.length > 0 && moved.every(from) ? null : up;
  }
  return null;
}

/** The slot as drawn: its size, and whether it is as wide as its content (in a row, or inline) rather than stretched. */
export interface SlotBox {
  w: number;
  h: number;
  hugs: boolean;
}

/** What the slot's computed style says, beyond its own `style`. */
export interface SlotLook {
  /** Its computed `display`. */
  display: string;
  /** Positioned (`absolute` or `fixed`). */
  positioned: boolean;
  /** Positioned and pinned to every edge of its container. */
  covers: boolean;
  /** A dashed or dotted border or outline (a drop-zone look). */
  dashed: boolean;
  /** Padding, a background or a border that come from a class rule, not its own `style`. */
  classPadding: boolean;
  classBackground: boolean;
  classBorder: boolean;
}

/** The picture a slot takes. */
export interface SlotPicture {
  src: string;
  alt?: string;
}

/** The `<img>` a slot becomes when a picture goes in, keeping its other attributes and its place and size. */
export function slotPictureHtml(slot: HtmlElement, picture: SlotPicture, box: SlotBox | null, look: SlotLook): string {
  const own = parseStyle(attributeValue(slot, 'style') ?? '');
  const written = (property: string): boolean =>
    own.some((declaration) => declaration.property === property || (property.startsWith('padding-') && declaration.property === 'padding'));
  const value = (property: string): string => own.findLast((declaration) => declaration.property === property)?.value ?? '';
  const style: StyleDeclaration[] = own.filter(({ property }) => !labelOnly(property) && !(look.dashed && dropZoneLine(property)));
  const put = (property: string, next: string): void => {
    const at = style.findIndex((declaration) => declaration.property === property);
    style.splice(at < 0 ? style.length : at, 1, { property, value: next, important: false });
  };

  put('display', look.display.startsWith('inline') ? 'inline-block' : 'block');
  if (!written('width')) put('width', box && !look.covers && (look.positioned || box.hugs) ? `${box.w}px` : '100%');
  // A slot that kept its label off its edges with padding, or drew a dashed rule, is bigger than its width says.
  for (const [property, measured] of box ? ([['width', box.w], ['height', box.h]] as const) : []) {
    const current = value(property);
    if (!current.endsWith('px') || measured <= parseFloat(current)) continue;
    if (!look.dashed && !PADDING_SIDES.some(written)) continue;
    put(property, `${measured}px`);
    put('box-sizing', 'border-box');
  }
  if (!written('min-width')) put('min-width', '0');
  if (!written('height') && !written('aspect-ratio')) {
    if (look.covers) put('height', '100%');
    else if (box && box.w > 0 && box.h > 0) put('aspect-ratio', `${box.w} / ${box.h}`);
    if (!written('min-height')) put('min-height', '0');
  }
  put('object-fit', attributeValue(slot, PICTURE_SLOT_ATTRIBUTE) === 'contain' ? 'contain' : 'cover');
  if (look.classPadding) put('padding', '0');
  if (look.classBackground) put('background', 'none');
  if (look.dashed && look.classBorder) put('border', 'none');

  const dropped = new Set([PICTURE_SLOT_ATTRIBUTE, 'role', 'aria-label', 'aria-labelledby', 'aria-hidden', 'src', 'alt']);
  let attrs = '';
  let styled = false;
  for (const attr of slot.attrs) {
    const name = attr.name.toLowerCase();
    if (dropped.has(name)) continue;
    if (name === 'style') {
      attrs += ` style="${escapeAttribute(serializeStyle(style))}"`;
      styled = true;
      continue;
    }
    attrs += attr.value === null ? ` ${attr.name}` : ` ${attr.name}="${escapeAttribute(attr.value)}"`;
  }
  if (!styled) attrs += ` style="${escapeAttribute(serializeStyle(style))}"`;
  attrs += ` src="${escapeAttribute(picture.src)}"`;
  if (picture.alt !== undefined) attrs += ` alt="${escapeAttribute(picture.alt)}"`;
  return `<img${attrs}>`;
}
