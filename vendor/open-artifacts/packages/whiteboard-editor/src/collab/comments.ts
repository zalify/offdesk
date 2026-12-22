/**
 * Comments on the board. The host stores the threads (the `comments`
 * capability); the board works out where each one sits.
 *
 * A thread's anchor is a core comment anchor (`comment-anchors.ts`): a point
 * on an element (as fractions of its box, so the pin follows the element),
 * a point on the board, or an area (on the board, or relative to the section
 * it is about). Clicking in comment mode drops a pin; dragging comments on
 * an area.
 *
 * The threads, the open card, the draft and the thread actions are the
 * editor kit's (`createComments`); the board adds its anchors, its limits
 * ({@link MAX_COMMENT_BYTES}, {@link MAX_THREADS}), who may delete, and
 * requests to the agent (`asks.ts`). Comment mode also draws: the kit's
 * annotation tools, on the board's surface (`annotate.ts`). A press goes to
 * them first (a drawing tool, or a mark of the comment being written); the
 * rest place comments as before.
 *
 * The comment state is reported to the Shell (its Comments button and
 * count) through `services/shell.ts`, which also brings the Shell's
 * `comments_mode` and `comments_list` commands here.
 */

import { uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import type { CommentThread } from '@openartifactsai/runtime';
import { COMMENT_TEXT_BYTES, canSendComment, createComments, openMessageCount, type AnnotatePress } from '@openartifactsai/editor-kit';
import { boardPointTarget, elementBounds, type Box } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { screenToBoard, type Point } from '../lib/camera.ts';
import { revealBox } from '../services/navigation.ts';
import { useAgent } from '../services/agent.ts';
import { maybeSession } from '../services/session.ts';
import { isPinching, panToPoint } from '../services/viewport.ts';
import { onShellCommand, setShellReport } from '../services/shell.ts';
import { loadPinsChoice, pinsChoiceWord, setPinsHidden, usePinsChoice } from './pins-choice.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useTool } from '../state/tool.ts';
import { noteThreadChanged, sendThreadToAgent, type AskTarget } from './asks.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { boardAnnotate, boardPlace } from './annotate.ts';
import { anchorPlace, areaCommentDraft, commentElementAt, isCommentDraft, pointCommentDraft, type BoardAnchor } from './comment-places.ts';
import { sayCommentShown } from './comment-reveal.ts';
import { pickedWordsOn, startWordPick } from './word-pick.ts';

export {
  anchorPlace,
  areaCommentDraft,
  elementCommentLabel,
  isCommentDraft,
  itemCommentDraft,
  pointCommentDraft,
  type BoardAnchor,
  type CommentDraft,
  type ThreadPlace,
} from './comment-places.ts';

/** Most UTF-8 bytes of one comment: the editor kit's limit, which its default check enforces. */
export const MAX_COMMENT_BYTES = COMMENT_TEXT_BYTES;

/** Most threads on one board. */
export const MAX_THREADS = 500;

/** What a comment on the whole board is on. */
const WHOLE_BOARD = 'Whole board';

/** Screen pixels a press must move in comment mode to comment on an area. */
const AREA_DRAG_PX = 6;

/** …and a pen's (a pen wobbles as it lands). */
const PEN_DRAG_PX = 16;

/** Where an anchor sits on the board now (see {@link anchorPlace}). */
function placeNow(anchor: string) {
  return anchorPlace(anchor, useBoard.getState().board.content.elements, currentMeasures(), useCamera.getState().camera.zoom);
}

/**
 * The board's comments: the editor kit's controller, with the board's
 * anchors (the encoded core anchor, plus what a new comment's draft worked
 * out about it), limits, permissions and agent requests. Its store is
 * {@link useComments}.
 */
export const boardComments = createComments<BoardAnchor>({
  notify: (message) => toast.add(message),
  parse: (anchor) => ({ anchor }),
  serialize: (anchor) => anchor.anchor,
  label: (anchor) => anchor.label ?? uiText('Board'),
  detail: (anchor) => anchor.detail,
  location: (anchor) => anchor.location ?? {},
  // The item (or area, or point) and the page, in board units, for every comment.
  place: boardPlace,
  // Comment mode draws on the board (annotate.ts).
  annotate: boardAnnotate,
  canComment: () => maybeSession()?.canComment ?? false,
  canSendToAgent: () => canSendComment(maybeSession(), useAgent.getState()),
  canRemove: () => maybeSession()?.canRemoveComments ?? false,
  sendToAgent: (thread) => sendThreadToAgent(thread, threadTarget(thread)),
  heard: (threads) => {
    for (const thread of threads) noteThreadChanged(thread);
  },
  noun: 'board',
  maxThreads: MAX_THREADS,
  // The whole board: no pin; written from the "All comments" panel.
  wholeArtifact: () => ({ anchor: '', label: WHOLE_BOARD, location: {} }),
  parksDrafts: true,
  // A row of the "All comments" panel: the thread's place comes into view.
  reveal: (anchor) => {
    const zoom = useCamera.getState().camera.zoom;
    const place = anchorPlace(anchor.anchor, useBoard.getState().board.content.elements, currentMeasures(), zoom);
    if (place?.rect) revealBox(place.rect);
    else if (place) panToPoint(place.point);
    sayCommentShown(place?.id, zoom);
  },
});

/** The comments store (threads, the open card, the draft, the list). */
export const useComments = boardComments.store;

/**
 * Comment mode under the pointer (board units): the area being dragged (or
 * chosen from the menu or the keys, while `choosing`), and the box of the
 * element a click would comment on (outlined, as in every editor).
 */
export const useCommentDrag = create<{ dragging: Box | null; hover: Box | null; choosing: boolean }>()(() => ({ dragging: null, hover: null, choosing: false }));

/** The pointer the annotation tools want over the resting pointer (a mark to move, a handle), or null for the comment pointer. */
export const useAnnotateCursor = create<{ cursor: string | null }>()(() => ({ cursor: null }));

/** The box of the element under a board point, or null (the board itself). */
function elementBoxAt(point: Point): Box | null {
  const elements = useBoard.getState().board.content.elements;
  const measures = currentMeasures();
  const id = boardPointTarget(point.x, point.y, elements, measures).selected[0];
  const element = id === undefined ? undefined : elements.find((other) => other.id === id);
  const box = element ? elementBounds(element, measures) : undefined;
  return box && box.w > 0 && box.h > 0 ? box : null;
}

const sameBox = (a: Box | null, b: Box | null): boolean => a === b || Boolean(a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** Moves a thread's pin to a board point (re-anchoring it to what is there). */
export async function moveThread(id: string, point: Point): Promise<void> {
  await boardComments.move(id, pointCommentDraft(point, useBoard.getState().board.content.elements, currentMeasures(), useCamera.getState().camera.zoom));
}

/** What a thread is about, as a request target. */
export function threadTarget(thread: CommentThread): AskTarget {
  const place = placeNow(thread.anchor);
  if (!place) return { kind: 'board' };
  if (place.rect) return { kind: 'area', rect: place.rect };
  return { kind: 'point', point: place.point };
}

/** The open (unresolved) threads. */
export function openThreads(threads: readonly CommentThread[]): CommentThread[] {
  return threads.filter((thread) => thread.status === 'open');
}

/** Where the open comment card is attached, for the view context. */
export function activeCommentPin(): { thread?: string; x: number; y: number; w?: number; h?: number } | undefined {
  const { active, draft, threads } = useComments.getState();
  const round = (value: number): number => Math.round(value);
  if (draft && isCommentDraft(draft)) {
    const at = draft.at;
    return 'w' in at ? { x: round(at.x), y: round(at.y), w: round(at.w), h: round(at.h) } : { x: round(at.x), y: round(at.y) };
  }
  const thread = active ? threads.find((other) => other.id === active) : undefined;
  if (!thread) return undefined;
  const place = placeNow(thread.anchor);
  if (!place) return undefined;
  return place.rect
    ? { thread: thread.id, x: round(place.rect.x), y: round(place.rect.y), w: round(place.rect.w), h: round(place.rect.h) }
    : { thread: thread.id, x: round(place.point.x), y: round(place.point.y) };
}

/** The table cell under a client position, with the table it is in. */
function tableCellUnder(clientX: number, clientY: number): { id: string; row: string; col: string } | undefined {
  for (const node of document.elementsFromPoint(clientX, clientY)) {
    const cell = node.closest<HTMLElement>('[data-wb-row][data-wb-col]');
    const id = cell?.closest<HTMLElement>('[data-wb-id]')?.dataset.wbId;
    const { wbRow: row, wbCol: col } = cell?.dataset ?? {};
    if (id !== undefined && row !== undefined && col !== undefined) return { id, row, col };
  }
  return undefined;
}

/** The draft for a click in comment mode: on the item there (a table's cell under the pointer, or the words picked in it). */
function clickCommentDraft(point: Point, client: Point): ReturnType<typeof pointCommentDraft> {
  const elements = useBoard.getState().board.content.elements;
  const measures = currentMeasures();
  const element = commentElementAt(point, elements, measures);
  const cell = element?.type === 'table' ? tableCellUnder(client.x, client.y) : undefined;
  const picked = cell && cell.id === element?.id ? { id: cell.id, cell: { row: cell.row, col: cell.col } } : pickedWordsOn(element);
  return pointCommentDraft(point, elements, measures, useCamera.getState().camera.zoom, true, picked);
}

/** The board point under a client position. */
function boardPointAt(clientX: number, clientY: number, surface: HTMLElement): Point {
  const bounds = surface.getBoundingClientRect();
  return screenToBoard(useCamera.getState().camera, { x: clientX - bounds.left, y: clientY - bounds.top });
}

/** Where a client position is in the layer the marks are drawn on (the board's viewport), as the tools take it. */
function layerPress(event: PointerEvent | MouseEvent, surface: HTMLElement): AnnotatePress {
  const bounds = surface.getBoundingClientRect();
  const pointer = 'pointerId' in event ? { pointerId: event.pointerId, pointerType: event.pointerType, primary: event.isPrimary } : {};
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top, shift: event.shiftKey, coarse: 'pointerType' in event && event.pointerType === 'touch', ...pointer };
}

/** Presses on these are not the board's: chrome, and the field a text mark is typed in. */
const NOT_THE_BOARD = '[data-wb-chrome],[data-no-pan],[data-annotate-text]';

/**
 * Comment mode's presses: the annotation tools take a press first (a drawing
 * tool in hand, or a mark of the comment being written under it); else a
 * click drops a draft pin and a drag drafts an area comment. Listens in the
 * capture phase so the board's tools never see the press.
 */
function watchCommentPresses(): () => void {
  const annotate = boardComments.annotate;
  let press: { pointerId: number; start: Point; startClient: Point; pen: boolean } | null = null;
  /** The press the annotation tools took. */
  /** A press the annotation tools hold: its pointer, and where it was last (so a stroke given up is kept that far). */
  let marking: { pointerId: number; mouse: boolean; last: AnnotatePress } | null = null;
  let hoverFrame = 0;
  const setHover = (hover: Box | null): void => {
    if (!sameBox(useCommentDrag.getState().hover, hover)) useCommentDrag.setState({ hover });
  };
  const setCursor = (cursor: string | null): void => {
    if (useAnnotateCursor.getState().cursor !== cursor) useAnnotateCursor.setState({ cursor });
  };
  /** Outlines the element under a resting pointer (one pick per frame), unless the tools want the pointer. */
  const trackHover = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    const over =
      useTool.getState().commentMode &&
      !useTool.getState().handOverride &&
      !useCommentDrag.getState().choosing &&
      !event.buttons &&
      surface &&
      event.target instanceof Element &&
      surface.contains(event.target) &&
      !event.target.closest(NOT_THE_BOARD) &&
      boardComments.canComment();
    cancelAnimationFrame(hoverFrame);
    if (!over) {
      setCursor(null);
      setHover(null);
      return;
    }
    const cursor = annotate?.cursorAt(layerPress(event, surface)) ?? null;
    setCursor(cursor);
    // Over a mark, or with a drawing tool in hand, nothing is outlined.
    if (cursor !== null || (annotate && annotate.store.getState().tool !== 'pick')) {
      setHover(null);
      return;
    }
    const { clientX, clientY } = event;
    hoverFrame = requestAnimationFrame(() => setHover(elementBoxAt(boardPointAt(clientX, clientY, surface))));
  };
  /**
   * Drops the press in progress without drafting anything. A stroke or shape being drawn is kept as far as it got (the
   * board's pinch takes over from there); a mark being moved goes back.
   */
  const giveUp = (): void => {
    press = null;
    if (marking) {
      const last = marking.last;
      marking = null;
      annotate?.cancel(last);
    }
    if (useCommentDrag.getState().dragging !== null) useCommentDrag.setState({ dragging: null });
  };
  const onDown = (event: PointerEvent): void => {
    // A second finger (the camera takes the pair) or a stylus taking over ends the press.
    if ((press && event.pointerId !== press.pointerId) || (marking && event.pointerId !== marking.pointerId)) {
      giveUp();
      return;
    }
    const surface = surfaceRef.current;
    // Space held: the press pans the board instead. Choosing an area takes the presses itself.
    if (!useTool.getState().commentMode || useTool.getState().handOverride || useCommentDrag.getState().choosing || event.button !== 0 || !surface || !(event.target instanceof Element)) return;
    if (!surface.contains(event.target) || event.target.closest(NOT_THE_BOARD)) return;
    if (!boardComments.canComment()) return;
    event.preventDefault();
    // Fingers still reach the camera, so two of them can pinch.
    if (event.pointerType !== 'touch') event.stopPropagation();
    const at = layerPress(event, surface);
    if (annotate?.pointerDown(at)) {
      marking = { pointerId: event.pointerId, mouse: event.pointerType === 'mouse', last: at };
      setHover(null);
      // The press's default is prevented, so nothing took focus: the board takes it, so the tools' keys (undo,
      // Delete, the arrows, the tool letters) reach this page and not the one framing it. A label being typed keeps it.
      if (!annotate.store.getState().text) surface.focus({ preventScroll: true });
      return;
    }
    press = {
      pointerId: event.pointerId,
      start: boardPointAt(event.clientX, event.clientY, surface),
      startClient: { x: event.clientX, y: event.clientY },
      pen: event.pointerType === 'pen',
    };
  };
  const onMove = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    if (marking) {
      if (event.pointerId !== marking.pointerId || !surface) return;
      if (isPinching(surface)) return giveUp();
      // The button came up out of sight (another window took the release): the press ends as a release would.
      if (marking.mouse && (event.buttons & 1) === 0) {
        marking = null;
        annotate?.pointerUp(layerPress(event, surface));
        return;
      }
      for (const each of event.getCoalescedEvents?.() ?? [event]) {
        marking.last = layerPress(each, surface);
        annotate?.pointerMove(marking.last);
      }
      return;
    }
    if (!press) {
      trackHover(event);
      return;
    }
    if (event.pointerId !== press.pointerId || !surface) return;
    if (isPinching(surface)) return giveUp();
    const dx = event.clientX - press.startClient.x;
    const dy = event.clientY - press.startClient.y;
    if (Math.hypot(dx, dy) < (press.pen ? PEN_DRAG_PX : AREA_DRAG_PX)) return;
    const point = boardPointAt(event.clientX, event.clientY, surface);
    useCommentDrag.setState({
      dragging: { x: Math.min(press.start.x, point.x), y: Math.min(press.start.y, point.y), w: Math.abs(point.x - press.start.x), h: Math.abs(point.y - press.start.y) },
    });
  };
  const onUp = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    if (marking) {
      if (event.pointerId !== marking.pointerId || !surface) return;
      marking = null;
      if (isPinching(surface)) {
        annotate?.cancel();
        return;
      }
      annotate?.pointerUp(layerPress(event, surface));
      return;
    }
    if (!press || event.pointerId !== press.pointerId || !surface) return;
    if (isPinching(surface)) return giveUp();
    const { start, startClient } = press;
    press = null;
    const rect = useCommentDrag.getState().dragging;
    useCommentDrag.setState({ dragging: null });
    const elements = useBoard.getState().board.content.elements;
    const measures = currentMeasures();
    const zoom = useCamera.getState().camera.zoom;
    const release = boardPointAt(event.clientX, event.clientY, surface);
    if (rect && rect.w > 0 && rect.h > 0) return useComments.getState().setDraft(areaCommentDraft(rect, release, elements, measures, zoom));
    useComments.getState().setDraft(clickCommentDraft(start, startClient));
  };
  const onCancel = (event: PointerEvent): void => {
    const surface = surfaceRef.current;
    // The browser took the pointer: a stroke or a shape is kept where it got to, a move goes back.
    if (marking && event.pointerId === marking.pointerId && surface) {
      marking = null;
      annotate?.cancel(layerPress(event, surface));
      return;
    }
    if (press && event.pointerId === press.pointerId) giveUp();
  };
  /** A double click on a text mark edits it. */
  const onDoubleClick = (event: MouseEvent): void => {
    const surface = surfaceRef.current;
    if (!annotate || !useTool.getState().commentMode || !surface || !(event.target instanceof Element)) return;
    if (!surface.contains(event.target) || event.target.closest(NOT_THE_BOARD)) return;
    if (!annotate.doubleClick(layerPress(event, surface))) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // The camera moves under a still pointer: the next move picks again.
  const onWheel = (): void => {
    cancelAnimationFrame(hoverFrame);
    setHover(null);
  };
  window.addEventListener('pointerdown', onDown, { capture: true });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('dblclick', onDoubleClick, { capture: true });
  window.addEventListener('wheel', onWheel, { passive: true });
  return () => {
    cancelAnimationFrame(hoverFrame);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('pointerdown', onDown, { capture: true });
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('dblclick', onDoubleClick, { capture: true });
  };
}

