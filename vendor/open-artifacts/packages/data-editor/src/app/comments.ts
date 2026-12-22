/**
 * Comments on the dashboard page. The host keeps the threads (the
 * `comments` capability); this module picks places on the page
 * (`comment-targets.ts`) and drives the editor kit's controller, with the
 * annotation tools on the page (`annotate.ts`).
 *
 * - Comment mode: the Comments button, the Shell's, or C (not in a field or
 *   dialog, no modifier keys, not while the edit tool is on); Esc leaves it
 *   (asking first when marks are not posted). While it is on, the page's own
 *   presses are held (a click on a bar comments on its chart instead of
 *   filtering, a press with a drawing tool draws), the pointer is a crosshair
 *   over the page and what a click would pick has a dashed outline. Edit,
 *   Design and Sources are off meanwhile (`setCommenting`).
 * - The annotation tools take presses on the page first: a drawing tool draws,
 *   and with the comment tool a press on a mark not yet posted selects it.
 *   Their keys (the tool letters, undo, the arrows, Delete, Esc) come before
 *   the page's, in the capture phase.
 * - The comment state goes to the Shell (its Comments button and count, and
 *   that the tools are here), and its `comments_mode` (with a `tool`) /
 *   `comments_list` commands come here.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { toast } from '@openartifactsai/ui';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { canSendComment, createComments, openMessageCount, type AnnotatePress } from '@openartifactsai/editor-kit';
import { maybeSession } from '../services/session.ts';
import { onShellCommand, setShellReport } from '../services/shell.ts';
import { opensPanel, showPanelOf } from '../page/tabs.ts';
import { setCommenting } from '../state/shown.ts';
import { useAgentActivity } from '../platform/agent-activity.ts';
import { dashboardAnnotate, dashboardPlace } from './annotate.ts';
import { describeTarget, findTarget, inField, PAGE_FILE, pickElement, readTarget } from './comment-targets.ts';

export { PAGE_FILE };
export const MAX_THREADS = 500;
/** What a comment on the whole dashboard is on (the "All comments" panel writes them). */
export const WHOLE_ARTIFACT_LABEL = 'Whole artifact';
const MODE_ATTR = 'data-dash-comment-layer';
const HOST_MODE_ATTR = 'data-comment-mode';
const HOVER_ATTR = 'data-dash-comment-hover';
const PICKED_ATTR = 'data-dash-comment-picked';
/** The pointer the annotation tools want over the page (a CSS property on the root, read by styles.css). */
const CURSOR_PROPERTY = '--dash-comment-cursor';
const EDIT_TOOL_ON = '.dash-edit-layer';
/** The page's scroller: drawing starts on what it shows. */
const CONTENT = '[data-dash-content]';
const FLASH_MS = 1600;
const PRESS_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'] as const;

/** What a thread is on: a selector on the page, with what a new comment worked out about it. */
export interface PageAnchor {
  selector: string;
  label?: string;
  detail?: string;
}

export const pageComments = createComments<PageAnchor>({
  labels: { uiText, uiFormat },
  notify: (message) => toast.add(message),
  parse: (text) => ({ selector: text }),
  serialize: (anchor) => anchor.selector,
  label: (anchor) => anchor.label ?? 'Page',
  detail: (anchor) => anchor.detail,
  // A comment on the whole dashboard names the page alone.
  location: (anchor) => ({ file: PAGE_FILE, ...(anchor.selector ? { selector: anchor.selector } : {}) }),
  state: (anchor) => (typeof document === 'undefined' || findTarget(document, anchor.selector) !== null ? 'ok' : 'orphaned'),
  canComment: () => maybeSession()?.canComment ?? false,
  canSendToAgent: () => canSendComment(maybeSession(), useAgentActivity.getState()),
  canRemove: () => maybeSession()?.canRemoveComments ?? false,
  agentName: () => useAgentActivity.getState().name,
  agentWakesIdle: () => useAgentActivity.getState().wakesIdle,
  agentUnowned: () => useAgentActivity.getState().unowned,
  viewerName: () => maybeSession()?.viewer.name ?? uiText('You'),
  noun: 'dashboard',
  maxThreads: MAX_THREADS,
  reveal: (anchor) => revealTarget(anchor.selector),
  wholeArtifact: () => ({ selector: '', label: WHOLE_ARTIFACT_LABEL }),
  parksDrafts: true,
  place: dashboardPlace,
  annotate: dashboardAnnotate,
});

export const useComments = pageComments.store;

let hovered: Element | null = null;
let picked: Element | null = null;
let flashTimer: ReturnType<typeof setTimeout> | undefined;

function hover(el: Element | null): void {
  if (hovered === el) return;
  hovered?.removeAttribute(HOVER_ATTR);
  hovered = el;
  hovered?.setAttribute(HOVER_ATTR, '');
}

function pick(el: Element | null): void {
  clearTimeout(flashTimer);
  picked?.removeAttribute(PICKED_ATTR);
  picked = el;
  picked?.setAttribute(PICKED_ATTR, '');
}

