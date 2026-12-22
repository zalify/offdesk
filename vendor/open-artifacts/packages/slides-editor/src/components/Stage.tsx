/**
 * The stage: the slide on show at the current zoom with its speaker notes
 * under it, in-place text editing, the selection overlay and every pointer
 * gesture of the one-slide view (select, move, resize, rotate, marquee,
 * draw, crop, comment, drop files). The find bar's matches are highlighted
 * here too. Holding Space turns a press into a drag of the stage itself.
 *
 * Fitting leaves room for the floating cards above the slide, the toolbar
 * below it and a line of notes. What the keyboard selects, the caret while
 * typing and the focus across a zoom step are scrolled into view.
 */

import { uiText } from '../i18n/locale.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { EyeOff } from 'lucide-react';
import { acceptsLabel, shapeText, isAncestorPath, isLocked, isTextual, nodeAt, parsePathKey, pathKey, samePath, SLIDE_HEIGHT, SLIDE_WIDTH, type ChartLabelHit, type NodePath, type SlideNode } from '@openartifactsai/slides-core';
import { installRightDragPan, isApplePlatform } from '@openartifactsai/editor-kit';
import { COMMENT_CURSOR } from '@openartifactsai/editor-kit/react';
import { SlideView, useElementSize, type RenderOptions } from '../render/SlideView.tsx';
import { useDeck } from '../state/deck.ts';
import { maxStageScale, stageScale, useView } from '../state/view.ts';
import { watchSlideZoom } from '../services/slide-zoom.ts';
import { chooseReplacement } from '../services/assets.ts';
import { useMediaDrop } from './stage/MediaDrop.tsx';
import { setClipboardRegion } from '../services/clipboard.ts';
import { editableEntry, refuse } from '../services/commands.ts';
import { allLocked, LOCKED_REFUSAL, settledSelection } from '../lib/locks.ts';
import { isMacControlClick } from '../lib/context-click.ts';
import { caretRoom, insetBox, overlaps, REVEAL_FOCUS_EVENT, revealOffset, scaleToShow, unionBox, ZOOM_SELECTION_EVENT, ZOOM_STEP_EVENT, type Box } from '../lib/reveal.ts';
import { StageLinkPreview, followsLink } from './StageLinkPreview.tsx';
import { openAddress } from '../services/location.ts';
import { useComments } from '../services/comments.ts';
import { clearHighlights, highlightMatches, useFind } from '../services/find.ts';
import { resolveSrc } from '../services/session.ts';
import { ContextMenu } from './ContextMenu.tsx';
import { NotesEditor } from './NotesPane.tsx';
import { SlideGuidesOverlay } from './Rulers.tsx';
import { ChartDirectEdit, type ActiveChartEdit } from '../charts/ChartDirectEdit.tsx';
import { CHROME_BOTTOM, CHROME_TOP } from './StageChrome.tsx';
import { sendCursor } from '../services/cursors.ts';
import { StageCursors } from './Presence.tsx';
import { CHANGE_LAYOUT_ROOM, ChangeLayout, useChangeLayoutShown } from './ChangeLayout.tsx';
import { useEdgeLinesShown } from './useEdgeLinesShown.ts';
import { EDGE_LINES_GUTTER } from '../lib/edge-lines.ts';
import { CommentPins, watchCommentClick } from './comments/CommentPins.tsx';
import { activeEditor, setPendingCaret, TextEditor } from './TextEditor.tsx';
import { toSlidePoint } from './stage/geometry.ts';
import { deepestAt, pickAt, startDraw, startMarquee, startMove, startPan, type StageContext } from './stage/gestures.ts';
import { claimStageDrag, setAltHeld } from '../services/stage-keys.ts';
import { Overlay } from './stage/Overlay.tsx';
import { StageMenuItems, stageMenuFocus } from './stage/StageMenu.tsx';
import { useStageGesture } from './stage/store.ts';
import { useScale } from '../services/scale.ts';
import { rotate } from './stage/geometry.ts';
import { applyPictureEdit } from './stage/crop.ts';
import { beginCrop, useCrop, zoomPicture } from './stage/crop-session.ts';

