/**
 * The layer comment marks are drawn on, laid over the scrolling page's visible box: the marks of the comment being
 * written (the annotation tools' own layer), the marks of the open or hovered thread drawn again where its words are
 * now, and in comment mode the tools' toolbar at the foot of the page.
 *
 * Presses: with a drawing tool in hand the layer takes them (and passes the wheel on to the page, which scrolls under
 * it); with the Comment tool the page keeps them (select, type, comment as always), except a press on a mark of the
 * comment being written, which picks it up.
 */
import { annotateWord, drawMarks } from '@openartifactsai/editor-kit';
import { AnnotateLayer, AnnotateToolbar, MarksCanvas } from '@openartifactsai/editor-kit/react';
import type { AnnotationMark } from '@openartifactsai/runtime';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { setMarksLayer } from './doc-annotate.ts';
import { annotate } from './marks.ts';
import { docComments, threadById } from './store.ts';

const scroller = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-doc-scroll]');

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The page's visible box (its scrollbar left out), in the coordinates of the layer's positioned parent. */
function useScrollerBox(element: HTMLElement | null): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const parent = element?.offsetParent;
    if (!element || !(parent instanceof HTMLElement)) return;
    let page: HTMLElement | null = null;
    const measure = () => {
      page = scroller();
      if (!page) return setBox(null);
      const own = page.getBoundingClientRect();
      const base = parent.getBoundingClientRect();
      const next = { left: own.left - base.left + page.clientLeft, top: own.top - base.top + page.clientTop, width: page.clientWidth, height: page.clientHeight };
      setBox(last => (last && last.left === next.left && last.top === next.top && last.width === next.width && last.height === next.height ? last : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    if (page) observer.observe(page);
    // The page may come and go (a version shown in its place): looked for again as the layout changes.
    const mutations = new MutationObserver(() => {
      const now = scroller();
      if (now !== page) {
        if (now) observer.observe(now);
        measure();
      }
    });
    mutations.observe(parent, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [element]);
  return box;
}

/** The marks of the open thread and of a hovered card, where their words are now (layer px). */
function postedMarks(): AnnotationMark[] {
  const ids = new Set([docComments.store.getState().active, annotate.store.getState().shown]);
  const out: AnnotationMark[] = [];
  for (const id of ids) {
    const thread = id ? threadById(id) : undefined;
    if (!thread || thread.status === 'resolved') continue;
    const view = annotate.view(thread);
    if (view?.kind === 'marks') out.push(...view.marks);
  }
  return out;
}

/** The posted marks' canvas: drawn again every frame while some show, as the page scrolls and reflows under them. */
function PostedMarks(): ReactNode {
  const active = docComments.store(state => state.active);
  const shown = annotate.store(state => state.shown);
  docComments.store(state => state.threads);
  const last = useRef('');
  const marked = [active, shown].some(id => {
    const thread = id ? threadById(id) : undefined;
    return !!thread && annotate.annotationOf(thread) !== null;
  });
  if (!marked) return null;
  return (
    <div data-doc-posted-marks="" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <MarksCanvas
        stale={() => {
          const key = JSON.stringify(postedMarks());
          if (key === last.current) return false;
          last.current = key;
          return true;
        }}
        draw={ctx => drawMarks(ctx, postedMarks())}
      />
    </div>
  );
}

/** Where a pointer event is, in the layer's pixels. */
const local = (layer: HTMLElement, event: { clientX: number; clientY: number }) => {
  const box = layer.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
};

export function MarksLayer(): ReactNode {
  const on = docComments.store(state => state.on);
  const available = docComments.store(state => state.available);
  const tool = annotate.store(state => state.tool);
  const pending = annotate.store(state => state.history.present.length > 0 || state.text !== null || state.live !== null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const box = useScrollerBox(layer);
  /** A mark of the draft is under the resting pointer (the Comment tool picks it up). */
  const [overMark, setOverMark] = useState<string | null>(null);
  /** The pointer holding the tools' press: other pointers (a second finger) are ignored until it ends. */
  const pressing = useRef<number | null>(null);

  const attach = useCallback((element: HTMLDivElement | null) => {
    setLayer(element);
    setMarksLayer(element);
  }, []);

  const drawingTool = on && tool !== 'pick';
  const takes = drawingTool || overMark !== null;

  useEffect(() => {
    if (!layer || !on) return;
    const press = (event: PointerEvent) => ({
      ...local(layer, event),
      shift: event.shiftKey,
      coarse: event.pointerType === 'touch',
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      primary: event.isPrimary,
    });
    const held = (event: PointerEvent): boolean => pressing.current !== null && pressing.current === event.pointerId;
    const onMove = (event: PointerEvent) => {
      if (pressing.current !== null) {
        if (!held(event)) return;
        // A mouse let go out of sight: the press ends where it was last seen, as a release would end it.
        if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) return onUp(event);
        annotate.pointerMove(press(event));
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      const onPage = target === layer || !!target?.closest('[data-doc-scroll]');
      const cursor = onPage ? annotate.cursorAt(press(event)) : null;
      // Whether the layer takes the next press is settled now, not at the next render: a press that follows the move
      // at once (a quick click on a button beside the marks) would otherwise land on the layer and be lost.
      layer.style.pointerEvents = annotate.store.getState().tool !== 'pick' || cursor !== null ? 'auto' : 'none';
      setOverMark(cursor);
    };
    const onUp = (event: PointerEvent) => {
      if (!held(event)) return;
      pressing.current = null;
      annotate.pointerUp(press(event));
    };
    // The browser took the pointer: what it drew is kept as far as it got, a move goes back.
    const onCancel = (event: PointerEvent) => {
      if (!held(event)) return;
      pressing.current = null;
      annotate.cancel(press(event));
    };
    // Capture: a press on a mark is the tools' before the page's text takes it.
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || pressing.current !== null) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target !== layer && !target?.closest('[data-doc-scroll]')) return;
      const at = press(event);
      // With the Comment tool a press off the marks is the page's (the caret, a selection): it only drops the
      // selected mark.
      const tools = annotate.store.getState();
      if (tools.tool === 'pick' && !tools.confirm && annotate.cursorAt(at) === null) {
        if (tools.selected !== null) annotate.store.setState({ selected: null });
        return;
      }
      if (!annotate.pointerDown(at)) return;
      event.preventDefault();
      event.stopPropagation();
      pressing.current = event.pointerId;
      // Nothing took focus (the press's default is prevented): the layer takes it, so the tools' keys reach the page.
      if (!annotate.store.getState().text) layer.focus({ preventScroll: true });
    };
    const onDouble = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target !== layer && !target?.closest('[data-doc-scroll]')) return;
      if (annotate.doubleClick(local(layer, event))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('dblclick', onDouble, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('dblclick', onDouble, true);
      setOverMark(null);
    };
  }, [layer, on]);

  if (!available) return <div ref={attach} hidden />;
  const cursor = drawingTool ? (overMark ?? (tool === 'text' ? 'text' : 'crosshair')) : (overMark ?? undefined);
  return (
    <div
      ref={attach}
      data-doc-marks=""
      data-tool={on ? tool : undefined}
      // With a drawing tool in hand it is a surface of its own: a Tab stop whose keys (Enter, the arrows) draw and move marks.
      role={drawingTool ? 'application' : undefined}
      aria-roledescription={drawingTool ? annotateWord('layer') : undefined}
      aria-label={drawingTool ? 'Comment marks' : undefined}
      tabIndex={drawingTool ? 0 : -1}
      aria-hidden={takes ? undefined : true}
      className="outline-none"
      style={{
        position: 'absolute',
        ...(box ?? { left: 0, top: 0, width: 0, height: 0 }),
        zIndex: 35,
        pointerEvents: takes ? 'auto' : 'none',
        touchAction: drawingTool ? 'none' : undefined,
        cursor,
      }}
      // The page scrolls under the layer while a drawing tool is in hand.
      onWheel={event => {
        const page = scroller();
        if (!page || event.ctrlKey || event.metaKey) return;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page.clientHeight : 1;
        page.scrollBy({ left: event.deltaX * unit, top: event.deltaY * unit });
      }}
      onContextMenu={event => takes && event.preventDefault()}
    >
      {box ? (
        <>
          <PostedMarks />
          {on || pending ? <AnnotateLayer annotate={annotate} /> : null}
          <AnnotateToolbar comments={docComments} />
        </>
      ) : null}
    </div>
  );
}
