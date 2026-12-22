/**
 * Comments over the design system's pages: every thread's numbered pin beside its item (a token, a text style, a
 * component card, an asset, a brand-book section…), the open card or the composer beside its pin, the "All comments"
 * panel, and in comment mode the annotation tools: the marks being drawn and their toolbar at the foot of the pages.
 *
 * The layer fills the scrolling column's visible box (`services/annotate.ts` maps it to the pages' pixels) and lets
 * presses through: the pages keep them in comment mode (a click on an item starts a comment on it), except with a
 * drawing tool in hand, or on a mark of the comment being written, whose presses the tools take first
 * ({@link useMarkPresses}). Their keys come first too, in the capture phase.
 */

import { uiText } from '../i18n/locale.ts';
import { uiFormat } from '../i18n/locale.ts';
import { MessageCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isApplePlatform, isTextField, type AnnotatePress, type PinPlace } from '@openartifactsai/editor-kit';
import { AllComments, AnnotateLayer, AuthorColorContext, AnnotateToolbar, CommentPins, CommentPopover, CommentsLayer, ThreadCard, type AgentBadge } from '@openartifactsai/editor-kit/react';
import { cn, isComposingKey } from '@openartifactsai/ui';
import type { Focus } from '../state/view.ts';
import { useAgent } from '../services/agent.ts';
import { usePresence } from '../services/presence.ts';
import { itemLabel } from '../i18n/items.ts';
import { canComment, openComments, systemComments, useComments, type CommentTarget } from '../services/comments.ts';
import { chooseAt, layerBox, MAIN, mainColumn, pinPointOf } from '../services/annotate.ts';
import { maybeSession } from '../services/session.ts';

/**
 * An item's "Comment" button, shown on hover of the row (`group` class) for those who may start a comment here
 * (in comment mode, or on a page no Shell frames). An item's threads show as numbered pins beside it.
 */
export function CommentBadge({ focus, className }: { focus: Focus; className?: string }) {
  const available = useComments((s) => s.available);
  const on = useComments((s) => s.on);
  if (!available || !canComment() || !(on || !maybeSession()?.shell)) return null;
  return (
    <button
      type="button"
      data-comment-badge=""
      aria-label={uiFormat`Comment on ${itemLabel(focus)}`}
      title={uiText('Comment')}
      onClick={(event) => {
        event.stopPropagation();
        openComments(focus);
      }}
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-full px-1.5 text-fg-subtle opacity-0 transition-opacity hover:bg-hover hover:text-fg focus-visible:opacity-100 group-hover:opacity-100',
        className,
      )}
    >
      <MessageCircle className="size-3.5" />
    </button>
  );
}

/** The agent as the comment cards show it. */
function useAgentBadge(): AgentBadge {
  const available = useAgent((s) => s.status.available);
  const name = useAgent((s) => s.status.name);
  const wakesIdle = useAgent((s) => s.status.wakesIdle);
  const unowned = useAgent((s) => s.status.unowned);
  return useMemo(() => ({ available, name, wakesIdle, ...(unowned ? { unowned: true } : {}) }), [available, name, wakesIdle, unowned]);
}

/** Under the top bar (48px) with the panel's 12px gap. */
const TOP = 60;
const CAMERA = { x: 0, y: 0, zoom: 1 };

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A number that changes whenever the pages may have moved under the pins (a scroll, a resize, an edit), and the
 * column's visible box, measured again then.
 */
function useColumn(): { revision: number; box: Box | null } {
  const [state, setState] = useState<{ revision: number; box: Box | null }>(() => ({ revision: 0, box: layerBox() }));
  useEffect(() => {
    let frame = 0;
    const bump = (): void => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setState((last) => {
          const box = layerBox();
          const same = box && last.box && box.left === last.box.left && box.top === last.box.top && box.width === last.box.width && box.height === last.box.height;
          return { revision: last.revision + 1, box: same ? last.box : box };
        });
      });
    };
    const mutations = new MutationObserver(bump);
    const resized = new ResizeObserver(bump);
    let watched: Element | null = null;
    const watch = (): void => {
      const main = document.querySelector(MAIN);
      if (main === watched) return;
      mutations.disconnect();
      resized.disconnect();
      watched = main;
      if (!main) return;
      mutations.observe(main, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'data-system-section'], characterData: true });
      resized.observe(main);
      bump();
    };
    watch();
    const outer = new MutationObserver(watch);
    outer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('scroll', bump, { capture: true, passive: true });
    window.addEventListener('resize', bump);
    return () => {
      cancelAnimationFrame(frame);
      mutations.disconnect();
      resized.disconnect();
      outer.disconnect();
      window.removeEventListener('scroll', bump, { capture: true });
      window.removeEventListener('resize', bump);
    };
  }, []);
  return state;
}