/** Space kept left and right of the slide, px. */
const SIDE = 24;
/** Space above the slide: the top cards, px. */
function headerRoom(): number {
  return CHROME_TOP + useView.getState().topExtra;
}
/** Space below the slide: the bottom toolbar and a gap, px. */
const BOTTOM = CHROME_BOTTOM + 24;
/** Room kept under the slide for the speaker notes, px. */
const NOTES_ROOM = 72;
/** Room kept around an element the keyboard brings into view, px. */
const REVEAL_MARGIN = 16;
/** Corner of the slide on the stage, screen px; shrinks with the slide so a small one stays nearly square. */
const SLIDE_CORNER = 8;
/** The most a slide corner covers at full size, slide px. */
const SLIDE_CORNER_MAX = 36;

/**
 * The room the stage keeps above and below the slide at fit: the top cards,
 * and the bottom toolbar with the speaker notes or Change layout under the
 * slide. The edge lines are centred in the same band.
 */
export function useStageRoom(): { top: number; bottom: number } {
  const top = CHROME_TOP + useView((s) => s.topExtra);
  const showNotes = useView((s) => s.showNotes);
  const layoutStrip = useChangeLayoutShown(useView((s) => s.current));
  return { top, bottom: BOTTOM + (showNotes ? NOTES_ROOM : layoutStrip ? CHANGE_LAYOUT_ROOM : 0) };
}

/** True for the node kinds edited in place. */
function editsInPlace(node: SlideNode): boolean {
  return isTextual(node) || acceptsLabel(node) || node.kind === 'table';
}

