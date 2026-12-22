/**
 * Components drawn straight into their parent component.
 *
 * An `<x-import>` placed directly inside another one is drawn as the
 * component itself, with no box around it: the parent sees the real
 * component among its children, and the component's own root element takes
 * the import's size. The editor still has to find that element, so after each
 * draw the board marks it:
 *
 * - `data-dc-mount="7 9"`: the imports this element is the root of, outermost
 *   first (one element can stand for a chain: a component that only draws
 *   its child, around a button).
 * - `data-dc-tpl="9"`: the innermost of them, unless the element is template
 *   markup with an id of its own.
 * - `data-dc-via="5"`: imports the element is only reached through (it is
 *   not their first element, or it is template markup they draw).
 *
 * The marks live only in the drawn page; nothing writes them into a file.
 */

/** Attribute naming the template node a DOM element came from (also exported by the renderer). */
const TID = 'data-dc-tpl';
/** The imports an element is the root of, outermost first. */
export const MOUNT_ATTRIBUTE = 'data-dc-mount';
/** The imports an element is only reached through, outermost first. */
export const VIA_ATTRIBUTE = 'data-dc-via';

/** What an import drawn without a box asks of the element it draws: its id, and the size it gives. */
export interface MountTag {
  tid: number;
  /** The import's size and `position: relative`, as React style keys; `null` when it sets none. */
  box: Record<string, string | number> | null;
  /** Whether the marks are written (not inside a board drawn by another one). */
  stamp: boolean;
  /** Named parts (`dc-slot`) handed to the component: told, after a draw, whether it drew each. */
  slots?: { checks: readonly { message: string; tids: readonly number[] }[]; seen(message: string, seen: boolean): void };
}

/** Where a tag rides on a component's props: a symbol, so it is copied with them and never reaches the page. */
export const MOUNT_TAG: unique symbol = Symbol('dc-mount');

let tagged = false;
/** A component was drawn without a box in this page: from now on its marks are kept up. */
export function noteMountTagged(): void {
  tagged = true;
}
/** Whether any component has been drawn without a box in this page. */
export const mountsTagged = (): boolean => tagged;

const listOf = (value: string | null): number[] =>
  value === null ? [] : value.split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0);

/** The template ids an element stands for, outermost first: its mounts, or its own id. */
export function idsOf(element: Element): number[] {
  const mounts = listOf(element.getAttribute(MOUNT_ATTRIBUTE));
  if (mounts.length) return mounts;
  return listOf(element.getAttribute(TID));
}

/** The ids of the imports an element is only reached through, outermost first. */
export const viaOf = (element: Element): number[] => listOf(element.getAttribute(VIA_ATTRIBUTE));

/** Whether an element is the root of a component drawn without a box. */
export const isMount = (element: Element): boolean => element.hasAttribute(MOUNT_ATTRIBUTE);

/** A selector for the elements that stand for a template node (its own, or a component root mounted for it). */
export const standsFor = (tid: number): string => `[${TID}="${tid}"], [${TID}][${MOUNT_ATTRIBUTE}~="${tid}"]`;

/**
 * The elements drawn for a template node, in document order. An import whose
 * component draws template markup as its root has no element of its own: the
 * elements reached through it stand in.
 */
export function elementsFor<T extends Element = HTMLElement>(root: ParentNode, tid: number): T[] {
  const own = Array.from(root.querySelectorAll<T>(standsFor(tid)));
  return own.length ? own : Array.from(root.querySelectorAll<T>(`[${TID}][${VIA_ATTRIBUTE}~="${tid}"]`));
}

/** Removes the editor's marks from an element (and, with `deep`, everything in it). */
export function stripMarks(element: Element, deep = false): void {
  const strip = (node: Element): void => {
    node.removeAttribute(TID);
    node.removeAttribute(MOUNT_ATTRIBUTE);
    node.removeAttribute(VIA_ATTRIBUTE);
  };
  strip(element);
  if (deep) for (const node of element.querySelectorAll(`[${TID}], [${MOUNT_ATTRIBUTE}], [${VIA_ATTRIBUTE}]`)) strip(node);
}

/**
 * The box an import may hand to its component's own element: only a size and
 * `position: relative`. Anything that places it (sides, `inset`, `z-index`, a
 * transform, another position) or is `!important` keeps the box around the
 * component. `{display: 'contents'}` is no box at all. `undefined` when it
 * can't be handed over.
 */
export function mountBox(box: Record<string, string | number>): Record<string, string | number> | null | undefined {
  const entries = Object.entries(box);
  if (entries.length === 1 && box.display === 'contents') return null;
  for (const [key, value] of entries) {
    if (typeof value === 'string' && /!\s*important/i.test(value)) return undefined;
    if (key === 'width' || key === 'height') continue;
    if (key === 'position' && String(value).trim() === 'relative') continue;
    return undefined;
  }
  return entries.length ? box : null;
}