/** Scrolls a target into view and outlines it for a moment. */
export function revealTarget(selector: string): void {
  const el = findTarget(document, selector);
  if (el === null) return;
  showPanelOf(el);
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  pick(el);
  flashTimer = setTimeout(() => {
    if (picked === el && useComments.getState().draft === null) pick(null);
  }, FLASH_MS);
}

/**
 * Turns comment mode on (only for someone who may comment) or off. Off goes through the annotation tools, which ask
 * first ("Keep editing" / "Discard") when marks are not posted.
 */
export function setCommentMode(on: boolean): void {
  if (on && !pageComments.canComment()) return;
  if (!on && useComments.getState().on && pageComments.annotate) pageComments.annotate.requestClose();
  else useComments.getState().setOn(on);
}

function reportToShell(): void {
  const { available, on, listOpen, threads } = useComments.getState();
  setShellReport({
    comments: { available, on, open: listOpen, count: openMessageCount(threads), pageButton: false, ...(pageComments.annotate ? { annotate: true } : {}) },
  });
}

function composeAt(target: NonNullable<ReturnType<typeof readTarget>>, selection?: string): void {
  const state = useComments.getState();
  if (!state.available || !pageComments.canComment()) return;
  hover(null);
  pick(target.el);
  const { label, detail } = describeTarget(target);
  state.setActive(null);
  state.setDraft({ selector: target.anchor, label, detail: selection ? detail + '\\n' + selection : detail });
}

/** Start one comment from the selection toolbar, without changing how the next page click works. */
export function commentHere(element: Element, selection?: string): void {
  const target = readTarget(element, window);
  if (target) composeAt(target, selection);
}

/** A press in the page's scroller (not its scrollbar, not the editor's chrome over it): where marks may be drawn. */
function onContent(event: MouseEvent): boolean {
  const target = event.composedPath()[0] ?? event.target;
  if (!(target instanceof Element)) return false;
  const content = target.closest<HTMLElement>(CONTENT);
  if (content === null || target.closest('[data-uncommentable], [data-comment-pass]') !== null) return false;
  const box = content.getBoundingClientRect();
  return event.clientX - box.left < content.clientWidth && event.clientY - box.top < content.clientHeight;
}

/** A press as the annotation tools take it: in the layer's pixels (the window's), with Shift and its pointer. */
const pressOf = (event: MouseEvent): AnnotatePress => {
  const pointer = 'pointerId' in event ? { pointerId: (event as PointerEvent).pointerId, pointerType: (event as PointerEvent).pointerType, primary: (event as PointerEvent).isPrimary } : {};
  return { x: event.clientX, y: event.clientY, shift: event.shiftKey, coarse: (event as PointerEvent).pointerType === 'touch', ...pointer };
};

/** Sets the pointer the annotation tools want over the page (`null`: the comment crosshair). */
function setCursor(cursor: string | null): void {
  if (cursor === null) document.documentElement.style.removeProperty(CURSOR_PROPERTY);
  else document.documentElement.style.setProperty(CURSOR_PROPERTY, cursor);
}

