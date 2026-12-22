/**
 * Comments on the design: the Design adapter of the shared comments
 * controller (`@openartifactsai/editor-kit`, comments.ts). The host stores the threads
 * (`comments.json` beside `project/`, the `comments` capability); this file
 * says what a design anchor is (`lib/comment-anchors.ts`), resolves it
 * against the live document and shows it.
 *
 * Comment mode (the Shell's Comments button or C) turns
 * presses on the canvas into new threads: a click on an element, an
 * artboard, a note or the empty canvas, or a drag that draws an area. Its
 * toolbar also draws marks that are posted with a comment, in an artboard's
 * own pixels or the canvas's (services/annotate.ts).
 * Commenters can comment and viewers only read.
 */

import { uiText } from '../i18n/locale.ts';
import { attributeValue, elementPath, formatAddress, type BoardRect, type PickResult } from '@openartifactsai/dc';
import { boardsOnPage, unionRect, type Rect } from '@openartifactsai/design-core';
import { useCapability, type CommentThread, type JsonRecord } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { canSendComment, createComments, createPinChoice, openCount } from '@openartifactsai/editor-kit';
import type { PinPlace } from '@openartifactsai/editor-kit';
import {
  anchorHighlight,
  anchorDetail,
  anchorLabel,
  areaAnchor,
  anchorLocation,
  boardAnchor,
  boardsInArea,
  elementAnchor,
  keepRow,
  noteAnchor,
  noteName,
  onPage,
  parseAnchor,
  rowOf,
  pinWorld,
  printOf,
  resolveAnchor,
  serializeAnchor,
  type DesignAnchor,
  type PinContext,
  type ResolvedAnchor,
} from '../lib/comment-anchors.ts';
import { coveredBoards, coveredNote, describeArea, fractions, intersection, type AreaContents, type AreaFrame } from '../lib/comment-area.ts';
import { noteTouches } from '../lib/notes.ts';
import { onSectionEdge } from '../lib/sections.ts';
import { liveCamera, measuredNoteSize } from './engine.ts';
import { noteRect } from '../lib/scene.ts';
import { useDocument } from '../state/document.ts';
import { toScreen, useView } from '../state/view.ts';
import { templateOf, useAgent } from './agent.ts';
import { boardApi } from './frames.ts';
import { session } from './session.ts';
import { glideTo, viewportSize } from './viewport.ts';
import { exitPrototype, setScreenFit, shownBoards, shownNotes } from './prototype.ts';
import { anchorOnScreen } from '../lib/prototype-screens.ts';
import { leadMember } from '../lib/selection.ts';
import { designAnnotate, designPlace } from './annotate.ts';

export { openCount };

/** The design's comments. */
export const designComments = createComments<DesignAnchor>({
  parse: parseAnchor,
  serialize: serializeAnchor,
  label: (anchor) => labelOf(anchor),
  detail: (anchor) => anchorDetail(liveRow(anchor)),
  location: (anchor) => locationOf(anchor),
  // The element (or artboard, note, area) and the pixels it is measured in, in the shape every type shares.
  place: (anchor) => designPlace(anchor),
  // Comment mode draws on an artboard or the canvas (services/annotate.ts).
  annotate: designAnnotate(),
  state: (anchor) => resolveNow(anchor).state,
  stateNote: (state) => (state === 'detached' ? uiText('The element this was on is gone; shown on its artboard.') : state === 'orphaned' ? uiText('What this was on has been deleted.') : null),
  reveal: (anchor) => revealAnchor(anchor),
  canComment: () => session().viewer.role !== 'viewer',
  canSendToAgent: () => canSendComment(session(), useAgent.getState().status),
  canRemove: () => session().canRemoveComments,
  agentName: () => useAgent.getState().status.name,
  agentWakesIdle: () => useAgent.getState().status.wakesIdle,
  agentUnowned: () => useAgent.getState().status.unowned,
  onModeChange(on) {
    if (!on) return;
    const view = useView.getState();
    view.setTextEdit(null);
    view.setNoteEdit(null);
    if (view.tool !== 'select' && view.tool !== 'hand') view.setTool('select');
  },
  noun: 'design',
  notify: (message) => toast.add(message),
  // The whole design: no pin; written from the "All comments" panel.
  wholeArtifact: () => ({ kind: 'canvas' }),
  parksDrafts: true,
});

/** The comments store. */
export const useComments = designComments.store;
export const pinChoice = createPinChoice(() => `open-artifacts-design:pins-hidden:${location.pathname}`);

export function pinsHeld(): 'saving' | 'writing' | undefined {
  const state = useComments.getState();
  if (state.writing.length) return 'saving';
  if (state.draft || state.editing || (state.active && state.replies[state.active]?.text)) return 'writing';
}

