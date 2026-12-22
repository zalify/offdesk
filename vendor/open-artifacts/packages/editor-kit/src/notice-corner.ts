/**
 * The notice corner of a page: every notice the page shows (see `Notice` in
 * the views) and the toasts, kept in one column in the end corner by
 * `notice-layout.ts`. The page tells it, by selectors, what to keep clear
 * of; it lays out again whenever any of that moves, grows, comes or goes.
 * One corner per page, held by whoever shows it.
 */

import { create } from 'zustand';
import { MAX_TOAST_PLACE } from '@openartifactsai/runtime';
import {
  NOTICE_ROOM_MIN,
  TOP_TOOLBAR_REACH,
  cornerFoot,
  noticeColumn,
  noticeFloor,
  planCorner,
  sameFoot,
  type CornerBox,
  type CornerFoot,
  type CornerNotice,
  type CornerView,
  type ToastSpot,
} from './notice-layout.ts';

/** On the root while the corner places the notices and toasts. */
export const NOTICE_CORNER_ATTRIBUTE = 'data-notices-in-corner';
/** Marks a notice the corner places. */
export const NOTICE_ATTRIBUTE = 'data-notice';
/** Marks a brief notice: after the others, through to the pointer, dropped when there is no room. */
export const NOTICE_BRIEF_ATTRIBUTE = 'data-brief';
/** On a notice left out for want of room. */
export const NOTICE_NO_ROOM_ATTRIBUTE = 'data-no-room';
/** Marks a bar the notices stay under while it reaches into their column. */
export const NOTICES_BELOW_ATTRIBUTE = 'data-notices-below';
/** Marks a panel at the end side the notices stay beside while it is tall. */
export const NOTICES_BESIDE_ATTRIBUTE = 'data-notices-beside';

/** The toasts' column (`Toaster` in `@openartifactsai/ui`) and one toast in it. */
const TOASTS = '[data-toast-viewport]';
const TOAST = '[data-toast]';

/** How long a press on a notice or a toast keeps them still at most, ms. */
export const PRESS_HOLD_MS = 5000;
/** How long after the press ends they stay still, ms. */
export const PRESS_SETTLE_MS = 300;

/** What the corner keeps clear of, as selectors of the page's own chrome. */
export interface NoticeCornerParts {
  /** Bars the notices stay under while they are in the top half and reach into the column (a find bar). */
  above?: string;
  /** Toolbars the notices stay under when they start near the top. */
  toolbars?: string;
  /** Panels against the end edge the notices stay beside while taller than half the window. */
  beside?: string;
  /** Open popovers and menus: the toasts keep clear of them. */
  popups?: string;
  /** Bars along the bottom the notices stay above. */
  foot?: string;
}

interface NoticeCornerState {
  /** Whether a corner is on the page: notices are placed by it, not by their own classes. */
  on: boolean;
  /**
   * Where more toasts would go under the corner as it was last laid out (see {@link cornerFoot}), for a Shell to put
   * its own toasts; `null` while there is no corner.
   */
  foot: CornerFoot | null;
}

export const useNoticeCornerState = create<NoticeCornerState>()(() => ({ on: false, foot: null }));

const notices = new Set<HTMLElement>();
let corner: { place(): void; stop(): void } | null = null;
let holders = 0;
let stripWidth = 0;

/** Adds a notice to the corner; returns a function that takes it out. */
export function addNotice(element: HTMLElement): () => void {
  notices.add(element);
  corner?.place();
  return () => {
    notices.delete(element);
    corner?.place();
  };
}

/** Keeps the notices clear of a list floating against the end edge, `width` px wide with its gaps (0: none). */
export function setNoticeStrip(width: number): void {
  if (width === stripWidth) return;
  stripWidth = width;
  corner?.place();
}

/** Starts the page's notice corner, or joins it; returns a function that leaves it (the last one out stops it). */
export function holdNoticeCorner(parts: NoticeCornerParts, doc: Document = document): () => void {
  const view = doc.defaultView;
  if (view === null || typeof view.ResizeObserver === 'undefined') return () => {};
  holders += 1;
  if (holders === 1) {
    corner = startCorner(doc, view, parts);
    useNoticeCornerState.setState({ on: true });
  }
  let left = false;
  return () => {
    if (left) return;
    left = true;
    holders -= 1;
    if (holders > 0) return;
    corner?.stop();
    corner = null;
    useNoticeCornerState.setState({ on: false, foot: null });
  };
}

/** A gate on laying out: what is pressed does not move from under the pointer. */
export interface PressHold {
  /** Lays out now, unless something held is pressed (then once the press ends). */
  place(): void;
  stop(): void;
}