/** Whether a key pressed on `target` is typing (a field, the comment box, a text mark) or for an open menu or dialog. */
function keyStaysWith(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [role="alertdialog"]') !== null;
}

/**
 * Comment mode's keys for the annotation tools, before the board's own (the capture phase): ⌘/Ctrl+Z and
 * ⇧⌘/Ctrl+Z undo and redo marks (never the board), the tool letters pick tools, the arrows, Delete and Return work
 * on the selected mark, and Escape drops a press, then the selection. Typing keeps its keys.
 */
function watchAnnotateKeys(): () => void {
  const onKey = (event: KeyboardEvent): void => {
    const tools = boardComments.annotate;
    if (!tools || event.defaultPrevented || !useTool.getState().commentMode || isComposingKey(event)) return;
    if (keyStaysWith(event.composedPath()[0] ?? event.target)) return;
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const taken = event.key === 'Escape' ? tools.escape() : tools.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
    if (!taken) return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}

/**
 * Ends comment mode: through the annotation tools, which ask first when marks are not posted ("Keep editing" /
 * "Discard").
 */
export function leaveCommentMode(): void {
  if (!useTool.getState().commentMode) return;
  if (boardComments.annotate) boardComments.annotate.requestClose();
  else useTool.getState().setCommentMode(false);
}

/** Why the pins choice waits: a change to the comments on its way, or a comment being written. */
function pinsHeld(): 'saving' | 'writing' | undefined {
  const { writing, statusChange, draft } = useComments.getState();
  if (writing.length > 0 || statusChange !== null) return 'saving';
  return draft === null ? undefined : 'writing';
}

/** Reports the comment state to the Shell. */
function reportToShell(): void {
  const { available, listOpen, threads } = useComments.getState();
  const held = pinsHeld();
  setShellReport({
    comments: {
      available,
      on: useTool.getState().commentMode,
      open: listOpen,
      count: openMessageCount(threads),
      pageButton: false,
      ...(boardComments.annotate ? { annotate: true } : {}),
      ...(available && !boardComments.canComment() ? { viewOnly: true } : {}),
      pins: pinsChoiceWord(),
      ...(held === undefined ? {} : { pinsHeld: held }),
    },
  });
}

/**
 * Starts comments: loads the threads and follows changes, handles comment
 * mode's presses and the Shell's comment commands. Returns a stop function.
 */
export function startComments(): () => void {
  const comments = maybeSession()?.comments ?? null;
  const stops: Array<() => void> = [startWordPick(), watchAnnotateKeys()];
  useComments.setState({ on: useTool.getState().commentMode });
  loadPinsChoice();
  stops.push(usePinsChoice.subscribe(reportToShell));
  if (comments) {
    void boardComments.start(comments);
    stops.push(() => boardComments.stop());
    stops.push(watchCommentPresses());
  }

  // Leaving comment mode drops an unsent draft.
  stops.push(
    useTool.subscribe((state, previous) => {
      if (state.commentMode !== previous.commentMode) {
        useComments.setState({ on: state.commentMode, ...(!state.commentMode && useComments.getState().draft ? { draft: null } : {}) });
        if (!state.commentMode) {
          useCommentDrag.setState({ hover: null });
          useAnnotateCursor.setState({ cursor: null });
        }
        reportToShell();
      }
      if (state.handOverride && !previous.handOverride && useCommentDrag.getState().hover !== null) useCommentDrag.setState({ hover: null });
    }),
  );
  // Comment mode turned on from the comments views (a row of the "All comments" panel) is the board's comment tool.
  stops.push(
    useComments.subscribe((state, previous) => {
      if (state.on !== previous.on && state.on !== useTool.getState().commentMode) useTool.getState().setCommentMode(state.on);
    }),
  );
  stops.push(
    useComments.subscribe((state, previous) => {
      const held = state.draft !== previous.draft || state.writing !== previous.writing || state.statusChange !== previous.statusChange;
      if (state.threads !== previous.threads || state.listOpen !== previous.listOpen || state.available !== previous.available || held) reportToShell();
    }),
  );
  stops.push(
    onShellCommand((command) => {
      if (command.cmd === 'comments_mode') {
        const commenting = useTool.getState().commentMode;
        const on = command.on ?? (command.tool ? true : !commenting);
        if (on && !boardComments.canComment()) return;
        // Off goes through the annotation tools, which ask first about marks not posted.
        if (!on && commenting) return leaveCommentMode();
        useTool.getState().setCommentMode(on);
        if (on && command.tool) boardComments.annotate?.setTool(command.tool);
      } else if (command.cmd === 'comments_list') {
        useComments.getState().setListOpen(command.open ?? !useComments.getState().listOpen);
      } else if (command.cmd === 'comment_pins' && typeof command.show === 'boolean') {
        // Not taken in comment mode (every pin shows), nor while a comment is being written or a change is on its way.
        if (!useTool.getState().commentMode && pinsHeld() === undefined) setPinsHidden(!command.show);
      }
    }),
  );
  reportToShell();
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
