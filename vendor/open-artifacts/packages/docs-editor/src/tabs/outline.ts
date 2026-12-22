/** The open tab's headings, as its editor holds them, and going to one. */
import { CONTENTS_DEPTH } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { useLayoutEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { foldKey, headingPos, unfoldTo } from '../editor/fold.ts';
import { currentView, useEditor } from '../editor/format.ts';
import { isBreakNode } from '../editor/schema.ts';
import { useZoomFactor } from '../page/zoom.ts';

export interface OutlineHeading {
  /** The heading block's id (or its position, before it has one). */
  key: string;
  level: number;
  text: string;
  pos: number;
}

/** The tab title, then top-level headings to the same depth as a table of contents. */
export function headingsOf(doc: PMNode): OutlineHeading[] {
  const out: OutlineHeading[] = [];
  doc.forEach((node, pos) => {
    const level = node.type.name === 'paragraph' ? (node.attrs.heading as number | null) : null;
    if (!level || (pos > 0 && level > CONTENTS_DEPTH) || (node.attrs.suggestOp === 'ins' && !isBreakNode(node))) return;
    const text = node.textContent.replace(/[ \t\r\n]+/g, ' ').trim();
    if (!text) return;
    out.push({ key: (node.attrs.bid as string | null) ?? `at-${pos}`, level, text, pos });
  });
  return out;
}

/** The headings of tab `tab` while its editor is the one shown; none otherwise. */
export function useOutline(tab: string | null): OutlineHeading[] {
  const doc = useEditor(state => (state.tab === tab ? (state.state?.doc ?? null) : null));
  return useMemo(() => (doc ? headingsOf(doc) : []), [doc]);
}

/** Read only the few heading positions needed to locate the top quarter of the scroll pane. */
export function headingAtScroll(
  headings: readonly OutlineHeading[],
  { scrollTop, scrollHeight, clientHeight }: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>,
  top: (heading: OutlineHeading) => number,
): string | null {
  if (!headings.length) return null;
  if (scrollTop <= 1) return headings[0]!.key;
  const end = scrollHeight - clientHeight;
  if (end > 8 && scrollTop >= end - 2) return headings.at(-1)!.key;
  let low = 0;
  let high = headings.length;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (top(headings[mid]!) <= clientHeight / 4) low = mid;
    else high = mid;
  }
  return headings[low]!.key;
}

// The picker may close before the jump begins. Share the choice with the list beside the text.
const usePick = create<{ view: EditorView; key: string; at: number } | null>(() => null);

export function useCurrentHeading(headings: readonly OutlineHeading[]): string | null {
  const view = useEditor(state => state.view);
  const folded = useEditor(({ state }) => state && foldKey.getState(state));
  const zoom = useZoomFactor();
  const pick = usePick(state => state?.view === view ? state : null);
  const [current, setCurrent] = useState<string | null>(null);
  useLayoutEffect(() => {
    const pane = view?.dom.closest<HTMLElement>('[data-doc-scroll]');
    if (!view || !pane || !headings.length) {
      setCurrent(null);
      return;
    }
    const element = (heading: OutlineHeading) => view.nodeDOM(heading.pos) as HTMLElement | null;
    const visible = folded?.size ? headings.filter(heading => !element(heading)?.classList.contains('doc-folded-away')) : headings;
    const chosen = usePick.getState();
    if (chosen?.view === view && !visible.some(heading => heading.key === chosen.key)) usePick.setState(null, true);
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (view.isDestroyed) return;
      const top = pane.getBoundingClientRect().top;
      setCurrent(headingAtScroll(visible, pane, heading => (element(heading)?.getBoundingClientRect().top ?? Infinity) - top));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const release = () => {
      if (usePick.getState()?.view === view) usePick.setState(null, true);
    };
    const scroll = () => {
      // Ignore intermediate headings during the smooth scroll, then let scrolling take over again.
      const chosen = usePick.getState();
      if (chosen && Date.now() - chosen.at >= 1000) release();
      schedule();
    };
    measure();
    pane.addEventListener('scroll', scroll, { passive: true });
    pane.addEventListener('wheel', release, { passive: true });
    pane.addEventListener('touchmove', release, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(pane);
    observer.observe(view.dom);
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', scroll);
      pane.removeEventListener('wheel', release);
      pane.removeEventListener('touchmove', release);
      observer.disconnect();
    };
  }, [view, headings, folded, zoom]);
  if (!headings.length) return null;
  return pick?.key ?? current;
}

/** A jump may run after the picker closes and the text has moved. Follow the block id when possible. */
export function jumpToHeading(heading: OutlineHeading): void {
  const view = currentView();
  if (!view || view.isDestroyed) return;
  const pos = heading.key === `at-${heading.pos}` ? heading.pos : headingPos(view.state.doc, heading.key);
  if (pos === null || pos >= view.state.doc.content.size || !view.state.doc.nodeAt(pos)?.attrs.heading) return;
  unfoldTo(view, pos);
  if (view.editable) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)));
    view.focus();
  }
  const block = view.nodeDOM(pos);
  if (!block || !(block instanceof HTMLElement)) return;
  const pick = { view, key: heading.key, at: Date.now() };
  usePick.setState(pick, true);
  window.setTimeout(() => {
    if (usePick.getState() === pick) usePick.setState(null, true);
  }, 4000);
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const pane = view.dom.closest<HTMLElement>('[data-doc-scroll]');
  if (pane) {
    const offset = block.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    pane.scrollTo({ top: pane.scrollTop + offset - pane.clientHeight / 4 + 1, behavior });
  } else block.scrollIntoView({ block: 'start', behavior });
}
