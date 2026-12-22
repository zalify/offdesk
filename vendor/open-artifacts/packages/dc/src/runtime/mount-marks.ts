/**
 * Marks the elements of components drawn without a box (see `../mounts.ts`).
 *
 * Which element a component draws first is only known to React, so after
 * each draw the marker walks React's tree from the board's root: a
 * component whose props carry a mount tag stands for the first element it
 * draws. Everything that reads React's own fields is in this file; when they
 * are not where it looks, {@link MountMarker.available} is false and the
 * board keeps every component in its box.
 */

import { MOUNT_ATTRIBUTE, MOUNT_TAG, VIA_ATTRIBUTE, mountsTagged, type MountTag } from '../mounts.ts';
import { kebabCase } from '../style.ts';
import { FORM_STYLE, styleOf } from '../form-style.ts';

const TID = 'data-dc-tpl';

/** The fields of React's tree the marker reads. */
interface Fiber {
  tag: number;
  type: unknown;
  stateNode: unknown;
  memoizedProps: Record<PropertyKey, unknown> | null;
  child: Fiber | null;
  sibling: Fiber | null;
}

/** React's number for a portal (a part drawn elsewhere in the page). */
const PORTAL = 4;
/** Elements a component may draw first that are not what it shows. */
const NOT_SHOWN = new Set(['style', 'script', 'link', 'template', 'meta', 'title']);

/** React's tree under a root made with `createRoot`, or `null` when this React keeps it elsewhere. */
function treeOf(root: unknown): Fiber | null {
  const current = (root as { _internalRoot?: { current?: unknown } } | null)?._internalRoot?.current;
  return current && typeof current === 'object' && 'child' in current && 'sibling' in current ? (current as Fiber) : null;
}

const tagOf = (fiber: Fiber): MountTag | undefined => {
  const props = fiber.memoizedProps;
  return props && typeof props === 'object' ? (props[MOUNT_TAG] as MountTag | undefined) : undefined;
};
const isElement = (fiber: Fiber): boolean => typeof fiber.type === 'string';
const elementOf = (fiber: Fiber): HTMLElement | null => (fiber.stateNode instanceof Element ? (fiber.stateNode as HTMLElement) : null);

/** The first element a component draws that shows (a hidden one only when all are hidden); never in a portal. */
function firstShown(component: Fiber): Fiber | null {
  let hidden: Fiber | null = null;
  const visit = (first: Fiber | null): Fiber | null => {
    for (let fiber = first; fiber; fiber = fiber.sibling) {
      if (fiber.tag === PORTAL) continue;
      if (isElement(fiber)) {
        const element = elementOf(fiber);
        if (!element || NOT_SHOWN.has(String(fiber.type))) continue;
        if (!element.hidden) return fiber;
        hidden ??= fiber;
        continue;
      }
      const inner = visit(fiber.child);
      if (inner) return inner;
    }
    return null;
  };
  return visit(component.child) ?? hidden;
}

/** The elements a component draws at its top level (not in a portal). */
function topElements(component: Fiber): HTMLElement[] {
  const out: HTMLElement[] = [];
  const visit = (first: Fiber | null): void => {
    for (let fiber = first; fiber; fiber = fiber.sibling) {
      if (fiber.tag === PORTAL) continue;
      const element = isElement(fiber) ? elementOf(fiber) : null;
      if (element) out.push(element);
      else if (!isElement(fiber)) visit(fiber.child);
    }
  };
  visit(component.child);
  return out;
}

const cssValue = (value: string | number): string => (typeof value === 'number' ? `${value}px` : String(value).trim());

/** Where an element's marks come from: the components it is reached in, outermost first. */
interface Found {
  fiber: Fiber;
  mounts: Fiber[];
}

export interface MountMarkerOptions {
  /** Elements whose style the board is previewing: their size is left alone until the preview ends. */
  skip?(element: HTMLElement): boolean;
}

export class MountMarker {
  /** Elements marked last time, to clear the ones no longer reached. */
  private marked = new Set<HTMLElement>();
  /** The size written on each element, by CSS property. */
  private written = new WeakMap<HTMLElement, Record<string, string>>();
  /** The size each marked element was given, by React style key: what the inspector reports for it. */
  private boxes = new WeakMap<HTMLElement, Record<string, string | number> | null>();
  private queued = false;
  private readonly observer: MutationObserver | null = null;

  constructor(private readonly root: unknown, private readonly options: MountMarkerOptions = {}) {
    if (!this.available || typeof MutationObserver === 'undefined') return;
    this.observer = new MutationObserver((records) => {
      // Typing in a text box and the error list change the page without changing what components draw.
      if (records.every((record) => (record.target as Element).closest?.('[data-dc-errors], [contenteditable="true"], [contenteditable=""]'))) return;
      this.mark();
    });
    this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  }

  /** Whether this React's tree can be read: without it, components keep their boxes. */
  get available(): boolean {
    return treeOf(this.root) !== null;
  }