/** Comment mode's presses on the page, its hover outline and its keys. */
function watchPage(): () => void {
  const annotate = pageComments.annotate;
  /** The press the annotation tools took (its pointer, and where it was last), from down to up. */
  let marking: { pointerId: number; mouse: boolean; last: AnnotatePress } | null = null;
  /** The tools took the last press: its mouse events and click are theirs too. */
  let tookPress = false;
  const giveUp = (): void => {
    if (marking === null) return;
    // A stroke or shape is kept as far as it got; a mark being moved goes back.
    const last = marking.last;
    marking = null;
    annotate?.cancel(last);
  };
  const press = (event: MouseEvent): void => {
    const { on } = useComments.getState();
    if (!on || event.button !== 0 || opensPanel(event)) return;
    if (event.type === 'pointerdown') {
      tookPress = false;
      const pointer = event as PointerEvent;
      if (marking !== null && pointer.pointerId !== marking.pointerId) return giveUp();
      const at = pressOf(event);
      if (annotate && pageComments.canComment() && onContent(event) && annotate.pointerDown(at)) {
        marking = { pointerId: pointer.pointerId, mouse: pointer.pointerType === 'mouse', last: at };
        tookPress = true;
        hover(null);
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const content = document.querySelector<HTMLElement>(CONTENT);
        // The pointer stays with the page while the mark is drawn, over a frame the page embeds too.
        try {
          content?.setPointerCapture(pointer.pointerId);
        } catch {
          // A pointer already gone.
        }
        // Nothing took focus (the press's default is prevented): the page does, so the tools' keys reach this page
        // and not a field or the page framing it. A label being typed keeps it.
        if (!annotate.store.getState().text) content?.focus({ preventScroll: true });
        return;
      }
    } else if (tookPress) {
      // The mouse events and the click of a press the tools took are theirs.
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.type === 'click') tookPress = false;
      return;
    }
    if (event.type === 'dblclick' && annotate && onContent(event) && annotate.doubleClick(pressOf(event))) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      return;
    }
    const target = readTarget(event.target, window, { x: event.clientX, y: event.clientY });
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (event.type !== 'click') return;
    composeAt(target);
  };
  let frame = 0;
  const move = (event: PointerEvent): void => {
    if (marking !== null) {
      if (event.pointerId !== marking.pointerId) return;
      // The button came up out of sight (another window took the release): the press ends as a release would.
      if (marking.mouse && (event.buttons & 1) === 0) {
        marking = null;
        annotate?.pointerUp(pressOf(event));
        return;
      }
      // The page under a mark being drawn does not see the pointer (no tooltips, no drags of its own).
      event.stopPropagation();
      event.stopImmediatePropagation();
      for (const each of event.getCoalescedEvents?.() ?? [event]) {
        marking.last = pressOf(each);
        annotate?.pointerMove(marking.last);
      }
      return;
    }
    const { on, draft } = useComments.getState();
    const cursor = on && annotate && onContent(event) ? annotate.cursorAt(pressOf(event)) : null;
    setCursor(cursor);
    // Over a mark, or with a drawing tool in hand, nothing is outlined.
    if (!on || draft !== null || event.buttons !== 0 || cursor !== null || (annotate && annotate.store.getState().tool !== 'pick')) return hover(null);
    const { clientX, clientY, target } = event;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => hover(pickElement(target, window, { x: clientX, y: clientY })));
  };
  const up = (event: PointerEvent): void => {
    if (marking === null || event.pointerId !== marking.pointerId) return;
    marking = null;
    event.stopPropagation();
    annotate?.pointerUp(pressOf(event));
  };
  const cancel = (event: PointerEvent): void => {
    // The browser took the pointer: a stroke or a shape is kept where it got to, a move goes back.
    if (marking === null || event.pointerId !== marking.pointerId) return;
    marking = null;
    annotate?.cancel(pressOf(event));
  };
  /** The tools' keys, before the page's: tool letters, undo and redo, the arrows, Delete, Return, and Esc. */
  const toolKey = (event: KeyboardEvent): void => {
    if (!annotate || event.defaultPrevented || !useComments.getState().on || isComposingKey(event)) return;
    if (inField(event.composedPath()[0] ?? event.target)) return;
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const taken = event.key === 'Escape' ? annotate.escape() : annotate.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
    if (!taken) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };
  const key = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isComposingKey(event) || inField(event.target)) return;
    const { on, draft, active } = useComments.getState();
    if (event.key === 'Escape') {
      if (!on || draft !== null || active !== null || event.repeat) return;
      setCommentMode(false);
    } else if ((event.key === 'c' || event.key === 'C') && !event.shiftKey && !event.repeat) {
      if (draft !== null || document.querySelector(EDIT_TOOL_ON) !== null) return;
      setCommentMode(!on);
    } else return;
    event.preventDefault();
  };
  // The release of a press the tools took goes to them before the page's press handling swallows it.
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  for (const type of PRESS_EVENTS) window.addEventListener(type, press, true);
  window.addEventListener('pointermove', move, { capture: true, passive: true });
  window.addEventListener('keydown', toolKey, true);
  window.addEventListener('keydown', key);
  return () => {
    cancelAnimationFrame(frame);
    setCursor(null);
    for (const type of PRESS_EVENTS) window.removeEventListener(type, press, true);
    window.removeEventListener('pointermove', move, { capture: true });
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('keydown', toolKey, true);
    window.removeEventListener('keydown', key);
  };
}

/**
 * Starts comments: loads the threads and follows changes (the `?comment=`
 * thread opens), handles comment mode on the page and the Shell's comment
 * commands. Returns a stop function.
 */
export function startComments(): () => void {
  const capability = maybeSession()?.comments ?? null;
  const stops: (() => void)[] = [];
  const open = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('comment');
  void pageComments.start(capability, open);
  stops.push(() => pageComments.stop());
  if (capability !== null) stops.push(watchPage());
  stops.push(
    useComments.subscribe((state, previous) => {
      if (state.on !== previous.on) {
        setCommenting(state.on);
        document.documentElement.toggleAttribute(MODE_ATTR, state.on);
        document.documentElement.toggleAttribute(HOST_MODE_ATTR, state.on);
        if (!state.on) {
          hover(null);
          pick(null);
          setCursor(null);
        }
      }
      if (state.draft === null && previous.draft !== null) pick(null);
      if (state.on !== previous.on || state.threads !== previous.threads || state.listOpen !== previous.listOpen || state.available !== previous.available)
        reportToShell();
    }),
  );
  stops.push(
    onShellCommand((command) => {
      if (command.cmd === 'comments_mode') {
        const on = command.on ?? (command.tool ? true : !useComments.getState().on);
        setCommentMode(on);
        if (on && command.tool && useComments.getState().on) pageComments.annotate?.setTool(command.tool);
      }
      else if (command.cmd === 'comments_list') useComments.getState().setListOpen(command.open ?? !useComments.getState().listOpen);
    }),
  );
  reportToShell();
  return () => {
    for (const stop of stops.reverse()) stop();
    hover(null);
    pick(null);
    setCommenting(false);
    document.documentElement.removeAttribute(MODE_ATTR);
    document.documentElement.removeAttribute(HOST_MODE_ATTR);
    setShellReport({ comments: undefined });
  };
}
