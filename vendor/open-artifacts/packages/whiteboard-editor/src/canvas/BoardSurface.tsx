/**
 * The board surface: the viewport element. It measures itself, wires
 * wheel/trackpad/pinch gestures, applies the camera to the board layer and
 * routes each press to the active tool's gesture (see `tools/gesture.ts`).
 *
 * Layers, back to front: paper, grid, the camera layer (elements, in board
 * units) and the screen-space overlay (handles, cursors, pins).
 */

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { installRightDragPan } from '@openartifactsai/editor-kit';
import { cameraLayerTransform, panBy } from '../lib/camera.ts';
import { nibCursor } from '../lib/nib-cursor.ts';
import { aimPress } from '../services/aim.ts';
import { areaChoicePress } from '../services/commenting.ts';
import { useCommentCursor } from '../collab/comment-cursor.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { usePreferences } from '../state/preferences.ts';
import { useTheme } from '../state/theme.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { attachViewportGestures } from '../services/viewport.ts';
import { resizeView, watchHeldPointers } from '../services/resize-view.ts';
import { installGrowingNotes } from '../services/growing-notes.ts';
import { installEditFieldUndo } from '../services/edit-field-undo.ts';
import { editCoalesceKey } from '../elements/TextEditor.tsx';
import { installTypeIntoSelected } from '../services/type-into-selected.ts';
import { installPalmRejection } from '../services/palm-rejection.ts';
import { installFingerTaps } from '../services/finger-taps.ts';
import { edgeScroller } from '../tools/edge-scroll.ts';
import { sampleOf, toolPress, type Gesture } from '../tools/gesture.ts';
import { panGesture } from '../tools/hand.ts';
import { eraserPress } from '../tools/eraser.ts';
import { isPenEraser } from '../tools/pen-input.ts';
import { installToolbarDrag } from '../tools/toolbar-drag.ts';
import { Grid } from './Grid.tsx';
import { PlaceGhost } from './PlaceGhost.tsx';
import { useNotePeel } from './note-peel.ts';
import { boardGestureCanceller, surfaceRef } from './surface.ts';
import { paintCursor } from '../services/drawing-paint.ts';
import { useDrawingPaint } from '../state/drawing-paint.ts';

export { surfaceRef } from './surface.ts';

/** Props of {@link BoardSurface}. */
export interface BoardSurfaceProps {
  /** The element layer, in board units. */
  elements?: ReactNode;
  /** Other content in board units, above the elements. */
  children?: ReactNode;
  /** Content in screen units, above the board. */
  overlay?: ReactNode;
}

