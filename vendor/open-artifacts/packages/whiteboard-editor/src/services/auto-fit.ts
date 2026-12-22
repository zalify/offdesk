/**
 * Auto-fit: until the viewer first presses, types or scrolls on the page,
 * or something other than a fit moves the view, the camera keeps the whole
 * board in view. That covers the first open and the agent's claimed areas
 * and new items as it adds them. A tab that restored its own remembered
 * camera never auto-fits, and neither does one following someone.
 *
 * On a small or touch screen a fit that would make the board too small to
 * read opens close up instead (`lib/compact-view.ts`), unless the agent is
 * working in claimed areas.
 *
 * A fit happens only when the content outgrows the box last fitted or the
 * view changed its size since, so a board that only changes
 * inside its bounds keeps a steady view, and a page that opened in a pane
 * still settling its size ends up fitted to the size it settles on.
 */

import { elementBounds, unionBounds, type Box } from '@openartifactsai/whiteboard-core';
import { fitRect } from '../lib/camera.ts';
import { COMPACT_ZOOM, compactCamera, isCompactScreen } from '../lib/compact-view.ts';
import { claimFrame } from '../collab/claim-frames.ts';
import { useBoard } from '../state/board.ts';
import { useCamera, zoomRange } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { usePresence } from '../state/presence.ts';
import { turnActive } from './agent-turn.ts';
import { contentBounds } from './navigation.ts';
import { fitTo, setCamera } from './viewport.ts';

/** A view's size. */
interface ViewShape {
  width: number;
  height: number;
  /** Room the chrome takes at the view's edges (a list docked at the side). */
  insets?: { top: number; right: number; bottom: number; left: number };
}

/** Whether `inner` lies within `outer`. */
function contains(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

/** Whether the view's size, or the room the chrome leaves in it, differs. */
function viewChanged(a: ViewShape, b: ViewShape): boolean {
  const [x, y] = [a.insets, b.insets];
  const sameRoom = x === y || (x !== undefined && y !== undefined && x.top === y.top && x.right === y.right && x.bottom === y.bottom && x.left === y.left);
  return a.width !== b.width || a.height !== b.height || !sameRoom;
}

/** The part of the board the view shows, clear of the chrome. */
function shownBox(view: { camera: { x: number; y: number; zoom: number }; width: number; height: number; insets: { top: number; bottom: number } }): Box {
  const { camera, width, height, insets } = view;
  return { x: camera.x, y: camera.y + insets.top / camera.zoom, w: width / camera.zoom, h: Math.max(1, height - insets.top - insets.bottom) / camera.zoom };
}

/** The box that holds everything on the board, the agent's claimed areas included. */
function boardBox(): Box | undefined {
  const content = useBoard.getState().board.content;
  const measures = currentMeasures();
  const claims = (content.claimed ?? []).map((claim) => claimFrame(claim, content.elements, measures));
  return unionBounds([contentBounds(content.elements, measures), ...claims].filter((box): box is Box => box !== undefined));
}

/** The close-up view when a fit of `box` would be too small to read on this screen; undefined to fit as usual. */
function closeUpView(box: Box) {
  const content = useBoard.getState().board.content;
  if ((content.claimed ?? []).length > 0 || (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-frame-capture'))) return undefined;
  const { width, height, insets } = useCamera.getState();
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
  if (!isCompactScreen(width, coarse)) return undefined;
  if (fitRect(box, width, height, { insets, minZoom: zoomRange().min }).zoom >= COMPACT_ZOOM) return undefined;
  const measures = currentMeasures();
  const items: Box[] = [];
  const solid: Box[] = [];
  for (const element of content.elements) {
    const bounds = elementBounds(element, measures);
    if (bounds === undefined) continue;
    items.push(bounds);
    if (element.type !== 'container' && element.type !== 'arrow' && !(element.type === 'shape' && element.hollow === true)) solid.push(bounds);
  }
  return compactCamera(items, solid, { width, height, top: insets.top, bottom: insets.bottom });
}

/**
 * Starts fitting the view to the board. `ownView`: this tab restored a
 * camera of its own, which it keeps. Returns a function that stops.
 */
export function startAutoFit({ ownView }: { ownView: boolean }): () => void {
  /** The box last fitted; undefined until the first fit. */
  let fitted: Box | undefined;
  /** The view's size at the last fit. */
  let fittedView: ViewShape = { width: 0, height: 0 };
  /** A fit has been made with elements on the board (not only claims). */
  let fittedElements = false;
  /** The viewer pressed, typed or scrolled, or the view was moved: it is theirs from now on. */
  let interacted = false;
  /** A fit is moving the camera right now. */
  let fitting = false;

  const fit = (): void => {
    const camera = useCamera.getState();
    if (camera.width <= 1 || camera.height <= 1) return;
    if (usePresence.getState().following !== null) return;
    const hasElements = useBoard.getState().board.content.elements.length > 0;
    // Once a fit covered elements, only the viewer's own input stops fitting;
    // before that, a remembered view does.
    if (fitted !== undefined && (fittedElements || !hasElements) ? interacted : ownView) return;
    const box = boardBox();
    if (box === undefined) return;
    fittedElements ||= hasElements;
    if (fitted !== undefined && contains(fitted, box) && !viewChanged(camera, fittedView)) return;
    // While the agent works in a turn, the view stays put as long as everything is still in it (a resized view still refits).
    if (fitted !== undefined && hasElements && turnActive() && !viewChanged(camera, fittedView) && contains(shownBox(camera), box)) {
      fitted = box;
      return;
    }
    fitted = box;
    fittedView = { width: camera.width, height: camera.height, insets: camera.insets };
    fitting = true;
    try {
      const closeUp = closeUpView(box);
      if (closeUp === undefined) fitTo(box);
      else setCamera(closeUp);
    } finally {
      fitting = false;
    }
  };

  const stopCamera = useCamera.subscribe((state, previous) => {
    if (viewChanged(state, previous)) fit();
    else if (state.camera !== previous.camera && !fitting && fitted !== undefined) interacted = true;
  });
  const takeOver = (): void => {
    interacted = true;
  };
  const viewerInput = ['pointerdown', 'keydown', 'wheel'] as const;
  for (const type of viewerInput) window.addEventListener(type, takeOver, { capture: true, passive: true });
  const stopBoard = useBoard.subscribe((state, previous) => {
    if (state.board.content !== previous.board.content) fit();
  });
  fit();
  return () => {
    for (const type of viewerInput) window.removeEventListener(type, takeOver, { capture: true });
    stopCamera();
    stopBoard();
  };
}
