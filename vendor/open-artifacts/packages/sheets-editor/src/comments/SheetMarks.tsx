/**
 * The annotation tools over the cells in comment mode: the marks of the comment being written (the kit's layer), the
 * marks of the open comment drawn again where its cells are now, the toolbar in the place of the formatting bar, and
 * the presses and keys the tools take.
 *
 * The layer fills the cells' box (`annotate.ts` maps it to the sheet's pixels). It takes the presses only while a
 * drawing tool is in hand: with the comment tool a press picks cells as before, unless it lands on a mark of the
 * comment being written, which it then selects. The wheel still scrolls the cells under it.
 */

import { annotateWord, drawMarks, isApplePlatform, isTextField, type AnnotatePress } from '@openartifactsai/editor-kit';
import { AnnotateLayer, AnnotateToolbar, MarksCanvas } from '@openartifactsai/editor-kit/react';
import type { CommentThread } from '@openartifactsai/runtime';
import { isComposingKey } from '@openartifactsai/ui';
import { useEffect, useReducer, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { isTypingInCells, markingView, watchMarkingGrid } from './annotate.ts';
import { pageComments, useComments } from './page-comments.ts';

/** Set on the page's root while the tools are out: the formatting bar gives its place to theirs. */
export const MARKING_ATTRIBUTE = 'data-annotate-marking';

/**
 * Set on the page's root while the comment being written, or the open one, carries marks: its cells are outlined
 * rather than filled, so the marks over them read first.
 */
export const QUIET_PLACE_ATTRIBUTE = 'data-comment-place-quiet';

/** A press in the layer's pixels. */
const pressIn = (
  event: { clientX: number; clientY: number; shiftKey: boolean; pointerType?: string; pointerId?: number; isPrimary?: boolean },
  page: { left: number; top: number },
): AnnotatePress => ({
  x: event.clientX - page.left,
  y: event.clientY - page.top,
  shift: event.shiftKey,
  coarse: event.pointerType === 'touch',
  ...(event.pointerId === undefined ? {} : { pointerId: event.pointerId, pointerType: event.pointerType, primary: event.isPrimary }),
});

/** Draws again when the cells scroll, zoom, move or resize. */
function useGridChanges(): void {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = watchMarkingGrid(redraw);
    window.addEventListener('resize', redraw);
    return () => {
      stop();
      window.removeEventListener('resize', redraw);
    };
  }, []);
}

/**
 * How the open comment's marks show now (`marks`, `picture`, …): the card shows the picture in their place when the
 * cells moved too far, so it is drawn again when that changes as the cells scroll, zoom or resize.
 */
export function usePostedViewKind(): string {
  return useSyncExternalStore(watchMarkingGrid, () => {
    const { active, threads } = useComments.getState();
    const thread = active === null ? undefined : threads.find((each) => each.id === active);
    return thread === undefined ? '' : (pageComments.annotate?.view(thread)?.kind ?? '');
  });
}

/** The open comment's marks, where its cells are now; the card shows the picture instead when they moved too far. */
function PostedMarks({ thread }: { thread: CommentThread }): ReactNode {
  const annotate = pageComments.annotate!;
  const view = annotate.view(thread);
  if (view?.kind !== 'marks') return null;
  return (
    <div data-comment-marks="" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <MarksCanvas draw={(ctx) => drawMarks(ctx, view.marks)} />
    </div>
  );
}

/** Keys and presses the tools take while comment mode is on, in the capture phase, ahead of the cells. */
function useToolKeysAndPresses(): void {
  useEffect(() => {
    const annotate = pageComments.annotate;
    if (!annotate) return;
    const isOn = (): boolean => useComments.getState().on && annotate.ready();
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !isOn() || isComposingKey(event)) return;
      const target = event.composedPath()[0] ?? event.target;
      // The cells keep a field focused while nothing is typed in it: its keys are the tools' until a cell is edited.
      const cellsField = target instanceof Element && target.matches('.sheet-cell-editor') && !isTypingInCells();
      if ((isTextField(target) && !cellsField) || (target instanceof Element && target.closest('[role="dialog"],[role="menu"],[role="alertdialog"]'))) return;
      const apple = isApplePlatform();
      const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const taken = event.key === 'Escape' ? annotate.escape() : annotate.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
      if (!taken) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // With the comment tool, a press on a mark of the comment being written takes it up (to move, resize, recolour).
    let dragging: { pointerId: number; page: { left: number; top: number } } | null = null;
    const onPointerDown = (event: PointerEvent): void => {
      if (!isOn() || annotate.store.getState().tool !== 'pick' || event.button !== 0) return;
      const view = markingView();
      if (view === null) return;
      const press = pressIn(event, view.page);
      if (press.x < 0 || press.y < 0 || press.x > view.page.width || press.y > view.page.height) return;
      if (annotate.cursorAt(press) === null) return;
      if (!annotate.pointerDown(press)) return;
      dragging = { pointerId: event.pointerId, page: view.page };
      event.preventDefault();
      event.stopPropagation();
    };
    const onPointerMove = (event: PointerEvent): void => {
      if (dragging === null || event.pointerId !== dragging.pointerId) return;
      annotate.pointerMove(pressIn(event, dragging.page));
      event.stopPropagation();
    };
    const onPointerUp = (event: PointerEvent): void => {
      if (dragging === null || event.pointerId !== dragging.pointerId) return;
      const page = dragging.page;
      dragging = null;
      if (event.type === 'pointercancel') annotate.cancel(pressIn(event, page));
      else annotate.pointerUp(pressIn(event, page));
      event.stopPropagation();
    };
    const onDoubleClick = (event: MouseEvent): void => {
      if (!isOn()) return;
      const view = markingView();
      if (view === null || !annotate.doubleClick(pressIn(event, view.page))) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    window.addEventListener('dblclick', onDoubleClick, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
      window.removeEventListener('dblclick', onDoubleClick, true);
    };
  }, []);
}