/** The comments capability, once {@link startComments} found it. */
export const commentsCapability = designComments.capability;
/** True when this viewer may write comments (commenters and up). */
export const canComment = designComments.canComment;
/** True when this viewer may hand threads to the agent. */
export const canSendToAgent = designComments.canSendToAgent;

/** Loads the threads and keeps them current; `?comment=<id>` (the protocol's `SHELL_PARAMS.comment`) opens one. */
export async function startComments(): Promise<void> {
  await designComments.start(await useCapability('comments'), new URLSearchParams(location.search).get('comment'));
}

/* -------------------------------------------------------------------------- */
/* Anchors against the live design                                             */
/* -------------------------------------------------------------------------- */

/** A thread's anchor. */
export const anchorOf = designComments.anchorOf;

/** Resolves an anchor against the current document. */
export function resolveNow(anchor: DesignAnchor): ResolvedAnchor {
  const { canvas, boards } = useDocument.getState();
  return resolveAnchor(anchor, {
    canvas,
    rowRect: (board, tid, layers) => {
      const api = boardApi(board);
      if (!api?.rectInRow) return undefined;
      const rect = api.rectInRow(tid, layers);
      return rect && designRect(rect);
    },
    model: (board) => {
      const source = boards[board]?.source;
      if (!source) return null;
      try {
        return templateOf(source);
      } catch {
        return null;
      }
    },
  });
}

function designRect(rect: BoardRect): Rect {
  return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
}

/** An element's rendered box in artboard px, from its live frame. */
export function liveElementRect(board: string, tid: number, instance = 0): Rect | null {
  const api = boardApi(board);
  if (!api) return null;
  try {
    const rect = api.rects([tid])[tid]?.[instance];
    return rect ? designRect(rect) : null;
  } catch {
    return null;
  }
}

const areaMeasurements = new WeakMap<AreaFrame, Rect | null>();

/** The pin context of the current document. */
export function pinContext(): PinContext {
  const { canvas } = useDocument.getState();
  return {
    boards: canvas.boards, notes: canvas.notes, areaMeasurements,
    noteRect: (note, id) => noteRect(note, id ? measuredNoteSize(id) : undefined),
    elementRect: (board, tid, instance) => boardApi(board) ? liveElementRect(board, tid, instance) : undefined,
  };
}

/** A short label of an anchor. */
export function labelOf(anchor: DesignAnchor): string {
  return anchorLabel(liveRow(anchor), useDocument.getState().canvas);
}

/** The repeated rows a rendered element instance sits in (none when its artboard is not live). */
function rowAt(board: string, tid: number, instance: number) {
  try {
    return rowOf(boardApi(board)?.repeatedRows(tid, instance) ?? []);
  } catch {
    return undefined;
  }
}

