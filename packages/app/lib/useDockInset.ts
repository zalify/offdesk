import { useEffect, type RefObject } from "react";

/** Marks a scroller that runs under the floating dock; CSS adds the end spacer. */
export const DOCK_PAD_ATTR = "data-dock-pad";

function scrollsVertically(el: HTMLElement): boolean {
  const { overflowY } = getComputedStyle(el);
  return overflowY === "auto" || overflowY === "scroll";
}

/** Set on the area when something pinned to its bottom would sit under the dock. */
export const DOCK_RESERVE_ATTR = "data-dock-reserve";

const CONTROL_SELECTOR =
  'button,input,textarea,select,a[href],[role="button"],[contenteditable="true"],canvas,img,svg,video';

function hasOwnText(el: HTMLElement): boolean {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return true;
  }
  return false;
}

/**
 * Lets a view scroll under a floating dock that overlays the bottom of `areaRef`.
 * Every vertical scroller whose bottom edge reaches the area's bottom gets
 * `data-dock-pad`, and global.css appends a spacer of `--dock-inset` to it, so its
 * last row can still scroll clear of the dock. Scrollers that end higher up
 * (nested lists, code blocks) are left alone.
 *
 * A view that pins something to the bottom outside any scroller (a composer, a
 * footer bar, a status line) could never move it clear of the dock, so the area
 * gets `data-dock-reserve` instead and global.css keeps the dock's height free.
 */
export function useDockInset(
  areaRef: RefObject<HTMLElement | null>,
  dockRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const area = areaRef.current;
    const dock = dockRef.current;
    if (!enabled || !area || !dock) return;

    let frame = 0;
    const marked = new Set<HTMLElement>();

    const apply = () => {
      frame = 0;
      const inset = Math.ceil(dock.getBoundingClientRect().height);
      area.style.setProperty("--dock-inset", `${inset}px`);
      // While reserving, the content ends above the dock: measure against that
      // edge so the decision does not flip once the space is reserved.
      const reserving = area.hasAttribute(DOCK_RESERVE_ATTR);
      const bottom = area.getBoundingClientRect().bottom - (reserving ? inset : 0);
      const next = new Set<HTMLElement>();
      // Walk only down branches that overlap the band the dock covers. A
      // scroller that reaches the bottom gets the end spacer and is not entered:
      // anything inside it scrolls clear. A control or text anywhere else in the
      // band is pinned there, and only reserving the space keeps it uncovered.
      const bandTop = bottom - inset;
      const visit = (parent: Element): boolean => {
        let pinned = false;
        for (const child of Array.from(parent.children)) {
          if (!(child instanceof HTMLElement)) continue;
          const rect = child.getBoundingClientRect();
          if (rect.height === 0 || rect.width === 0) continue;
          if (rect.bottom <= bandTop || rect.top >= bottom) continue;
          const reachesBottom = rect.bottom >= bottom - 2;
          if (reachesBottom && child.clientHeight > 0 && scrollsVertically(child)) {
            next.add(child);
          } else if (child.matches(CONTROL_SELECTOR) || hasOwnText(child)) {
            if (getComputedStyle(child).visibility !== "hidden") pinned = true;
          } else if (visit(child)) {
            pinned = true;
          }
        }
        return pinned;
      };
      const pinned = visit(area);
      if (pinned) {
        area.setAttribute(DOCK_RESERVE_ATTR, "");
        next.clear();
      } else {
        area.removeAttribute(DOCK_RESERVE_ATTR);
      }
      for (const el of marked) {
        if (!next.has(el)) el.removeAttribute(DOCK_PAD_ATTR);
      }
      for (const el of next) el.setAttribute(DOCK_PAD_ATTR, "");
      marked.clear();
      for (const el of next) marked.add(el);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };

    schedule();
    const resize = new ResizeObserver(schedule);
    resize.observe(area);
    resize.observe(dock);
    const mutations = new MutationObserver(schedule);
    mutations.observe(area, { childList: true, subtree: true });

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
      for (const el of marked) el.removeAttribute(DOCK_PAD_ATTR);
      area.removeAttribute(DOCK_RESERVE_ATTR);
      area.style.removeProperty("--dock-inset");
    };
  }, [areaRef, dockRef, enabled]);
}
