"use client";

import * as React from "react";
import { cn } from "@/lib/cn";

const TABLE_SCROLL_SELECTOR = ".odk-md-table-scroll";

export interface HtmlContentProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "dangerouslySetInnerHTML"> {
  /** Already-sanitized HTML (e.g. from renderSafeMarkdownHtml). */
  html: string;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * Renders sanitized HTML without resetting it on unrelated re-renders.
 *
 * React 19 rewrites `innerHTML` whenever the `dangerouslySetInnerHTML` object
 * changes identity, even if the string is the same. An inline
 * `dangerouslySetInnerHTML={{ __html }}` therefore rebuilds the DOM on every
 * parent render (polling, store updates), which throws away the sideways
 * scroll of Markdown tables and any hydrated images. This keeps the object
 * stable per string, and when the HTML really changes it puts each table's
 * sideways scroll back where it was.
 */
export function HtmlContent({ html, ref, className, ...rest }: HtmlContentProps) {
  const markup = React.useMemo(() => ({ __html: html }), [html]);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const tableScroll = React.useRef<number[]>([]);

  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
    },
    [ref],
  );

  React.useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onScroll = (e: Event) => {
      const target = e.target as Element | null;
      if (!target || typeof target.matches !== "function") return;
      if (!target.matches(TABLE_SCROLL_SELECTOR)) return;
      tableScroll.current = Array.from(
        root.querySelectorAll<HTMLElement>(TABLE_SCROLL_SELECTOR),
        (el) => el.scrollLeft,
      );
    };
    root.addEventListener("scroll", onScroll, true);
    return () => root.removeEventListener("scroll", onScroll, true);
  }, []);

  React.useLayoutEffect(() => {
    const root = rootRef.current;
    const saved = tableScroll.current;
    if (!root || saved.length === 0) return;
    root.querySelectorAll<HTMLElement>(TABLE_SCROLL_SELECTOR).forEach((el, i) => {
      const left = saved[i];
      if (left) el.scrollLeft = left;
    });
  }, [html]);

  return (
    <div
      ref={setRef}
      {...rest}
      className={cn("odk-selectable", className)}
      dangerouslySetInnerHTML={markup}
    />
  );
}