/**
 * Holds `place` while a pointer is down on something `held` says is a
 * notice or a toast: it runs {@link PRESS_SETTLE_MS} after the press ends,
 * at the latest {@link PRESS_HOLD_MS} after it began, and at once when the
 * next press lands elsewhere.
 */
export function holdWhilePressed(target: EventTarget, held: (pressed: EventTarget | null) => boolean, place: () => void): PressHold {
  let holding = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = (): void => {
    clearTimeout(timer);
    holding = false;
    place();
  };
  const after = (ms: number): void => {
    clearTimeout(timer);
    timer = setTimeout(release, ms);
  };
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  target.addEventListener(
    'pointerdown',
    (event) => {
      if (!held(event.target)) {
        if (holding) release();
        return;
      }
      holding = true;
      after(PRESS_HOLD_MS);
    },
    options,
  );
  for (const type of ['pointerup', 'pointercancel', 'dragend']) {
    target.addEventListener(
      type,
      () => {
        if (holding) after(PRESS_SETTLE_MS);
      },
      options,
    );
  }
  return {
    place: () => {
      if (!holding) place();
    },
    stop: () => {
      controller.abort();
      clearTimeout(timer);
    },
  };
}

const px = (value: string): number => Number.parseFloat(value) || 0;

function setPx(element: HTMLElement, name: string, value: number): void {
  const text = `${Math.round(value)}px`;
  if (element.style.getPropertyValue(name) !== text) element.style.setProperty(name, text);
}

/** Selectors joined, the empty ones left out (`null`: none). */
function anyOf(...selectors: (string | null | undefined)[]): string | null {
  const kept = selectors.filter((selector): selector is string => typeof selector === 'string' && selector.trim() !== '');
  return kept.length === 0 ? null : kept.join(', ');
}