/** The stage of the one-slide view. */
export function Stage(): ReactNode {
  const current = useView((s) => s.current);
  const entry = useDeck((s) => (current ? s.slides[current] : undefined));
  const draft = useStageGesture((s) => s.draft);
  const scaled = useScale((s) => (s.session?.slideId === current ? s.session.preview : null));
  const scale = useView(stageScale);
  const room = useStageRoom();
  const headRoom = room.top;
  // The edge lines stand in for the rail at the stage's left: the slide keeps clear of them at fit (on both sides, so it stays centred).
  const side = useEdgeLinesShown() ? Math.max(SIDE, EDGE_LINES_GUTTER) : SIDE;
  const textEdit = useView((s) => s.textEdit);
  const tool = useView((s) => s.tool);
  const commentsOn = useComments((s) => s.on);
  const showNotes = useView((s) => s.showNotes);
  const showRulers = useView((s) => s.showRulers);
  const hoveredLayer = useView((s) => s.hoveredLayer);
  const [chartEdit, setChartEdit] = useState<ActiveChartEdit | null>(null);
  const layoutStrip = useChangeLayoutShown(useView((s) => s.current));
  const pan = useStageGesture((s) => (s.panning ? 'drag' : s.spaceHeld ? 'ready' : undefined));
  const scroller = useRef<HTMLDivElement>(null);
  // The stage once it is on the page (it is a blank until the slide loads), for the listeners that need it.
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const stageRef = useCallback((element: HTMLDivElement | null) => {
    scroller.current = element;
    setStageElement(element);
  }, []);
  const rootRef = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const size = useElementSize(scroller);
  const hoverFrame = useRef(0);

  // Fit the slide to the space it has (and to the deck's size, 16:9 or 4:3).
  const deckSize = useDeck((s) => s.index.size);
  useEffect(() => {
    if (!size || size.w <= 0 || size.h <= 0) return;
    const high = size.h - room.top - room.bottom;
    useView.getState().setFitScale(Math.max(0.05, Math.min((size.w - side * 2) / SLIDE_WIDTH, high / SLIDE_HEIGHT)));
  }, [size, deckSize, room.top, room.bottom, side]);

  // The slide's root element (gestures and the overlay measure inside it).
  useLayoutEffect(() => {
    setRoot(rootRef.current);
  });

  // A gesture never outlives the slide it started on.
  useEffect(() => {
    setChartEdit(null);
    return () => useStageGesture.getState().set({ draft: null, move: null, guides: null, marquee: null, draw: null, hover: null });
  }, [current]);

  // Sync hovered layer from the Layers tab into stage hover highlight.
  useEffect(() => {
    if (hoveredLayer) useStageGesture.getState().set({ hover: parsePathKey(hoveredLayer) });
    else if (useStageGesture.getState().hover) useStageGesture.getState().set({ hover: null });
  }, [hoveredLayer]);

  // ⌘/Ctrl + wheel (and trackpad pinch) zooms.
  useEffect(() => {
    const el = stageElement;
    if (!el) return;
    const onWheel = (event: WheelEvent): void => {
      const picture = useCrop.getState().session;
      const pan = (event.target as Element)?.closest<HTMLElement>('[data-crop-pan]');
      if (picture && pan && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        const box = pan.getBoundingClientRect();
        const { window: frame, crop } = picture.live;
        const { x, y } = rotate({ x: event.clientX - box.x - box.width / 2, y: event.clientY - box.y - box.height / 2 }, -Number(pan.dataset.cropPan));
        const scale = stageScale(useView.getState());
        zoomPicture(crop.zoom * Math.exp(-event.deltaY * .002), { x: frame.w / 2 + x / scale, y: frame.h / 2 + y / scale });
        return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const view = useView.getState();
      view.setZoom(stageScale(view) * Math.exp(-event.deltaY * 0.01));
    };
    return watchSlideZoom(el, {
      wheel: onWheel,
      scale: () => stageScale(useView.getState()),
      zoomTo: zoom => useView.getState().setZoom(zoom),
    });
  }, [stageElement]);

  // The right button drags the stage too, when it has room to scroll (a right-click without travel opens the menu).
  useEffect(() => {
    const el = stageElement;
    if (!el) return;
    return installRightDragPan(el, {
      accepts: (event) =>
        !useStageGesture.getState().spaceHeld &&
        !(event.target as Element).closest('[data-open-artifacts-comment-ui], [data-open-artifacts-notes]') &&
        (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight),
      pan(dx, dy) {
        el.scrollLeft -= dx;
        el.scrollTop -= dy;
      },
      onPanning: (panning) => useStageGesture.getState().set(panning ? { panning, hover: null } : { panning }),
    });
  }, [stageElement]);

  const picture = useCrop(s => s.session);
  const preview = useMemo(() => picture && entry?.slide && applyPictureEdit(entry.slide, picture, true), [picture, entry?.slide]);
  const slide = preview ?? (draft && draft.slideId === current ? draft.slide : (scaled ?? entry?.slide));
  const ctx = useMemo<StageContext | null>(() => (root && current ? { root, scale, slideId: current } : null), [root, scale, current]);

  const { onDragOver, onDrop, hint } = useMediaDrop(ctx);
  const options = useMemo<RenderOptions>(() => {
    const editing = textEdit && textEdit.slideId === current ? textEdit : null;
    return {
      mode: 'edit',
      resolveSrc,
      slideId: current ?? undefined,
      onChartLabelEdit: (path: NodePath, hit: ChartLabelHit, rect: DOMRect, w: number, h: number) => {
        if (!current || !editableEntry(current)) return;
        setChartEdit({ path, hit, rect, chartWidth: w, chartHeight: h });
      },
      override: editing
        ? (node, path) =>
            samePath(path, editing.path) && editsInPlace(node) ? (
              <TextEditor key={`${pathKey(path)}:${editing.refresh ?? 0}`} node={acceptsLabel(node) ? shapeText(node) : node as Parameters<typeof TextEditor>[0]['node']} insideShape={acceptsLabel(node)} path={path} slideId={editing.slideId} cell={editing.cell} />
            ) : undefined
        : undefined,
    };
  }, [textEdit, current]);

  useFindHighlights(root, current, slide);
  useKeepFocusInView(scroller, rootRef, scale);

  if (!current || !entry || !slide) {
    return <div className="absolute inset-0 bg-stage" />;
  }

  /* ------------------------------- Pointer ------------------------------- */

  // While Space is held a press drags the stage, whatever it lands on (handles included); so does the middle button.
  const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const target = event.target as Element;
    if (target.closest('[data-open-artifacts-notes]')) return;
    if (target.closest('[data-open-artifacts-comment-ui]') && !useStageGesture.getState().spaceHeld) return;
    // The system turns it into a right click: the menu opens, nothing below starts a drag or changes the selection.
    if (isMacControlClick(event, isApplePlatform(), navigator.maxTouchPoints)) {
      event.stopPropagation();
      return;
    }
    if (!claimStageDrag(event.button)) return;
    event.preventDefault();
    event.stopPropagation();
    startPan(event.currentTarget, event);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!ctx) return;
    const target = event.target as Element;
    if (target.closest('[data-open-artifacts-overlay] .pointer-events-auto, [data-open-artifacts-comment-ui], [data-open-artifacts-notes]')) return;
    setClipboardRegion('stage');
    const view = useView.getState();
    const stored = useDeck.getState().slides[ctx.slideId]?.slide;
    if (!stored) return;
    // Right button: select what is under the pointer, the menu does the rest.
    if (event.button === 2) {
      const path = pickAt(ctx, stored, event.clientX, event.clientY, view.selection);
      if (path && !view.selection.some((p) => samePath(p, path) || isAncestorPath(p, path))) view.select([path]);
      if (!path && view.selection.length) view.select([]);
      return;
    }
    if (event.button !== 0) return;
    if (target.closest('a[href]') && !commentsOn && tool === 'select' && followsLink(event)) {
      event.preventDefault();
      return;
    }
    // Typing: clicks inside the text place the caret.
    if (target.closest('[data-open-artifacts-editing]')) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !ctx.root.contains(active)) active.blur?.();
    event.preventDefault();
    if (view.textEdit) view.endTextEdit();
    if (view.cropping) view.setCropping(null);

    if (useComments.getState().on) return;
    if (view.tool !== 'select') {
      startDraw(ctx, event, view.tool);
      return;
    }
    watchCommentClick(ctx, event.nativeEvent);
    const path = pickAt(ctx, stored, event.clientX, event.clientY, view.selection);
    if (!path) {
      startMarquee(ctx, event, event.shiftKey);
      return;
    }
    const selected = view.selection.some((p) => samePath(p, path));
    const editable = editableEntry(ctx.slideId) !== null;
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      if (selected) {
        view.select(view.selection.filter((p) => !samePath(p, path)));
        return;
      }
      const added = [...view.selection, path];
      const next = settledSelection(stored, added, editable) ?? added;
      view.select(next);
      if (!next.some((p) => samePath(p, path)) || (allLocked(stored, next) && !event.altKey)) return;
    } else if (editable && isLocked(stored, path) && !event.altKey) {
      if (!selected) view.select([path]);
      startMarquee(ctx, event, false, useView.getState().selection);
      return;
    } else if (!selected) {
      view.select([path]);
    }
    startMove(ctx, event, useView.getState().selection);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!ctx || useComments.getState().on || useStageGesture.getState().spaceHeld) return;
    const target = event.target as Element;
    if (target.closest('[data-open-artifacts-editing], [data-open-artifacts-overlay] .pointer-events-auto, [data-open-artifacts-comment-ui], [data-open-artifacts-notes]')) return;
    const view = useView.getState();
    const stored = useDeck.getState().slides[ctx.slideId]?.slide;
    if (!stored || view.tool !== 'select') return;
    const selected = view.selection[0];
    const deepest = deepestAt(ctx, stored, event.clientX, event.clientY);
    if (!deepest) return;
    // Inside a selected group: select the element itself first.
    const selectedNode = selected ? nodeAt(stored, selected) : undefined;
    if (selected && selectedNode?.kind === 'box' && isAncestorPath(selected, deepest)) {
      view.select([deepest]);
      return;
    }
    const path = selected && (samePath(selected, deepest) || isAncestorPath(selected, deepest)) ? selected : deepest;
    const node = nodeAt(stored, path);
    if (!node || !editableEntry(ctx.slideId)) return;
    if (isTextual(node) || acceptsLabel(node)) {
      setPendingCaret({ x: event.clientX, y: event.clientY });
      view.startTextEdit({ slideId: ctx.slideId, path });
    } else if (node.kind === 'table') {
      const cell = target.closest('[data-open-artifacts-cell]')?.getAttribute('data-open-artifacts-cell')?.split(':').map(Number);
      setPendingCaret({ x: event.clientX, y: event.clientY });
      view.startTextEdit({ slideId: ctx.slideId, path, cell: cell && cell.length === 2 ? [cell[0]!, cell[1]!] : [0, 0] });
    } else if (node.kind === 'image') {
      if (!node.src && !node.video) {
        void chooseReplacement(path);
      } else if (isLocked(stored, path)) {
        refuse(LOCKED_REFUSAL);
      } else {
        beginCrop(path);
      }
    } else if (node.kind === 'box' && node.children.length) {
      view.select([deepest]);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // Alt pressed or let go while the window was in the background shows here first.
    setAltHeld(event.altKey);
    // In comment mode the hover is what a click comments on (whatever the tool), as the click picks it.
    const commenting = useComments.getState().on;
    if (!ctx || event.buttons || (!commenting && useView.getState().tool !== 'select')) return;
    const { spaceHeld, panning } = useStageGesture.getState();
    if (spaceHeld || panning) return;
    const x = event.clientX;
    const y = event.clientY;
    cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = requestAnimationFrame(() => {
      const stored = useDeck.getState().slides[ctx.slideId]?.slide;
      const next = stored ? pickAt(ctx, stored, x, y, commenting ? [] : useView.getState().selection) : null;
      const at = toSlidePoint(ctx.root, x, y, ctx.scale);
      const pointerOnSlide = at.x >= 0 && at.y >= 0 && at.x <= SLIDE_WIDTH && at.y <= SLIDE_HEIGHT;
      const gesture = useStageGesture.getState();
      const prev = gesture.hover;
      if (!(prev && next && samePath(prev, next)) && prev !== next) gesture.set({ hover: next });
      if (gesture.pointerOnSlide !== pointerOnSlide) gesture.set({ pointerOnSlide });
    });
  };

  const width = SLIDE_WIDTH * scale;
  const height = SLIDE_HEIGHT * scale;
  const corner = Math.min(SLIDE_CORNER, SLIDE_CORNER_MAX * scale);
  // The notes keep a readable width under a small slide, centered on it.
  const notesMin = Math.min(320, (size?.w ?? 0) - 24);
  const cursor = commentsOn ? COMMENT_CURSOR : tool !== 'select' ? 'crosshair' : undefined;

  return (
    <ContextMenu menu={commentsOn ? null : <StageMenuItems />} finalFocus={stageMenuFocus} className="absolute inset-0">
      <div
        ref={stageRef}
        data-open-artifacts-stage
        className="absolute inset-0 overflow-auto bg-stage outline-none"
        data-open-artifacts-pan={pan}
        style={{ cursor }}
        onPointerDownCapture={onPointerDownCapture}
        onPointerDown={onPointerDown}
        onClickCapture={(event) => {
          const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
          if (!anchor || !event.currentTarget.contains(anchor)) return;
          event.preventDefault();
          if (!commentsOn && tool === 'select' && followsLink(event)) {
            event.stopPropagation();
            openAddress(anchor.getAttribute('href')!);
          }
        }}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          cancelAnimationFrame(hoverFrame.current);
          useStageGesture.getState().set({ hover: null, pointerOnSlide: false });
        }}
        onContextMenuCapture={(event) => {
          // No menu while Space is held: the press was a drag of the stage.
          const { spaceHeld, panning } = useStageGesture.getState();
          if (!spaceHeld && !panning) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onDoubleClick={onDoubleClick}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {hint}
        <div
          className="flex min-h-full min-w-full flex-col items-center justify-center"
          style={{ paddingTop: headRoom, paddingBottom: room.bottom, paddingLeft: side, paddingRight: side, width: 'max-content', height: 'max-content' }}
        >
          <div
            data-slide-frame=""
            className="relative shrink-0 shadow-slide"
            style={{ width, height, borderRadius: corner }}
            onPointerMove={(event) => {
              if (event.pointerType !== 'mouse') return;
              const box = event.currentTarget.getBoundingClientRect();
              sendCursor({ slideId: slide.id, on: 'stage', x: (event.clientX - box.left) / Math.max(1, box.width), y: (event.clientY - box.top) / Math.max(1, box.height) });
            }}
            onPointerLeave={() => sendCursor(null)}
          >
            {showRulers ? (
              <SlideGuidesOverlay scale={scale} width={width} height={height} editable={editableEntry(slide.id) !== null} />
            ) : null}
            <div className="absolute left-0 top-0 origin-top-left" style={{ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, transform: `scale(${scale})` }}>
              <SlideView slide={slide} options={options} rootRef={rootRef} style={{ borderRadius: corner / scale }} />
            </div>
            {ctx ? (
              <Overlay ctx={ctx} slide={slide}>
                <CommentPins ctx={ctx} slide={slide} />
              </Overlay>
            ) : null}
            <StageCursors id={slide.id} />
            {!showNotes && layoutStrip ? (
              <div className="absolute left-1/2 top-full -translate-x-1/2">
                <ChangeLayout slideId={slide.id} />
              </div>
            ) : null}
            {slide.hidden ? (
              <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full bg-chrome/90 px-2 py-0.5 text-[11px] text-chrome-secondary shadow-chrome">
                <EyeOff className="size-3" /> {uiText('Skipped when presenting')}
              </div>
            ) : null}
            {showNotes ? (
              <div
                data-open-artifacts-notes
                className="absolute left-0 top-full"
                style={{ width }}
                onContextMenu={(event) => event.stopPropagation()}
              >
                <div className="mt-2" style={{ width: Math.min(720, Math.max(width, notesMin)), marginLeft: Math.min(0, (width - notesMin) / 2) }}>
                  <NotesEditor
                    key={current}
                    slideId={current}
                    autoGrow
                    className="-mx-1.5 -my-0.5 block w-[calc(100%+12px)] resize-none overflow-hidden rounded-[6px] bg-transparent px-1.5 py-0.5 text-[13px] leading-[18px] text-chrome-secondary outline-none placeholder:text-chrome-muted hover:bg-chrome-hover focus:bg-chrome focus:text-chrome-fg focus:shadow-[0_0_0_1px_var(--color-chrome-accent)]"
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {!commentsOn && !textEdit && tool === 'select' && <StageLinkPreview key={current} stage={stageElement} />}
      <ChartDirectEdit edit={chartEdit} onDone={() => setChartEdit(null)} />
    </ContextMenu>
  );
}

/** The part of the stage the floating cards leave uncovered (client coordinates). */
function uncoveredStage(scroller: HTMLElement): Box {
  return insetBox(scroller.getBoundingClientRect(), { top: headerRoom(), bottom: CHROME_BOTTOM });
}

/** The caret in the text being typed into, or null. */
function caretBox(): Box | null {
  const editor = activeEditor();
  const selection = window.getSelection();
  const end = selection?.focusNode;
  if (!editor || !selection || !end || !editor.contains(end)) return null;
  // The moving end of the selection: where the caret is drawn.
  const caret = document.createRange();
  caret.setStart(end, selection.focusOffset);
  const rect = caret.getClientRects()[0] ?? caret.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) return rect;
  // A caret on an empty line has no rectangle: take the start of the line's element.
  const holder = caret.endContainer instanceof Element ? caret.endContainer : caret.endContainer.parentElement;
  const line = holder?.getBoundingClientRect();
  return line ? { left: line.left, top: line.top, right: line.left + 1, bottom: line.top + Math.min(line.height, 48) } : null;
}

/** What the keyboard works on: the caret while typing, else the edited or last selected element. */
function focusBox(root: HTMLElement | null): { box: Box; caret: boolean } | null {
  const view = useView.getState();
  const caret = view.textEdit ? caretBox() : null;
  if (caret) return { box: caret, caret: true };
  const path = view.textEdit?.path ?? view.selection[view.selection.length - 1];
  const element = root && path ? root.querySelector(`[data-open-artifacts-path="${pathKey(path)}"]`) : null;
  return element ? { box: element.getBoundingClientRect(), caret: false } : null;
}

/** The screen box around the selected elements, or null. */
function selectionBox(root: HTMLElement | null): Box | null {
  if (!root) return null;
  const boxes = useView
    .getState()
    .selection.map((path) => root.querySelector(`[data-open-artifacts-path="${pathKey(path)}"]`)?.getBoundingClientRect())
    .filter((box): box is DOMRect => box !== undefined);
  return unionBox(boxes);
}

/**
 * Zooms so the selection fills the stage, centred; back to fitting the slide
 * when the selection needs no more than that.
 */
function zoomToSelection(scroller: HTMLElement | null, root: HTMLElement | null): void {
  const box = selectionBox(root);
  if (!scroller || !box) return;
  const view = useView.getState();
  const fit = view.fitScale;
  const next = scaleToShow(uncoveredStage(scroller), box, stageScale(view), fit, maxStageScale(fit));
  if (next <= fit + 1e-4) {
    view.setZoom('fit');
    return;
  }
  view.setZoom(next);
  // Centre the selection once the stage has laid out at the new scale.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const shown = selectionBox(root);
      if (!shown) return;
      const area = uncoveredStage(scroller);
      scroller.scrollBy({
        left: (shown.left + shown.right) / 2 - (area.left + area.right) / 2,
        top: (shown.top + shown.bottom) / 2 - (area.top + area.bottom) / 2,
      });
    }),
  );
}