  /** After a draw: marks now, and once more when the draws of this turn are done. */
  afterDraw(): void {
    this.mark();
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.mark();
    });
  }

  /** The size an element was given as a component's root, or `undefined` when it is not one. */
  boxOf(element: Element): Record<string, string | number> | null | undefined {
    return this.boxes.get(element as HTMLElement);
  }

  dispose(): void {
    this.observer?.disconnect();
  }

  /** Walks the tree and writes the marks. */
  mark(): void {
    if (!mountsTagged()) return;
    const tree = treeOf(this.root);
    if (!tree) return;
    try {
      this.write(this.find(tree));
    } catch (error) {
      console.error('Could not mark the components drawn without a box:', error);
    }
  }

  /** Every element reached in a tagged component, with the components it is reached in. */
  private find(tree: Fiber): { found: Map<HTMLElement, Found>; slotted: Fiber[] } {
    const found = new Map<HTMLElement, Found>();
    const slotted: Fiber[] = [];
    const stack: { first: Fiber | null; mounts: Fiber[] }[] = [{ first: tree.child, mounts: [] }];
    while (stack.length) {
      const { first, mounts } = stack.pop()!;
      for (let fiber = first; fiber; fiber = fiber.sibling) {
        if (isElement(fiber)) {
          const element = elementOf(fiber);
          if (element && mounts.length) found.set(element, { fiber, mounts });
          stack.push({ first: fiber.child, mounts: [] });
          continue;
        }
        // Marks never cross into a part drawn elsewhere.
        if (fiber.tag === PORTAL) {
          stack.push({ first: fiber.child, mounts: [] });
          continue;
        }
        const tag = tagOf(fiber);
        // A component that hands its props on (a memo, a spread) passes the same tag: it counts once.
        if (tag && !mounts.some((mount) => tagOf(mount) === tag)) {
          if (tag.slots) slotted.push(fiber);
          stack.push({ first: fiber.child, mounts: [...mounts, fiber] });
        } else stack.push({ first: fiber.child, mounts });
      }
    }
    return { found, slotted };
  }

  private write({ found, slotted }: { found: Map<HTMLElement, Found>; slotted: Fiber[] }): void {
    const now = new Set<HTMLElement>();
    for (const [element, { fiber, mounts }] of found) {
      // Template markup a component draws as its root keeps its own id: the components are only reached through it.
      const ownTemplate = fiber.memoizedProps?.[TID] != null;
      let reached = mounts.length;
      while (!ownTemplate && reached > 0 && firstShown(mounts[reached - 1]!) === fiber) reached--;
      const tags = mounts.map((mount) => tagOf(mount)!);
      const stamp = tags.at(-1)!.stamp;
      const via = tags.slice(0, reached).map((tag) => tag.tid);
      const mounted = tags.slice(reached);
      if (stamp) setList(element, VIA_ATTRIBUTE, via);
      if (!mounted.length) {
        this.clear(element);
        if (via.length) now.add(element);
        continue;
      }
      now.add(element);
      if (stamp) {
        setList(element, MOUNT_ATTRIBUTE, mounted.map((tag) => tag.tid));
        element.setAttribute(TID, String(mounted.at(-1)!.tid));
      }
      const box = Object.assign({}, ...mounted.map((tag) => tag.box ?? {})) as Record<string, string | number>;
      this.boxes.set(element, Object.keys(box).length ? box : null);
      if (!this.options.skip?.(element)) this.size(element, fiber, box);
    }
    for (const element of this.marked) {
      if (now.has(element)) continue;
      this.clear(element);
      element.removeAttribute(VIA_ATTRIBUTE);
    }
    this.marked = now;
    for (const component of slotted) {
      const { slots } = tagOf(component)!;
      const tops = topElements(component);
      if (!slots || !tops.length) continue;
      for (const check of slots.checks) {
        const drawn = check.tids.some((tid) => tops.some((top) => top.matches(`[${TID}="${tid}"]`) || top.querySelector(`[${TID}="${tid}"]`)));
        slots.seen(check.message, drawn);
      }
    }
  }

  /** Takes the marks and the size off an element that is no longer a component's root. */
  private clear(element: HTMLElement): void {
    this.boxes.delete(element);
    if (!element.hasAttribute(MOUNT_ATTRIBUTE)) return;
    element.removeAttribute(MOUNT_ATTRIBUTE);
    element.removeAttribute(TID);
    this.size(element, null, {});
  }

  /**
   * Gives a component's root the import's size. `position` goes on only where the element is not placed already;
   * a property the import no longer sets gets back the value the component gave it.
   */
  private size(element: HTMLElement, fiber: Fiber | null, box: Record<string, string | number>): void {
    const before = this.written.get(element) ?? {};
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(box)) {
      const name = kebabCase(key);
      if (name === 'position' && !('position' in before) && getComputedStyle(element).position !== 'static') continue;
      next[name] = cssValue(value);
    }
    const props = fiber?.memoizedProps;
    const own = (props?.style ?? props?.[FORM_STYLE] ?? null) as Record<string, string | number> | null;
    const style = styleOf(element);
    for (const name of Object.keys(before)) {
      if (name in next) continue;
      const camel = name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      const value = own?.[camel];
      if (value === undefined || value === null || value === '') style.removeProperty(name);
      else style.setProperty(name, cssValue(value));
    }
    for (const [name, value] of Object.entries(next)) if (style.getPropertyValue(name) !== value) style.setProperty(name, value);
    if (Object.keys(next).length) this.written.set(element, next);
    else this.written.delete(element);
  }
}

function setList(element: HTMLElement, name: string, ids: readonly number[]): void {
  const text = ids.join(' ');
  if (!text) element.removeAttribute(name);
  else if (element.getAttribute(name) !== text) element.setAttribute(name, text);
}