/** The layer that takes a drawing tool's presses over the cells. */
function DrawingSurface({ page }: { page: { left: number; top: number; width: number; height: number } }): ReactNode {
  const annotate = pageComments.annotate!;
  const ref = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const local = (event: React.PointerEvent | React.MouseEvent): ReturnType<typeof pressIn> => {
    const box = ref.current?.getBoundingClientRect() ?? { left: page.left, top: page.top };
    const pointer = 'pointerId' in event ? { pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary } : { pointerType: 'mouse' };
    return pressIn({ clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey, ...pointer }, box);
  };
  return (
    <div
      ref={ref}
      data-annotate-surface=""
      // A surface of its own while a drawing tool is in hand: a Tab stop whose keys (Enter, the arrows) draw and move marks.
      role="application"
      aria-roledescription={annotateWord('layer')}
      aria-label={annotateWord('tools')}
      tabIndex={0}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'auto', touchAction: 'none', cursor: 'crosshair', outline: 'none' }}
      onPointerDown={(event) => {
        if (event.button !== 0 || pointer.current !== null) return;
        if (!annotate.pointerDown(local(event))) return;
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const cursor = annotate.cursorAt(local(event));
        event.currentTarget.style.cursor = cursor ?? 'crosshair';
        if (pointer.current !== event.pointerId) return;
        for (const each of event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent]) annotate.pointerMove(pressIn(each, ref.current?.getBoundingClientRect() ?? page));
      }}
      onPointerUp={(event) => {
        if (pointer.current !== event.pointerId) return;
        pointer.current = null;
        annotate.pointerUp(local(event));
      }}
      onPointerCancel={(event) => {
        if (pointer.current !== event.pointerId) return;
        pointer.current = null;
        // The browser took the pointer: a stroke is kept where it got to, a mark being moved goes back.
        annotate.cancel(local(event));
      }}
      onLostPointerCapture={(event) => {
        if (pointer.current !== event.pointerId) return;
        pointer.current = null;
        // A mouse let go out of sight ends the stroke as a release would; any other pointer was taken away.
        if (event.pointerType === 'mouse') annotate.pointerUp(local(event));
        else annotate.cancel(local(event));
      }}
      onWheel={(event) => {
        // The grid takes pinches directly. Forward only ordinary scrolling under the marks.
        if (event.ctrlKey || event.metaKey) return;
        const cells = document.querySelector('.sheet-grid');
        if (cells?.dispatchEvent(new WheelEvent('wheel', event.nativeEvent)) === false) event.preventDefault();
      }}
    />
  );
}

/** The annotation tools over the cells, while comment mode is on (and the open comment's marks, whenever one is open). */
export function SheetMarks(): ReactNode {
  const annotate = pageComments.annotate;
  const on = useComments((state) => state.on);
  const active = useComments((state) => state.active);
  const threads = useComments((state) => state.threads);
  const tool = annotate ? annotate.store((state) => state.tool) : 'pick';
  const shown = annotate ? annotate.store((state) => state.shown) : null;
  const draft = useComments((state) => state.draft);
  // The marks drawn change with the history.
  if (annotate) annotate.store((state) => state.history);
  const activeThread = active === null ? undefined : threads.find((thread) => thread.id === active);
  const quiet = (draft !== null && annotate?.pending() === true) || (activeThread?.messages[0]?.annotation?.marks.length ?? 0) > 0;
  useEffect(() => {
    document.documentElement.toggleAttribute(QUIET_PLACE_ATTRIBUTE, quiet);
    return () => document.documentElement.removeAttribute(QUIET_PLACE_ATTRIBUTE);
  }, [quiet]);
  useGridChanges();
  useToolKeysAndPresses();
  const view = markingView();
  const marking = annotate !== undefined && on && pageComments.canComment() && view !== null;
  useEffect(() => {
    document.documentElement.toggleAttribute(MARKING_ATTRIBUTE, marking);
    return () => document.documentElement.removeAttribute(MARKING_ATTRIBUTE);
  }, [marking]);
  if (annotate === undefined || view === null) return null;
  const posted = [active, shown]
    .filter((id, index, all): id is string => id !== null && all.indexOf(id) === index)
    .map((id) => threads.find((thread) => thread.id === id))
    .filter((thread): thread is CommentThread => thread !== undefined && !pageComments.isWhole(thread));
  const { page } = view;
  return (
    <>
      <div
        data-sheet-marks=""
        style={{ position: 'fixed', left: page.left, top: page.top, width: page.width, height: page.height, pointerEvents: 'none', overflow: 'hidden', zIndex: 44 }}
      >
        {posted.map((thread) => (
          <PostedMarks key={thread.id} thread={thread} />
        ))}
        {marking ? <AnnotateLayer annotate={annotate} /> : null}
        {marking && tool !== 'pick' ? <DrawingSurface page={page} /> : null}
      </div>
      {marking ? (
        <div className="sheet-annotate-toolbar" style={{ left: page.left, width: page.width, top: page.top + page.height - 64 }}>
          <AnnotateToolbar comments={pageComments} className="sheet-annotate-toolbar-seat" />
        </div>
      ) : null}
    </>
  );
}