function startCorner(doc: Document, view: Window & typeof globalThis, parts: NoticeCornerParts): { place(): void; stop(): void } {
  const root = doc.documentElement;
  const above = anyOf(parts.above, `[${NOTICES_BELOW_ATTRIBUTE}]`);
  const beside = anyOf(parts.beside, `[${NOTICES_BESIDE_ATTRIBUTE}]`);
  const toolbars = anyOf(parts.toolbars);
  const popups = anyOf(parts.popups);
  const foot = anyOf(parts.foot);
  const notOurs = anyOf(TOASTS, `[${NOTICE_ATTRIBUTE}]`, parts.popups)!;
  const watched = anyOf(above, beside, toolbars, popups, foot, TOASTS)!;

  const shown = (element: Element): boolean => element.getClientRects().length > 0;
  const chrome = (selector: string | null): HTMLElement[] => (selector === null ? [] : [...doc.querySelectorAll<HTMLElement>(selector)].filter(shown));
  const toastsOf = (): HTMLElement | null => doc.querySelector<HTMLElement>(TOASTS);

  const layOut = (): void => {
    const style = view.getComputedStyle(root);
    const width = root.clientWidth;
    const height = root.clientHeight;
    const rtl = style.direction === 'rtl';
    const area: CornerView = {
      width,
      height,
      safeTop: px(style.getPropertyValue('--notice-safe-top')),
      safeSide: Math.max(px(style.getPropertyValue('--notice-safe-left')), px(style.getPropertyValue('--notice-safe-right'))),
    };
    const boxOf = (element: Element): CornerBox => {
      const rect = element.getBoundingClientRect();
      return { start: rtl ? width - rect.right : rect.left, end: rtl ? rect.left : width - rect.right, top: rect.top, bottom: rect.bottom };
    };
    const boxes = (selector: string | null): CornerBox[] => chrome(selector).map(boxOf).filter((box) => box.bottom > box.top);

    const list = [...notices].filter(shown).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const visual = view.visualViewport;
    const keyboard = visual === null ? 0 : Math.max(0, view.innerHeight - visual.height - visual.offsetTop);
    const cover = Math.max(
      px(style.getPropertyValue('--notice-safe-bottom')),
      keyboard,
      ...boxes(foot)
        .filter((box) => box.top > height / 2)
        .map((box) => height - box.top),
    );
    const floor = noticeFloor(area, cover);
    const strip: CornerBox[] = stripWidth > 0 ? [{ start: width - stripWidth, end: 0, top: 0, bottom: height }] : [];
    const column = noticeColumn(area, [...boxes(beside), ...strip], [...boxes(above), ...boxes(toolbars).filter((box) => box.top < TOP_TOOLBAR_REACH + area.safeTop)]);

    const active = doc.activeElement;
    const focus = active instanceof HTMLElement && active !== doc.body && active.matches(':focus-visible') && active.closest(notOurs) === null ? boxOf(active) : null;
    const toasts = toastsOf();
    const placeToasts = (spot: ToastSpot): number => {
      if (toasts === null) return 0;
      setPx(toasts, '--notice-y', spot.top);
      setPx(toasts, '--notice-end', spot.end);
      setPx(toasts, '--notice-width', spot.width);
      setPx(toasts, '--toast-room', spot.room);
      return toasts.querySelector(TOAST) === null ? 0 : toasts.offsetHeight;
    };
    const scene: CornerNotice[] = list.map((notice) => ({ brief: notice.hasAttribute(NOTICE_BRIEF_ATTRIBUTE), focused: notice.querySelector(':focus-visible') !== null }));
    const plan = planCorner(
      { view: area, column, floor, notices: scene, popups: boxes(popups), focus },
      {
        notice: (index, noticeWidth, room) => {
          const notice = list[index]!;
          setPx(notice, '--notice-width', noticeWidth);
          setPx(notice, '--notice-room', Math.max(NOTICE_ROOM_MIN, room));
          return notice.getBoundingClientRect().height;
        },
        toasts: placeToasts,
      },
    );
    placeToasts(plan.toasts);
    list.forEach((notice, index) => {
      const spot = plan.notices[index];
      if (spot === null || spot === undefined) return;
      const rect = notice.getBoundingClientRect();
      const x = px(notice.style.getPropertyValue('--notice-x')) + (rtl ? column.end - rect.left : width - column.end - rect.right);
      setPx(notice, '--notice-x', x);
      setPx(notice, '--notice-y', px(notice.style.getPropertyValue('--notice-y')) + spot.top - rect.top);
      notice.toggleAttribute(NOTICE_NO_ROOM_ATTRIBUTE, spot.hidden);
    });
    const reached = cornerFoot(plan, MAX_TOAST_PLACE);
    if (!sameFoot(reached, useNoticeCornerState.getState().foot)) useNoticeCornerState.setState({ foot: reached });
  };

  const press = holdWhilePressed(view, (target) => target instanceof Element && target.closest(`${TOASTS}, [${NOTICE_ATTRIBUTE}]`) !== null, layOut);

  // Each change asks for a number of frames to lay out in (a resize two, as sizes settle over a frame); a change to
  // the page's elements asks for none, and lays out only when what is watched changed.
  let frame = 0;
  let frames = 0;
  let observed = new Set<Element>();
  let toastCount = 0;
  const resizes = new view.ResizeObserver(() => request(2));
  const tick = (): void => {
    const now = new Set<Element>([root, ...chrome(watched), ...notices]);
    const count = toastsOf()?.querySelectorAll(TOAST).length ?? 0;
    if (now.size !== observed.size || count !== toastCount || [...now].some((element) => !observed.has(element))) frames ||= 1;
    for (const element of observed) if (!now.has(element)) resizes.unobserve(element);
    for (const element of now) if (!observed.has(element)) resizes.observe(element);
    observed = now;
    toastCount = count;
    if (frames > 0) {
      frames -= 1;
      press.place();
    }
    frame = frames > 0 ? view.requestAnimationFrame(tick) : 0;
  };
  const request = (count: number): void => {
    frames = Math.max(frames, count);
    if (frame === 0) frame = view.requestAnimationFrame(tick);
  };

  const added = new view.MutationObserver(() => request(0));
  added.observe(doc.body, { childList: true, subtree: true });
  const restyled = new view.MutationObserver(() => request(1));
  restyled.observe(root, { attributeFilter: ['style', 'dir'] });
  const controller = new AbortController();
  const settled = (event: Event): void => {
    if (event.target instanceof Element && observed.has(event.target)) request(1);
  };
  for (const type of ['transitionend', 'animationend']) doc.addEventListener(type, settled, { capture: true, signal: controller.signal });
  for (const type of ['focusin', 'focusout']) doc.addEventListener(type, () => request(1), { signal: controller.signal });
  view.visualViewport?.addEventListener('resize', () => request(1), { signal: controller.signal });
  root.setAttribute(NOTICE_CORNER_ATTRIBUTE, '');
  press.place();
  request(0);

  return {
    place: () => press.place(),
    stop: () => {
      view.cancelAnimationFrame(frame);
      resizes.disconnect();
      added.disconnect();
      restyled.disconnect();
      controller.abort();
      press.stop();
      root.removeAttribute(NOTICE_CORNER_ATTRIBUTE);
      const toasts = toastsOf();
      for (const name of ['--notice-y', '--notice-end', '--notice-width', '--toast-room']) toasts?.style.removeProperty(name);
    },
  };
}

