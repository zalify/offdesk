/**
 * Binds the agent-work follower (`createFollower` in `@openartifactsai/editor-kit`) to the editor: the agent's
 * busy status, canvas.json changes from elsewhere, the camera, the page, and
 * the viewer's touches on the canvas. `useFollow` is what the chip renders.
 */

import { boardsOnPage, notesOnPage, type Rect } from '@openartifactsai/design-core';
import { createFollower, IDLE_FOLLOW, type Follower, type FollowState } from '@openartifactsai/editor-kit';
import { useSyncExternalStore } from 'react';
import { noteBounds } from '../lib/notes.ts';
import { useDocument } from '../state/document.ts';
import { MIN_ZOOM, useView, type Camera } from '../state/view.ts';
import { useAgent } from './agent.ts';
import { stopFollowingPeer } from './peer-follow.ts';
import { glideTo, haltGlide, viewportSize } from './viewport.ts';

/** Height of an artboard's title above it, framed with the artboard. */
const TITLE_HEIGHT = 28;

let follower: Follower | null = null;
/** The page being turned to reach a place the agent shows: that turn keeps following. */
let turningTo: string | null | undefined;
/** Chip subscribers; they outlive the follower, which starts after the first render. */
const listeners = new Set<() => void>();

/** Note keys start with this, so notes count as minor items. */
const NOTE_KEY_PREFIX = '#';

/** Boxes on the current page: artboards by path, notes by `#` + id. */
function pageBoxes(): Map<string, Rect> {
  const { canvas } = useDocument.getState();
  const { page } = useView.getState();
  const out = new Map<string, Rect>();
  for (const path of boardsOnPage(canvas, page)) {
    const entry = canvas.boards[path]!;
    out.set(path, { x: entry.x, y: entry.y - TITLE_HEIGHT, w: entry.w, h: entry.h + TITLE_HEIGHT });
  }
  for (const id of notesOnPage(canvas, page)) out.set(NOTE_KEY_PREFIX + id, noteBounds(canvas.notes[id]!));
  return out;
}

/** True when a key press is only a modifier. */
const modifierOnly = (key: string) => key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta' || key === 'CapsLock';

/** Starts following. Runs once, after the project has loaded. */
export function startFollow(): () => void {
  if (follower) return () => undefined;
  const instance = createFollower({
    now: () => performance.now(),
    after(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    boxes: pageBoxes,
    minor: (key) => key.startsWith(NOTE_KEY_PREFIX),
    screen: () => ({ w: viewportSize.width, h: viewportSize.height }),
    camera: () => useView.getState().camera,
    go: (camera) => {
      // Following moves the camera over the whole page, so not in Prototype view.
      const view = useView.getState();
      if (view.mode === 'canvas' && !view.screen) glideTo(camera);
    },
    halt: haltGlide,
    minZoom: MIN_ZOOM,
  });
  follower = instance;
  const offState = instance.subscribe(() => {
    for (const listener of listeners) listener();
  });
  instance.working(useAgent.getState().status.busy);

  const offAgent = useAgent.subscribe((state, previous) => {
    if (state.status.busy !== previous.status.busy) instance.working(state.status.busy);
  });
  const offView = useView.subscribe((state, previous) => {
    if (state.page !== previous.page) {
      if (turningTo !== undefined && state.page === turningTo) instance.turned();
      else instance.paged();
      turningTo = undefined;
    }
    else if (state.camera !== previous.camera) instance.viewChanged();
  });

  // A press, wheel or key on the canvas is the viewer taking over.
  const onCanvas = (target: EventTarget | null) => target instanceof Element && target.closest('[data-canvas-surface]') !== null;
  const press = (event: Event): void => {
    if (onCanvas(event.target)) instance.touched();
  };
  // Keys typed into a field (the composer, a panel) or pressed on the chip do not.
  const key = (event: KeyboardEvent): void => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('[data-follow-chip]'))) return;
    if (!modifierOnly(event.key)) instance.touched();
  };
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('wheel', press, { capture: true, passive: true });
  window.addEventListener('keydown', key, true);

  return () => {
    offState();
    offAgent();
    offView();
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('wheel', press, true);
    window.removeEventListener('keydown', key, true);
    instance.dispose();
    follower = null;
  };
}

/** canvas.json changed from elsewhere (called by sync after the merge). */
export function remoteCanvasChanged(): void {
  follower?.remoteChanged();
}

/** A gesture in a playing frame or over the floating tools misses the canvas listeners. */
export function frameTouched(): void {
  if (useView.getState().mode !== 'canvas') return;
  stopFollowingPeer();
  follower?.touched();
}

/** A key pressed inside an artboard frame also takes over. */
export function frameKeyPressed(key: string): void {
  if (!modifierOnly(key)) follower?.touched();
}

/** Goes to the new work and follows again. */
export function showAgentWork(): void {
  follower?.show();
}

/** The agent asks to show a place, or no longer does. */
export function agentShowing(on: boolean): void {
  follower?.showing(on);
}

/** Glides to the shown place; false once the viewer took over. */
export function goToShownPlace(camera: Camera): boolean {
  return follower?.goShown(camera) ?? false;
}

/** A shown place may still change the view (the viewer has not taken over). */
export function mayShowPlace(): boolean {
  return follower?.mayShow() ?? false;
}

/** Turns to `page` to reach a shown place, still following. */
export function turnForShownPlace(page: string | null): void {
  turningTo = page;
  useView.getState().setPage(page);
  turningTo = undefined;
}

/** Stops following. */
export function stopFollowingAgent(): boolean {
  return follower?.stop() ?? false;
}

/** Hides the unseen count; the view stays where it is. */
export function dismissAgentWork(): void {
  follower?.dismiss();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = (): FollowState => follower?.state() ?? IDLE_FOLLOW;

/** The follower state, for the chip. */
export function useFollow(): FollowState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
