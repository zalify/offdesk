import { clearLaidPoints, isPaintedThing, layPoints } from '../fx/painted.ts';
import { OUTLINE_ATTRIBUTES, outlineAttributes, outlineData, outlineKey, pullOutline, readOutline } from './outline.ts';

/** What is laid on each bent shape now: the film's own attributes and ours. */
const bent = new Map<Element, { was: Record<string, string | null>; now: Record<string, string> }>();

const attributesOf = (el: Element): readonly string[] | null => OUTLINE_ATTRIBUTES[el.tagName.toLowerCase()] ?? null;

/** An outline attribute as the film wrote it, whatever is laid on it now. */
export function ownAttribute(el: Element, name: string): string | null {
  const laid = bent.get(el);
  return laid && name in laid.was && el.getAttribute(name) === laid.now[name] ? laid.was[name]! : el.getAttribute(name);
}

/** The shape's outline attributes as the film wrote them, space-joined; null for a tag with no outline to pull. */
export function ownOutlineText(el: Element): string | null {
  const names = attributesOf(el);
  return names ? names.map((name) => ownAttribute(el, name) ?? '').join(' ') : null;
}

/**
 * What a pull on this shape is held to: a hash of its outline as written; null where none can be pulled (not inside
 * an svg, or the outline comes from a style or an animation).
 */
export function outlineKeyOf(el: Element): string | null {
  // A painted thing's outlines are each known by their own data, so the pull holds to none of the thing as a whole.
  if (isPaintedThing(el)) return '0';
  if (!(el instanceof SVGElement) || !(el as SVGElement).ownerSVGElement || !attributesOf(el)) return null;
  if ((el as SVGElement).style.getPropertyValue('d') || el.querySelector('animate,set')) return null;
  const text = ownOutlineText(el);
  return readOutline(text, el.tagName.toLowerCase()) ? outlineKey(text ?? '') : null;
}

/** A painted thing's pulls ("key@pulls", "|" between) by the key of the outline they move. */
export function pullsByOutline(value: string): Map<string, string> {
  const by = new Map<string, string>();
  for (const part of value.split('|')) {
    const halves = part.split('@');
    if (halves.length === 2) by.set(halves[0]!, halves[1]!);
  }
  return by;
}

/** Lays the pulls on the shape's attributes; a line the film dashes to its own length keeps its dashes in step. */
export function bend(el: Element, pulls: string): boolean {
  if (isPaintedThing(el)) {
    const byOutline = pullsByOutline(pulls);
    layPoints(el, pulls, (text) => {
      const mine = byOutline.get(outlineKey(text));
      const outline = mine === undefined ? null : readOutline(text, 'path');
      return outline === null ? null : outlineData(pullOutline(outline, mine!));
    });
    return true;
  }
  const tag = el.tagName.toLowerCase();
  const outline = readOutline(ownOutlineText(el), tag);
  if (!outline) return false;
  const now = outlineAttributes(pullOutline(outline, pulls), tag);
  const shape = el as SVGGeometryElement;
  if (!el.hasAttribute('pathLength') && typeof shape.getTotalLength === 'function' && !/^(none|)$/.test(getComputedStyle(el).strokeDasharray || '')) now.pathLength = String(shape.getTotalLength());
  const was: Record<string, string | null> = {};
  for (const [name, value] of Object.entries(now)) {
    was[name] = el.getAttribute(name);
    el.setAttribute(name, value);
  }
  bent.set(el, { was, now });
  return true;
}

/** Puts back the film's own outlines, unless the film wrote anew over ours meanwhile. */
export function unbend(): void {
  clearLaidPoints();
  for (const [el, laid] of bent)
    for (const [name, value] of Object.entries(laid.was)) {
      if (el.getAttribute(name) !== laid.now[name]) continue;
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
  bent.clear();
}