/** The board's viewport. */
export function BoardSurface({ elements, children, overlay }: BoardSurfaceProps) {
  const surface = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const tool = useTool((state) => effectiveTool(state));
  const commenting = useTool((state) => state.commentMode);
  const commentCursor = useCommentCursor(commenting);
  // The board fades in once, when it is first shown.
  const arrives = useBoard((state) => state.revealed);
  // Flowing arrows stand still when the viewer turned "Animate lines" off (elements.css).
  const stillLines = usePreferences((state) => !state.animateLines);
  const spacePan = useTool((state) => state.commentMode && state.handOverride);
  // Size.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    surfaceRef.current = element;
    const measure = (): void => {
      const bounds = element.getBoundingClientRect();
      resizeView(bounds.width, bounds.height);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    const stopWatching = watchHeldPointers();
    const stopTypingIn = installTypeIntoSelected(element);
    const stopGrowingNotes = installGrowingNotes();
    const stopEditFieldUndo = installEditFieldUndo(editCoalesceKey);
    return () => {
      stopWatching();
      stopTypingIn();
      stopGrowingNotes();
      stopEditFieldUndo();
      observer.disconnect();
      if (surfaceRef.current === element) surfaceRef.current = null;
    };
  }, []);

  // The camera transform, applied without re-rendering.
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    const apply = (): void => {
      const { camera } = useCamera.getState();
      element.style.transform = cameraLayerTransform(camera, window.devicePixelRatio || 1);
      element.toggleAttribute('data-wb-zoomed-out', camera.zoom < 1);
    };
    apply();
    return useCamera.subscribe((state, previous) => {
      if (state.camera !== previous.camera) apply();
    });
  }, []);

  // Wheel, trackpad and pinch; a pinch cancels the one-finger gesture in progress.
  const active = useRef<{ pointerId: number; pointerType: string; gesture: Gesture; edges?: ReturnType<typeof edgeScroller> } | null>(null);
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    return attachViewportGestures({
      element,
      onGestureStart: () => {
        active.current?.edges?.stop();
        active.current?.gesture.cancel?.();
        active.current = null;
      },
    });
  }, []);

  // Palms resting on the screen while a stylus writes; a stylus going down stops what fingers were doing.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    return installPalmRejection(element, () => {
      const current = active.current;
      if (current?.pointerType !== 'touch') return;
      active.current = null;
      current.edges?.stop();
      current.gesture.cancel?.();
    });
  }, []);

  useEffect(() => {
    const element = surface.current;
    return element ? installFingerTaps(element) : undefined;
  }, []);

  // Press → gesture routing.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const onDown = (event: PointerEvent): void => {
      if (active.current || element.dataset.wbPinching !== undefined) return;
      // Only presses on the board itself; chrome inside the surface opts out.
      if (event.target instanceof Element && event.target.closest('[data-wb-chrome],[data-no-pan]')) return;
      const sample = sampleOf(event, element);
      const middle = event.button === 1;
      // A stylus's eraser end presses with its own button.
      const eraser = isPenEraser(event);
      if (event.button !== 0 && !middle && !eraser) return;
      const name = middle ? 'hand' : effectiveTool();
      const gesture = eraser ? eraserPress(sample) : middle ? panGesture(sample) : (areaChoicePress(sample) ?? aimPress(sample) ?? toolPress(name)?.(sample) ?? null);
      if (!gesture) return;
      event.preventDefault();
      // preventDefault keeps focus where it was; a press on the board still takes it from a field in a panel. After the
      // press has been dispatched, as a browser moves focus, so an open panel sees the press before it loses focus; and
      // only if nothing has moved focus since (a cell editor, a picker the press opened). From the page's body there is
      // no panel to wait for, and the board takes it at once: a key pressed right after reaches the board, not the body.
      const before = document.activeElement;
      if (!middle && (before === null || before === document.body)) element.focus({ preventScroll: true });
      else if (!middle && !element.contains(before)) {
        setTimeout(() => {
          if (document.activeElement === before) element.focus({ preventScroll: true });
        });
      }
      active.current = { pointerId: event.pointerId, pointerType: event.pointerType, gesture, edges: edgeScroller(element, gesture, event) };
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        /* synthetic events cannot be captured */
      }
    };
    const onMove = (event: PointerEvent): void => {
      const current = active.current;
      if (!current || current.pointerId !== event.pointerId) return;
      // The release happened where the surface could not hear it (see onLost).
      if (event.pointerType === 'mouse' && event.buttons === 0) return onUp(event);
      current.edges?.track(event);
      // Coalesced events keep pen strokes smooth at high pointer rates.
      const events = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
      for (const each of events.length ? events : [event]) current.gesture.move?.(sampleOf(each, element));
      if (current.gesture.predict && typeof event.getPredictedEvents === 'function') current.gesture.predict(event.getPredictedEvents().map((each) => sampleOf(each, element)));
    };
    const onUp = (event: PointerEvent): void => {
      const current = active.current;
      if (!current || current.pointerId !== event.pointerId) return;
      active.current = null;
      current.edges?.stop();
      // Releasing the middle button after a pan must not paste (Linux) or start the browser's autoscroll.
      if (event.button === 1) event.preventDefault();
      current.gesture.up?.(sampleOf(event, element));
    };
    const onCancel = (event: PointerEvent): void => {
      const current = active.current;
      if (!current || current.pointerId !== event.pointerId) return;
      active.current = null;
      current.edges?.stop();
      current.gesture.cancel?.();
    };
    // Chrome can drop the capture just after the press while the button is still down (and again if taken back): the
    // gesture goes on with the surface's own events, and a move with no button down ends it if its release was missed.
    const onLost = (event: PointerEvent): void => {
      if (event.buttons === 0) onCancel(event);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !active.current) return;
      const current = active.current;
      active.current = null;
      current.edges?.stop();
      current.gesture.cancel?.();
      event.stopPropagation();
    };
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onCancel);
    element.addEventListener('lostpointercapture', onLost);
    window.addEventListener('keydown', onKey, { capture: true });
    const cancel = (): void => {
      const current = active.current;
      active.current = null;
      current?.edges?.stop();
      current?.gesture.cancel?.();
    };
    boardGestureCanceller.current = cancel;
    return () => {
      if (boardGestureCanceller.current === cancel) boardGestureCanceller.current = null;
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onCancel);
      element.removeEventListener('lostpointercapture', onLost);
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, []);

  useNotePeel(surface);

  // A tool dragged off the tool bar and dropped on the board places one there.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    return installToolbarDrag(element, () => active.current !== null);
  }, []);

  // The right button drags the board, leaving the selection alone; a right-click without travel opens the menu as before.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    return installRightDragPan(element, {
      accepts: (event) =>
        !active.current && element.dataset.wbPinching === undefined && !(event.target instanceof Element && event.target.closest('[data-wb-chrome],[data-no-pan]')),
      pan(dx, dy) {
        const state = useCamera.getState();
        state.setCamera(panBy(state.camera, dx, dy));
      },
      onPanning(panning) {
        if (panning) element.dataset.wbGrabbing = '';
        else delete element.dataset.wbGrabbing;
      },
    });
  }, []);

  // The drawing tools' pointer: the nib in hand, as wide as it draws.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    let shown = '';
    const update = (): void => {
      const { kit } = useTool.getState();
      const next = paintCursor() ?? nibCursor(kit, useCamera.getState().camera.zoom, useTheme.getState().scheme);
      if (next === shown) return;
      shown = next;
      element.style.setProperty('--wb-nib-cursor', next);
    };
    update();
    const stops = [
      useTool.subscribe((state, previous) => state.kit !== previous.kit && update()),
      useCamera.subscribe((state, previous) => state.camera.zoom !== previous.camera.zoom && update()),
      useTheme.subscribe(update),
      useDrawingPaint.subscribe((state, previous) => (state.on !== previous.on || state.kit !== previous.kit || state.colors !== previous.colors) && update()),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);

  // Pointer position for paste targets and cursor chat.
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const onMove = (event: PointerEvent): void => {
      const bounds = element.getBoundingClientRect();
      useCamera.getState().setPointer({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    };
    const onLeave = (): void => useCamera.getState().setPointer(null);
    element.addEventListener('pointermove', onMove, { passive: true });
    element.addEventListener('pointerleave', onLeave);
    return () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <div
      ref={surface}
      className={`wb-surface wb-tool-${tool}${commenting ? ' wb-commenting' : ''}`}
      // Comment mode's pointer is the comment bubble in this person's color (styles.css).
      style={commenting ? ({ '--wb-comment-cursor': commentCursor } as CSSProperties) : undefined}
      {...(spacePan ? { 'data-wb-space-pan': '' } : {})}
      {...(stillLines ? { 'data-wb-still-lines': '' } : {})}
      {...(arrives ? { 'data-wb-arrives': '' } : {})}
      tabIndex={-1}
      data-wb-region="canvas"
      data-testid="board-surface"
    >
      <Grid />
      <div ref={layer} className="wb-layer">
        {elements}
        {children}
      </div>
      <PlaceGhost surface={surface} />
      <div className="wb-overlay">{overlay}</div>
    </div>
  );
}