/** Scrolls the stage as little as it takes for the focus to show (the caret keeping clear of the edges). */
function revealFocusIn(scroller: HTMLElement | null, root: HTMLElement | null): void {
  const target = scroller ? focusBox(root) : null;
  if (!scroller || !target) return;
  const view = uncoveredStage(scroller);
  const offset = revealOffset(view, target.box, target.caret ? caretRoom(view) : REVEAL_MARGIN);
  if (offset.x || offset.y) scroller.scrollBy({ left: offset.x, top: offset.y });
}

/**
 * Keeps the keyboard's focus in view: after a keyboard selection, as the
 * caret moves while typing, and across a zoom step when it showed before.
 * While the mouse button is down nothing scrolls; it catches up on release.
 */
function useKeepFocusInView(scroller: RefObject<HTMLElement | null>, rootRef: RefObject<HTMLElement | null>, scale: number): void {
  const keepOnZoom = useRef(false);

  useEffect(() => {
    let held = false;
    let waiting = false;
    let frame = 0;
    const reveal = (): void => {
      if (held) {
        waiting = true;
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => revealFocusIn(scroller.current, rootRef.current));
    };
    const onZoomStep = (): void => {
      const target = scroller.current ? focusBox(rootRef.current) : null;
      keepOnZoom.current = Boolean(scroller.current && target && overlaps(uncoveredStage(scroller.current), target.box));
    };
    const onSelectionChange = (): void => {
      if (useView.getState().textEdit && caretBox()) reveal();
    };
    const onDown = (event: PointerEvent): void => {
      if (event.button === 0) held = true;
    };
    const onUp = (): void => {
      held = false;
      if (!waiting) return;
      waiting = false;
      reveal();
    };
    const wiring = new AbortController();
    const { signal } = wiring;
    window.addEventListener(REVEAL_FOCUS_EVENT, reveal, { signal });
    window.addEventListener(ZOOM_STEP_EVENT, onZoomStep, { signal });
    window.addEventListener(ZOOM_SELECTION_EVENT, () => zoomToSelection(scroller.current, rootRef.current), { signal });
    document.addEventListener('selectionchange', onSelectionChange, { signal });
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, onUp, { signal, capture: true });
    window.addEventListener('pointerdown', onDown, { signal, capture: true });
    window.addEventListener('blur', onUp, { signal });
    return () => {
      wiring.abort();
      cancelAnimationFrame(frame);
    };
  }, [scroller, rootRef]);

  // After a zoom step has laid out, bring back what showed before it.
  useLayoutEffect(() => {
    if (!keepOnZoom.current) return;
    keepOnZoom.current = false;
    revealFocusIn(scroller.current, rootRef.current);
  }, [scale, scroller, rootRef]);
}

/** Highlights the find bar's matches on the slide on stage. */
function useFindHighlights(root: HTMLElement | null, current: string | null, slide: unknown): void {
  const findOpen = useView((s) => s.findOpen);
  const query = useFind((s) => s.query);
  const match = useFind((s) => s.matches[s.index]);
  useEffect(() => {
    if (!root || !findOpen) return;
    const here = match?.slideId === current ? match : undefined;
    // Wait for the slide to paint before looking for the text.
    const frame = requestAnimationFrame(() => highlightMatches(root, query, here));
    return () => {
      cancelAnimationFrame(frame);
      clearHighlights();
    };
  }, [root, findOpen, query, match, current, slide]);
}
