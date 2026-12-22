/**
 * Places the agent asks to show (`open-artifacts show`, the agent status's
 * `shows`): the view turns to the place's page and frames it, or the
 * smallest element showing the given text inside one artboard, once its
 * frame has drawn it. Only while the view follows the agent (services/follow):
 * a viewer who took over keeps their view. A request the page finds when it
 * opens is not acted on.
 */

import type { Rect } from '@openartifactsai/design-core';
import type { AgentView } from '@openartifactsai/runtime';
import { useDocument } from '../state/document.ts';
import { MIN_ZOOM, useView } from '../state/view.ts';
import { boxOnCanvas, showCamera, showTarget, textHolder, tidyText, TEXT_RETRY_MS, TEXT_ROOM_BELOW, TEXT_SEARCH_MS, type TextTree } from '../lib/show-view.ts';
import { useAgent } from './agent.ts';
import { agentShowing, goToShownPlace, mayShowPlace, turnForShownPlace } from './follow.ts';
import { frameOf } from './frames.ts';
import { toolbarInset, viewportSize } from './viewport.ts';
import { exitPrototype } from './prototype.ts';

/** Attributes whose words count as an element's text. */
const LABEL_ATTRIBUTES = ['alt', 'placeholder', 'aria-label', 'title'] as const;
/** Set by the renderer on an image it named itself. */
const NO_ALT_ATTRIBUTE = 'data-dc-no-alt';

/** The box an element takes up: an element with `display: contents` has none of its own, so its nearest boxed parent's. */
function boxedElement(element: Element): Element {
  let current = element;
  const view = element.ownerDocument.defaultView;
  while (current.parentElement && view?.getComputedStyle(current).display === 'contents') current = current.parentElement;
  return current;
}

/** The element tree of an artboard's document, measured in its frame of `width` × `height` px. */
function frameTree(doc: Document, width: number, height: number): TextTree<Element> {
  const boxes = new Map<Element, DOMRect>();
  const boxOf = (element: Element): DOMRect => {
    let box = boxes.get(element);
    if (!box) {
      box = boxedElement(element).getBoundingClientRect();
      boxes.set(element, box);
    }
    return box;
  };
  return {
    elements: [...doc.body.querySelectorAll('*')].filter((element) => !element.closest('script, style, template, noscript')),
    labels(element) {
      const labels: string[] = [];
      for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE) labels.push(tidyText(node.textContent ?? ''));
      for (const name of LABEL_ATTRIBUTES) {
        // The name the renderer gives an image nobody named is not words on the page.
        if (name === 'aria-label' && element.hasAttribute(NO_ALT_ATTRIBUTE)) continue;
        const value = element.getAttribute(name);
        if (value) labels.push(tidyText(value));
      }
      return labels.filter(Boolean);
    },
    parent: (element) => (element.parentElement && element.parentElement !== doc.documentElement ? element.parentElement : null),
    shown(element) {
      const box = boxOf(element);
      if (box.width <= 1 || box.height <= 1 || box.right <= 0 || box.bottom <= 0 || box.left >= width || box.top >= height) return false;
      return boxedElement(element).checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false;
    },
    size(element) {
      const box = boxOf(element);
      return box.width * box.height;
    },
  };
}

/** Where `text` shows inside artboard `path`, as a canvas rect; undefined until its frame has drawn it. */
export function textOnCanvas(path: string, text: readonly string[]): Rect | undefined {
  const entry = useDocument.getState().canvas.boards[path];
  const frame = frameOf(path);
  if (!entry || !frame) return undefined;
  try {
    const doc = frame.contentDocument;
    if (!doc?.body) return undefined;
    const holder = textHolder(frameTree(doc, frame.clientWidth, frame.clientHeight), text);
    if (!holder) return undefined;
    const box = boxedElement(holder).getBoundingClientRect();
    return boxOnCanvas({ x: box.left, y: box.top, w: box.width, h: box.height }, { w: frame.clientWidth, h: frame.clientHeight }, entry);
  } catch {
    // A frame of another origin cannot be read.
    return undefined;
  }
}

/** The request being brought into view. */
interface Showing {
  view: AgentView;
  since: number;
  /** The artboard has been framed while its text is looked for. */
  boardShown: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

let showing: Showing | null = null;

function stopTrying(): void {
  if (showing?.timer) clearTimeout(showing.timer);
  showing = null;
}

/** Frames a canvas rect for the shown place; false once the viewer took over. */
function frame(rect: Rect, below: number): boolean {
  return goToShownPlace(showCamera(rect, viewportSize, toolbarInset(), below, MIN_ZOOM));
}

/** One try at bringing the request into view; tries again shortly while its artboard or text is not there yet. */
function bringIntoView(): void {
  const run = showing;
  if (!run) return;
  run.timer = undefined;
  if (!mayShowPlace()) return stopTrying();
  const late = performance.now() - run.since > TEXT_SEARCH_MS;
  const again = (): void => {
    if (late) stopTrying();
    else run.timer = setTimeout(bringIntoView, TEXT_RETRY_MS);
  };
  const { canvas } = useDocument.getState();
  const target = showTarget(run.view, canvas, useView.getState().page);
  if (!target) return again();
  // Only a present show keeps Prototype view (it comes back when the focused view closes).
  if (!target.present) exitPrototype(true);
  if (target.page !== useView.getState().page) turnForShownPlace(target.page);
  const view = useView.getState();
  if (target.present && target.board) {
    if (view.mode !== 'focused' || view.focused !== target.board) view.focus(target.board);
    return stopTrying();
  }
  if (view.mode === 'focused') view.focus(null);
  if (target.board && target.text) {
    const found = textOnCanvas(target.board, target.text);
    if (found) {
      frame(found, TEXT_ROOM_BELOW);
      return stopTrying();
    }
    // The artboard first, so its frame draws while the text is looked for.
    if (!run.boardShown) {
      run.boardShown = true;
      const entry = canvas.boards[target.board]!;
      if (!frame({ x: entry.x, y: entry.y, w: entry.w, h: entry.h }, 0)) return stopTrying();
    }
    return again();
  }
  if (target.area) frame(target.area, 0);
  stopTrying();
}

/** Starts acting on the places the agent shows. Runs once, after following started. */
export function startShowing(): () => void {
  const act = (view: AgentView | undefined): void => {
    stopTrying();
    agentShowing(view !== undefined);
    if (!view) return;
    showing = { view, since: performance.now(), boardShown: false };
    bringIntoView();
  };
  const off = useAgent.subscribe((state, previous) => {
    const view = state.status.shows;
    if (view?.n === previous.status.shows?.n) return;
    if (view && view.n === state.shownBefore) return;
    act(view);
  });
  return () => {
    off();
    stopTrying();
  };
}