/** Set on the column while a drawing tool is in hand: no item is outlined under the pointer. */
const DRAWING_ATTR = 'data-annotate-drawing';
/** The pointer the tools want over the pages (a CSS property on the column, read by styles.css). */
const CURSOR_PROPERTY = '--annotate-cursor';
const PRESS_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;

/** A press on the pages' column (not its scrollbar, not a comment pin or card over it). */
function onPages(event: MouseEvent): boolean {
  const target = event.composedPath()[0] ?? event.target;
  if (!(target instanceof Element)) return false;
  const main = target.closest<HTMLElement>(MAIN);
  if (!main) return false;
  const box = layerBox(main);
  return !!box && event.clientX >= box.left && event.clientX < box.left + box.width && event.clientY >= box.top && event.clientY < box.top + box.height;
}

/**
 * The annotation tools' presses and keys in comment mode, ahead of the pages': a drawing tool draws (and the item
 * under it neither opens its comments nor its editors), a press on a mark of the comment being written selects it,
 * and the tools' letters, undo and redo, the arrows, Delete, Return and Esc are theirs first.
 */
function useMarkPresses(): void {
  useEffect(() => {
    const annotate = systemComments.annotate;
    if (!annotate) return;
    const on = (): boolean => useComments.getState().on && canComment();
    const pressOf = (event: MouseEvent): AnnotatePress => {
      const box = layerBox() ?? { left: 0, top: 0 };
      const pointer = 'pointerId' in event ? { pointerId: (event as PointerEvent).pointerId, pointerType: (event as PointerEvent).pointerType, primary: (event as PointerEvent).isPrimary } : {};
      return { x: event.clientX - box.left, y: event.clientY - box.top, shift: event.shiftKey, coarse: (event as PointerEvent).pointerType === 'touch', ...pointer };
    };
    const setCursor = (cursor: string | null): void => {
      const main = mainColumn();
      if (cursor === null) main?.style.removeProperty(CURSOR_PROPERTY);
      else main?.style.setProperty(CURSOR_PROPERTY, cursor);
    };
    let marking: { pointerId: number; mouse: boolean; last: AnnotatePress } | null = null;
    let tookPress = false;
    const swallow = (event: Event): void => {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    const press = (event: MouseEvent): void => {
      if (!on() || event.button !== 0) return;
      if (event.type === 'pointerdown') {
        tookPress = false;
        const pointer = event as PointerEvent;
        if (marking !== null) {
          if (pointer.pointerId !== marking.pointerId) return;
          marking = null;
        }
        if (!onPages(event)) return;
        chooseAt(event.clientY);
        const at = pressOf(event);
        if (!annotate.pointerDown(at)) return;
        marking = { pointerId: pointer.pointerId, mouse: pointer.pointerType === 'mouse', last: at };
        tookPress = true;
        swallow(event);
        const main = mainColumn();
        try {
          main?.setPointerCapture(pointer.pointerId);
        } catch {
          // A pointer already gone.
        }
        // Nothing took focus (the press's default is prevented): the column does, so the tools' keys reach this page.
        if (!annotate.store.getState().text) main?.focus({ preventScroll: true });
        return;
      }
      if (tookPress) {
        swallow(event);
        if (event.type === 'click') tookPress = false;
        return;
      }
      if (event.type === 'dblclick' && onPages(event) && annotate.doubleClick(pressOf(event))) swallow(event);
    };
    const move = (event: PointerEvent): void => {
      if (marking !== null) {
        if (event.pointerId !== marking.pointerId) return;
        // The button came up out of sight: the press ends as a release would.
        if (marking.mouse && (event.buttons & 1) === 0) {
          marking = null;
          annotate.pointerUp(pressOf(event));
          return;
        }
        event.stopPropagation();
        for (const each of event.getCoalescedEvents?.() ?? [event]) {
          marking.last = pressOf(each);
          annotate.pointerMove(marking.last);
        }
        return;
      }
      setCursor(on() && onPages(event) ? annotate.cursorAt(pressOf(event)) : null);
    };
    const up = (event: PointerEvent): void => {
      if (marking === null || event.pointerId !== marking.pointerId) return;
      marking = null;
      event.stopPropagation();
      annotate.pointerUp(pressOf(event));
    };
    const cancel = (event: PointerEvent): void => {
      // The browser took the pointer: a stroke or a shape is kept where it got to, a move goes back.
      if (marking === null || event.pointerId !== marking.pointerId) return;
      const last = marking.last;
      marking = null;
      annotate.cancel(last);
    };
    const key = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !on() || !annotate.ready() || isComposingKey(event)) return;
      const target = event.composedPath()[0] ?? event.target;
      if (isTextField(target) || (target instanceof Element && target.closest('[role="dialog"],[role="menu"],[role="listbox"],[role="alertdialog"],[contenteditable="true"]'))) return;
      const apple = isApplePlatform();
      const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const taken = event.key === 'Escape' ? annotate.escape() : annotate.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
      if (taken) swallow(event);
    };
    const drawingNow = (): void => {
      const main = mainColumn();
      const drawing = useComments.getState().on && annotate.store.getState().tool !== 'pick';
      main?.toggleAttribute(DRAWING_ATTR, drawing);
      if (!useComments.getState().on) setCursor(null);
    };
    const stops = [annotate.store.subscribe(drawingNow), useComments.subscribe(drawingNow)];
    // The release of a press the tools took goes to them before the press handling below swallows it.
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    for (const type of PRESS_EVENTS) window.addEventListener(type, press, true);
    window.addEventListener('pointermove', move, { capture: true, passive: true });
    window.addEventListener('keydown', key, true);
    return () => {
      for (const stop of stops) stop();
      for (const type of PRESS_EVENTS) window.removeEventListener(type, press, true);
      window.removeEventListener('pointermove', move, { capture: true });
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('keydown', key, true);
      setCursor(null);
      mainColumn()?.removeAttribute(DRAWING_ATTR);
    };
  }, []);
}