/** An anchor with its row dropped when the live artboard no longer repeats every layer of it. */
function liveRow(anchor: DesignAnchor): DesignAnchor {
  if (anchor.kind !== 'element' || !anchor.row) return anchor;
  const api = boardApi(anchor.board);
  if (!api) return anchor;
  // Repeated in any copy: a nested list can hold one item in its first row and more in the next.
  return keepRow(anchor, (tid) => {
    try {
      const copies = Math.min(api.rects([tid])[tid]?.length ?? 1, 50);
      for (let instance = 0; instance < copies; instance++) if (api.repeatedRows(tid, instance).at(-1)?.tid === tid) return true;
      return false;
    } catch {
      return true;
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Placing new threads                                                         */
/* -------------------------------------------------------------------------- */

/** What lies under a world point of the current page: a note, an element of an artboard, an artboard, or nothing. */
export function anchorAt(world: { x: number; y: number }): DesignAnchor {
  const { canvas, boards } = useDocument.getState();
  const page = useView.getState().page;
  const inside = (r: Rect): boolean => world.x >= r.x && world.x <= r.x + r.w && world.y >= r.y && world.y <= r.y + r.h;
  // Titles live outside their objects and keep a fixed screen size. Use the visible label, including truncation.
  const camera = liveCamera();
  const surface = typeof document !== 'undefined' && document.querySelector('[data-canvas-surface]');
  if (surface) {
    const bounds = surface.getBoundingClientRect();
    const at = toScreen(camera, world.x, world.y);
    for (const el of document.elementsFromPoint(bounds.x + at.x, bounds.y + at.y)) {
      const name = el.getAttribute('data-board-title');
      const board = name && canvas.boards[name];
      if (name && board) return boardAnchor(page, name, { x: Math.min(board.w, Math.max(0, world.x - board.x)), y: 0 });
      const id = el.getAttribute('data-section-title');
      if (id && canvas.notes[id]) return noteAnchor(page, id, noteRect(canvas.notes[id]), world);
    }
  }
  // A section sits behind artboards. Only its border and title are comment targets.
  const point = { ...world, w: 0, h: 0 };
  let border: DesignAnchor | undefined;
  for (const id of [...shownNotes(canvas, page)].reverse()) {
    const note = canvas.notes[id]!;
    const rect = noteRect(note, measuredNoteSize(id));
    if (note.kind === 'section') {
      if (!border && onSectionEdge(rect, world, camera.zoom)) border = noteAnchor(page, id, rect, world);
    } else if (noteTouches(note, rect, point, 4 / camera.zoom)) return noteAnchor(page, id, rect, world);
  }
  for (const path of [...shownBoards(canvas, page)].reverse()) {
    const entry = canvas.boards[path]!;
    if (!inside(entry)) continue;
    const local = { x: world.x - entry.x, y: world.y - entry.y };
    const api = boardApi(path);
    const source = boards[path]?.source;
    let hit: PickResult | null;
    try {
      hit = api?.pick(local.x, local.y) ?? null;
    } catch {
      hit = null;
    }
    if (hit && source) {
      const { tid, instance } = hit;
      const model = templateOf(source);
      const element = model.elements[tid];
      if (element) {
        return elementAnchor({ page, board: path, tid, path: elementPath(model, element), model, box: designRect(hit.rect), local, row: rowAt(path, tid, instance) });
      }
    }
    return boardAnchor(page, path, local);
  }
  return border ?? { kind: 'point', page, x: Math.round(world.x), y: Math.round(world.y) };
}

/** The anchor of a rendered instance of element `tid` of an artboard, whose box is `box` (artboard px). */
export function elementAnchorAt(page: string | null, board: string, tid: number, instance: number, model: ReturnType<typeof templateOf>, box: Rect | null): DesignAnchor {
  const element = model.elements[tid]!;
  return elementAnchor({ page, board, tid, path: elementPath(model, element), model, box, row: rowAt(board, tid, instance) });
}

/** Capture the geometry and description at release; a later layout only moves the pin and outline. */
export function draggedArea(start: { x: number; y: number }, end: { x: number; y: number }): DesignAnchor {
  const { canvas, boards } = useDocument.getState();
  const page = useView.getState().page;
  const area = areaAnchor(page, start, end);
  if (area.w <= 0 || area.h <= 0) return area;
  const covered = coveredBoards(area, canvas.boards, shownBoards(canvas, page));
  const notes = shownNotes(canvas, page).map((id) => {
    const note = canvas.notes[id]!;
    return { id, note, rect: noteRect(note, measuredNoteSize(id)) };
  });
  const onNote = coveredNote(area, notes, covered.length > 0);
  if (onNote) return { ...area, ...onNote, draftDetail: noteName(canvas.notes[onNote.frame.note]) };
  if (!covered.length) return area;

  const bounds = unionRect(covered.map((hit) => hit.board))!;
  let frame: AreaFrame = { kind: 'boards', boards: covered.map((hit) => hit.path), box: fractions(intersection(area, bounds)!, bounds) };
  const groups: AreaContents[] = [];
  for (const { path, board, clip, coverage } of covered) {
    const group: AreaContents = { board: path, whole: coverage >= 0.85, hits: [], total: 0 };
    groups.push(group);
    const api = boardApi(path);
    const source = boards[path]?.source;
    if (group.whole || !api || !source) continue;
    const local = { x: clip.x - board.x, y: clip.y - board.y, w: clip.w, h: clip.h };
    const pick = api.pickCommentArea?.({ x: local.x, y: local.y, width: local.w, height: local.h });
    if (!pick) continue;
    const model = templateOf(source);
    group.total = pick.total;
    for (const hit of pick.hits) {
      const node = model.elements[hit.tid];
      if (!node) continue;
      const address = formatAddress(path, hit.tid, elementPath(model, node));
      group.hits.push({ ...hit, address: address ?? '' });
    }
    const parent = pick.enclosing;
    const node = parent && model.elements[parent.tid];
    if (covered.length === 1 && parent && node) {
      const measured = designRect(parent.rect);
      const clipped = intersection(local, measured);
      if (!clipped) continue;
      const id = attributeValue(node, 'id');
      frame = {
        kind: 'element', board: path, tid: parent.tid, path: elementPath(model, node), tag: node.tag,
        ...(id ? { id } : printOf(model, parent.tid)), instance: parent.instance, measured, box: fractions(clipped, measured),
      };
    }
  }
  return { ...area, frame, draftDetail: describeArea(groups) };
}

/** Starts a thread on the selection when requested by the global frame shell. */
export function commentOnSelection(): void {
  if (!canComment()) {
    toast.add({ title: uiText('You can only view this design') });
    return;
  }
  const view = useView.getState();
  const { canvas, boards } = useDocument.getState();
  const selection = view.selection;
  let anchor: DesignAnchor | null = null;
  const lead = leadMember(selection);
  if (lead?.kind === 'element') {
    const { board, item } = lead;
    const source = boards[board]?.source;
    if (source) {
      const box = liveElementRect(board, item.tid, item.instance);
      anchor = elementAnchor({ page: view.page, board, tid: item.tid, path: item.path, model: templateOf(source), box, row: rowAt(board, item.tid, item.instance) });
    }
  } else if (lead?.kind === 'board' && canvas.boards[lead.board]) anchor = boardAnchor(view.page, lead.board);
  else if (lead?.kind === 'note' && canvas.notes[lead.note]) anchor = noteAnchor(view.page, lead.note, null);
  const comments = useComments.getState();
  if (!anchor) {
    comments.setOn(true);
    return;
  }
  comments.setOn(true);
  comments.setDraft(anchor);
}

/* -------------------------------------------------------------------------- */
/* Thread actions                                                              */
/* -------------------------------------------------------------------------- */

/** Location details the agent reads with a thread. */
function locationOf(anchor: DesignAnchor): JsonRecord {
  const { canvas } = useDocument.getState();
  const location = anchorLocation(liveRow(anchor), (board, tid, path) => formatAddress(board, tid, path)) as JsonRecord;
  if (anchor.kind === 'area') {
    const f = anchor.frame;
    if (f?.kind === 'note') location.note = f.note;
    else if (f?.kind === 'boards') location.artboards = f.boards;
    else if (f?.kind === 'element') location.artboards = [f.board];
    else {
      const covered = boardsInArea(anchor, canvas.boards, boardsOnPage(canvas, anchor.page));
      if (covered.length) location.artboards = covered.slice(0, 20);
    }
  }
  const page = anchor.kind !== 'canvas' ? canvas.pages.find((p) => p.id === anchor.page) : undefined;
  if (page) location.pageName = page.name;
  return location;
}

export const createThread = designComments.create;
export const replyThread = designComments.reply;
export const resolveThread = designComments.resolve;
export const removeComment = designComments.remove;
export const moveThread = designComments.move;
export const sendThreadToAgent = designComments.sendToAgent;
export const sendAllToAgent = designComments.sendAllToAgent;
/** Shows a thread: its page, its pin in view and its card open. */
export const revealThread = (thread: CommentThread): void => designComments.reveal(thread);

/** Brings an anchor into view: its page, and its pin a little left of centre so the card fits. */
function revealAnchor(anchor: DesignAnchor): void {
  const screen = useView.getState().screen;
  // In Prototype view a comment on the screen shows it at its own size; one elsewhere leaves the view.
  if (screen && anchor.kind !== 'canvas') {
    if (anchorOnScreen(anchor, screen.file)) setScreenFit(true);
    else exitPrototype(true);
  }
  const view = useView.getState();
  if (view.mode === 'focused') view.focus(null);
  if (anchor.kind === 'canvas') return;
  const { canvas } = useDocument.getState();
  const page = anchor.page && canvas.pages.some((p) => p.id === anchor.page) ? anchor.page : (canvas.pages[0]?.id ?? null);
  if (page !== view.page) view.setPage(page);
  const world = pinWorld(resolveNow(anchor), pinContext());
  if (!world) return;
  const camera = useView.getState().camera;
  const zoom = Math.max(camera.zoom, 0.5);
  glideTo({ zoom, x: viewportSize.width * 0.4 - world.x * zoom, y: viewportSize.height * 0.4 - world.y * zoom });
}

/* -------------------------------------------------------------------------- */
/* Placing pins (what the shared views ask of the design)                      */
/* -------------------------------------------------------------------------- */

/** Where an anchor's pin sits on a page, or `null` (another page, or no pin). */
export function placeOnPage(anchor: DesignAnchor, page: string | null, ctx: PinContext = pinContext(), screen: string | null = null): PinPlace | null {
  if (!onPage(anchor, page, useDocument.getState().canvas.pages[0]?.id ?? null)) return null;
  if (screen !== null && !anchorOnScreen(anchor, screen)) return null;
  const resolved = resolveNow(anchor);
  const world = pinWorld(resolved, ctx);
  return world ? { world, state: resolved.state } : null;
}

/** The world box an open thread's anchor highlights. */
export function highlightOf(anchor: DesignAnchor): (Rect & { area?: boolean }) | null {
  const box = anchorHighlight(resolveNow(anchor), pinContext());
  return box && anchor.kind === 'area' ? { ...box, area: true } : box;
}
