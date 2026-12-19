import { useEffect, type RefObject } from "react";

/** Marks a scroller that runs under the floating dock; CSS adds the end spacer. */
export const DOCK_PAD_ATTR = "data-dock-pad";

function scrollsVertically(el: HTMLElement): boolean {
  const { overflowY } = getComputedStyle(el);
  return overflowY === "auto" || overflowY === "scroll";
}

/**
 * Lets a view scroll under a floating dock that overlays the bottom of `areaRef`.
 * Every vertical scroller whose bottom edge reaches the area's bottom gets
 * `data-dock-pad`, and global.css appends a spacer of `--dock-inset` to it, so its
 * last row can still scroll clear of the dock. Scrollers that end higher up
 * (nested lists, code blocks) are left alone.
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
      area.style.setProperty("--dock-inset", `${Math.ceil(dock.getBoundingClientRect().height)}px`);
      const bottom = area.getBoundingClientRect().bottom;
      const next = new Set<HTMLElement>();
      // Walk only down branches that reach the bottom edge, and stop at the
      // first scroller: anything inside it scrolls with it.
      const visit = (parent: Element) => {
        for (const child of Array.from(parent.children)) {
          if (!(child instanceof HTMLElement)) continue;
          if (child.getBoundingClientRect().bottom < bottom - 2) continue;
          if (child.clientHeight > 0 && scrollsVertically(child)) next.add(child);
          else visit(child);
        }
      };
      visit(area);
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
      area.style.removeProperty("--dock-inset");
    };
  }, [areaRef, dockRef, enabled]);
}