/** The colour each person here wears (presence), for the avatars of their comments: pins, cards, the list. */
function usePresenceColor(): (name: string) => string | undefined {
  const peers = usePresence((s) => s.peers);
  return useCallback((name: string) => peers.find((peer) => peer.name === name)?.color, [peers]);
}

/** The pins, the open card or composer, and the annotation tools, over the column's visible box. */
function PagesLayer({ agent }: { agent: AgentBadge }): ReactNode {
  const { revision, box } = useColumn();
  const on = useComments((s) => s.on);
  const active = useComments((s) => s.active);
  const listOpen = useComments((s) => s.listOpen);
  const threads = useComments((s) => s.threads);
  const pending = systemComments.annotate!.store((s) => s.history.present.length > 0 || s.text !== null || s.live !== null);
  const place = useCallback(
    (target: CommentTarget): PinPlace | null => {
      const at = pinPointOf(target.anchor);
      return at ? { world: at, state: 'ok' } : null;
    },
    // `revision` changes whenever the pages moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision],
  );
  if (!box) return null;
  const viewport = { width: box.width, height: box.height };
  const found = active === null ? undefined : threads.find((t) => t.id === active);
  // A thread whose item does not show here (another section, a file not open, gone): its card opens mid-column.
  const unplaced = found !== undefined && !systemComments.isWhole(found) && place(systemComments.anchorOf(found)) === null && !listOpen ? found : undefined;
  const close = (): void => {
    const state = useComments.getState();
    state.setDraft(null);
    state.setActive(null);
  };
  return (
    <div data-ds-comment-layer="" className="pointer-events-none fixed z-30" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
      {on || pending ? (
        <div data-ds-annotate-marks="" className="absolute inset-0">
          <AnnotateLayer annotate={systemComments.annotate!} />
        </div>
      ) : null}
      <CommentPins comments={systemComments} camera={CAMERA} viewport={viewport} place={place} agent={agent} revision={revision} movable={false} />
      {unplaced === undefined ? null : (
        <CommentsLayer mark="data-comment-layer" onEscape={() => (close(), true)}>
          <CommentPopover key={unplaced.id} corner={{ x: viewport.width / 2 - 165, y: 24 }} viewport={viewport} onEscape={close}>
            {(maxHeight) => <ThreadCard comments={systemComments} agent={agent} thread={unplaced} maxHeight={maxHeight} />}
          </CommentPopover>
        </CommentsLayer>
      )}
      <AnnotateToolbar comments={systemComments} />
    </div>
  );
}

/** The comments over the page: the pins and cards over the pages, the tools in comment mode, and the "All comments" panel. */
export function CommentsOverlay(): ReactNode {
  const available = useComments((s) => s.available);
  const agent = useAgentBadge();
  const authorColor = usePresenceColor();
  useMarkPresses();
  if (!available) return null;
  return (
    <AuthorColorContext.Provider value={authorColor}>
      <PagesLayer agent={agent} />
      <AllComments comments={systemComments} agent={agent} top={TOP} hint={uiText('Turn on Comments, then select a token, text style, component, asset or section.')} />
    </AuthorColorContext.Provider>
  );
}

/** Opens the composer on the whole system. */
export function commentOnSystem(): void {
  openComments(null);
}
