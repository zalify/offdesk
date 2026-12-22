/**
 * Selecting and dragging slide thumbnails (rail, grid and canvas share it).
 *
 * - Click: show the slide (and select it alone); Shift-click: select the
 *   range from the last clicked slide; ⌘/Ctrl-click: toggle.
 * - Drag (past a few pixels): moves the selected slides (or the dragged one)
 *   to the gap under the pointer, or into an empty section dropped on.
 *
 * Thumbnails carry `data-slide-index` (their place in the deck order); empty
 * section headers carry `data-empty-section` (their key).
 */

import { uiFormat } from '../i18n/locale.ts';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { followThumbnails, thumbnailBand } from './thumbnail-gesture.ts';
import { pickSlide, sweepPick, type SlidePick } from '../lib/slide-pick.ts';
import { useView } from '../state/view.ts';
import { setClipboardRegion } from '../services/clipboard.ts';
import { canChange, moveSlidesIntoSection, moveSlidesToGap, order } from '../services/commands.ts';
import { setDraggedSlides } from '../services/live.ts';

/** How thumbnails are laid out. */
export type DragAxis = 'x' | 'y' | 'grid';

/** Make the stage, the actions on the selection, and the thumbnail focus agree. */
export function applySlidePick(next: SlidePick, reveal = false): void {
  const view = useView.getState();
  view.selectSections([]);
  if (view.current !== next.current || view.selection.length || view.textEdit) view.showSlide(next.current);
  view.selectSlides(next.ids, next.anchor);
  if (reveal) {
    const index = order().indexOf(next.current);
    document.querySelector<HTMLElement>(`[data-open-artifacts-thumbs] [data-slide-index="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

/** Navigate relative to the current slide with a stable Shift anchor. */
export function navigateThumbnails(delta: number, extend: boolean): void {
  const all = order();
  const { current, slideAnchor, slideSelection } = useView.getState();
  const next = all[Math.max(0, Math.min(all.length - 1, all.indexOf(current ?? '') + delta))];
  if (next) applySlidePick(pickSlide(all, slideSelection, current, slideAnchor, next, extend ? 'extend' : 'only'), true);
}

/** Read the selection once it settles, including keyboard selections and section moves. */
export function watchSlidePicks(): () => void {
  return useView.subscribe((view, before) => {
    const count = view.slideSelection.length;
    if (count === before.slideSelection.length) return;
    if (count > 1) announce(count === order().length ? uiFormat`All ${count} slides selected` : uiFormat`${count} slides selected`);
    else if (count === 1 && before.slideSelection.length > 1) announce(uiFormat`Slide ${order().indexOf(view.slideSelection[0]!) + 1} selected`);
  });
}

/** The drop gap (index into the order) at a point. */
export function gapAt(container: HTMLElement, x: number, y: number, axis: DragAxis): number {
  const thumbs = [...container.querySelectorAll<HTMLElement>('[data-slide-index]')];
  if (thumbs.length === 0) return 0;
  let best: { el: HTMLElement; d: number } | null = null;
  for (const el of thumbs) {
    const r = el.getBoundingClientRect();
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    // In a grid, rows matter more than columns.
    const d = axis === 'grid' ? dy * 4 + dx : axis === 'x' ? dx : dy;
    if (!best || d < best.d) best = { el, d };
  }
  const r = best!.el.getBoundingClientRect();
  const index = Number(best!.el.dataset.slideIndex);
  const after = axis !== 'y' ? x > r.left + r.width / 2 : y > r.top + r.height / 2;
  return index + (after ? 1 : 0);
}

/**
 * Applies a press on slide `id` to the slide selection, as a click in the
 * rail, grid or canvas does: Shift extends a range from the last clicked
 * slide, ⌘/Ctrl toggles, a plain press shows the slide (keeping a selection
 * it belongs to, so the selection can be dragged). Returns true for a plain
 * press, which may go on to drag.
 */
export function pressSlide(id: string, mods: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey?: boolean }): boolean {
  setClipboardRegion('slides');
  const view = useView.getState();
  const all = order();
  const selected = view.slideSelection.includes(id);
  if (mods.shiftKey || mods.metaKey || mods.ctrlKey || mods.altKey) {
    applySlidePick(pickSlide(all, view.slideSelection, view.current, view.slideAnchor, id, mods.shiftKey ? 'range' : 'toggle'));
    return false;
  }
  view.selectSections([]);
  if (!selected) view.showSlide(id);
  else if (view.current !== id) {
    const keep = view.slideSelection;
    view.showSlide(id);
    useView.getState().selectSlides(keep);
  }
  return true;
}

/** Drag state shown by the caller. */
export interface SlideDragState {
  /** Slides being dragged. */
  ids: string[];
  /** Empty section under the pointer. */
  section: string | null;
}

/** Options of {@link useSlideDrag}. */
export interface SlideDragOptions {
  /** A plain press on a slide came up without dragging: the slide was picked. */
  onPick?: (id: string) => void;
}

/**
 * Pointer handling for slide thumbnails inside `container`. `busy` is true
 * from a press on the list until its gesture (a click, a drag or a sweep) ends.
 */
export function useSlideDrag(container: RefObject<HTMLElement | null>, axis: DragAxis, options: SlideDragOptions = {}) {
  const [drag, setDrag] = useState<SlideDragState | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef<SlideDragState | null>(null);
  const active = useRef<AbortController | null>(null);
  const onPick = useRef(options.onPick);
  onPick.current = options.onPick;
  useEffect(() => () => active.current?.abort(), []);

  const start = (): AbortController => {
    active.current?.abort();
    const gesture = new AbortController();
    setBusy(true);
    gesture.signal.addEventListener('abort', () => {
      if (active.current === gesture) setBusy(false);
    }, { once: true });
    return active.current = gesture;
  };

  const sweep = (event: ReactPointerEvent<HTMLElement>): void => {
    const target = event.target as Element;
    if (event.button || event.pointerType === 'touch' || target.closest('button, a, input, textarea, [contenteditable], [data-section-label]')) return;
    const thumb = target.closest<HTMLElement>('[data-slide-index]');
    const add = event.altKey || event.shiftKey || event.ctrlKey || event.metaKey;
    if (thumb && !add) return;
    const box = event.currentTarget;
    if (event.clientX - box.getBoundingClientRect().left >= box.clientWidth) return;
    event.preventDefault();
    event.stopPropagation();
    setClipboardRegion('slides');
    const before = add ? useView.getState().slideSelection : [];
    const id = thumb?.dataset.slideId;
    const band = thumbnailBand(box, event.nativeEvent, axis);
    followThumbnails(box, event.nativeEvent, start(), band.drag, (commit, moved) => {
      const { hits, reverse } = band.clear();
      if (!commit) return;
      if (id && !moved && order().includes(id)) return void pressSlide(id, event);
      const picked = sweepPick(order(), before, hits, reverse);
      if (picked) applySlidePick(picked);
      else if (!add) navigateThumbnails(0, false);
    });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>, id: string): void => {
    const box = container.current;
    if (!box || event.button !== 0) return;
    const selected = useView.getState().slideSelection.includes(id);
    if (!pressSlide(id, event)) return;
    const all = order();
    const group = new Set(useView.getState().slideSelection);
    const ids = group.has(id) ? all.filter((s) => group.has(s)) : [id];
    const move = (x: number, y: number): void => {
      if (!canChange()) return;
      const over = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-empty-section]');
      const section = over && box.contains(over) ? over.dataset.emptySection ?? null : null;
      if (!live.current) setDraggedSlides(ids);
      if (live.current?.section !== section) {
        live.current = { ids, section };
        setDrag(live.current);
      }
      useView.getState().setDropGap(section ? null : gapAt(box, x, y, axis));
    };
    followThumbnails(box, event.nativeEvent, start(), move, (commit, moved) => {
      const state = live.current;
      const gap = useView.getState().dropGap;
      useView.getState().setDropGap(null);
      live.current = null;
      setDrag(null);
      if (state) setDraggedSlides([]);
      if (!commit) return;
      if (!moved) {
        if (selected && useView.getState().slideSelection.length > 1) useView.getState().selectSlides([id]);
        onPick.current?.(id);
        return;
      }
      if (!state || !canChange() || !state.ids.every((key) => order().includes(key))) return;
      if (state.section) moveSlidesIntoSection(state.ids, state.section, 0);
      else if (gap !== null) moveSlidesToGap(state.ids, gap);
    });
  };

  return { drag, busy, onPointerDown, sweep };
}
